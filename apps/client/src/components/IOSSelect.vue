<script setup>
import { computed, nextTick, onBeforeUnmount, onDeactivated, ref, useId, watch } from 'vue'
import { useModalOverlay } from '../composables/useModalOverlay'
import { useI18n } from '../utils/app_i18n'
import { useGlassSurface } from '../features/appearance/glass/useGlassKit'
import { useSheetMotion } from '../features/appearance/glass/sheetMotion'
import { placePicker } from '../features/appearance/glass/sheetFrames'
import GlassSheetFace from '../features/appearance/glass/GlassSheetFace.vue'

defineOptions({ inheritAttrs: false })
const vGlass = useGlassSurface()

const props = defineProps({
  glass: Boolean,
  valueGrid: Boolean,
  valueOnly: Boolean,
  modelValue: {
    type: [String, Number, Boolean],
    default: ''
  },
  modelModifiers: {
    type: Object,
    default: () => ({})
  },
  placeholder: {
    type: String,
    default: ''
  },
  title: {
    type: String,
    default: ''
  },
  disabled: {
    type: Boolean,
    default: false
  }
})

const emit = defineEmits(['update:modelValue', 'change'])

const nativeSelectRef = ref(null)
const trigger = ref(null)
const pickerMotion = props.glass ? useSheetMotion(() => trigger.value) : null
const grid = computed(() => props.valueGrid && !!pickerMotion?.value.onEnter)
const sheet = ref(null)
const dialogId = useId()
const { t } = useI18n()
const open = ref(false)
const optionList = ref([])
let optionObserver = null

const asComparableValue = (value) => {
  if (value === null || value === undefined) return ''
  return String(value)
}

const parseOutgoingValue = (value) => {
  if (props.modelModifiers?.number) {
    const n = Number(value)
    if (Number.isFinite(n)) return n
  }
  return value
}

const isSameOptionList = (a, b) => {
  if (!Array.isArray(a) || !Array.isArray(b)) return false
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i += 1) {
    const x = a[i]
    const y = b[i]
    if (!x || !y) return false
    if (x.value !== y.value) return false
    if (x.label !== y.label || x.description !== y.description) return false
    if (x.disabled !== y.disabled) return false
  }
  return true
}

const refreshOptionsFromNative = () => {
  const el = nativeSelectRef.value
  if (!el) {
    if (optionList.value.length) optionList.value = []
    return
  }
  const nextList = Array.from(el.options || []).map((option, idx) => ({
    key: `${idx}:${option.value}:${option.textContent || ''}`,
    value: option.value,
    label: String(option.textContent || '').trim(),
    description: option.dataset.description || '',
    disabled: !!option.disabled
  }))
  if (!isSameOptionList(optionList.value, nextList)) {
    optionList.value = nextList
  }
}

const selectedOption = computed(() => {
  const target = asComparableValue(props.modelValue)
  return optionList.value.find((option) => asComparableValue(option.value) === target) || null
})

const selectedLabel = computed(() => selectedOption.value?.label || props.placeholder || t('select.placeholder'))
const dialogTitle = computed(() => props.title || t('select.title'))
const visibleOptions = computed(() => {
  const options = optionList.value
  // 标题已经是占位提示，不让它挤占网格第一格。保留其他禁用选项。
  const first = options[0]
  if (pickerMotion?.value.onEnter && first?.disabled &&
      (first.value === '' || first.label === dialogTitle.value)) return options.slice(1)
  return options
})

const moveInChoices = (event) => {
  if (!props.valueOnly && !pickerMotion?.value.onEnter) return
  if (event.isComposing || event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return
  if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(event.key)) return
  const list = event.currentTarget
  const buttons = Array.from(list.querySelectorAll('button'))
  const index = buttons.indexOf(event.target)
  if (index < 0) return
  const columns = grid.value ? getComputedStyle(list).gridTemplateColumns.split(' ').length : 1
  const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -columns, ArrowDown: columns, Home: 1, End: -1 }[event.key]
  event.preventDefault()
  let next = event.key === 'Home' ? 0 : event.key === 'End' ? buttons.length - 1 : index + step
  while (buttons[next]?.disabled) next += step
  buttons[next]?.focus()
}

