<script setup lang="ts">
import { computed, onDeactivated, watch } from 'vue'
import { parseLocalIsoDate } from '../../domain/civilDate'
import { useLocale } from '../../utils/app_i18n'
import { useAgendaScrub } from './useAgendaScrub'
import type { AgendaDay } from './agenda'

const props = defineProps<{ days: AgendaDay[]; selected: AgendaDay }>()
const emit = defineEmits<{ preview: [index?: number]; choose: [day: AgendaDay] }>()
const { t, locale } = useLocale()
const dateFormat = computed(() => new Intl.DateTimeFormat(locale.value, { month: 'short', day: 'numeric' }))
const weekday = (day: AgendaDay) => t('schedule.weekday.' + day.weekday)
const label = (day: AgendaDay) => [
  dateFormat.value.format(parseLocalIsoDate(day.date)!), weekday(day),
  t('home.agenda.count').replace('{n}', String(day.items.length))
].join(' · ')

const { preview, start, move, end, tap, navigate, cancel } = useAgendaScrub(
  () => props.days.length, index => emit('choose', props.days[index])
)
watch(preview, index => emit('preview', index), { flush: 'sync' })
watch(() => props.days[0]?.date, cancel)
onDeactivated(cancel)
</script>

<template>
  <div class="agenda-week" role="group" :aria-label="t('home.agenda.days')"
       :style="{ '--agenda-index': days.indexOf(selected), '--agenda-count': days.length }"
       :class="{ 'is-scrubbing': preview !== undefined }"
       @pointermove="move" @pointerup="end" @pointercancel="end">
    <button v-for="(day, index) in days" :key="day.date" type="button"
            :aria-label="label(day)" :aria-pressed="day === selected" :aria-current="index === 0 ? 'date' : undefined"
            :data-day="day.date" :tabindex="day === selected ? 0 : -1"
            @pointerdown="start" @lostpointercapture.self="end"
            @click="tap($event, index)" @keydown="navigate($event, index)">
      <span>{{ index ? weekday(day) : t('home.agenda.today') }}</span>
      <strong>{{ Number(day.date.slice(-2)) }}</strong>
      <span class="day-mark" :class="{ filled: day.items.length }" aria-hidden="true"></span>
    </button>
  </div>
</template>

<style scoped>
.agenda-week {
  display: grid;
  grid-template-columns: repeat(var(--agenda-count, 7), minmax(0, 1fr));
  touch-action: pan-y pinch-zoom;
  gap: .125rem;
  margin: 0 -.25rem .75rem;
}
.agenda-week, .agenda-week button, .agenda-week button * {
  -webkit-user-select: none;
  user-select: none;
}
.agenda-week.is-scrubbing button { cursor: grabbing; }
.agenda-week button {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  min-width: 0;
  padding: .425rem 0 .35rem;
  border-radius: 1.15rem;
  color: var(--agenda-muted);
  font-size: .6875rem;
  line-height: 1.25;
}
.agenda-week strong {
  margin: .125rem 0 .2rem;
  font-size: 1.0625rem;
  color: var(--ui-text, #15243a);
  font-weight: 680;
}
.agenda-week [aria-current="date"] strong { color: var(--agenda-blue); }
.agenda-week [aria-pressed="true"] {
  background: linear-gradient(150deg, #2878ef, #1754cb);
  box-shadow: inset 0 1px 1px #ffffff73, 0 3px 9px #1e68ce35;
  color: #fff;
}
.agenda-week [aria-pressed="true"] strong { color: inherit; }
.day-mark { display: block; width: .25rem; height: .25rem; border-radius: 50%; }
.day-mark.filled { background: var(--agenda-blue); }
.agenda-week [aria-pressed="true"] .filled { background: currentColor; }
.agenda-week button:focus-visible { outline: 2px solid var(--agenda-blue); outline-offset: 2px; }
@media (max-width: 355px), (min-width: 768px) and (max-width: 850px) {
  .agenda-week { margin-inline: -.45rem; gap: 0; }
}
</style>
