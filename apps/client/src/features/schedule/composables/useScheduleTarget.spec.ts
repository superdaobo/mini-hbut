import { computed, effectScope, nextTick, reactive, ref, shallowRef } from 'vue'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { useScheduleTarget } from './useScheduleTarget'

function setup() {
  const scope = effectScope()
  const props = reactive({ widgetDate: '2026-12-15', widgetPeriod: 9 })
  const startDateStr = ref('')
  const hasMatchingMeta = ref(false)
  const selectedWeek = ref(8)
  const timetable = shallowRef<{ body: HTMLElement | null } | null>(null)
  const grid = { clearWidgetHighlight: vi.fn(), setWidgetHighlight: vi.fn() }
  const consume = vi.fn(() => { props.widgetDate = '' })
  const weekDates = computed(() => selectedWeek.value === 9
    ? [{ iso: '2026-12-14' }, { iso: '2026-12-15' }] : [])
  const controller = scope.run(() => useScheduleTarget({
    props, grid, timetable, consume, enterPersonalSchedule: vi.fn(),
    semester: {
      startDateStr, hasMatchingMeta: computed(() => hasMatchingMeta.value),
      selectedWeek, weekDates, totalWeeks: ref(20), semester: ref('2026-2027-1')
    }
  }))!
  const render = (week: number) => {
    const scrollTo = vi.fn()
    timetable.value = {
      body: {
        dataset: { week: String(week) }, clientHeight: 400, scrollTop: 0, scrollTo,
        getBoundingClientRect: () => ({ top: 100 }),
        querySelectorAll: () => Array.from({ length: 11 }, (_, i) => ({
          getBoundingClientRect: () => ({ top: 100 + i * 50 }), offsetHeight: 50
        }))
      } as unknown as HTMLElement
    }
    return scrollTo
  }
  controller.activate()
  return { ...controller, props, scope, render, selectedWeek, consume, grid, startDateStr, hasMatchingMeta }
}

describe('shared schedule target', () => {
  afterEach(() => vi.useRealTimers())

  it('waits for the right semester and the entering grid, then releases the highlight', async () => {
    vi.useFakeTimers()
    const t = setup()
    const previous = t.render(8)
    await nextTick()
    expect(t.consume).not.toHaveBeenCalled()
    t.startDateStr.value = '2026-10-19'
    await nextTick()
    expect(t.selectedWeek.value).toBe(8)
    t.hasMatchingMeta.value = true
    await nextTick()
    expect(t.selectedWeek.value).toBe(9)
    expect(t.consume).toHaveBeenCalledOnce()
    expect(previous).not.toHaveBeenCalled()
    expect(t.grid.setWidgetHighlight).not.toHaveBeenCalled()
    const scroll = t.render(9)
    await nextTick()
    expect(t.grid.setWidgetHighlight.mock.calls).toEqual([[2, 9]])
    expect(scroll).toHaveBeenCalledWith({ top: 300, behavior: 'smooth' })
    t.grid.clearWidgetHighlight.mockClear()
    vi.advanceTimersByTime(3000)
    expect(t.grid.clearWidgetHighlight).toHaveBeenCalledOnce()
    t.scope.stop()
  })

  it('does not apply a stale pending selection when the user leaves or switches weeks', async () => {
    for (const leave of [true, false]) {
      const t = setup()
      t.startDateStr.value = '2026-10-19'
      t.hasMatchingMeta.value = true
      await nextTick()
      if (leave) t.deactivate()
      else t.selectedWeek.value = 12
      const scroll = t.render(9)
      await nextTick()
      expect(scroll).not.toHaveBeenCalled()
      expect(t.grid.setWidgetHighlight).not.toHaveBeenCalled()
      t.scope.stop()
    }
  })

  it.each(['2026-02-30', '2026-10-18', '2030-04-09'])('does not clamp an invalid date %s to an unrelated week', async date => {
    const t = setup()
    t.props.widgetDate = date
    t.startDateStr.value = '2026-10-19'
    t.hasMatchingMeta.value = true
    await nextTick()
    expect(t.selectedWeek.value).toBe(8)
    expect(t.consume).toHaveBeenCalledOnce()
    expect(t.grid.setWidgetHighlight).not.toHaveBeenCalled()
    t.scope.stop()
  })
})
