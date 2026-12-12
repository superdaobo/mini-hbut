<script setup lang="ts">
import { computed, useId } from 'vue'
import { useLocale } from '../../utils/app_i18n'

const checked = defineModel<boolean>({ required: true })
const emit = defineEmits<{ showLegal: [document: 'disclaimer' | 'privacy'] }>()
const { t } = useLocale()
const id = useId()

// Keep the word order and spaces of each locale. Only the two known document
// names become buttons. Translations are always rendered as text.
const parts = computed(() => t('login.agreement.text')
  .split(/(\{disclaimer\}|\{privacy\})/)
  .filter(Boolean)
  .map(text => {
    if (text === '{disclaimer}') return { document: 'disclaimer' as const, text: t('login.agreement.disclaimer') }
    if (text === '{privacy}') return { document: 'privacy' as const, text: t('login.agreement.privacy') }
    return { document: null, text }
  }))
</script>

<template>
  <div class="login-agreement">
    <input :id="id" v-model="checked" type="checkbox" :aria-labelledby="id + '-text'" />
    <div :id="id + '-text'" class="agreement-text">
      <template v-for="(part, index) in parts" :key="index">
        <button v-if="part.document" type="button" @click="emit('showLegal', part.document)">{{ part.text }}</button>
        <label v-else :for="id">{{ part.text }}</label>
      </template>
    </div>
  </div>
</template>

<style scoped>
.login-agreement {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 0.25rem 0 0.75rem;
  color: var(--ui-text-secondary, #40516b);
  font-size: 0.8rem;
  line-height: 1.65;
  text-align: left;
}

input {
  flex: none;
  width: 16px;
  height: 16px;
  margin: 0.17rem 0 0;
  accent-color: var(--ui-primary, #2563eb);
}

.agreement-text {
  min-width: 0;
  overflow-wrap: anywhere;
}

input, label, button {
  cursor: pointer;
}

button {
  display: inline;
  padding: 0;
  border: none;
  background: none;
  color: var(--ui-primary, #174eb6);
  font: inherit;
  font-weight: 600;
}

:is(html.dark, html[data-theme='graphite_night']) button {
  color: #a5d4ff;
}

button:hover,
button:focus-visible {
  text-decoration: underline;
}
</style>
