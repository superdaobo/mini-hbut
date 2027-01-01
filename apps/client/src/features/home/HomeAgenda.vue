<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, shallowRef, watch } from 'vue'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { useGlassSurface } from '../appearance/glass/useGlassKit'
import GlassChoices from '../appearance/glass/GlassChoices.vue'
import { parseLocalIsoDate } from '../../domain/civilDate'
import { periodMinutes } from '../../domain/academicPeriods'
import type { ExamTime } from '../../domain/examTime'
import type { ClassroomSlot } from '../../domain/classroomSlot'
import type { ScheduleTarget } from '../../domain/scheduleTarget'
import { useLocale } from '../../utils/app_i18n'
import type { TodayPanelI18n } from '../teacher/composables/useTeacherHome'
import TeacherTodayCard from '../teacher/components/TeacherTodayCard.vue'
import type { AgendaDay, AgendaItem } from './agenda'
import { planForDay } from './agendaNow'
import type { HomeLayout } from '../../config/ui_settings'
import AgendaDateRail from './AgendaDateRail.vue'
import AgendaTimeline from './AgendaTimeline.vue'
import AgendaStudyPeriods from './AgendaStudyPeriods.vue'
import AgendaDetail from './AgendaDetail.vue'
import { useAgendaDisclosure } from './useAgendaDisclosure'

const props = defineProps<{
  layout: HomeLayout
  pocketMode: boolean
  days: AgendaDay[]
  minute: number
  teacher: boolean
  todayI18n: TodayPanelI18n
  exams?: ExamTime[]
  classroom: boolean
  studyAllowed: boolean
  campusMap: boolean
  loading: boolean
  error: string
}>()
const vGlass = useGlassSurface()
const emit = defineEmits<{
  retry: []
  edit: []
  search: []
  exams: []
  schedule: [target: ScheduleTarget]
  classroom: [slot: ClassroomSlot]
  building: [id: string]
}>()

const pocketTab = defineModel<'pins' | 'planner' | 'all'>('pocketTab', { default: 'pins' })
const { t, locale } = useLocale()
const campusArt = import.meta.env.BASE_URL + 'splash/campus_illustration.webp'
const finishedArt = import.meta.env.BASE_URL + 'splash/course_done_icon.webp'
const selected = ref('')
const expanded = ref(false)
const toggleAgenda = useAgendaDisclosure(expanded)
const finding = ref(false)
const detail = ref<{ date: string; key: string }>()
const detailTrigger = shallowRef<HTMLElement>()
const preview = ref<number>()
const hero = ref<HTMLElement>()
const pinnedHeight = ref<string>()

// The rail can be below a variable-height hero. Read its height once per drag
// so the day under the finger stays put, even when the next date has no class.
function previewDay(index?: number) {
  if (index === undefined) pinnedHeight.value = undefined
  else if (preview.value === undefined && hero.value) pinnedHeight.value = hero.value.offsetHeight + 'px'
  preview.value = index
}

const plan = computed(() => {
  const date = preview.value === undefined ? selected.value : props.days[preview.value]?.date
  return planForDay(props.days, date || '', new Date(props.minute * 60000), props.exams || [])
})
const primary = computed(() => plan.value?.primary)
const failed = computed(() => !!props.error && !plan.value?.day.items.length)
const pocketChoices = computed(() => [
  { value: 'pins', label: t('home.layout.pins') },
  { value: 'planner', label: t('home.layout.planner'), disabled: !plan.value || failed.value },
  { value: 'all', label: t('home.layout.all') }
] as const)
const showPlanner = computed(() => props.layout === 'pocket' && (!props.pocketMode || pocketTab.value === 'planner'))
const previous = computed(() => {
  const day = plan.value?.day
  if (!day || day !== props.days[0] || !primary.value || plan.value?.mode !== 'later') return
  return day.items.filter(isFinished).sort((a, b) => b.endMinutes - a.endMinutes)[0]
})
const offerGap = computed(() => !expanded.value && !finding.value && props.classroom && !!props.exams && !!plan.value?.gap)
const allowSuggestion = computed(() => !expanded.value && !finding.value && !offerGap.value && plan.value?.day === props.days[0] &&
  !['during', 'soon'].includes(plan.value?.mode || ''))
defineExpose({ allowSuggestion })
const shown = computed(() => {
  const current = plan.value
  if (!current) return []
  if (expanded.value) return current.day.items
  return current.next ? [current.next] : []
})
const detailItem = computed(() => props.days.find(day => day.date === detail.value?.date)
  ?.items.find(item => item.key === detail.value?.key))
useModalOverlay(computed(() => !!detailItem.value), () => { detail.value = undefined }, '.agenda-detail')

