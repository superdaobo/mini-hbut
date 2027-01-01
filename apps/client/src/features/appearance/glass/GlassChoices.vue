<script setup lang="ts" generic="T extends string">
import { computed, useTemplateRef } from 'vue'
import { useGlassLens } from './useGlassKit'

const props = defineProps<{
  label: string
  choices: readonly { value: T, label: string, disabled?: boolean }[]
  buttonClass?: string
}>()
const selected = defineModel<T>({ required: true })
const track = useTemplateRef<HTMLElement>('track')
const lens = useGlassLens(track, selected)
const enabled = computed(() => props.choices.filter(choice => !choice.disabled))
const focusable = computed(() => enabled.value.find(choice => choice.value === selected.value) ?? enabled.value[0])

function move(event: KeyboardEvent) {
  if (event.altKey || event.ctrlKey || event.metaKey || event.isComposing) return
  const items = enabled.value
  const index = items.indexOf(focusable.value)
  if (index < 0) return
  let next: number
  switch (event.key) {
    case 'Home': next = 0; break
    case 'End': next = items.length - 1; break
    case 'ArrowRight':
    case 'ArrowDown': next = (index + 1) % items.length; break
    case 'ArrowLeft':
    case 'ArrowUp': next = (index + items.length - 1) % items.length; break
    default: return
  }
  event.preventDefault()
  selected.value = items[next].value
  track.value?.querySelectorAll<HTMLButtonElement>('button:enabled')[next]?.focus()
}
</script>

<template>
  <div ref="track" role="radiogroup" :aria-label="label" class="glass-choices"
       :data-glass-host="lens ? '' : undefined" @keydown="move">
    <button v-for="item in choices" :key="item.value" type="button" role="radio" data-lg-touch="segment"
            :class="[buttonClass, { active: selected === item.value }]"
            :aria-label="$slots.extra ? undefined : item.label"
            :aria-checked="selected === item.value" :disabled="item.disabled"
            :tabindex="focusable?.value === item.value ? 0 : -1" @click="selected = item.value">
      <span v-if="lens && selected === item.value" data-glass-highlight aria-hidden="true"></span>
      <slot name="icon" :value="item.value" />
      <span v-if="!$slots.extra" class="choice-ink" :data-label="item.label">{{ item.label }}</span>
      <template v-else>{{ item.label }}<slot name="extra" :value="item.value" /></template>
    </button>
  </div>
</template>

<style scoped>
.glass-choices {
  position: relative;
  isolation: isolate;
}
html[data-ui-appearance='liquid-glass'] .glass-choices > button {
  position: relative;
  touch-action: pan-y pinch-zoom;
  user-select: none;
  -webkit-user-select: none;
}
.glass-choices:not([data-glass-host])[data-glass-traveling]::before,
.glass-choices:not([data-glass-host])[data-glass-traveling]::after {
  content: '';
  position: absolute;
  pointer-events: none;
  top: var(--slide-y);
  left: 0;
  width: var(--slide-w);
  height: var(--slide-h);
  transform: translateX(var(--slide-x)) scale(
    calc(1 + .12 * var(--slide-lift) + var(--slide-stretch)),
    calc(1 + .35 * var(--slide-lift) - .58 * var(--slide-stretch)));
  border-radius: 999px;
}
/* The resting face fades as the lens lifts. Keep refraction below the ink,
   as in the WebGL path, so a moving edge cannot split a label in two. */
.glass-choices:not([data-glass-host])[data-glass-traveling]::before {
  z-index: -1;
  opacity: calc(1 - var(--slide-lift));
  background: var(--choice-light, var(--lg-selection));
  box-shadow: var(--lg-control-shadow);
}
.glass-choices:not([data-glass-host])[data-glass-traveling]::after {
  z-index: -1;
  opacity: var(--slide-lift);
  -webkit-backdrop-filter: saturate(1.15);
  backdrop-filter: var(--lg-refract-short, saturate(1)) saturate(1.15);
  background: linear-gradient(161deg, #13346714, transparent 60%, #ffffff1c);
  box-shadow:
    inset 0 0 0 1px #ffffff85,
    inset 1px 1px 2px #ffffffcf,
    inset -1px -1.5px 1.5px #ffffffb0,
    inset 2px 4px 9px #162a4e26,
    0 0 0 1px #2b395718,
    0 11px 14px -5px #1024463d;
}
/* Keep compact labels in their original layout, above the kit's moving
   canvas. Its DOM sampler ignores hidden ink, so it cannot draw a second,
   magnified copy of the same characters at the edge of the lens. */
.glass-choices[data-glass-host] .choice-ink {
  position: relative;
  display: inline-block;
  visibility: hidden;
}
.glass-choices[data-glass-host] .choice-ink::after {
  content: attr(data-label);
  position: absolute;
  inset: 0;
  z-index: 31;
  visibility: visible;
  pointer-events: none;
}
/* A touch drag can start while the last keyboard choice still owns focus.
   Show one moving indicator, then restore the keyboard ring on release. */
.glass-choices[data-glass-traveling] > button:is(:active, :focus-visible) {
  outline: none;
}
.glass-choices [data-glass-highlight] {
  position: absolute;
  inset: 0;
  z-index: -1;
  border-radius: inherit;
  background: var(--choice-light, #fff);
  box-shadow: inset 0 1px 0 var(--lg-rim), 0 1px 4px rgb(21 42 76 / 15%);
  pointer-events: none;
}
.glass-choices[data-glass-moving] [data-glass-highlight] {
  opacity: 0;
}

.glass-segments {
  display: grid;
  grid-auto-flow: column;
  grid-auto-columns: minmax(0, 1fr);
  padding: 3px;
  border-radius: 25px;
  background: var(--sheet-fill);
  box-shadow: inset 0 1px 2px var(--sheet-line), 0 1px 1px var(--lg-rim);
}

.glass-segments > button {
  min-height: 44px;
  padding: 5px 4px;
  font-size: .8125rem;
  font-weight: 550;
  overflow-wrap: anywhere;
  cursor: pointer;
  border: 0;
  border-radius: 22px;
  background: none;
  color: inherit;
}

.glass-segments:not([data-glass-traveling]) > [aria-checked=true] {
  color: var(--lg-dock-active);
  font-weight: 700;
}

.glass-segments:not([data-glass-host], [data-glass-traveling]) > [aria-checked=true] {
  background: var(--choice-light);
  box-shadow: var(--lg-control-shadow);
}
</style>
