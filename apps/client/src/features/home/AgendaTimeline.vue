<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { periodTimeMap } from '../../domain/academicPeriods'
import { useLocale } from '../../utils/app_i18n'
import TeacherTodayCard from '../teacher/components/TeacherTodayCard.vue'
import type { AgendaItem } from './agenda'
import type { DayPlan } from './agendaNow'

const props = defineProps<{
  plan: DayPlan
  today: boolean
  minute: number
  teacher: boolean
  offerGap: boolean
  gapLabel: string
  dayTitle: string
  shortDate: string
  phase: string
  progress: number
  scheduleLabel: string
}>()
const emit = defineEmits<{ inspect: [item: AgendaItem, event: MouseEvent]; schedule: []; room: []; today: []; peek: [] }>()
const { t } = useLocale()
const showPast = ref(false)
const finding = defineModel<boolean>('finding', { default: false })
watch(() => props.plan.day.date, () => { showPast.value = false })
const now = computed(() => new Date(props.minute * 60000))
const currentMinute = computed(() => now.value.getHours() * 60 + now.value.getMinutes())
const clock = computed(() => [now.value.getHours(), now.value.getMinutes()]
  .map(part => String(part).padStart(2, '0')).join(':'))
const finished = (item: AgendaItem) => props.today && item.endMinutes <= currentMinute.value
const active = (item: AgendaItem) => props.today && item.startMinutes <= currentMinute.value && !finished(item)
const past = computed(() => props.plan.day.items.filter(finished))
const hidePast = computed(() => past.value.length > 2 && !showPast.value)
const rows = computed(() => props.plan.day.items.filter(item => !hidePast.value || !finished(item)))
const marker = computed(() => props.today ? rows.value.findIndex(item => !finished(item)) : -1)
const gapTime = computed(() => {
  const periods = props.plan.gap?.periods
  if (!periods?.length) return ''
  return periodTimeMap[periods[0]].start + ' – ' + periodTimeMap[periods[periods.length - 1]].end
})
</script>

