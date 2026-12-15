<script setup lang="ts">
import { computed, ref } from 'vue'
import { periodTimeMap } from '../../domain/academicPeriods'
import { dayPart, type ClassroomSlot } from '../../domain/classroomSlot'
import type { ExamTime } from '../../domain/examTime'
import { useLocale } from '../../utils/app_i18n'
import type { AgendaDay } from './agenda'
import { firstStudyPair, pickStudyPeriods, studyPeriods, studySelection, type StudyPeriod } from './studyPeriods'

const props = defineProps<{ day: AgendaDay; exams?: readonly ExamTime[]; minute: number }>()
const emit = defineEmits<{ lookup: [slot: ClassroomSlot]; exams: [] }>()
const { t } = useLocale()
const parts = ['morning', 'afternoon', 'evening']
const choice = ref<{ date: string; periods: number[] }>()
const now = computed(() => new Date(props.minute * 60000))
const grid = computed(() => studyPeriods(props.day, props.exams, now.value))
const rows = computed(() => parts.map((_, index) => grid.value?.filter(p => dayPart(p.period) === index) || []))
const available = computed(() => grid.value?.some(item => item.run))
const selected = computed(() => {
  const manual = choice.value?.date === props.day.date ? choice.value.periods : null
  const cells = grid.value || []
  const ids = manual ?? firstStudyPair(cells)
  return studySelection(props.day, cells, ids, now.value)?.periods ?? []
})
const range = computed(() => {
  const list = selected.value
  if (!list.length) return ''
  return periodTimeMap[list[0]].start + ' – ' + periodTimeMap[list[list.length - 1]].end
})
const periodName = (p: StudyPeriod) => [
  t('classroom.period.aria').replace('{n}', String(p.period)),
  periodTimeMap[p.period].start, t('home.slots.' + p.state)
].join(' · ')
function pick(period: number) {
  choice.value = { date: props.day.date, periods: pickStudyPeriods(grid.value || [], selected.value, period) }
}
function lookup() {
  // Recheck on tap in case the WebView was suspended while this was visible.
  const current = new Date()
  const cells = studyPeriods(props.day, props.exams, current)
  const slot = studySelection(props.day, cells || [], selected.value, current)
  if (slot) emit('lookup', slot)
  else choice.value = { date: props.day.date, periods: [] }
}
</script>

<template>
  <div class="study-periods">
    <div v-if="!day.complete" role="status" class="study-message">{{ t('home.answer.incomplete') }}</div>
    <div v-else-if="!exams" class="study-message">
      {{ t('home.slots.noExams') }}
      <button type="button" @click="emit('exams')">{{ t('home.module.exams') }} ›</button>
    </div>
    <div v-else-if="!grid" class="study-message" role="status">{{ t('home.slots.incomplete') }}</div>
    <template v-else>
      <p class="study-tip">{{ t('home.slots.hint') }}</p>
      <div v-for="(periods, i) in rows" :key="parts[i]" class="study-group" role="group"
           :aria-label="t('classroom.time.' + parts[i])">
        <span aria-hidden="true">{{ t('home.slots.' + parts[i]) }}</span>
        <button v-for="p in periods" :key="p.period" type="button" data-lg-touch="segment"
                :data-period="p.period" :data-state="p.state" :disabled="!p.run"
                :aria-pressed="selected.includes(p.period)" :aria-label="periodName(p)" @click="pick(p.period)">
          <strong>{{ p.period }}</strong><small>{{ periodTimeMap[p.period].start }}</small>
        </button>
      </div>
      <div v-if="selected.length" class="study-choice">
        <span aria-live="polite">{{ range }}</span>
        <button type="button" class="study-lookup" @click="lookup">
          {{ t('home.agenda.findRoom') }} <i class="fas fa-chevron-right" aria-hidden="true"></i>
        </button>
      </div>
      <p v-else class="study-message" role="status">{{ t(available ? 'home.slots.reselect' : 'home.slots.none') }}</p>
    </template>
  </div>
</template>

<style scoped>
.study-periods { font-variant-numeric: tabular-nums; padding: .12rem 0 .45rem; }
.study-tip, .study-message {
  font-size: .8125rem;
  line-height: 1.55;
  color: var(--agenda-muted);
  margin-bottom: .75rem;
}
.study-group {
  display: grid;
  grid-template-columns: minmax(2.7rem, .85fr) repeat(4, minmax(0, 1fr));
  align-items: center;
  gap: .4rem;
  margin-bottom: .45rem;
}
.study-group > span { font-size: .875rem; font-weight: 620; overflow-wrap: anywhere; }
.study-group button {
  position: relative;
  display: grid;
  place-items: center;
  align-content: center;
  min-height: max(48px, 3.42rem);
  color: var(--agenda-green);
  border: 1px solid var(--rail);
  border-radius: 1rem;
  line-height: 1.3;
  background-color: var(--soft);
}
.study-group strong { font-size: 1.025rem; font-weight: 710; }
.study-group small { font-size: .72rem; }
.study-group button:disabled {
  color: var(--agenda-muted);
  border-color: transparent;
  background-color: transparent;
}
.study-group button:disabled strong { text-decoration: line-through; font-weight: 510; }
.study-group button[data-state="busy"] { border-color: var(--home-line); border-style: dashed; }
.study-group button[aria-pressed="true"]::after {
  position: absolute;
  right: .46rem;
  top: .44rem;
  content: '';
  width: .25rem;
  height: .48rem;
  border: solid currentColor;
  border-width: 0 1.6px 1.6px 0;
  transform: rotate(45deg);
}
.study-group [aria-pressed="true"], .study-lookup {
  color: white;
  border-color: transparent;
  background-color: var(--action);
  box-shadow: inset 0 1px 1px #ffffff44, 0 2px 5px #07514614;
}
.study-choice {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: .42rem;
  margin-top: .85rem;
}
.study-choice > span { font-weight: 720; font-size: 1.12rem; }
.study-lookup { border-radius: 3rem; font-weight: 660; padding-inline: 1.05rem; font-size: .875rem; }
.study-lookup i { margin-left: .25rem; font-size: .675rem; }
.study-message { padding-block: .75rem; }
.study-message button { display: block; color: var(--agenda-green); font-weight: 600; }
.study-choice button, .study-message button { min-height: 44px; }
.study-periods button:focus-visible { outline: 2px solid var(--node); outline-offset: 2px; }
@media (max-width: 370px) {
  .study-group { gap: .25rem; }
  .study-group small { font-size: .675rem; }
  .study-group button { border-radius: .85rem; }
}
</style>
