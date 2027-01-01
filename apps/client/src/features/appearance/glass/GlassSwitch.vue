<script setup lang="ts">
import { onDeactivated, ref, useTemplateRef, watch } from 'vue'
import { useSwitchGesture } from './useSwitchGesture'

const props = defineProps<{ label: string; checked: boolean; disabled?: boolean }>()
const emit = defineEmits<{ change: [checked: boolean] }>()
const input = useTemplateRef<HTMLInputElement>('input')
const { position, cancel, events } = useSwitchGesture(input, props, checked => emit('change', checked))
const gliding = ref(false)
// A tap may begin and end between paints. Keep the same lifted lens for
// the crossing, then let it settle independently of the control's value.
watch(() => props.checked, (_, __, onCleanup) => {
  gliding.value = true
  const timer = setTimeout(() => { gliding.value = false }, 145)
  onCleanup(() => clearTimeout(timer))
})
onDeactivated(() => { cancel(); gliding.value = false })
</script>

<template>
  <span class="glass-switch" :class="{ pressing: position !== null }" @pointerdown.stop @click.stop>
    <input
      ref="input" type="checkbox" role="switch"
      :aria-label="label" :checked="checked" :disabled="disabled"
      :data-handles-escape="position === null ? undefined : ''"
      v-on="events"
    >
    <span class="rail" aria-hidden="true" :style="{ '--progress': position ?? Number(checked) }">
      <span class="lens" :class="{ gliding }"></span>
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
  background: linear-gradient(#37618c14, #f0fbff12), #78879e66;
  box-shadow: inset 0 1px 3px #15274736, inset 0 -1px 1px #e2f4ff44, 0 1px 1px var(--lg-light, #fff8);
}

.rail::before, .lens {
  position: absolute;
  border-radius: inherit;
  transition: opacity .22s ease, transform .34s cubic-bezier(.2, 1.4, .42, 1);
}

.rail::before {
  content: '';
  inset: 0;
  background: linear-gradient(150deg, #48dca3b8, #00a971ed 75%, #74ecbdcf);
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
  transition: transform .36s cubic-bezier(.2, 1.5, .4, 1), opacity .2s ease;
}

/* A press lifts the lens out of the track. Crossfade the milky rest state
   and the moving transparent rim without switching filters mid-gesture. */
.lens::after {
  content: '';
  position: absolute;
  inset: 0;
  border-radius: inherit;
  background: radial-gradient(ellipse at 55% 110%, #fffe, transparent 48%),
              linear-gradient(145deg, #fff, #fff5 24%, #fff1 64%, #fffb);
  box-shadow: inset 0 1px 1px #fff, inset 0 -1px 1px #fff9, inset 0 0 4px #fff, 0 3px 8px #00204038;
  -webkit-backdrop-filter: saturate(165%) blur(1.5px);
  backdrop-filter: var(--lg-refract-round, saturate(1)) saturate(165%) blur(1px);
  opacity: 0;
  transition: transform .36s cubic-bezier(.2, 1.5, .4, 1), opacity .22s ease;
}

.pressing .rail::before, .pressing .lens { transition: none; }
.pressing .lens::before, .pressing .lens::after {
  transform: scale(1.48, 1.22);
  transition-duration: .15s, .1s;
}
.pressing .lens::before { opacity: .14; }
.pressing .lens::after { opacity: 1; }

@media (prefers-reduced-motion: no-preference) {
  .glass-switch:not(.pressing) .lens { transition-duration: .22s, .42s; }
  .lens.gliding::before, .lens.gliding::after {
    transform: scale(1.45, 1.18);
    transition-duration: .11s, .075s;
  }
  .lens.gliding::before { opacity: .14; }
  .lens.gliding::after { opacity: 1; }
}

html[data-ui-liquid='off'] .lens::after,
html[data-ui-liquid-perf='balanced'] .lens::after {
  -webkit-backdrop-filter: none;
  backdrop-filter: none;
}

@media (prefers-reduced-motion: reduce) {
  .lens, .lens::before, .lens::after, .rail::before { transition: none; }
  .pressing .lens::before, .pressing .lens::after { transform: none; }
}

@media (prefers-reduced-transparency: reduce), (forced-colors: active) {
  .rail { background: #78879e; }
  .lens::before, .pressing .lens::before, .lens.gliding::before { background: white; opacity: 1; }
  .lens::after { display: none; }
}

@media (forced-colors: active) {
  .rail, .lens { outline: 1px solid CanvasText; }
  .rail::before { background: Highlight; }
}
</style>
