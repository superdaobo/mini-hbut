/**
 * 课表领域 - 学期/周次/漫游导航组合式函数。
 * 原内联于 ScheduleView.vue（学期元状态/日期头/周次滑动/键盘/回到当前周），
 * 拆分后保持行为一致。
 */
import { computed, ref, watch } from 'vue'
import { isTestAccountSession } from '../../../utils/test_account.js'
import { recordSemesterStartDate } from '../../../utils/schedule_prefetch.js'
import { SCHEDULE_META_KEY, getWeekDays } from '../constants'
import { readStoredSemester } from '../utils/semester'
import { formatLocalDateKey, parseLocalIsoDate, resolveWeekOfToday } from '../utils/weeks'

export interface ScheduleSemesterOptions {
  /** 任一弹层打开时为 true（滑动/键盘翻周将被忽略）；惰性求值避免 composable 初始化顺序耦合 */
  isAnyOverlayOpen: () => boolean
}

export const useScheduleSemester = (options: ScheduleSemesterOptions) => {
  const { isAnyOverlayOpen } = options

  const semester = ref('')
  const semesterDraft = ref('')
  const metaSemester = ref('')
  const currentWeek = ref(0)
  const selectedWeek = ref(0)
  const totalWeeks = ref(25)
  const startDateStr = ref('')
  const vacationNotice = ref('')
  const weekTransitionName = ref('week-slide-left')
  // 响应式“今日”日期键（本地 YYYY-MM-DD）：跨午夜/隔夜回前台时推进 weekDates 的 isToday 与 weekOfToday
  const todayDateKey = ref(formatLocalDateKey())

  // 初始学期：本地存储优先
  const storedSemester = readStoredSemester()
  if (storedSemester) {
    semester.value = storedSemester
    semesterDraft.value = storedSemester
  }

  const hasMatchingMeta = computed(() => {
    const active = String(semester.value || '').trim()
    const owner = String(metaSemester.value || '').trim()
    // 换学期过渡期（semester 已切到新学期，但新学期尚未 applyMeta）不得用旧学期的 startDateStr / totalWeeks 推算周次。
    if (active && owner && active !== owner) return false
    return true
  })

  /** 本周日期头（7 天） */
  const weekDates = computed(() => {
    if (!hasMatchingMeta.value) return []
    const start = parseLocalIsoDate(startDateStr.value)
    if (!start) return []
    const daysToAdd = (selectedWeek.value - 1) * 7
    start.setDate(start.getDate() + daysToAdd)

    const dates: any[] = []
    const todayKey = todayDateKey.value

    for (let i = 0; i < 7; i++) {
      const d = new Date(start)
      d.setDate(start.getDate() + i)
      const yyyy = d.getFullYear()
      const mm = String(d.getMonth() + 1).padStart(2, '0')
      const dd = String(d.getDate()).padStart(2, '0')
      const iso = `${yyyy}-${mm}-${dd}`
      dates.push({
        year: yyyy,
        month: d.getMonth() + 1,
        date: d.getDate(),
        iso,
        dayLabel: getWeekDays()[i],
        isToday: iso === todayKey
      })
    }
    return dates
  })

  const currentMonth = computed(() => {
    if (weekDates.value.length > 0) return weekDates.value[0].month
    const todayDate = parseLocalIsoDate(todayDateKey.value) || new Date()
    return todayDate.getMonth() + 1
  })

  // #1322：今天在当前学期内的教学周次；0 = 今天不在学期区间内（往期/未开学/已结束/无开学日）
  const weekOfToday = computed(() => {
    if (!hasMatchingMeta.value) return 0
    const todayDate = parseLocalIsoDate(todayDateKey.value) || new Date()
    return resolveWeekOfToday(startDateStr.value, totalWeeks.value, todayDate)
  })

  /** 刷新“今日”日期基准；跨日/跨周时同步推进当前周（若用户原本停留在旧当前周，则自动跟随到新当前周） */
  const refreshTodayDate = (now: Date = new Date()): boolean => {
    const nextKey = formatLocalDateKey(now)
    if (nextKey === todayDateKey.value) return false
    const prevCurrentWeek = Number(currentWeek.value || 0)
    const wasTrackingCurrentWeek =
      prevCurrentWeek > 0 && Number(selectedWeek.value || 0) === prevCurrentWeek
    todayDateKey.value = nextKey
    const activeSemester = String(semester.value || '').trim()
    const ownerSemester = String(metaSemester.value || '').trim()
    // 换学期期间（semester 已更新为新学期，但 startDateStr/totalWeeks/vacationNotice 仍属于旧学期）
    // 仅刷新今日日期，不得借旧学期元数据推进周次或覆盖 hbu_schedule_meta。
    if (!hasMatchingMeta.value || (activeSemester && !ownerSemester)) {
      return true
    }
    const nextWeekOfToday = weekOfToday.value
    if (nextWeekOfToday > 0 && nextWeekOfToday !== prevCurrentWeek) {
      currentWeek.value = nextWeekOfToday
      if (wasTrackingCurrentWeek || !Number(selectedWeek.value || 0)) {
        selectedWeek.value = nextWeekOfToday
      }
      if (!isTestAccountSession() && ownerSemester) {
        try {
          const raw = localStorage.getItem(SCHEDULE_META_KEY)
          const parsed = raw ? JSON.parse(raw) : {}
          const base = parsed && typeof parsed === 'object' ? parsed : {}
          const sameSemesterBase =
            String(base.semester || '').trim() === ownerSemester ? base : {}
          localStorage.setItem(SCHEDULE_META_KEY, JSON.stringify({
            ...(base.calendar_fix_version ? { calendar_fix_version: base.calendar_fix_version } : {}),
            ...sameSemesterBase,
            semester: ownerSemester,
            start_date: startDateStr.value || sameSemesterBase.start_date || '',
            current_week: nextWeekOfToday,
            total_weeks: totalWeeks.value || sameSemesterBase.total_weeks || 25,
            vacation_notice: vacationNotice.value || sameSemesterBase.vacation_notice || ''
          }))
        } catch {
          // 忽略存储写入异常
        }
      }
    }
    return true
  }

  const isTodayColumn = (dayIndex: any): boolean => {
    const idx = Number(dayIndex) - 1
    if (idx < 0 || idx > 6) return false
    return !!weekDates.value[idx]?.isToday
  }

  const semesterWeekOptions = computed(() => {
    const count = Number(totalWeeks.value)
    const safeCount = Number.isFinite(count) && count > 0 ? count : 25
    return Array.from({ length: safeCount }, (_, i) => i + 1)
  })

  /** 应用学期元信息（学期/开学日/总周数/当前周/假期通知），并持久化到本地 */
  const applyMeta = (meta: any, requestedSemester = '') => {
    todayDateKey.value = formatLocalDateKey()
    const safeMeta = meta && typeof meta === 'object' ? meta : {}
    const resolvedSemester = String(safeMeta.semester || requestedSemester || semester.value || '').trim()
    if (resolvedSemester) {
      semester.value = resolvedSemester
      semesterDraft.value = resolvedSemester
    }
    metaSemester.value = resolvedSemester

    startDateStr.value = String(safeMeta.start_date || '').trim()
    vacationNotice.value = String(safeMeta.vacation_notice || '').trim()

    const parsedWeeks = Number(safeMeta.total_weeks || 0)
    totalWeeks.value = Number.isFinite(parsedWeeks) && parsedWeeks > 0 ? parsedWeeks : 25

    // #1435：当开学日期有效且今天正处于本学期区间内时，按今日日期实时推算当前周，
    // 避免跨周后沿用本地旧缓存中静态写死的第 1 周。
    const computedWeekOfToday = resolveWeekOfToday(startDateStr.value, totalWeeks.value)
    const parsedCurrentWeek = Number(safeMeta.current_week || 0)
    const fallbackWeek = Number.isFinite(parsedCurrentWeek) && parsedCurrentWeek > 0
      ? Math.min(parsedCurrentWeek, totalWeeks.value)
      : 1
    const safeWeek = computedWeekOfToday > 0 ? computedWeekOfToday : fallbackWeek
    currentWeek.value = safeWeek
    selectedWeek.value = safeWeek

    if (!isTestAccountSession()) {
      try {
        localStorage.setItem(SCHEDULE_META_KEY, JSON.stringify({
          semester: resolvedSemester,
          start_date: startDateStr.value,
          current_week: currentWeek.value,
          total_weeks: totalWeeks.value,
          vacation_notice: vacationNotice.value
        }))
        // #750：同步「学期 → 开学日」映射，供时间驱动应选学期判定使用
        if (resolvedSemester && startDateStr.value) {
          recordSemesterStartDate(resolvedSemester, startDateStr.value)
        }
      } catch {
        // 忽略受限存储写入异常
      }
    }
  }

  // 周次越界钳制 + 切换动画方向
  watch(selectedWeek, (next, prev) => {
    const current = Number(next || 0)
    const previous = Number(prev || 0)
    const maxWeeks = Math.max(1, Number(totalWeeks.value || 1))
    if (!Number.isFinite(current) || current <= 0) {
      selectedWeek.value = 1
      return
    }
    if (current > maxWeeks) {
      selectedWeek.value = maxWeeks
      return
    }
    if (previous > 0 && current !== previous) {
      weekTransitionName.value = current > previous ? 'week-slide-left' : 'week-slide-right'
    }
  })

  watch(totalWeeks, (maxWeeks) => {
    if (!Number.isFinite(maxWeeks) || maxWeeks <= 0) return
    if (selectedWeek.value > maxWeeks) {
      selectedWeek.value = maxWeeks
    }
    if (currentWeek.value > maxWeeks) {
      currentWeek.value = maxWeeks
    }
  })

  // 滑动翻页（距离+速度双阈值）
  let touchStartX = 0
  let touchStartY = 0
  let touchLastX = 0
  let touchStartAt = 0
  let swipeTracking = false
  let swipeLocked = false

  const shouldIgnoreWeekSwipe = () => {
    return isAnyOverlayOpen()
  }

  const shiftWeek = (delta: number): boolean => {
    if (swipeLocked) return false
    const current = Number(selectedWeek.value || 0)
    const max = Math.max(1, Number(totalWeeks.value || 1))
    const target = Math.min(max, Math.max(1, current + delta))
    if (target === current) return false
    weekTransitionName.value = delta > 0 ? 'week-slide-left' : 'week-slide-right'
    selectedWeek.value = target
    swipeLocked = true
    window.setTimeout(() => {
      swipeLocked = false
    }, 260)
    return true
  }

  const handleTouchStart = (e: any) => {
    if (shouldIgnoreWeekSwipe()) return
    const touch = e.changedTouches?.[0]
    if (!touch) return
    swipeTracking = true
    touchStartX = touch.screenX
    touchStartY = touch.screenY
    touchLastX = touch.screenX
    touchStartAt = Date.now()
  }

  const handleTouchMove = (e: any) => {
    if (!swipeTracking) return
    const touch = e.changedTouches?.[0]
    if (!touch) return
    touchLastX = touch.screenX
    const dx = Math.abs(touch.screenX - touchStartX)
    const dy = Math.abs(touch.screenY - touchStartY)
    if (dy > dx && dy > 16) {
      swipeTracking = false
    }
  }

  const handleTouchEnd = (e: any) => {
    if (!swipeTracking) return
    swipeTracking = false
    const touch = e.changedTouches?.[0]
    const endX = touch?.screenX ?? touchLastX
    const diff = touchStartX - endX
    const durationMs = Math.max(1, Date.now() - touchStartAt)
    const velocity = Math.abs(diff) / durationMs // px/ms
    const distancePass = Math.abs(diff) >= 52
    const velocityPass = Math.abs(diff) >= 24 && velocity >= 0.52
    if (!distancePass && !velocityPass) return
    if (diff > 0) {
      shiftWeek(1)
      return
    }
    shiftWeek(-1)
  }

  const shouldIgnoreKeyboardWeekSwitch = () => {
    if (shouldIgnoreWeekSwipe()) return true
    const active = document.activeElement
    if (!active) return false
    const tag = String(active.tagName || '').toLowerCase()
    if (tag === 'input' || tag === 'textarea' || tag === 'select') return true
    return !!active.getAttribute?.('contenteditable')
  }

  const handleWeekKeydown = (event: any) => {
    if (!event) return
    if (event.defaultPrevented) return
    if (event.altKey || event.ctrlKey || event.metaKey) return
    if (shouldIgnoreKeyboardWeekSwitch()) return

    if (event.key === 'ArrowLeft') {
      const changed = shiftWeek(-1)
      if (changed) event.preventDefault()
      return
    }
    if (event.key === 'ArrowRight') {
      const changed = shiftWeek(1)
      if (changed) event.preventDefault()
    }
  }

  const jumpToCurrentWeek = () => {
    // #1322：今天不在当前学期区间内（往期/未开学/已结束/无开学日）时禁止跳转
    if (!weekOfToday.value) return
    if (currentWeek.value) {
      weekTransitionName.value =
        Number(currentWeek.value) >= Number(selectedWeek.value) ? 'week-slide-left' : 'week-slide-right'
      selectedWeek.value = currentWeek.value
    }
  }

  /** 滚动到 Widget 深链接指定的日/节次位置 */
  const scrollToWidgetTarget = (_day: number, period: number) => {
    try {
      const gridBody = document.querySelector('.schedule-view .grid-body')
      if (!gridBody) return

      if (period >= 1) {
        // 滚动到对应节次行（每行约 55px 高度，基于 time-slot 高度）
        const timeSlots = gridBody.querySelectorAll('.time-axis .time-slot')
        const targetSlot = timeSlots[period - 1]
        if (targetSlot) {
          const offsetTop = (targetSlot as HTMLElement).offsetTop
          gridBody.scrollTo({ top: Math.max(0, offsetTop - 20), behavior: 'smooth' })
        }
      }
    } catch {
      // ignore scroll errors
    }
  }

  return {
    semester,
    semesterDraft,
    currentWeek,
    weekOfToday,
    selectedWeek,
    totalWeeks,
    startDateStr,
    vacationNotice,
    weekTransitionName,
    weekDates,
    currentMonth,
    isTodayColumn,
    semesterWeekOptions,
    todayDateKey,
    refreshTodayDate,
    applyMeta,
    shiftWeek,
    handleTouchStart,
    handleTouchMove,
    handleTouchEnd,
    handleWeekKeydown,
    jumpToCurrentWeek,
    scrollToWidgetTarget
  }
}

export type ScheduleSemester = ReturnType<typeof useScheduleSemester>
