import { onScopeDispose, ref, shallowRef, watch, type Ref } from 'vue'
import { parseLocalIsoDate } from '../../../domain/civilDate'
import { scheduleTargetFrom, type ScheduleTarget } from '../../../domain/scheduleTarget'
import { resolveWeekOfToday } from '../utils/weeks'
import type { ScheduleGrid } from './useScheduleGrid'
import type { ScheduleSemester } from './useScheduleSemester'

interface ScheduleTargetOptions {
  props: { widgetDate: string; widgetPeriod: number }
  timetable: Readonly<Ref<{ body: HTMLElement | null } | null>>
  semester: Pick<ScheduleSemester, 'semester' | 'startDateStr' | 'hasMatchingMeta' | 'weekDates' | 'selectedWeek' | 'totalWeeks'>
  grid: Pick<ScheduleGrid, 'setWidgetHighlight' | 'clearWidgetHighlight'>
  enterPersonalSchedule: () => void
  consume: () => void
}

function showPeriod(body: HTMLElement, period: number) {
  if (!period) return
  const slot = body.querySelectorAll<HTMLElement>('.time-axis .time-slot')[period - 1]
  if (!slot) return
  const y = slot.getBoundingClientRect().top - body.getBoundingClientRect().top
  // 已在可见区时不移动。底栏与下一节课预留两行高度，避免把目标放在底栏背后。
  if (y >= 0 && y + 2 * slot.offsetHeight < body.clientHeight - 80) return
  body.scrollTo({ top: Math.max(0, body.scrollTop + y - body.clientHeight * .25), behavior: 'smooth' })
}

/** 首页和小组件共用一次性定位。先等校历，再等周切换动画把目标周的网格挂载好。 */
export function useScheduleTarget(options: ScheduleTargetOptions) {
  const { props, semester, grid, timetable } = options
  const active = ref(false)
  const pending = shallowRef<(ScheduleTarget & { week: number }) | null>(null)
  let timer: ReturnType<typeof setTimeout> | undefined

  const clear = () => {
    if (timer !== undefined) clearTimeout(timer)
    timer = undefined
    pending.value = null
    grid.clearWidgetHighlight()
  }

  const activate = () => { active.value = true }
  const deactivate = () => {
    active.value = false
    clear()
  }
  onScopeDispose(deactivate)

  watch([semester.semester, semester.startDateStr, semester.selectedWeek], clear, { flush: 'sync' })
  watch([
    active, () => props.widgetDate, () => props.widgetPeriod, semester.hasMatchingMeta,
    semester.startDateStr, semester.totalWeeks
  ], () => {
    if (!active.value || !props.widgetDate || !semester.hasMatchingMeta.value) return
    const start = semester.startDateStr.value
    if (!parseLocalIsoDate(start)) return
    const target = scheduleTargetFrom({ date: props.widgetDate, period: props.widgetPeriod })
    const date = target && parseLocalIsoDate(target.date)
    const week = date ? resolveWeekOfToday(start, semester.totalWeeks.value, date) : 0
    clear()
    if (week && target) {
      options.enterPersonalSchedule()
      semester.selectedWeek.value = week
      pending.value = { ...target, week }
    }
    options.consume()
  }, { flush: 'post' })

  watch([pending, () => timetable.value?.body, semester.weekDates], () => {
    const target = pending.value
    const body = timetable.value?.body
    if (!active.value || !target || !body || Number(body.dataset.week) !== target.week) return
    const index = semester.weekDates.value.findIndex(day => day.iso === target.date)
    if (index < 0) return
    pending.value = null
    grid.setWidgetHighlight(index + 1, target.period)
    timer = setTimeout(clear, 3000)
    showPeriod(body, target.period)
  }, { flush: 'post' })

  return { activate, deactivate }
}
