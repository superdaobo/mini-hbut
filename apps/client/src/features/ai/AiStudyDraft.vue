<script setup lang="ts">
import { ref, watch } from 'vue'
import { studyTimes, type StudyPlan } from '../../domain/studyPlan'
import { useI18n, tf } from '../../utils/app_i18n'

const props = defineProps<{ plan: StudyPlan; demo: boolean; disabled: boolean }>()
const emit = defineEmits<{ send: [question: string]; cancel: []; source: [] }>()
const { t } = useI18n()
const draft = ref('')
watch(() => props.plan, plan => {
  draft.value = tf('ai.plan.' + plan.kind, { times: studyTimes(plan, t) })
}, { immediate: true })
</script>

<template>
  <section class="study-draft" :aria-label="t('ai.plan.title')">
    <div class="draft-top">
      <label for="study-draft-text">{{ t('ai.plan.title') }}</label>
      <button type="button" class="draft-source" @click="emit('source')">
        {{ t(plan.kind === 'exams' ? 'ai.plan.checkExams' : 'ai.plan.schedule') }} ↗
      </button>
    </div>
    <textarea id="study-draft-text" v-model="draft" rows="4" maxlength="1200" aria-describedby="study-draft-note" />
    <p id="study-draft-note">{{ t(demo ? 'ai.plan.demo' : 'ai.plan.notice') }}</p>
    <div class="draft-actions">
      <button type="button" class="draft-cancel" @click="emit('cancel')">{{ t('common.cancel') }}</button>
      <button type="button" class="draft-send" :disabled="disabled || !draft.trim()" @click="emit('send', draft.trim())">
        {{ t('ai.plan.send') }}
      </button>
    </div>
  </section>
</template>

<style scoped>
.study-draft {
  display: grid;
  flex: none;
  gap: 8px;
  margin: 4px 14px calc(12px + var(--ai-safe-bottom));
  padding: 12px 16px 16px;
  color: var(--ui-text);
  background: var(--ui-modal-surface, white);
  border-radius: 22px;
  border: 1px solid var(--ui-border, #94a3b84d);
  max-height: calc(100% - 88px);
  overflow-y: auto;
  overscroll-behavior: contain;
}
.draft-top, .draft-actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}
.draft-top label { font-size: 16px; font-weight: 650; }
button { font-size: 14px; min-height: 42px; font-weight: 600; }
.draft-source { color: var(--ui-primary); }
html.dark .draft-source { color: #93c5fd; }
.draft-cancel { padding-inline: 10px; }
.draft-send {
  background: var(--ui-primary);
  color: white;
  padding-inline: 20px;
  border-radius: 22px;
}
.draft-send:disabled { opacity: 0.55; }
textarea {
  resize: vertical;
  width: 100%;
  border-radius: 14px;
  background: color-mix(in srgb, var(--ui-primary) 6%, transparent);
  border: 1px solid color-mix(in srgb, var(--ui-primary) 20%, transparent);
  padding: 10px 12px;
  color: inherit;
  font: inherit;
  font-size: 15px;
  line-height: 1.55;
}
textarea:focus-visible { outline: 2px solid var(--ui-primary); }
p { font-size: 13px; line-height: 1.5; color: var(--ui-text-secondary, inherit); }
</style>
