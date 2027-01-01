<script setup lang="ts">
import { onDeactivated, useTemplateRef } from 'vue'
import { useSwitchGesture } from './useSwitchGesture'

const props = defineProps<{ label: string; checked: boolean; disabled?: boolean }>()
const emit = defineEmits<{ change: [checked: boolean] }>()
const input = useTemplateRef<HTMLInputElement>('input')
const { position, cancel, events } = useSwitchGesture(input, props, checked => emit('change', checked))
onDeactivated(cancel)
</script>

<template>
  <span class="glass-switch" :class="{ pressing: position !== null }" @pointerdown.stop @click.stop>
    <input
      ref="input" type="checkbox" role="switch"
      :aria-label="label" :checked="checked" :disabled="disabled"
      v-on="events"
    >
    <span class="rail" aria-hidden="true" :style="{ '--progress': position ?? Number(checked) }">
      <span class="lens"></span>
    </span>
  </span>
</template>

<style scoped>
.glass-switch {
  display: inline-flex;
  position: relative;
  flex: none;
  align-items: center;
  width: 52px;
  height: 44px;
  vertical-align: middle;
}

.glass-switch, input {
  touch-action: pan-y;
  -webkit-user-select: none;
  user-select: none;
  -webkit-tap-highlight-color: transparent;
  -webkit-touch-callout: none;
}

input {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  opacity: 0;
  cursor: pointer;
}

input:disabled { cursor: default; }
input:disabled + .rail { opacity: .45; }
input:focus-visible + .rail { outline: 2px solid var(--lg-dock-active, #0051c6); outline-offset: 3px; }

.rail {
  position: relative;
  width: 100%;
  height: 30px;
  border-radius: 99px;
  pointer-events: none;
  background: #78879e66;
  box-shadow: inset 0 1px 3px #15274736, 0 1px 1px var(--lg-light, #fff8);
}

.rail::before, .lens {
  position: absolute;
  border-radius: inherit;
  transition: opacity .22s ease, transform .34s cubic-bezier(.2, 1.4, .42, 1);
}

.rail::before {
  content: '';
  inset: 0;
  background: linear-gradient(150deg, #44ce96, #08ac71 75%);
  box-shadow: inset 0 1px 3px #084a5144, inset 0 -1px 1px #ffffff64;
  opacity: var(--progress);
}

.lens {
  inset: 2px auto auto 2px;
  width: 26px;
  height: 26px;
  transform: translateX(calc(var(--progress) * 22px));
}

.lens::before {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: radial-gradient(ellipse at 55% 100%, #fffffff2, transparent 51%),
              linear-gradient(142deg, #fff 8%, #ffffffc9 28%, #ffffff91 63%, #fff6 74%, #fff);
  box-shadow: 0 2px 4px #00204042, inset 0 0 0 1px #fffe, inset 0 1px 3px #fff, inset 0 -1px 3px #41637a73;
  transition: transform .3s cubic-bezier(.2, 1.45, .4, 1);
}

.pressing .rail::before, .pressing .lens { transition: none; }
.pressing .lens::before {
  transform: scale(1.35, 1.18);
  transition-duration: .15s;
  background: radial-gradient(ellipse at 50% 100%, #fffb, transparent 53%),
              linear-gradient(145deg, #fff, #fff6 29%, #fff2 65%, #fffc);
  box-shadow: inset 0 1px 1px #fff, inset 0 -1px 1px #fff9, inset 0 0 4px #fff, 0 3px 8px #00204038;
}

html[data-ui-liquid-perf='balanced'] .pressing .lens::before {
  background: #fffe;
  box-shadow: 0 1px 3px #00204045;
}

@media (prefers-reduced-motion: reduce) {
  .lens, .lens::before, .rail::before { transition: none; }
  .pressing .lens::before { transform: none; }
}

@media (prefers-reduced-transparency: reduce), (forced-colors: active) {
  .rail { background: #78879e; }
  .lens::before, .pressing .lens::before { background: white; }
}

@media (forced-colors: active) {
  .rail, .lens { outline: 1px solid CanvasText; }
  .rail::before { background: Highlight; }
}
</style>