function chooseDay(day?: AgendaDay) {
  previewDay(undefined)
  selected.value = day?.date || ''
  expanded.value = false
  detail.value = undefined
}
function inspect(day: AgendaDay, item: AgendaItem, event: MouseEvent) {
  detailTrigger.value = event.currentTarget instanceof HTMLElement ? event.currentTarget : undefined
  detail.value = { date: day.date, key: item.key }
}
function findRoom() {
  if (offerGap.value && plan.value?.gap) emit('classroom', plan.value.gap)
}
function openSchedule() {
  const day = detail.value?.date || plan.value?.day.date
  const item = detailItem.value || (plan.value?.day === plan.value?.target ? primary.value : undefined)
  detail.value = undefined
  // 考试没有节次号，有明确时间时映射到所在教学节次，便于课表滚动定位并高亮考试卡。
  let period = item?.startPeriod || 0
  if (!period && item?.kind === 'exam' && item.end && item.startMinutes >= 0) {
    const hit = periodMinutes.find(slot => item.startMinutes >= slot.start && item.startMinutes < slot.end)
      || periodMinutes.filter(slot => slot.end <= item.startMinutes).slice(-1)[0]
      || periodMinutes[0]
    period = hit?.period || 0
  }
  if (day) emit('schedule', { date: day, period })
}
function openBuilding(id: string) {
  detail.value = undefined
  emit('building', id)
}

watch(() => props.days[0]?.date, () => chooseDay())
watch(() => props.layout, () => chooseDay())
watch([showPlanner, () => props.studyAllowed], () => { finding.value = false })
watch(() => !plan.value || failed.value, missing => {
  if (!missing) return
  finding.value = false
  if (pocketTab.value === 'planner') pocketTab.value = 'pins'
})
watch(pocketTab, tab => { if (tab !== 'planner') chooseDay() })
let leftAt = 0
onDeactivated(() => {
  previewDay(undefined)
  detail.value = undefined
  leftAt = Date.now()
})
onActivated(() => {
  if (leftAt && Date.now() - leftAt > 30 * 60000) chooseDay()
})

