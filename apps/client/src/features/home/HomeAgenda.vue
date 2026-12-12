<script setup lang="ts">
import { computed, onActivated, onDeactivated, ref, watch } from 'vue'
import { useModalOverlay } from '../../composables/useModalOverlay'
import { parseLocalIsoDate } from '../../domain/civilDate'
import type { ExamTime } from '../../domain/examTime'
import type { ClassroomSlot } from '../../domain/classroomSlot'
import type { ScheduleTarget } from '../../domain/scheduleTarget'
import { useLocale } from '../../utils/app_i18n'
import type { TodayPanelI18n } from '../teacher/composables/useTeacherHome'
import TeacherTodayCard from '../teacher/components/TeacherTodayCard.vue'
import type { AgendaDay, AgendaItem } from './agenda'
import { planForDay } from './agendaNow'
import { useAgendaScrub } from './useAgendaScrub'
import AgendaDetail from './AgendaDetail.vue'

const props = defineProps<{
  days: AgendaDay[]
  minute: number
  teacher: boolean
  todayI18n: TodayPanelI18n
  exams?: ExamTime[]
  classroom: boolean
  campusMap: boolean
  loading: boolean
  error: string
}>()
const emit = defineEmits<{
  retry: []
  schedule: [target: ScheduleTarget]
  classroom: [slot: ClassroomSlot]
  building: [id: string]
}>()

const { t, locale } = useLocale()
const campusArt = import.meta.env.BASE_URL + 'splash/campus_illustration.webp'
const finishedArt = import.meta.env.BASE_URL + 'splash/course_done_icon.webp'
const selected = ref('')
const expanded = ref(false)
const detail = ref<{ date: string; key: string }>()
const { preview, start, move, end, tap, navigate, cancel } = useAgendaScrub(
  () => props.days.length, index => chooseDay(props.days[index])
)
const plan = computed(() => {
  const date = preview.value === undefined ? selected.value : props.days[preview.value]?.date
  return planForDay(props.days, date || '', new Date(props.minute * 60000), props.exams || [])
})
const primary = computed(() => plan.value?.primary)
const offerGap = computed(() => !expanded.value && props.classroom && !!props.exams && !!plan.value?.gap)
const allowSuggestion = computed(() => !expanded.value && !offerGap.value && plan.value?.day === props.days[0] &&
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
  cancel()
  selected.value = day?.date || ''
  expanded.value = false
  detail.value = undefined
}
function inspect(day: AgendaDay, item: AgendaItem) {
  detail.value = { date: day.date, key: item.key }
}
function openSchedule() {
  const day = detail.value?.date || plan.value?.day.date
  const item = detailItem.value || (plan.value?.day === plan.value?.target ? primary.value : undefined)
  detail.value = undefined
  if (day) emit('schedule', { date: day, period: item?.startPeriod || 0 })
}
function openBuilding(id: string) {
  detail.value = undefined
  emit('building', id)
}