const syncNativeSelectValue = () => {
  const el = nativeSelectRef.value
  if (!el) return
  const target = asComparableValue(props.modelValue)
  if (el.value !== target) {
    el.value = target
  }
}

const emitChangeEvent = (value) => {
  emit('change', { target: { value }, detail: { value } })
}

const closePicker = () => {
  open.value = false
}

const openPicker = async () => {
  if (props.disabled) return
  await nextTick()
  if (!trigger.value?.isConnected || props.disabled) return
  refreshOptionsFromNative()
  if (!optionList.value.length) return
  open.value = true
}

const selectOption = (option) => {
  if (!option || option.disabled || props.disabled || !open.value) return
  const value = parseOutgoingValue(option.value)
  emit('update:modelValue', value)
  emitChangeEvent(value)
  closePicker()
}

// 列表可滚动时，限制 Tab 在当前弹层内，保留原生按钮的 Enter / 空格行为。
const cycleFocus = (event) => {
  const buttons = sheet.value?.querySelectorAll('button:not(:disabled)')
  if (!buttons?.length) return
  const first = buttons[0]
  const last = buttons[buttons.length - 1]
  if (event.target === (event.shiftKey ? first : last)) {
    event.preventDefault()
    const target = event.shiftKey ? last : first
    target.focus()
  }
}

const disconnectOptionObserver = () => {
  if (optionObserver) {
    optionObserver.disconnect()
    optionObserver = null
  }
}

const connectOptionObserver = () => {
  disconnectOptionObserver()
  const el = nativeSelectRef.value
  if (!el || typeof MutationObserver === 'undefined') return
  optionObserver = new MutationObserver(() => {
    refreshOptionsFromNative()
    syncNativeSelectValue()
  })
  optionObserver.observe(el, {
    childList: true,
    subtree: true,
    characterData: true,
    attributes: true
  })
}

watch(() => props.modelValue, syncNativeSelectValue, { flush: 'post' })

useModalOverlay(open)
watch(() => props.disabled, disabled => { if (disabled) closePicker() })
watch(open, (visible, _, onCleanup) => {
  if (!visible) {
    if (trigger.value?.isConnected) trigger.value.focus({ preventScroll: true })
    return
  }
  // Glass places its panel before the first motion frame. Keep the same anchor in classic mode.
  if (props.valueOnly && !pickerMotion?.value.onEnter) {
    const panel = sheet.value
    const button = trigger.value
    const overlay = panel?.parentElement
    if (button && overlay) {
      const position = () => placePicker(overlay, panel, button)
      position()
      window.addEventListener('resize', position)
      onCleanup(() => window.removeEventListener('resize', position))
    }
  }
  const active = sheet.value?.querySelector('.is-active:not(:disabled)') || sheet.value?.querySelector('button:not(:disabled)')
  active?.focus()
}, { flush: 'post' })
onDeactivated(closePicker)

watch(nativeSelectRef, () => {
  refreshOptionsFromNative()
  syncNativeSelectValue()
  connectOptionObserver()
}, { flush: 'post' })

onBeforeUnmount(() => {
  closePicker()
  disconnectOptionObserver()
})
</script>