<template>
  <section class="dayline" :aria-label="dayTitle">
    <header class="dayline-top">
      <h2 v-if="today">{{ finding ? t('home.slots.title') : dayTitle }}</h2>
      <button v-else type="button" class="dayline-return" @click="emit('today')">
        <strong>{{ shortDate }}</strong>
        <span>{{ t('home.agenda.back') }}</span>
      </button>
      <button v-if="$slots.study" type="button" class="dayline-find"
              :aria-pressed="finding" @click="finding = !finding">
        <span>{{ t(finding ? 'home.slots.close' : 'home.slots.open') }}</span>
      </button>
      <button type="button" @click="emit('schedule')">
        {{ scheduleLabel }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
      </button>
    </header>
    <slot v-if="finding && $slots.study" name="study" />
    <div v-else class="dayline-body">
      <button v-if="past.length > 2" type="button" class="dayline-history"
              :aria-expanded="showPast" @click="showPast = !showPast">
        {{ showPast ? t('home.maint.collapse') : t('home.layout.finished').replace('{n}', String(past.length)) }}
        <i class="fas fa-chevron-down" aria-hidden="true"></i>
      </button>
      <template v-for="(item, index) in rows" :key="item.key">
        <template v-if="index === marker">
          <div class="dayline-now" :aria-label="t('home.layout.nowLine').replace('{time}', clock)">
            <time :datetime="clock">{{ clock }}</time>
          </div>
          <button v-if="offerGap" type="button" class="dayline-gap" @click="emit('room')">
            <span><small>{{ gapTime }}</small><strong>{{ gapLabel }}</strong></span>
            <span class="gap-find">{{ t('home.agenda.findRoom') }} <i class="fas fa-chevron-right" aria-hidden="true"></i></span>
          </button>
        </template>
        <button type="button" class="dayline-item" aria-haspopup="dialog"
                :class="{ done: finished(item), ongoing: active(item) }" @click="emit('inspect', item, $event)">
          <span class="dayline-time">
            <span>{{ item.start || t('schedule.exam.timeTbd') }}{{ item.end ? ' – ' + item.end : '' }}</span>
            <small v-if="finished(item)"><i class="fas fa-check" aria-hidden="true"></i> {{ t('home.status.finished') }}</small>
            <small v-else-if="item === plan.primary && ['during', 'soon'].includes(plan.mode)">{{ phase }}</small>
          </span>
          <strong><span v-if="item.kind === 'exam'">{{ t('schedule.exam.badge') }} · </span>{{ item.name }}</strong>
          <TeacherTodayCard v-if="teacher && item.kind === 'course'" :course="item" variant="muted" />
          <span v-else-if="item.room || item.teacher" class="dayline-place">
            <span v-if="item.room && item.room !== '-'"><i class="fas fa-map-marker-alt" aria-hidden="true"></i> {{ item.room }}</span>
            <span v-if="item.teacher && item.teacher !== '-' && !finished(item)">{{ item.teacher }}</span>
          </span>
          <span v-if="item.end && active(item) && item === plan.primary" class="dayline-track" aria-hidden="true">
            <span :style="{ width: progress + '%' }"></span>
          </span>
        </button>
      </template>
      <div v-if="!plan.day.items.length" class="dayline-empty">
        {{ t(plan.day.complete ? 'home.agenda.empty' : 'home.layout.unconfirmed') }}
      </div>
      <button v-if="plan.mode === 'preview' && plan.primary" type="button" class="dayline-peek" @click="emit('peek')">
        <span>{{ phase }} · {{ plan.primary.start || t('schedule.exam.timeTbd') }}</span>
        <strong>{{ plan.primary.kind === 'exam' ? t('schedule.exam.badge') + ' · ' : '' }}{{ plan.primary.name }} <i class="fas fa-chevron-right" aria-hidden="true"></i></strong>
      </button>
    </div>
  </section>
</template>

<style scoped>
.dayline {
  --rail: #c4d7d4;
  --node: #168677;
  --now-ink: #a63a19;
  --now-line: #f8815b;
  --soft: #eef7f3;
  --action: #006e60;
  --pin: #fff;
  padding: .15rem .1rem;
}
.dayline-top, .dayline-time, .dayline-gap, .dayline-place, .dayline-now {
  display: flex;
  align-items: center;
}
.dayline-top {
  gap: .15rem .7rem;
  flex-wrap: wrap;
  margin-bottom: .45rem;
}
.dayline-top h2 {
  margin-right: auto;
  font-size: clamp(1.18rem, 5.4vw, 1.48rem);
  letter-spacing: -.025em;
  font-weight: 760;
}
.dayline-top button, .dayline-history { min-height: 44px; color: var(--agenda-green); font-weight: 650; font-size: .8125rem; }
.dayline-top .dayline-return {
  margin-right: auto;
  display: grid;
  align-content: center;
  text-align: start;
  line-height: 1.28;
}
.dayline-return strong { font-size: 1rem; color: var(--home-ink); }
.dayline-return span { font-size: .75rem; }
.dayline-find span { padding: .46rem .78rem; border-radius: 1.4rem; background: var(--soft); }
.dayline-find[aria-pressed="true"] span { background: var(--action); color: white; }
.dayline i.fa-chevron-right { font-size: .67rem; margin-left: .125rem; }
.dayline-body { padding-left: 1.65rem; position: relative; }
.dayline-body::before {
  content: '';
  position: absolute;
  inset: 1.1rem auto 1.25rem .47rem;
  border-left: 1.5px solid var(--rail);
}
.dayline-item, .dayline-gap, .dayline-now, .dayline-peek { position: relative; width: 100%; text-align: start; }
.dayline-item::before, .dayline-now::before, .dayline-gap::before, .dayline-peek::before {
  content: '';
  position: absolute;
  top: 1.1rem;
  left: -1.15rem;
  transform: translate(-50%,-50%);
  width: .72rem;
  height: .72rem;
  border: 2px solid var(--node);
  border-radius: 50%;
  background: var(--pin);
}
.dayline-item { display: grid; gap: .18rem; padding: .42rem 0 .95rem; overflow-wrap: anywhere; }
.dayline-item.ongoing::before { background: var(--node); box-shadow: 0 0 0 4px var(--soft); }
.dayline-item.done { color: var(--agenda-muted); }
.dayline-item.done::before { border-color: var(--rail); }
.dayline-time { flex-wrap: wrap; gap: .125rem .65rem; justify-content: space-between; font-size: .95rem; font-weight: 600; }
.dayline-time small { font-size: .75rem; color: var(--agenda-green); }
.done .dayline-time small { color: inherit; }
.dayline-item strong, .dayline-gap strong { font-size: clamp(1.12rem, 4.9vw, 1.35rem); line-height: 1.35; font-weight: 720; }
.dayline-place { flex-wrap: wrap; column-gap: .875rem; font-size: .875rem; }
.dayline-place i { font-size: .75rem; color: var(--agenda-muted); margin-right: .15rem; }
.dayline-now { color: var(--now-ink); height: 2.25rem; gap: .5rem; margin: 0 0 .55rem; }
.dayline-now::before { border-color: var(--now-line); background: var(--now-line); box-shadow: 0 0 0 3px var(--pin); }
.dayline-now time { font-size: .875rem; font-weight: 760; }
.dayline-now::after { content: ''; flex: 1; height: 1px; background: linear-gradient(90deg, var(--now-line), transparent 115%); }
.dayline-gap {
  gap: .5rem;
  justify-content: space-between;
  flex-wrap: wrap;
  margin-bottom: 1rem;
  padding: .7rem;
  border-radius: 1rem;
  background: var(--soft);
  color: var(--agenda-green);
}
.dayline-gap::before { top: 1.2rem; }
.dayline-gap small, .dayline-peek span { display: block; font-size: .8125rem; font-weight: 570; }
.dayline-gap strong { display: block; margin-top: .14rem; }
.gap-find { background: var(--action); color: #fff; font-size: .875rem; padding: .6rem .78rem; font-weight: 660; border-radius: 2rem; }
.dayline-empty { color: var(--agenda-muted); font-size: .9375rem; padding: 1rem 0; }
.dayline-peek { display: block; color: var(--agenda-green); padding: .6rem 0; }
.dayline-track { margin-top: .5rem; height: 3px; background: var(--rail); border-radius: 2px; }
.dayline-track span { display: block; height: 100%; border-radius: inherit; background: var(--node); }
.dayline button:focus-visible { outline: 2px solid var(--node); outline-offset: 2px; }
@media (max-height: 832px) and (max-width: 767px) {
  .dayline-top { margin-bottom: 0; }
  .dayline-item { padding-block: .32rem .58rem; }
  .dayline-gap { margin-bottom: .55rem; }
  .dayline-now { margin-bottom: .26rem; }
}
@media (max-height: 790px) and (max-width: 767px) {
  .dayline-item.done .dayline-place { display: none; }
  .dayline-gap { padding-block: .5rem; }
}
@media (max-height: 753px) and (max-width: 767px) {
  .dayline-item { padding-block: .24rem .4rem; gap: .05rem; }
  .dayline-now { margin-bottom: .15rem; }
  .dayline-gap { margin-bottom: .3rem; }
}
@media (max-height: 703px) and (max-width: 767px) {
  .dayline-item.done { grid-template-columns: auto 1fr; align-items: center; gap: .65rem; min-height: 44px; }
  .dayline-item.done strong { font-size: 1rem; }
  .dayline-item.done .dayline-time { font-size: .8125rem; }
  .dayline-item.done .dayline-time small { position: absolute; clip-path: inset(50%); width: 1px; height: 1px; overflow: hidden; }
  .dayline-now { height: 1.9rem; }
  .dayline-now::before { top: 50%; }
  .dayline-gap { padding-block: .39rem; }
}
@media (max-width: 365px) {
  .dayline-body { padding-left: 1.4rem; }
  .dayline-body::before { left: .21rem; }
  .gap-find { font-size: .8125rem; padding-inline: .65rem; }
  .dayline-gap { padding-inline: .5rem; }
}
</style>
