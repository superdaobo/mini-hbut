<script setup lang="ts">
import { computed } from 'vue'
import { useModalOverlay } from '../composables/useModalOverlay'
import {
  OFFICIAL_EVAL_URL, evaluationProgress, surveyState, targetState, type EvaluationTarget
} from '../features/academic/teachingEvaluation'
import { useTeachingEvaluation } from '../features/academic/useTeachingEvaluation'
import { tf, useI18n } from '../utils/app_i18n'
import { TEmptyState, TModal, TPageHeader } from './templates'

const props = defineProps<{ studentId: string }>()
defineEmits<{ back: [] }>()
const { t } = useI18n()
const {
  items, selected, targets, loading, error, opening, openFailed, select, close, refresh, openOfficial
} = useTeachingEvaluation(() => props.studentId.trim())

const detailOpen = computed(() => !!selected.value)
useModalOverlay(detailOpen, close, '.te-detail')

const sections = computed(() => {
  const rows = items.value.map(item => ({
    item, state: surveyState(item), progress: evaluationProgress(item),
    kind: item.questionnaire_type === 1 ? 'survey' : item.questionnaire_type === 2 ? 'teaching' : 'other'
  }))
  const pending = rows.filter(row => row.state === 'pending')
  return [
    { label: 'pending', rows: pending },
    { label: pending.length ? 'others' : 'all', rows: rows.filter(row => row.state !== 'pending') }
  ].filter(section => section.rows.length)
})

function subjectLines({ already_object: subject }: EvaluationTarget) {
  const course = subject?.course_name?.trim()
  const teacher = subject?.teacher_name?.trim() || subject?.already_name?.trim()
  return { title: course || teacher, subtitle: course && teacher !== course ? teacher : '' }
}

const entries = computed(() => targets.value.map(row => ({
  ...subjectLines(row), state: targetState(row)
})))
</script>

<template>
  <div class="te-page">
    <TPageHeader :title="t('eval.title')" @back="$emit('back')">
      <template #actions>
        <button
          type="button" class="te-refresh" :disabled="loading" data-lg-touch="round"
          :aria-label="t('common.refresh')" @click="refresh"
        >
          <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        </button>
      </template>
    </TPageHeader>

    <div class="te-body">
      <div class="te-intro">
        <span>{{ t('eval.allTerms') }}</span>
        <button type="button" class="te-link" :disabled="opening" @click="openOfficial">
          {{ t('eval.official') }}
          <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>
        </button>
      </div>
      <p v-if="openFailed && !selected" class="te-error" role="alert">
        {{ t('eval.error.open') }} <span class="te-url">{{ OFFICIAL_EVAL_URL }}</span>
      </p>

      <TEmptyState v-if="loading && !selected" type="loading" role="status" />
      <TEmptyState v-else-if="error && !selected" type="error" :message="t('eval.error.' + error)" role="alert">
        <button v-if="error !== 'client_only'" type="button" class="te-link" @click="refresh">
          {{ t('common.retry') }}
        </button>
      </TEmptyState>
      <TEmptyState v-else-if="!items.length" :message="t('eval.empty')" role="status" />

      <section v-for="section in sections" :key="section.label" class="te-section">
        <h2>{{ t('eval.' + section.label) }} <span>{{ section.rows.length }}</span></h2>
        <button
          v-for="{ item, state, progress, kind } in section.rows" :key="item.id" type="button"
          class="te-row" aria-haspopup="dialog" @click="select(item)"
        >
          <span class="te-line">
            <span class="te-kind">{{ t('eval.' + kind) }}</span>
            <span class="te-badge" :data-state="state">{{ t('eval.status.' + state) }}</span>
          </span>
          <strong class="te-name">{{ item.title }}</strong>
          <span v-if="state === 'upcoming' && item.start_time" class="te-date">
            {{ tf('eval.starts', { time: item.start_time }) }}
          </span>
          <span v-else-if="item.end_time" class="te-date">{{ tf('eval.due', { time: item.end_time }) }}</span>
          <span v-if="progress" class="te-progress">
            <span class="te-track" aria-hidden="true">
              <span :style="{ width: (100 * progress.count / progress.total) + '%' }"></span>
            </span>
            <span>{{ tf('eval.progress', progress) }}</span>
          </span>
        </button>
      </section>
    </div>

    <TModal :visible="detailOpen" :title="selected?.title" width="480px" @close="close">
      <div class="te-detail">
        <TEmptyState v-if="loading" type="loading" role="status" />
        <p v-else-if="error" class="te-error" role="alert">{{ t('eval.error.' + error) }}</p>
        <p v-else-if="!entries.length" class="te-help">{{ t('eval.emptyTargets') }}</p>
        <ul v-else class="te-targets" tabindex="0" :aria-label="selected?.title">
          <li v-for="(entry, index) in entries" :key="index" class="te-line">
            <div class="te-subject">
              <strong>{{ entry.title || tf('eval.target', { n: index + 1 }) }}</strong>
              <span v-if="entry.subtitle">{{ entry.subtitle }}</span>
            </div>
            <span class="te-badge" :data-state="entry.state">{{ t('eval.status.' + entry.state) }}</span>
          </li>
        </ul>
        <p v-if="openFailed" class="te-error" role="alert">
          {{ t('eval.error.open') }} <span class="te-url">{{ OFFICIAL_EVAL_URL }}</span>
        </p>
        <p v-else-if="selected && surveyState(selected) === 'pending'" class="te-help">{{ t('eval.instructions') }}</p>
      </div>

      <template #footer>
        <button type="button" class="te-refresh" data-lg-touch="round" :disabled="loading" :aria-label="t('common.refresh')" @click="refresh">
          <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        </button>
        <button type="button" class="te-visit" :disabled="opening" @click="openOfficial">
          {{ t(selected && surveyState(selected) === 'pending' ? 'eval.fill' : 'eval.view') }}
          <span class="material-symbols-outlined" aria-hidden="true">open_in_new</span>
        </button>
      </template>
    </TModal>
  </div>
