<script setup lang="ts">
import { onDeactivated, useTemplateRef } from 'vue'
import { useSwitchMotion } from './useSwitchMotion'
import { useSwitchGesture } from './useSwitchGesture'

const props = defineProps<{ label: string; checked: boolean; disabled?: boolean }>()
const emit = defineEmits<{ change: [checked: boolean] }>()
const input = useTemplateRef<HTMLInputElement>('input')
const { position, cancel, events } = useSwitchGesture(input, props, checked => emit('change', checked))
const rail = useTemplateRef<HTMLElement>('rail')
const gliding = useSwitchMotion(rail, props, position)
onDeactivated(cancel)
</script>

<template>
  <span class="glass-switch" :class="{ pressing: position !== null }" @pointerdown.stop @click.stop>
    <input
      ref="input" type="checkbox" role="switch"
      :aria-label="label" :checked="checked" :disabled="disabled"
      :data-handles-escape="position === null ? undefined : ''"
      v-on="events"
    >
    <span ref="rail" class="rail" :class="{ moving: gliding }" aria-hidden="true" :style="{ '--value': position ?? Number(checked) }">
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
  width: 60px;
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
  --at: clamp(0, var(--progress, var(--value)), 1);
  --lift: clamp(0, var(--press, 0), 1);
  --on: linear-gradient(110deg, #16be80, #00ae72);
  --off: #8798b16b;
  --edge: #132e511c;
  position: relative;
  width: 100%;
  height: 26px;
  border-radius: 99px;
  pointer-events: none;
  background: var(--off);
  box-shadow: inset 0 0 0 1px var(--edge);
}

html:is(.dark, [data-theme='graphite_night']) .rail {
  --on: linear-gradient(110deg, #32d294, #0bbd7c);
  --off: #8599b755;
  --edge: #e0eeff24;
}

.rail::before, .lens, .lens::before, .lens::after {
  position: absolute;
  border-radius: inherit;
}

/* 颜色交界跟着透镜走，静止时整条轨道同色，避免滑块内出现固定的亮斑。 */
.rail::before {
  content: '';
  inset: 0;
  background: var(--on);
  opacity: var(--at);
}

.rail.moving::before {
  --front: calc(70px - (51px - 22px * var(--at)) * var(--lift));
  --fluid: linear-gradient(90deg, #000 calc(var(--front) - 10px), transparent calc(var(--front) + 10px));
  opacity: calc(var(--at) * (1 + .72 * var(--lift)));
  -webkit-mask-image: var(--fluid);
  mask-image: var(--fluid);
}

.lens {
  inset: 2px auto auto 2px;
  width: 34px;
  height: 22px;
  transform: translateX(calc(var(--progress, var(--value)) * 22px))
    scale(calc(1 + var(--lift) * .28), calc(1 + var(--lift) * .4));
  box-shadow: 0 1px calc(2px + 4px * var(--lift)) #10264030;
}

.lens::before, .lens::after {
  content: '';
  inset: 0;
}

/* 静置时保留透色的白玻璃面。只在触摸或滑行期间采样，避免整页开关常驻滤镜。 */
.lens::before {
  background: linear-gradient(110deg, #ffffffa8, #fffffff0 62%, #ffffffd9);
  box-shadow: inset 0 1px 0 #ffffffb3, inset 0 -1px 0 #ffffff56;
  opacity: calc(1 - var(--lift));
}

.lens::after {
  opacity: var(--lift);
  background: linear-gradient(calc(107deg + 42deg * var(--at)), #ffffff75, #ffffff0d 42%, #ffffff1f 68%, #ffffff80);
  box-shadow: inset 0 1px 0 #fffe, inset 0 -1px 0 #fffb, inset 0 0 0 1px #fff4;
}

html[data-ui-liquid='on']:not([data-ui-liquid-perf='balanced']) .lens.gliding::after {
  -webkit-backdrop-filter: saturate(1.18) blur(.6px);
  backdrop-filter: var(--lg-refract-short, saturate(1)) saturate(1.18) blur(.6px);
}

@media (prefers-reduced-transparency: reduce), (prefers-contrast: more), (forced-colors: active) {
  .rail { background: #65738b; }
  .rail::before { background: #087949; }
  .lens::before { background: white; opacity: 1; }
  .lens::after { display: none; }
}

@media (forced-colors: active) {
  .rail, .lens { outline: 1px solid CanvasText; }
  .rail::before { background: Highlight; }
  .lens::before { background: Canvas; }
}
</style>
