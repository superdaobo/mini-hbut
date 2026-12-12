<script setup lang="ts">
import { ref, watch } from 'vue'
import { useLocale } from '../../utils/app_i18n'
import { useHomeOverlay } from './useHomeOverlay'
import type { FocusAction, HomeFocus } from './homeFocus'

const props = defineProps<{ items: HomeFocus[] }>()
const emit = defineEmits<{ open: [item: HomeFocus]; silence: [item: HomeFocus, action: FocusAction] }>()
const { t } = useLocale()
const icons = { exams: 'fa-file-alt', electricity: 'fa-bolt', grades: 'fa-award' }
const selected = ref<HomeFocus>()
const editing = ref(false)
const close = () => {
  editing.value = false
  selected.value = undefined
}
const configure = (item: HomeFocus) => {
  selected.value = item
  editing.value = true
}
const choose = (action: FocusAction) => {
  if (selected.value) emit('silence', selected.value, action)
  close()
}
useHomeOverlay(editing, close)
watch(() => props.items, (items) => {
  const current = selected.value
  if (current && !items.some(item => item.key === current.key && item.kind === current.kind)) close()
})
</script>

<template>
  <div v-if="items.length" class="home-focus">
    <div v-for="item in items" :key="item.kind" class="focus-row" :data-kind="item.kind">
      <button type="button" class="focus-open" @click="$emit('open', item)">
        <i class="fas" :class="icons[item.kind]" aria-hidden="true"></i>
        <span>
          <strong>{{ item.title }}</strong>
          <small>{{ item.detail }}</small>
        </span>
      </button>
      <button type="button" class="focus-options" :aria-label="t('home.focus.options') + ' · ' + item.title"
              @click="configure(item)">
        <span aria-hidden="true">•••</span>
      </button>
    </div>
    <Teleport to="body">
      <div v-if="selected" class="focus-shade" @click.self="close">
        <section class="focus-actions bg-white text-gray-800 animate-scale-in" role="dialog" aria-modal="true"
                 :aria-label="t('home.focus.options')">
          <strong>{{ selected.title }}</strong>
          <button type="button" @click="choose('later')">{{ t('home.focus.later') }}</button>
          <button type="button" @click="choose('dismiss')">{{ t('home.focus.dismiss') }}</button>
          <button type="button" @click="choose('mute')">{{ t('home.focus.mute') }}</button>
          <button type="button" @click="close">{{ t('home.common.cancel') }}</button>
        </section>
      </div>
    </Teleport>
  </div>
</template>

<style scoped>
.home-focus {
  grid-column: 1 / -1;
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(min(100%, 20rem), 1fr));
  gap: .6rem;
}
.focus-row {
  --tone: #207773;
  --tint: #e4f6f1;
  display: flex;
  border-radius: 1rem;
  background: var(--tint);
  color: var(--tone);
}
.focus-row[data-kind='exams'] { --tone: #2356a6; --tint: #e4efff; }
.focus-row[data-kind='electricity'] { --tone: #8f4b16; --tint: #fff0d8; }
.focus-open {
  display: flex;
  flex: 1;
  min-width: 0;
  align-items: center;
  padding: .675rem .875rem;
  gap: .75rem;
  text-align: start;
}
.focus-open > span { display: grid; gap: .15rem; line-height: 1.4; overflow-wrap: anywhere; font-size: .875rem; }
.focus-open i { width: 1.5rem; text-align: center; }
.focus-open small { font-size: .78rem; }
.focus-options { min-width: 2.875rem; }
.focus-shade {
  position: fixed;
  inset: 0;
  z-index: 212;
  background: rgb(0 0 0 / .4);
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 1.5rem;
}
.focus-actions {
  display: grid;
  width: min(100%, 22rem);
  max-height: 100%;
  overflow-y: auto;
  text-align: center;
  border-radius: 1.5rem;
  padding: .5rem 1.125rem;
}
.focus-actions strong { padding-block: .875rem; overflow-wrap: anywhere; }
.focus-actions button { border-top: 1px solid rgb(128 150 182 / .18); min-height: 3rem; }
:global(html.dark .home-focus .focus-row) { --tone: #b2e8d9; --tint: #1c3739; }
:global(html.dark .home-focus .focus-row[data-kind='exams']) { --tone: #bbd9ff; --tint: #1d3457; }
:global(html.dark .home-focus .focus-row[data-kind='electricity']) { --tone: #ffdaa7; --tint: #413022; }
</style>
