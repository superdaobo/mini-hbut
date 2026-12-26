import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, shallowRef, watch, type Ref } from 'vue'
import type { HomeSearchSection } from '../../utils/home_search.js'
import { isTestAccountSession, isTestAccountStudentId } from '../../utils/test_account.js'
import { showToast } from '../../utils/toast'
import type { homeAnswer as runHomeAnswer, HomeCourse } from './homeAnswers'
import { mergeAgendaExams, type AgendaDay } from './agenda'
import { type HomeEntry, localizeSearchCatalog } from './homeCatalog'
import { currentHomeSnapshot, readHomeSnapshot, type HomeScope, type HomeSnapshot } from './homeSnapshot'
import { useClassroomDeadline } from '../academic/useClassroomDeadline'
import {
  type FocusAction, type FocusKind, type FocusPreferences, type HomeFocus,
  focusKinds, readFocusPreferences, selectHomeFocus, suppressFocus
} from './homeFocus'

interface Options {
  account: () => string
  teacher: Ref<boolean>
  modules: Ref<HomeEntry[]>
  search: Ref<boolean>
  query: Ref<string>
  sections: Ref<HomeSearchSection[]>
  today: Ref<HomeCourse[]>
  days: Ref<readonly AgendaDay[]>
  week: Ref<HomeCourse[]>
  clock: Ref<number>
  t: (key: string) => string
}

