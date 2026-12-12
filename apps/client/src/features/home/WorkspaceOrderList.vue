<script setup lang="ts">
import { nextTick, onBeforeUnmount, ref } from 'vue'
import { useLocale } from '../../utils/app_i18n'
import { moveOrderItem, type OrderItem } from './workspaceOrder'

const props = defineProps<{ title: string; items: OrderItem[] }>()
const emit = defineEmits<{ change: [keys: string[]] }>()
const { t } = useLocale()
const list = ref<HTMLOListElement>()
const dragging = ref('')
const announcement = ref('')
let pointer = -1
let before: string[] = []

const move = (key: string, target: string) => {
  const keys = props.items.map(item => item.key)
  const moved = moveOrderItem(keys, key, target)
  if (moved === keys) return
  emit('change', moved)
  const label = props.items.find(item => item.key === key)?.title
  announcement.value = label + ' · ' + (moved.indexOf(key) + 1) + ' / ' + keys.length
}

const nudge = (item: OrderItem, index: number, delta: number) => {
  const next = props.items[index + delta]
  if (!next) return
  move(item.key, next.key)
  void nextTick(() => {
    const row = list.value?.children[index + delta]
    const direction = delta < 0 ? '.up' : '.down'
    const focus = row?.querySelector<HTMLButtonElement>(direction + ':enabled') ??
      row?.querySelector<HTMLButtonElement>('button:enabled')
    focus?.focus({ preventScroll: true })
    row?.scrollIntoView?.({ block: 'nearest' })
  })
}

const onMove = (event: PointerEvent) => {
  if (pointer !== event.pointerId || !dragging.value) return
  const row = document.elementFromPoint(event.clientX, event.clientY)?.closest<HTMLElement>('[data-order-key]')
  if (!row || row.parentElement !== list.value) return
  move(dragging.value, row.dataset.orderKey || '')
}

const stop = () => {
  dragging.value = ''
  pointer = -1
  before = []
  window.removeEventListener('pointermove', onMove)
  window.removeEventListener('pointerup', onEnd)
  window.removeEventListener('pointercancel', onEnd)
  window.removeEventListener('blur', rollback)
}
const rollback = () => {
  if (dragging.value) emit('change', before)
  stop()
}
const onEnd = (event: PointerEvent) => {
  if (pointer !== event.pointerId) return
  if (event.type === 'pointercancel') return rollback()
  stop()
}
const start = (event: PointerEvent, key: string) => {
  if (dragging.value || event.button !== 0 || !event.isPrimary || props.items.length < 2) return
  event.preventDefault()
  pointer = event.pointerId
  dragging.value = key
  before = props.items.map(item => item.key)
  window.addEventListener('pointermove', onMove)
  window.addEventListener('pointerup', onEnd)
  window.addEventListener('pointercancel', onEnd)
  window.addEventListener('blur', rollback)
}
onBeforeUnmount(stop)
</script>

<template>
  <section class="order-group">
    <h4>{{ title }}</h4>
    <ol ref="list" :aria-label="title">
      <li v-for="(item, index) in items" :key="item.key" :data-order-key="item.key"
          :class="{ moving: dragging === item.key }"
          @keydown.up.prevent="nudge(item, index, -1)" @keydown.down.prevent="nudge(item, index, 1)">
        <span v-if="items.length > 1" class="handle" aria-hidden="true"
              :title="t('workspace.drag')" @pointerdown="start($event, item.key)">
          <svg viewBox="0 0 24 24" fill="currentColor" width="22" height="22">
            <circle v-for="n in 6" :key="n" :cx="n % 2 ? 9 : 15" :cy="6 + 6 * Math.floor((n - 1) / 2)" r="1.7" />
          </svg>
        </span>
        <span class="order-title">{{ item.title }}</span>
        <template v-if="items.length > 1">
          <button type="button" class="up" :aria-label="t('workspace.up') + ' · ' + item.title"
                  :disabled="index === 0" @click="nudge(item, index, -1)">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M6 15l6-6 6 6" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
          <button type="button" class="down" :aria-label="t('workspace.down') + ' · ' + item.title"
                  :disabled="index === items.length - 1" @click="nudge(item, index, 1)">
            <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" aria-hidden="true">
              <path d="M6 9l6 6 6-6" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" />
            </svg>
          </button>
        </template>
      </li>
    </ol>
    <span class="sr-only" aria-live="polite">{{ announcement }}</span>
  </section>
</template>

<style scoped>
.order-group + .order-group { margin-top: 14px; }
h4 { margin: 0 0 6px; font-size: 14px; font-weight: 700; }
ol { list-style: none; padding: 0; margin: 0; }
li {
  display: flex;
  align-items: center;
  padding: 2px 3px;
  border-radius: 12px;
  border: 1px solid var(--ui-surface-border);
  color: var(--ui-text);
}
li + li { margin-top: 6px; }
li.moving { background: var(--ui-primary-soft); border-color: var(--ui-primary); }
.order-title { flex: 1; min-width: 0; padding: 4px; font-size: 14px; overflow-wrap: anywhere; }
.handle, button {
  flex: none;
  display: grid;
  place-items: center;
  width: 40px;
  height: 40px;
  color: var(--ui-muted);
}
.handle { cursor: grab; touch-action: none; user-select: none; }
button { border: none; border-radius: 10px; background: transparent; cursor: pointer; }
button:enabled:hover, button:focus-visible { color: var(--ui-primary); background: var(--ui-primary-soft); }
button:disabled { opacity: .28; cursor: default; }
@media (max-width: 360px) {
  .handle, button { width: 34px; }
}
</style>