<template>
  <div class="ios26-select" :class="{ 'is-disabled': disabled, 'value-only': valueOnly }">
    <!-- 保留隐藏原生 select 仅用于承载 option 列表和动态内容，不参与交互。 -->
    <select
      ref="nativeSelectRef"
      class="ios26-select-native"
      :value="asComparableValue(modelValue)"
      :disabled="disabled"
      tabindex="-1"
      aria-hidden="true"
    >
      <slot />
    </select>

    <button
      v-glass="glass && (valueOnly ? 'stretch' : true)"
      type="button"
      class="ios26-select-trigger"
      data-lg-touch
      ref="trigger"
      aria-haspopup="dialog"
      :aria-label="title ? title + ' ' + selectedLabel : selectedLabel"
      :aria-expanded="open"
      :aria-controls="open ? dialogId : undefined"
      :disabled="disabled"
      @click="openPicker"
    >
      <span
        class="ios26-select-text"
        :class="{ placeholder: !selectedOption }"
      >
        {{ selectedLabel }}
      </span>
      <span v-if="!valueOnly" class="ios26-select-arrow" aria-hidden="true">
        <svg viewBox="0 0 20 20" fill="none">
          <path d="M5 7.5L10 12.5L15 7.5" />
        </svg>
      </span>
    </button>
  </div>

  <teleport to="body">
    <transition name="ios26-select-fade" v-bind="pickerMotion || {}">
      <div
        v-if="open"
        class="ios26-select-overlay"
        :data-value-menu="valueOnly ? '' : undefined"
        :data-sheet-entry="pickerMotion?.onEnter ? 'choices' : undefined"
        data-glass-skip
        @click.self="closePicker"
      >
        <div v-if="pickerMotion?.onEnter" class="glass-sheet-shade" aria-hidden="true"></div>
        <div v-if="pickerMotion?.onEnter" class="ios26-select-neck" aria-hidden="true"></div>
        <div :id="dialogId" ref="sheet" class="ios26-select-sheet" role="dialog" aria-modal="true" :aria-label="dialogTitle" @keydown.tab="cycleFocus">
          <GlassSheetFace v-if="pickerMotion?.onEnter" moving :no-grip="valueOnly" />
          <div v-else-if="!valueOnly" class="ios26-select-handle" />
          <div v-if="!valueOnly" class="ios26-select-title">{{ dialogTitle }}</div>
          <div class="ios26-select-list" data-glass-list :class="{ 'value-grid': grid }" @keydown="moveInChoices">
            <button
              v-for="(option, index) in visibleOptions"
              :key="option.key"
              type="button"
              class="ios26-select-item"
              data-glass-item
              :data-disabled="option.disabled ? '' : undefined"
              :style="valueOnly ? { '--glass-i': index } : undefined"
              :value="option.value"
              :aria-label="grid ? option.label : undefined"
              :class="{
                'is-active': asComparableValue(option.value) === asComparableValue(modelValue),
                'is-disabled': option.disabled
              }"
              :disabled="option.disabled"
              :aria-pressed="asComparableValue(option.value) === asComparableValue(modelValue)"
              @click="selectOption(option)"
            >
              <span class="ios26-select-item-label">
                {{ grid ? option.value : option.label || t('select.unnamed') }}
                <small v-if="option.description && !grid">{{ option.description }}</small>
              </span>
              <span v-if="!grid" class="ios26-select-item-check" aria-hidden="true">✓</span>
            </button>
          </div>
          <button v-if="!valueOnly" type="button" data-sheet-dismiss class="ios26-select-cancel" @click="closePicker">{{ t('common.cancel') }}</button>
        </div>
      </div>
    </transition>
  </teleport>
</template>

