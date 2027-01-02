<script setup lang="ts">
import { computed, onActivated, onBeforeUnmount, onDeactivated, onMounted, ref, watch } from 'vue'
import { isNotificationChannelAllowed, type NotificationChannels } from './channels'
import { t, tf, type Locale } from '../../utils/app_i18n'
import type { NotificationSnapshot } from '../../utils/notify_center'
import { formatLocalDateKey } from '../schedule/utils/weeks'
import { buildNotificationActivity, selectNotificationSnapshot, type NotificationActivity } from './notificationActivity'

const props = defineProps<{
  embedded?: boolean
  studentId?: string
  snapshot: NotificationSnapshot | null
  channels: NotificationChannels
  dormPath: string[]
  classLeadMinutes: number
  checking: boolean
  demo: boolean
  locale: Locale
}>()
const emit = defineEmits<{ check: [] }>()

const now = ref(new Date())
const scoresVisible = ref(false)
const snapshot = computed(() => selectNotificationSnapshot(props.studentId, props.snapshot))
const cards = computed(() =>
  buildNotificationActivity(snapshot.value, now.value, props.dormPath)
    .filter((card) => isNotificationChannelAllowed(card.key))
)
const lastCheckText = computed(() => {
  if (props.demo) return t('notify.recent.preview')
  if (!snapshot.value) return t('notify.status.notChecked')
  const checked = new Date(snapshot.value.checkedAt)
  const sameDay = formatLocalDateKey(checked) === formatLocalDateKey(now.value)
  const time = [checked.getHours(), checked.getMinutes()].map((n) => String(n).padStart(2, '0')).join(':')
  return tf('notify.recent.updated', { time: sameDay ? time : [checked.toLocaleDateString(props.locale), time].join(' ') })
})

const title = (card: NotificationActivity) => {
  if (card.priority) {
    if (card.key === 'grades') return t('notify.card.gradesNew')
    if (card.key === 'school_inbox') return t('notify.card.schoolInboxNew')
    if (card.key === 'chaoxing_inbox') return t('notify.card.chaoxingInboxNew')
    if (card.key === 'electricity') return t('notify.electricity.lowTitle')
  }
  return t(props.channels[card.key].title)
}

const summary = (card: NotificationActivity) => {
  switch (card.key) {
    case 'grades':
      return tf('notify.recent.gradesSummary', {
        total: card.total, changed: t(card.priority ? 'notify.recent.changed' : 'notify.recent.unchanged')
      })
    case 'class_reminder':
      if (!card.next) return t('notify.class.noneUpcoming')
      return tf('notify.class.nextCourse', {
        when: card.next.minutes ? tf('notify.class.inMinutes', { n: card.next.minutes }) : t('notify.class.soon'),
        course: card.next.name, clock: card.next.clock, room: card.next.room || t('notify.room.tbd')
      })
    case 'exams':
      return tf('notify.recent.examsSummary', { recent: card.items.length, tomorrow: card.tomorrowCount })
    case 'electricity':
      return tf('notify.recent.powerRemaining', { quantity: quantity(card.light) })
    case 'school_inbox':
    case 'chaoxing_inbox': {
      if (card.error) return card.error
      if (card.offline) return tf('notify.recent.offline', { total: card.total })
      const source = card.key === 'school_inbox' && card.source
        ? tf('notify.recent.sourceParens', { source: t(card.source === 'chaoxing' ? 'notify.source.chaoxing' : 'notify.source.academic') })
        : ''
      return tf('notify.recent.inboxSummary', { total: card.total, triggered: card.triggered, source })
    }
  }
}
const quantity = (value: number | null) =>
  value === null ? '—' : tf('notify.unit.kwh', { n: value.toFixed(2) })

// 时间按分钟更新。页面进入缓存或切后台时停表、重新遮住分数，回到前台立即校时。
let timer: number | undefined
const pause = () => {
  if (timer !== undefined) window.clearTimeout(timer)
  timer = undefined
  scoresVisible.value = false
}
const tick = () => {
  if (timer !== undefined) window.clearTimeout(timer)
  if (document.hidden) return pause()
  now.value = new Date()
  timer = window.setTimeout(tick, 60_000 - now.value.getTime() % 60_000)
}
const start = () => {
  document.addEventListener('visibilitychange', tick)
  tick()
}
const stop = () => {
  document.removeEventListener('visibilitychange', tick)
  pause()
}
watch(() => [props.studentId, props.snapshot], () => { scoresVisible.value = false })
onMounted(start)
onActivated(start)
onDeactivated(stop)
onBeforeUnmount(stop)
</script>

