/**
 * 成绩 Coordinator（Phase 5：#574）
 *
 * 从 App.vue 迁出的成绩拉取 / 学期分片缓存 / 任课教师缓存合并 /
 * 实时重试调度逻辑。成绩状态以 GradeStore 为生产状态源，
 * 通过 state（storeToRefs 映射）读写，模板变量名保持不变。
 */
import axios from 'axios'
import { getCurrentScope, onScopeDispose, watch } from 'vue'
import type { AppRuntime, GradeCoordinator } from '../contracts/runtime'
import { API_BASE, GRADE_CACHE_REFRESH_RETRY_MS } from '../state/constants'
import {
  fetchWithCache,
  getStaleCachedData,
  setCachedData,
  clearCacheByPrefix
} from '../../utils/api.js'
import { showToast } from '../../utils/toast'
import { invokeNative, isNativeHostRuntime } from '../../platform/native'

type GradePayload = Record<string, any>

export const createGradeCoordinator = (runtime: AppRuntime): GradeCoordinator => {
  const { state } = runtime
  const hasTauri = isNativeHostRuntime()
  const invoke = <T = Record<string, any>>(command: string, args?: Record<string, unknown>) =>
    invokeNative<T>(command, args)

  let activeRequest: AbortController | null = null
  let ownsLoading = false
  let teacherRequest = 0
  const student = () => String(state.studentId.value || '').trim()
  const isActive = (generation: number, sid: string) =>
    generation === state.mutable.gradeNavigationToken && !!sid && sid === student() && state.currentView.value === 'grades'

  const fetchGradesRemote = async (sid: string, teacherCurrentOnly: boolean, signal: AbortSignal) => {
    const res = await axios.post<Record<string, any>>(`${API_BASE}/v2/quick_fetch`, {
      student_id: sid,
      teacher_current_only: teacherCurrentOnly
    }, { signal })
    if (res.data?.success && !Array.isArray(res.data.data)) return { success: false }
    return res.data
  }

  const normalizeGradeTeacherKey = (value: unknown) => String(value ?? '').trim()

  const gradeTeacherKeys = (grade: Record<string, unknown> = {}) => {
    const keys = [
      normalizeGradeTeacherKey(grade.kcbh),
      normalizeGradeTeacherKey(grade.course_code),
      normalizeGradeTeacherKey(grade.courseCode),
      normalizeGradeTeacherKey(grade.grade_id),
      normalizeGradeTeacherKey(grade.gradeId)
    ].filter(Boolean)
    return [...new Set(keys)]
  }

  const mergeGradeTeacherCache = (
    grades: unknown[] = [],
    cachePayload: unknown = state.gradeTeacherCache.value
  ) => {
    if (!Array.isArray(grades) || !cachePayload || typeof cachePayload !== 'object') {
      return Array.isArray(grades) ? grades : []
    }
    const { by_kcbh: byKcbh, semesters } = cachePayload as Record<string, any>
    const termMaps = Object.values(semesters || {}) as Record<string, unknown>[]
    const teacherFor = (map: Record<string, unknown> | undefined, key: string) => {
      const value = map && Object.prototype.hasOwnProperty.call(map, key) ? map[key] : null
      return typeof value === 'string' ? value.trim() : ''
    }
    const uniqueTeacher = (key: string) => {
      let name = ''
      for (const map of termMaps) {
        const next = teacherFor(map, key)
        if (next && name && next !== name) return ''
        if (next) name = next
      }
      return name || teacherFor(byKcbh, key)
    }
    let changed = false
    const merged = grades.map((grade) => {
      if (!grade || typeof grade !== 'object') return grade
      const record = grade as Record<string, unknown>
      const currentTeacher = String(record.course_teacher ?? record.courseTeacher ?? '').trim()
      if (currentTeacher) return grade
      const term = normalizeGradeTeacherKey(record.term ?? record.semester ?? record.xnxq)
      for (const key of gradeTeacherKeys(record)) {
        const scopedTeacher = teacherFor(semesters?.[term], key)
        const teacher = scopedTeacher || uniqueTeacher(key)
        if (teacher) {
          changed = true
          return { ...record, course_teacher: teacher }
        }
      }
      return grade
    })
    return changed ? merged : grades
  }

  const refreshGradeTeacherCache = async ({ currentOnly = false } = {}) => {
    const sid = student()
    const generation = state.mutable.gradeNavigationToken
    if (!hasTauri || !isActive(generation, sid)) return null
    const request = ++teacherRequest
    try {
      const payload = currentOnly
        ? await invoke('sync_grade_teachers_current_semester')
        : await invoke('get_grade_teacher_cache')
      if (!isActive(generation, sid) || request !== teacherRequest) return null
      if (payload?.success !== false) {
        state.gradeTeacherCache.value = payload
        state.gradeTeacherCacheSid.value = sid
        if (Array.isArray(state.gradeData.value) && state.gradeData.value.length > 0) {
          state.gradeData.value = mergeGradeTeacherCache(state.gradeData.value, payload)
        }
      }
      return payload
    } catch (error) {
      if (isActive(generation, sid)) console.warn('[Grades] 任课教师缓存刷新失败:', error)
      return null
    }
  }

  const clearTeacherTimer = () => {
    if (state.mutable.gradeTeacherRefreshTimer) {
      clearTimeout(state.mutable.gradeTeacherRefreshTimer)
      state.mutable.gradeTeacherRefreshTimer = null
    }
  }

  const scheduleGradeTeacherCacheRefresh = () => {
    clearTeacherTimer()
    const sid = student()
    const generation = state.mutable.gradeNavigationToken
    const delays = [1800, 4200, 8000]
    let index = 0
    const run = () => {
      state.mutable.gradeTeacherRefreshTimer = null
      if (!isActive(generation, sid)) return
      void refreshGradeTeacherCache({ currentOnly: false }).finally(() => {
        index += 1
        if (index < delays.length && isActive(generation, sid)) {
          state.mutable.gradeTeacherRefreshTimer = window.setTimeout(run, delays[index])
        }
      })
    }
    state.mutable.gradeTeacherRefreshTimer = window.setTimeout(run, delays[index])
  }

  const clearGradeRealtimeRetry = () => {
    if (state.mutable.gradeRealtimeRetryTimer) {
      clearTimeout(state.mutable.gradeRealtimeRetryTimer)
      state.mutable.gradeRealtimeRetryTimer = null
    }
  }

  // Changing account, leaving the view and explicit refresh all supersede pending work.
  const cancelPending = () => {
    state.mutable.gradeNavigationToken += 1
    activeRequest?.abort()
    activeRequest = null
    clearTeacherTimer()
    clearGradeRealtimeRetry()
    if (ownsLoading) state.isLoading.value = false
    ownsLoading = false
  }

  watch([state.studentId, state.currentView], cancelPending, { flush: 'sync' })
  if (getCurrentScope()) onScopeDispose(cancelPending)

  const scheduleGradeRealtimeRetry = () => {
    clearGradeRealtimeRetry()
    state.mutable.gradeRealtimeRetryTimer = window.setTimeout(() => {
      state.mutable.gradeRealtimeRetryTimer = null
      if (state.currentView.value === 'grades' && state.gradesOffline.value && state.studentId.value) {
        void fetchGradesFromAPI(state.studentId.value, {
          force: true,
          teacherCurrentOnly: true,
          silent: true
        })
      }
    }, GRADE_CACHE_REFRESH_RETRY_MS)
  }

  const resolveGradeSyncTime = (data: GradePayload) => {
    const explicit = String(data?.sync_time || data?.updated_at || data?.timestamp || '').trim()
    if (explicit) return explicit
    if (data?.offline) return state.gradesSyncTime.value || ''
    return new Date().toISOString()
  }

  const applyStaleGradesSnapshot = (sid: string) => {
    const stale = getStaleCachedData<GradePayload>(`grades:${sid}`)
    const data = stale?.data
    if (!data?.success || !Array.isArray(data.data) || data.data.length === 0) {
      return false
    }
    return applyGradesPayload({ ...data, offline: true }, true)
  }

  const applyGradesPayload = (data: GradePayload, preview = false) => {
    if (data?.success && Array.isArray(data?.data)) {
      if (state.gradeTeacherCacheSid.value !== String(state.studentId.value || '').trim()) {
        state.gradeTeacherCache.value = null
      }
      state.gradeData.value = mergeGradeTeacherCache(data.data)
      state.gradesOffline.value = !!data.offline
      state.gradesSyncTime.value = resolveGradeSyncTime(data)
      if (preview) return true
      if (!data.offline) {
        clearGradeRealtimeRetry()
        void refreshGradeTeacherCache({ currentOnly: false })
        if (data.teacher_enrichment_pending) {
          scheduleGradeTeacherCacheRefresh()
        }
      } else if (state.currentView.value === 'grades') {
        scheduleGradeRealtimeRetry()
      }
      return true
    }
    return false
  }

  // 从 API 获取成绩数据
  const fetchGradesFromAPI = async (
    sid: string,
    { force = false, teacherCurrentOnly = false, silent = false } = {}
  ) => {
    if (!sid || sid !== student() || state.currentView.value !== 'grades') return false
    cancelPending()
    const generation = state.mutable.gradeNavigationToken
    activeRequest = new AbortController()
    const { signal } = activeRequest
    state.lastGradeRefreshUsedOffline.value = false
    const showedStaleSnapshot = !force ? applyStaleGradesSnapshot(sid) : false
    ownsLoading = !silent || showedStaleSnapshot
    if (ownsLoading) state.isLoading.value = true
    try {
      // 成绩必须以教务完整列表为权威源：始终 forceRemote，避免 SWR/TTL 命中
      // 把已删除成绩（如故障 0 分）从本地缓存复活到 UI（对齐 v1.4.2）。
      const { data } = await fetchWithCache<Record<string, any>>(
        `grades:${sid}`,
        () => fetchGradesRemote(sid, teacherCurrentOnly, signal),
        undefined,
        { forceRemote: true, priority: 'foreground', signal }
      )
      if (!isActive(generation, sid)) return false
      state.lastGradeRefreshUsedOffline.value = !!data?.offline
      if (data?.success && !data.offline && Array.isArray(data.data)) {
        // fetchWithCache has written the authoritative list. Only replace this student's shards.
        clearCacheByPrefix(`grades:${sid}:`)
        const bySem = new Map<string, unknown[]>()
        for (const item of data.data) {
          const sem = String(item?.term || item?.xnxq || item?.semester || '').trim()
          if (!sem) continue
          const list = bySem.get(sem) ?? []
          list.push(item)
          bySem.set(sem, list)
        }
        for (const [sem, list] of bySem) {
          setCachedData(`grades:${sid}:${sem}`, { success: true, data: list })
        }
      }
      return applyGradesPayload(data)
    } catch (e) {
      if (isActive(generation, sid)) console.error('获取成绩失败:', e)
    } finally {
      if (isActive(generation, sid)) {
        activeRequest = null
        if (ownsLoading) state.isLoading.value = false
        ownsLoading = false
      }
    }
    return false
  }

  const loadGradesForCurrentView = async (options: Record<string, unknown> = {}) => {
    const sid = String(state.studentId.value || '').trim()
    if (!sid || state.currentView.value !== 'grades') return false

    const pending = fetchGradesFromAPI(sid, options as Record<string, boolean>)
    const token = state.mutable.gradeNavigationToken
    const ok = await pending
    if (!isActive(token, sid)) return false
    if (!ok) {
      showToast('成绩加载失败，请稍后重试', 'error')
    }
    return ok
  }

  const handleRefreshGrades = async () => {
    const sid = student()
    const pending = fetchGradesFromAPI(state.studentId.value, {
      force: true,
      teacherCurrentOnly: true
    })
    const token = state.mutable.gradeNavigationToken
    const ok = await pending
    if (!isActive(token, sid)) return
    if (ok && !state.lastGradeRefreshUsedOffline.value) {
      void refreshGradeTeacherCache({ currentOnly: true })
    }
    if (ok && state.lastGradeRefreshUsedOffline.value) {
      showToast('教务系统暂不可用，已显示缓存', 'warning')
    } else if (ok) {
      showToast('成绩已刷新', 'success')
    } else {
      showToast('成绩刷新失败', 'error')
    }
  }

  return {
    loadGradesForCurrentView,
    fetchGradesFromAPI,
    handleRefreshGrades,
    refreshGradeTeacherCache,
    scheduleGradeRealtimeRetry,
    clearGradeRealtimeRetry
  }
}