</template>

<style scoped>
.te-page {
  min-height: 100%;
  color: var(--ui-text);
  padding-bottom: calc(96px + var(--app-safe-bottom, 0px));
}
.te-body {
  max-width: 680px;
  margin: 0 auto;
  padding: 0 var(--ui-space-md);
}
.te-intro, .te-line, .te-progress, .te-section h2 {
  display: flex;
  justify-content: space-between;
  align-items: center;
  gap: var(--ui-space-sm);
}
.te-intro, .te-kind, .te-date, .te-help, .te-subject span, .te-progress {
  color: var(--ui-muted);
  font-size: calc(13px * var(--ui-font-scale));
}
.te-refresh, .te-link, .te-visit {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  font-weight: 600;
  color: var(--ui-text-secondary);
  color: color-mix(in srgb, var(--ui-primary) 48%, var(--ui-text));
}
.te-refresh { min-width: 44px; border-radius: 50%; }
.te-link .material-symbols-outlined, .te-visit .material-symbols-outlined { font-size: 17px; }
.te-visit {
  flex: 1;
  padding: 8px 12px;
  border-radius: var(--ui-radius-md);
  background: var(--ui-primary);
  color: white;
}
button:disabled { opacity: 0.55; }
.te-section { margin-top: var(--ui-space-sm); }
.te-section + .te-section { margin-top: var(--ui-space-lg); }
.te-section h2 {
  justify-content: flex-start;
  font-size: calc(16px * var(--ui-font-scale));
  font-weight: 700;
}
.te-section h2 span { font-size: 0.86em; color: var(--ui-muted); }
.te-row {
  display: grid;
  gap: 6px;
  width: 100%;
  margin-top: var(--ui-space-sm);
  padding: var(--ui-space-md);
  border: 1px solid var(--ui-surface-border);
  border-radius: var(--ui-radius-lg);
  background: var(--ui-surface);
  text-align: start;
  overflow-wrap: anywhere;
}
.te-row:active { background: var(--ui-primary-soft); }
.te-name { font-size: calc(16px * var(--ui-font-scale)); line-height: 1.45; }
.te-badge {
  flex-shrink: 0;
  padding: 3px 9px;
  color: var(--ui-muted);
  background: var(--ui-surface-muted);
  border-radius: 12px;
  font-size: calc(12px * var(--ui-font-scale));
  font-weight: 600;
}
.te-badge:is([data-state="pending"], [data-state="draft"], [data-state="unrated"]) {
  background: var(--ui-primary-soft);
  color: var(--ui-text-secondary);
  color: color-mix(in srgb, var(--ui-primary) 48%, var(--ui-text));
}
.te-badge:is([data-state="submitted"], [data-state="done"])::before {
  content: '';
  display: inline-block;
  width: 6px;
  height: 6px;
  margin-inline-end: 6px;
  border-radius: 50%;
  background: var(--ui-success);
  vertical-align: 0.12em;
}
.te-progress { margin-top: 4px; font-variant-numeric: tabular-nums; }
.te-track { flex: 1; height: 5px; border-radius: 8px; background: var(--ui-border-subtle); }
.te-track span { display: block; height: 100%; background: var(--ui-primary); border-radius: inherit; }
.te-targets {
  max-height: 40vh;
  max-height: 40dvh;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 0;
  margin: 0;
}
.te-targets li { padding: 10px 0; }
.te-targets li + li { border-top: 1px solid var(--ui-border-subtle); }
.te-subject { display: grid; min-width: 0; overflow-wrap: anywhere; font-size: calc(14px * var(--ui-font-scale)); }
.te-help, .te-error { margin: 12px 0 0; line-height: 1.55; }
.te-error, .te-body :deep(.t-state--error .t-state__message) {
  color: var(--ui-text-secondary);
  color: color-mix(in srgb, var(--ui-danger) 52%, var(--ui-text));
  opacity: 1;
}
.te-url { display: block; user-select: text; overflow-wrap: anywhere; color: var(--ui-text); }
</style>