<template>
  <section class="recent-section" :aria-label="t('notify.recent.title')" :aria-busy="checking" :lang="locale">
    <div class="recent-header">
      <div>
        <h1 v-if="!embedded" class="section-heading">{{ t('notify.recent.title') }}</h1>
        <p class="recent-time">{{ lastCheckText }}</p>
      </div>
      <button v-if="studentId" type="button" class="notify-refresh-btn"
        :disabled="checking" :aria-label="checking ? t('notify.action.checking') : t('notify.action.checkNow')"
        @click="emit('check')">
        <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        {{ checking ? t('notify.action.checking') : t('common.refresh') }}
      </button>
    </div>

    <div v-if="!cards.length" class="notify-empty" role="status">
      <span class="material-symbols-outlined" aria-hidden="true">inbox</span>
      <h2>{{ t('notify.recent.empty') }}</h2>
      <p>{{ !studentId ? t('notify.msg.notLoggedIn') : checking ? t('notify.action.checking') : t('notify.recent.checkHint') }}</p>
    </div>

    <article v-for="card in cards" :key="card.key" class="notify-message-card"
      :data-channel="card.key" :class="{ unread: card.priority }">
      <div class="notify-msg-icon" :class="channels[card.key].color">
        <span class="material-symbols-outlined fill" aria-hidden="true">{{ channels[card.key].icon }}</span>
      </div>
      <div class="notify-msg-body">
        <div class="notify-msg-head">
          <h2 class="notify-msg-title">
            <button type="button" class="notify-open-btn"
              :aria-label="[title(card), t('notify.recent.viewDetails')].join(' · ')"
              @click="channels[card.key].open()">
              {{ title(card) }}
            </button>
          </h2>
          <button v-if="card.key === 'grades'" type="button" class="score-visibility"
            :aria-label="t(scoresVisible ? 'notify.recent.hideScores' : 'notify.recent.showScores')"
            @click="scoresVisible = !scoresVisible">
            <span class="material-symbols-outlined" aria-hidden="true">{{ scoresVisible ? 'visibility_off' : 'visibility' }}</span>
          </button>
          <span v-else-if="card.key === 'electricity'" class="notify-msg-time">{{ card.status }}</span>
          <span v-else-if="card.key === 'exams' && card.tomorrowCount" class="notify-msg-time">{{ t('notify.exams.tomorrowBadge') }}</span>
          <span class="material-symbols-outlined notify-msg-chevron" aria-hidden="true">chevron_right</span>
        </div>
        <p class="notify-msg-text">{{ summary(card) }}</p>
        <p v-if="card.key === 'electricity' && card.dual" class="notify-msg-text">
          {{ tf('notify.recent.powerAc', { quantity: quantity(card.ac) }) }}
        </p>
        <p v-if="card.key === 'class_reminder'" class="notify-msg-time">
          {{ tf('notify.class.todaySummary', { total: card.total, triggered: card.triggered }) }}
          <template v-if="card.next && classLeadMinutes"> · {{ tf('notify.class.leadMinutes', { n: classLeadMinutes }) }}</template>
        </p>
        <ul v-if="card.key === 'grades'" class="notify-detail-list">
          <li v-for="(item, idx) in card.items" :key="idx" class="detail-row">
            <span class="detail-main">{{ item.name }}</span>
            <span class="detail-sub">{{ item.term || t('grade.term.unknown') }}</span>
            <span class="detail-score">{{ scoresVisible ? item.score || '—' : '••' }}</span>
          </li>
        </ul>
        <ul v-else-if="card.key === 'exams'" class="notify-detail-list">
          <li v-for="(item, idx) in card.items.slice(0, 3)" :key="idx">
            <span class="detail-main">{{ item.name }}
              <small v-if="item.tomorrow" class="tag-urgent">{{ t('notify.exams.tomorrow') }}</small>
            </span>
            <span class="detail-sub">{{ [item.date, item.time, item.location].filter(Boolean).join(' · ') }}</span>
          </li>
        </ul>
      </div>
    </article>
  </section>
</template>

<style src="../../styles/views/notification/activity.scoped.css" scoped></style>