watch(() => props.days[0]?.date, () => chooseDay())
let leftAt = 0
onDeactivated(() => {
  cancel()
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
const count = (day: AgendaDay) => t('home.agenda.count').replace('{n}', String(day.items.length))
const phase = computed(() => {
  const current = plan.value
  if (!current) return ''
  const { mode, target, minutes } = current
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
  <section class="home-agenda home-today-card" :aria-label="t(todayI18n.panelTitle)">
    <div v-if="error && !plan?.day.items.length" class="agenda-placeholder">
      <span>{{ error }}</span>
      <button type="button" class="agenda-link" @click="emit('retry')">{{ t('common.retry') }}</button>
    </div>
    <div v-else-if="!plan" class="agenda-placeholder" role="status">
      {{ t(loading ? todayI18n.loading : todayI18n.empty) }}
    </div>
    <template v-else>
      <div class="agenda-week" role="group" :aria-label="t('home.agenda.days')"
           :style="{ '--agenda-index': days.indexOf(plan.day), '--agenda-count': days.length }"
           :class="{ 'is-scrubbing': preview !== undefined }"
           @pointermove="move" @pointerup="end" @pointercancel="end">
        <button v-for="(day, index) in days" :key="day.date" type="button"
                :aria-label="[shortDate(day.date), weekday(day), count(day)].join(' · ')"
                :aria-pressed="day === plan.day" :aria-current="index === 0 ? 'date' : undefined"
                :data-day="day.date" :tabindex="day === plan.day ? 0 : -1"
                @pointerdown="start" @lostpointercapture.self="end"
                @click="tap($event, index)" @keydown="navigate($event, index)">
          <span>{{ index ? weekday(day) : t('home.agenda.today') }}</span>
          <strong>{{ Number(day.date.slice(-2)) }}</strong>
          <span class="day-mark" :class="{ filled: day.items.length }" aria-hidden="true"></span>
        </button>
      </div>

      <div v-if="expanded" class="agenda-list-title">
        <strong>{{ shortDate(plan.day.date) }} · {{ count(plan.day) }}</strong>
        <button type="button" class="agenda-link" aria-expanded="true" @click="expanded = false">
          {{ t('home.maint.collapse') }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
      <button v-else-if="primary" type="button" class="agenda-moment" :data-mode="plan.mode"
              aria-haspopup="dialog" @click="inspect(plan.target, primary)">
        <img :src="campusArt" class="moment-art" alt="" draggable="false" width="720" height="280" />
        <span class="moment-time">
          <strong>{{ primary.start }}<span> – {{ primary.end }}</span></strong>
          <span class="moment-phase">{{ phase }}</span>
        </span>
        <span class="moment-title">{{ primary.name }}</span>
        <TeacherTodayCard v-if="teacher && !primary.isEvent" :course="primary" variant="muted" />
        <span v-else-if="primary.room || primary.teacher" class="moment-place">
          <span v-if="primary.room && primary.room !== '-'">
            <i class="fas fa-map-marker-alt" aria-hidden="true"></i>{{ primary.room }}
          </span>
          <span v-if="primary.teacher && primary.teacher !== '-'">{{ primary.teacher }}</span>
        </span>
        <span v-if="plan.mode === 'during'" class="moment-track" aria-hidden="true">
          <span :style="{ width: progress + '%' }"></span>
        </span>
      </button>
      <div v-else class="agenda-placeholder">
        <img v-if="plan.completed" :src="finishedArt" class="today-empty-icon" alt="" width="56" height="56" />
        <span>{{ t(plan.completed ? 'home.today.allDone' : 'home.agenda.empty') }}</span>
      </div>

      <button v-if="offerGap && plan.gap" type="button" class="agenda-gap" @click="emit('classroom', plan.gap)">
        <i class="fas fa-door-open" aria-hidden="true"></i>
        <strong>{{ gapLabel }}</strong>
        <span>{{ t('home.agenda.findRoom') }} <i class="fas fa-chevron-right" aria-hidden="true"></i></span>
      </button>

      <div v-if="shown.length" class="agenda-rows">
        <button v-for="item in shown" :key="item.key" class="agenda-row" :class="{ done: isFinished(item) }"
                type="button" aria-haspopup="dialog" @click="inspect(plan.day, item)">
          <span class="row-time">{{ item.start }}<small v-if="expanded">{{ item.end }}</small></span>
          <span class="row-info">
            <strong>{{ item.name }}</strong>
            <TeacherTodayCard v-if="teacher && !item.isEvent" :course="item" variant="muted" />
            <small v-else-if="item.room && item.room !== '-'">{{ item.room }}</small>
          </span>
          <span v-if="isFinished(item)" class="row-state">{{ t('home.status.finished') }}</span>
          <span v-else-if="!expanded && primary && item.startMinutes < primary.endMinutes" class="row-state">
            {{ t('home.agenda.overlap') }}
          </span>
          <i v-else class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>

      <div v-if="!expanded" class="agenda-foot">
        <button v-if="plan.day.items.length > 1 || plan.completed" type="button" class="agenda-link"
                aria-expanded="false" @click="expanded = true">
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
        <button v-else type="button" class="agenda-link" @click="openSchedule">
          {{ t(todayI18n.viewSchedule) }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
    </template>
    <AgendaDetail v-if="detail && detailItem" :item="detailItem" :date="shortDate(detail.date)"
                  :teacher="teacher" :campus-map="campusMap" @close="detail = undefined"
                  @schedule="openSchedule" @building="openBuilding" />
  </section>
</template>

<style src="./HomeAgenda.css" scoped></style>