const formatter = computed(() => new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' }))
const shortDate = (date: string) => formatter.value.format(parseLocalIsoDate(date)!)
const weekday = (day: AgendaDay) => t('schedule.weekday.' + day.weekday)
const dayName = (day: AgendaDay) => {
  if (day === props.days[0]) return t('home.agenda.today')
  if (day === props.days[1]) return t('home.agenda.tomorrow')
  return weekday(day)
}
const dayTitle = computed(() => {
  const day = plan.value?.day
  return day && day !== props.days[0]
    ? t('home.layout.agendaFor').replace('{date}', shortDate(day.date)) : t('home.layout.todayPlan')
})
const count = (day: AgendaDay) => t('home.agenda.count').replace('{n}', String(day.items.length))
const phase = computed(() => {
  const current = plan.value
  if (!current) return ''
  const { mode, target, minutes } = current
  if (current.primary?.kind === 'exam' && (mode === 'preview' || mode === 'future')) return dayName(target)
  if (current.primary?.kind === 'exam' && (!current.primary.end || mode === 'later')) return t('home.agenda.nextEvent')
  if (mode === 'during') return t('home.course.remaining').replace('{n}', String(minutes))
  if (mode === 'soon') return t('home.course.startsInMinutes').replace('{n}', String(minutes))
  if (mode === 'preview' || mode === 'future') {
    if (current.primary?.isEvent) return dayName(target)
    if (target === props.days[1] && current.primary && current.primary.startMinutes < 720) return t('home.agenda.morning')
    return dayName(target) + ' · ' + t('home.agenda.first')
  }
  if (current.primary?.isEvent) return t('home.agenda.nextEvent')
  if (current.completed > 0) return t('home.agenda.upNext')
  return t('home.agenda.firstToday')
})
const progress = computed(() => {
  if (!primary.value || plan.value?.mode !== 'during') return 0
  const span = primary.value.endMinutes - primary.value.startMinutes
  return Math.max(0, Math.min(100, (span - plan.value.minutes) * 100 / span))
})
const gapLabel = computed(() => {
  const periods = plan.value?.gap?.periods || []
  const label = periods.length === 1 ? String(periods[0]) : periods[0] + '–' + periods[periods.length - 1]
  return t('home.agenda.free').replace('{n}', label)
})
const isFinished = (item: AgendaItem) => {
  const current = plan.value
  if (!current || current.day !== props.days[0]) return false
  const now = new Date(props.minute * 60000)
  return item.endMinutes <= now.getHours() * 60 + now.getMinutes()
}
</script>

<template>
  <section ref="agenda" class="home-agenda home-today-card" :class="{ 'is-finding': finding }" :aria-label="t(todayI18n.panelTitle)">
    <div v-if="failed" class="agenda-placeholder">
      <span>{{ error }}</span>
      <button type="button" class="agenda-link" @click="emit('retry')">{{ t('common.retry') }}</button>
    </div>
    <div v-else-if="!plan" class="agenda-placeholder" role="status">
      {{ t(loading ? todayI18n.loading : todayI18n.empty) }}
    </div>
    <template v-else>
      <AgendaDateRail v-if="layout === 'compact'" :days="days" :selected="plan.day"
                      @preview="previewDay" @choose="chooseDay" />
      <div ref="hero" class="agenda-hero"
           :class="{ 'is-previewing': pinnedHeight !== undefined }" :style="{ height: pinnedHeight }">
        <button v-if="previous && layout === 'glance' && !expanded" class="agenda-previous" type="button" aria-haspopup="dialog"
                @click="inspect(plan.day, previous, $event)">
          <i class="fas fa-check-circle" aria-hidden="true"></i>
          <span class="prev-name"><b v-if="previous.kind === 'exam'">{{ t('schedule.exam.badge') }} · </b>{{ previous.name }}</span>
          <span>{{ previous.start }} – {{ previous.end }}</span>
          <span v-if="previous.room && previous.room !== '-'" class="prev-place">{{ previous.room }}</span>
        </button>
        <div v-if="expanded" class="agenda-list-title">
          <strong>{{ shortDate(plan.day.date) }} · {{ count(plan.day) }}</strong>
          <button type="button" class="agenda-link" aria-expanded="true" @click="toggleAgenda(false)">
            {{ t('home.maint.collapse') }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
          </button>
        </div>
        <button v-else-if="primary" type="button" class="agenda-moment" :data-mode="plan.mode"
                aria-haspopup="dialog" @click="inspect(plan.target, primary, $event)">
          <img v-if="layout === 'compact'" :src="campusArt" class="moment-art" alt="" draggable="false" width="720" height="280" />
          <span class="moment-time">
            <strong>{{ primary.start || t('schedule.exam.timeTbd') }}</strong>
            <span v-if="primary.end" class="moment-end">– {{ primary.end }}</span>
            <span class="moment-phase">{{ phase }}</span>
          </span>
          <span v-if="primary.kind === 'exam'" class="moment-title"><small class="exam-label">{{ t('schedule.exam.badge') }}</small>{{ primary.name }}</span>
          <span v-else class="moment-title">{{ primary.name }}</span>
          <TeacherTodayCard v-if="teacher && primary.kind === 'course'" :course="primary" variant="muted" />
          <span v-else-if="primary.room || primary.teacher" class="moment-place">
            <span v-if="primary.room && primary.room !== '-'">
              <i class="fas fa-map-marker-alt" aria-hidden="true"></i>{{ primary.room }}
            </span>
            <span v-if="primary.teacher && primary.teacher !== '-'">{{ primary.teacher }}</span>
          </span>
          <span v-if="primary.end && plan.mode === 'during'" class="moment-track" aria-hidden="true">
            <span :style="{ width: progress + '%' }"></span>
          </span>
        </button>
        <div v-else class="agenda-placeholder">
          <img v-if="plan.completed" :src="finishedArt" class="today-empty-icon" alt="" width="56" height="56" />
          <span>{{ t(plan.completed ? 'home.today.allDone' : plan.day.complete ? 'home.agenda.empty' : 'home.layout.unconfirmed') }}</span>
        </div>

        <button v-if="offerGap && plan.gap && (!showPlanner || pocketMode)" type="button" class="agenda-gap"
                :data-lg-touch="layout === 'glance' ? 'segment' : undefined" @click="findRoom">
          <i class="fas fa-door-open" aria-hidden="true"></i>
          <strong>{{ gapLabel }}</strong>
          <span>{{ t('home.agenda.findRoom') }} <i class="fas fa-chevron-right" aria-hidden="true"></i></span>
        </button>
      </div>
    </template>

    <template v-if="layout === 'pocket'">
      <div class="pocket-landscape" aria-hidden="true"></div>
      <div v-if="pocketMode" class="pocket-switch">
        <GlassChoices v-model="pocketTab" :label="t('home.layout.menu')" :choices="pocketChoices" />
        <button v-if="pocketTab === 'planner'" v-glass class="pocket-search" type="button" data-lg-touch="round"
                :aria-label="t('home.search.aria')" aria-haspopup="dialog" aria-keyshortcuts="Control+k Meta+k" @click="emit('search')">
          <i class="fas fa-search" aria-hidden="true"></i>
        </button>
        <button v-else class="home-edit-shortcuts" type="button" aria-haspopup="dialog" @click="emit('edit')">
          <i class="fas fa-pencil-alt" aria-hidden="true"></i> {{ t('home.quick.edit') }}
        </button>
      </div>
    </template>

    <template v-if="plan && !failed">
      <div v-if="showPlanner" class="agenda-planner">
        <AgendaDateRail :days="days" :selected="plan.day"
                        @preview="previewDay" @choose="chooseDay" />
        <AgendaTimeline v-model:finding="finding" :plan="plan" :today="plan.day === days[0]" :minute="minute"
                      :short-date="shortDate(plan.day.date)"
                      :teacher="teacher" :offer-gap="offerGap && !pocketMode" :gap-label="gapLabel"
                      :day-title="dayTitle" :phase="phase" :progress="progress" :schedule-label="t(todayI18n.viewSchedule)"
                      @today="chooseDay()" @peek="chooseDay(plan.target)" @room="findRoom"
                      @inspect="(item, event) => plan && inspect(plan.day, item, event)" @schedule="openSchedule">
          <template v-if="studyAllowed" #study>
            <AgendaStudyPeriods :day="plan.day" :minute="minute" :exams="exams"
                                @lookup="emit('classroom', $event)" @exams="emit('exams')" />
          </template>
        </AgendaTimeline>
      </div>
      <div v-if="layout !== 'pocket' && shown.length" class="agenda-rows">
        <button v-for="item in shown" :key="item.key" class="agenda-row" :class="{ done: isFinished(item) }"
                :data-agenda-current="expanded && plan.day === plan.target && item.key === primary?.key ? '' : undefined"
                type="button" aria-haspopup="dialog" @click="inspect(plan.day, item, $event)">
          <span class="row-time">
            <span>{{ item.start || t('schedule.exam.timeTbd') }}</span>
            <small v-if="item.end && (expanded || item.kind === 'exam')">{{ item.end }}</small>
          </span>
          <span class="row-info">
            <strong v-if="item.kind === 'exam'"><small class="exam-label">{{ t('schedule.exam.badge') }}</small>{{ item.name }}</strong>
            <strong v-else>{{ item.name }}</strong>
            <TeacherTodayCard v-if="teacher && item.kind === 'course'" :course="item" variant="muted" />
            <small v-else-if="item.room && item.room !== '-'">{{ item.room }}</small>
          </span>
          <span v-if="isFinished(item)" class="row-state">{{ t('home.status.finished') }}</span>
          <span v-else-if="!expanded && primary && item.startMinutes < primary.endMinutes" class="row-state">
            {{ t('home.agenda.overlap') }}
          </span>
          <i v-else class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>

      <div v-if="layout !== 'pocket' && !expanded" class="agenda-foot">
        <button v-if="plan.day.items.length > 1 || plan.completed" type="button" class="agenda-link"
                aria-expanded="false" @click="toggleAgenda(true)">
          {{ dayName(plan.day) }} · {{ count(plan.day) }}
          <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
        <button v-else-if="plan.day !== days[0]" type="button" class="agenda-link" @click="chooseDay()">
          {{ t('home.agenda.back') }}
        </button>
        <span v-else>{{ t(todayI18n.panelTitle) }}</span>
        <button v-if="plan.mode === 'preview'" type="button" class="agenda-link" @click="chooseDay(plan.target)">
          {{ t('home.agenda.peek').replace('{day}', dayName(plan.target)) }}
          <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
        <button v-else-if="layout === 'glance' && plan.day !== days[0] && plan.day.items.length > 1"
                type="button" class="agenda-link" @click="chooseDay()">
          {{ t('home.agenda.back') }}
        </button>
        <button v-else type="button" class="agenda-link" @click="openSchedule">
          {{ t(todayI18n.viewSchedule) }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
    </template>
    <AgendaDetail :item="detailItem" :date="detail ? shortDate(detail.date) : ''" :origin="detailTrigger"
                  :teacher="teacher" :campus-map="campusMap" @close="detail = undefined"
                  @schedule="openSchedule" @building="openBuilding" />
  </section>
</template>

<style scoped>
.home-agenda .exam-label {
  display: inline-block;
  vertical-align: middle;
  margin-inline-end: .5em;
  padding: .15em .52em;
  border-radius: .45em;
  background: #b8431b;
  color: #fff;
  font-size: .76rem;
  font-weight: 650;
  line-height: 1.45;
}
</style>
<style src="./HomeAgenda.css" scoped></style>