export function useHomeInsights(options: Options) {
  const { t, modules, account, query, teacher, search, today, week, sections } = options
  const titles = computed(() => new Map(localizeSearchCatalog(modules.value, t).map(item => [item.id, item.name])))
  const scope = computed<HomeScope>(() => ({
    sid: account().trim(),
    role: teacher.value ? 'teacher' : 'student',
    demo: isTestAccountStudentId(account()) || isTestAccountSession(),
    allowed: new Set(titles.value.keys())
  }))
  const storageKey = computed(() => {
    const { sid, role, demo } = scope.value
    return sid ? `hbu_home_focus_v1:${role}:${demo ? 'demo' : sid}` : ''
  })

  const snapshot = shallowRef<HomeSnapshot>()
  // 搜索问答引擎（含日程语义解析与多主题文案匹配）只在打开搜索后按需加载，避免拖慢首屏。
  let answerEngine: typeof runHomeAnswer | undefined
  let answerEnginePromise: Promise<unknown> | undefined
  const engineReady = ref(false)
  const ensureAnswerEngine = () => {
    if (answerEngine) { engineReady.value = true; return }
    answerEnginePromise ||= import('./homeAnswers').then(mod => {
      answerEngine = mod.homeAnswer
      engineReady.value = true
    }).catch(() => { answerEnginePromise = undefined })
  }
  const preferences = shallowRef<FocusPreferences>({})
  const now = ref(Date.now())
  let active = false
  const refresh = () => {
    if (!active || document.hidden) return
    now.value = Date.now()
    preferences.value = readFocusPreferences(storageKey.value, now.value)
    snapshot.value = scope.value.sid ? readHomeSnapshot(scope.value, search.value, now.value) : undefined
  }
  const onExamCache = (event: Event) => {
    const key = (event as CustomEvent<{ key?: string }>).detail?.key
    if (!scope.value.demo && scope.value.sid && key?.startsWith('exams:' + scope.value.sid + ':')) refresh()
  }
  const onData = (event: Event) => {
    const sid = (event as CustomEvent).detail?.studentId
    if (scope.value.demo || !sid || sid !== scope.value.sid) return
    refresh()
  }
  useClassroomDeadline(
    () => snapshot.value?.demo ? null : snapshot.value?.rooms?.timestamp ?? null,
    () => {
      if (snapshot.value?.rooms) snapshot.value = { ...snapshot.value, rooms: null }
    }
  )
  const start = () => {
    if (active) return
    active = true
    document.addEventListener('visibilitychange', refresh)
    window.addEventListener('hbu-notify-snapshot-updated', onData)
    window.addEventListener('hbu-exam-cache-updated', onExamCache)
    window.addEventListener('focus', refresh)
    refresh()
  }
  const stop = () => {
    active = false
    document.removeEventListener('visibilitychange', refresh)
    window.removeEventListener('hbu-notify-snapshot-updated', onData)
    window.removeEventListener('hbu-exam-cache-updated', onExamCache)
    window.removeEventListener('focus', refresh)
    snapshot.value = undefined
  }
  onMounted(start)
  onActivated(start)
  onDeactivated(stop)
  onBeforeUnmount(stop)
  watch(scope, () => {
    snapshot.value = undefined
    preferences.value = {}
    refresh()
  })
  watch(search, (open) => {
    if (open) { ensureAnswerEngine(); refresh() }
    // 关闭搜索就丢弃私密数据，首页仅持有当前可能触发提示的字段。
    else if (snapshot.value) snapshot.value = { ...snapshot.value, grades: [], rooms: null }
  }, { flush: 'sync' })
  // 复用首页时钟，不新增轮询或在每秒倒计时中反复读取存储。
  watch(() => Math.floor(options.clock.value / 60000), () => {
    if (active) now.value = Date.now()
  })
  const current = computed(() => snapshot.value && currentHomeSnapshot(snapshot.value, now.value))
  const focusItems = computed(() => current.value ? selectHomeFocus(current.value, preferences.value, now.value, t) : [])
  const mutedKinds = computed(() => focusKinds.filter(kind => preferences.value[kind]?.muted && titles.value.has(kind)))
  const save = (next: FocusPreferences) => {
    if (!storageKey.value) return
    try {
      localStorage.setItem(storageKey.value, JSON.stringify(next))
      preferences.value = next
    } catch { showToast(t('home.custom.saveFailed')) }
  }
  const silenceFocus = (item: HomeFocus, action: FocusAction) =>
    save(suppressFocus(preferences.value, item, action, Date.now()))
  const restoreFocus = (kind: FocusKind) => {
    const next = { ...preferences.value }
    delete next[kind]
    save(next)
  }

  const answer = computed(() => {
    void engineReady.value
    if (!search.value || !current.value || !answerEngine) return null
    return answerEngine({ query: query.value, first: sections.value[0]?.items[0], titles: titles.value,
      days: options.days.value, today: today.value, week: week.value, snapshot: current.value, now: now.value, t })
  })
  const chips = computed(() => {
    const choices = ['schedule', 'electricity', 'grades', 'exams', 'classroom', 'campus_code']
      .filter(id => titles.value.has(id)).map(id => ({ id, label: titles.value.get(id)! }))
    if (!titles.value.has('schedule') || !options.days.value[1]) return choices
    const at = new Date(now.value)
    const minute = at.getHours() * 60 + at.getMinutes()
    const during = options.days.value[0].items.some(item =>
      item.kind === 'course' && item.startMinutes <= minute && item.endMinutes > minute)
    choices.unshift({ id: 'agenda-question', label: t(during ? 'home.ask.nextClass' : 'home.ask.tomorrow') })
    return choices
  })
  const resultSections = computed(() => {
    const target = answer.value?.target
    if (!target) return sections.value
    return sections.value.map(section => ({ ...section, items: section.items.filter(item =>
      item.type !== 'service' || item.target !== target) })).filter(section => section.items.length)
  })

  const agendaExams = computed(() => current.value?.examsComplete ? current.value.exams : undefined)
  const displayDays = computed(() => {
    const days = options.days.value
    if (teacher.value || !scope.value.allowed.has('exams')) return days
    // 本机尚无考试缓存时不改动课表自身的完整性，避免空白日被误标为“仅显示已同步的安排”。
    const entries = current.value?.agendaEntries
    if (!entries) return days
    return mergeAgendaExams(days, entries, !!current.value?.examsComplete)
  })
  return { displayDays, answer, chips, resultSections, focusItems, mutedKinds, titles, silenceFocus, restoreFocus, agendaExams }
}
