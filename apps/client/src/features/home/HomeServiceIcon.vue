<script setup lang="ts">
import { computed } from 'vue'
import { serviceGlyph } from './serviceGlyphs'

const props = defineProps<{ service: string; legacy?: boolean }>()
const paths = computed(() => props.legacy ? undefined : serviceGlyph(props.service))
</script>

<template>
  <svg v-if="paths" class="home-service-glyph" :data-ink="paths.ink" viewBox="0 0 24 24"
       aria-hidden="true" focusable="false" fill="none">
    <path fill="currentColor" fill-opacity=".19" :d="paths.shade" />
    <path stroke="currentColor" stroke-width="1.85" stroke-linecap="round" stroke-linejoin="round" :d="paths.stroke" />
  </svg>
  <slot v-else />
</template>

<style>
.home-service-glyph {
  --glyph-color: #1264d8;
  --glyph-fill: #e8f2ff;
  --glyph-night: #93c5ff;
  --glyph-deep: #213958;
  flex: none;
  box-sizing: border-box;
  width: 100%;
  height: 100%;
  border-radius: inherit;
  padding: 20%;
  color: var(--glyph-color);
  background-color: var(--glyph-fill);
}
.home-service-glyph[data-ink="iris"] {
  --glyph-color: #6554ce;
  --glyph-fill: #f0edff;
  --glyph-night: #c0b5ff;
  --glyph-deep: #323257;
}
.home-service-glyph[data-ink="teal"] {
  --glyph-color: #008577;
  --glyph-fill: #ddf8f3;
  --glyph-night: #72e2ce;
  --glyph-deep: #133f42;
}
.home-service-glyph[data-ink="leaf"] {
  --glyph-color: #138751;
  --glyph-fill: #e1f7eb;
  --glyph-night: #76e1aa;
  --glyph-deep: #193e35;
}
.home-service-glyph[data-ink="coral"] {
  --glyph-color: #dc3d43;
  --glyph-fill: #ffebed;
  --glyph-night: #ff959b;
  --glyph-deep: #492b3b;
}
.home-service-glyph[data-ink="amber"] {
  --glyph-color: #bf7100;
  --glyph-fill: #fff3d7;
  --glyph-night: #ffce75;
  --glyph-deep: #443726;
}
html:is(.dark,[data-theme="graphite_night"]) .home-service-glyph {
  --glyph-color: var(--glyph-night);
  --glyph-fill: var(--glyph-deep);
}
html[data-ui-icon="mono"] .home-service-glyph {
  --glyph-color: #2f4660;
  --glyph-fill: #e7edf4;
}
html:is(.dark,[data-theme="graphite_night"])[data-ui-icon="mono"] .home-service-glyph {
  --glyph-color: #d3e1f1;
  --glyph-fill: #304158;
}
html:is([data-ui-icon="mono"],[data-ui-icon="line"]) .home-service-glyph path[fill] { display: none; }
.dashboard-root:is([data-home-layout="glance"],[data-home-layout="timeline"]) .home-quick-list .home-service-glyph {
  width: 1.7rem;
  height: 1.7rem;
  padding: 0;
  border-radius: 0;
  background-color: transparent;
}
</style>