<style scoped>
.ios26-select,
.ios26-select-overlay {
  position: relative;
  --ios-select-accent: var(--ui-primary, #2563eb);
  --ios-select-accent-2: var(--ui-secondary, #06b6d4);
  --ios-select-text: var(--ui-text, #0f172a);
  --ios-select-muted: var(--ui-muted, #475569);
  --ios-select-border: color-mix(in oklab, var(--ios-select-accent) 22%, rgba(148, 163, 184, 0.42));
  --ios-select-trigger-bg: #ffffff;
  --ios-select-panel: #ffffff;
  --ios-select-item: #f8fafc;
  --ios-select-active: var(--ios-select-accent);
  --ios-select-active-text: #ffffff;
  --ios-select-safe-bottom: var(--app-safe-bottom, env(safe-area-inset-bottom, 0px));
  --ios-select-shadow: 0 9px 21px rgba(15, 23, 42, 0.08);
}

.ios26-select {
  position: relative;
  width: 100%;
  min-width: 0;
}

.ios26-select-native {
  position: absolute;
  width: 1px;
  height: 1px;
  opacity: 0;
  pointer-events: none;
  user-select: none;
}

.ios26-select-trigger {
  width: 100%;
  min-height: 42px;
  padding: 0 14px;
  border-radius: 14px;
  border: 1px solid var(--ios-select-border);
  background: var(--ios-select-trigger-bg);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.86),
    0 4px 9px rgba(15, 23, 42, 0.04);
  display: inline-flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  cursor: pointer;
  transition:
    transform 0.18s ease,
    box-shadow 0.18s ease,
    border-color 0.18s ease,
    background 0.22s ease;
}

.ios26-select-trigger:active {
  transform: translateY(1px) scale(0.997);
  box-shadow:
    inset 0 1px 0 rgba(255, 255, 255, 0.72),
    0 2px 6px rgba(15, 23, 42, 0.04);
}

.ios26-select-text {
  flex: 1;
  min-width: 0;
  text-align: left;
  font-size: 15px;
  font-weight: 700;
  color: var(--ios-select-text);
  white-space: nowrap;
  overflow: hidden;
  text-overflow: ellipsis;
  letter-spacing: 0;
}

.value-only .ios26-select-trigger {
  min-width: 88px;
  min-height: 44px;
  padding: 5px 16px;
  border-radius: 24px;
  --ios-select-text: var(--lg-control-ink, var(--ui-primary));
  --ios-select-trigger-bg: var(--lg-control, var(--ui-surface));
  --ios-select-border: var(--lg-control-edge, var(--ui-surface-border));
}
.value-only .ios26-select-text {
  text-align: center;
  font-size: 14px;
  white-space: normal;
  overflow-wrap: anywhere;
}
.ios26-select-item-label small {
  display: block;
  margin-top: 2px;
  font-size: 12px;
  font-weight: 450;
  line-height: 1.45;
}
.ios26-select-text.placeholder {
  color: color-mix(in oklab, var(--ios-select-muted) 82%, #ffffff 18%);
}

.ios26-select-arrow {
  width: 18px;
  height: 18px;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  color: color-mix(in oklab, var(--ios-select-accent) 72%, var(--ios-select-text) 28%);
  flex-shrink: 0;
}

.ios26-select-arrow svg {
  width: 12px;
  height: 12px;
}

.ios26-select-arrow path {
  stroke: currentColor;
  stroke-width: 2;
  stroke-linecap: round;
  stroke-linejoin: round;
}

.ios26-select.is-disabled .ios26-select-trigger,
.ios26-select-trigger:disabled {
  cursor: not-allowed;
  opacity: 0.55;
  box-shadow: none;
}

.ios26-select-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  background: rgba(15, 23, 42, 0.32);
  display: flex;
  align-items: flex-end;
  justify-content: center;
  padding: max(12px, var(--app-safe-top, 0px)) 12px calc(12px + var(--ios-select-safe-bottom));
  box-sizing: border-box;
  backdrop-filter: blur(14px) saturate(1.12);
  -webkit-backdrop-filter: blur(14px) saturate(1.12);
}

.ios26-select-sheet {
  width: min(540px, 100%);
  max-height: min(78vh, 560px);
  margin: 0 auto;
  border-radius: 24px;
  border: 1px solid color-mix(in oklab, var(--ios-select-accent) 18%, rgba(148, 163, 184, 0.36));
  background: var(--ios-select-panel);
  box-shadow:
    var(--ios-select-shadow),
    inset 0 1px 0 rgba(255, 255, 255, 0.9);
  overflow: hidden;
  display: flex;
  flex-direction: column;
  transform: translateY(0);
}

.ios26-select-handle {
  display: block;
  width: 38px;
  height: 4px;
  border-radius: 999px;
  margin: 10px auto 4px;
  background: color-mix(in oklab, var(--ios-select-muted) 30%, #ffffff 70%);
}

.ios26-select-title {
  text-align: center;
  font-size: 13px;
  font-weight: 700;
  letter-spacing: 0;
  color: color-mix(in oklab, var(--ios-select-muted) 86%, #ffffff 14%);
  padding: 6px 18px 10px;
  flex-shrink: 0;
}

.ios26-select-list {
  flex: 1;
  overflow-y: auto;
  overscroll-behavior: contain;
  padding: 2px 10px 10px;
  background: var(--ios-select-panel);
}

.ios26-select-item {
  width: 100%;
  border: 1px solid color-mix(in oklab, var(--ios-select-accent) 12%, rgba(148, 163, 184, 0.22));
  background: var(--ios-select-item);
  min-height: 48px;
  padding: 0 14px 0 16px;
  border-radius: 14px;
  margin-bottom: 8px;
  display: flex;
  align-items: center;
  justify-content: space-between;
  color: var(--ios-select-text);
  cursor: pointer;
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.74);
  transition:
    background-color 0.15s ease,
    border-color 0.15s ease,
    transform 0.15s ease;
}

.ios26-select-item:not(.is-disabled):active {
  transform: scale(0.995);
  background: #f1f5f9;
}

.ios26-select-item.is-active {
  border-color: color-mix(in oklab, var(--ios-select-accent) 42%, rgba(148, 163, 184, 0.28));
  background: var(--ios-select-active);
  box-shadow: 0 5px 10px color-mix(in oklab, var(--ios-select-accent) 10%, transparent);
}

.ios26-select-item.is-disabled {
  opacity: 0.45;
  cursor: not-allowed;
}

.ios26-select-item-label {
  text-align: left;
  font-size: 14px;
  font-weight: 700;
  line-height: 1.4;
  color: var(--ios-select-text);
}

.ios26-select-item-check {
  opacity: 0;
  font-size: 16px;
  font-weight: 700;
  color: var(--ios-select-active-text);
  margin-left: 10px;
}

.ios26-select-item.is-active .ios26-select-item-check {
  opacity: 1;
}

.ios26-select-item.is-active .ios26-select-item-label {
  color: var(--ios-select-active-text);
}

.ios26-select-cancel {
  width: 100%;
  border: none;
  border-top: 1px solid color-mix(in oklab, var(--ios-select-accent) 18%, rgba(148, 163, 184, 0.28));
  min-height: 52px;
  background: var(--ios-select-panel);
  color: var(--ios-select-accent);
  font-size: 15px;
  font-weight: 800;
  cursor: pointer;
  flex-shrink: 0;
  transition: background-color 0.15s ease, transform 0.15s ease;
}

.ios26-select-cancel:active {
  background-color: color-mix(in oklab, #ffffff 78%, var(--ios-select-accent) 22%);
  transform: scale(0.996);
}

.ios26-select-fade-enter-active,
.ios26-select-fade-leave-active {
  transition: opacity 0.18s ease;
}

.ios26-select-fade-enter-from,
.ios26-select-fade-leave-to {
  opacity: 0;
}

@media (prefers-color-scheme: dark) {
  :global(.ios26-select),
  :global(.ios26-select-overlay) {
    --ios-select-accent: #60a5fa;
    --ios-select-accent-2: #22d3ee;
    --ios-select-text: #e2e8f0;
    --ios-select-muted: #94a3b8;
    --ios-select-border: color-mix(in oklab, var(--ios-select-accent) 28%, rgba(148, 163, 184, 0.34));
    --ios-select-trigger-bg: #111827;
    --ios-select-panel: #0f172a;
    --ios-select-item: #1e293b;
    --ios-select-active: #2563eb;
    --ios-select-shadow: 0 13px 29px rgba(2, 6, 23, 0.29);
  }
}

@media (min-width: 769px) {
  .ios26-select-overlay {
    align-items: center;
    padding: max(20px, var(--app-safe-top, 0px)) 20px max(20px, var(--ios-select-safe-bottom));
  }

  .ios26-select-sheet {
    border-radius: 20px;
    width: min(460px, 90%);
    max-height: min(72vh, 560px);
  }

  .ios26-select-handle {
    display: none;
  }
}

@media (max-width: 768px) {
  .ios26-select-trigger {
    min-height: 42px;
    border-radius: 13px;
  }

  .ios26-select-text {
    font-size: 15px;
  }

  .ios26-select-sheet {
    width: min(100%, 520px);
    border-radius: 24px 24px 18px 18px;
    max-height: min(74vh, 580px);
  }

  .ios26-select-item-label {
    font-size: 15px;
  }

  .ios26-select-overlay {
    padding: max(10px, var(--app-safe-top, 0px)) 10px calc(12px + var(--ios-select-safe-bottom));
  }
}

@media (prefers-reduced-motion: reduce) {
  .ios26-select-trigger,
  .ios26-select-item,
  .ios26-select-cancel,
  .ios26-select-fade-enter-active,
  .ios26-select-fade-leave-active {
    transition: none !important;
  }
}

</style>
