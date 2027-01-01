<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { budPitch, searchBuds } from '../appearance/glass/searchBuds'
import { useUiSettings } from '../../utils/ui_settings'
import type { SearchLayer } from '../../utils/home_search'

type Layer = { id: SearchLayer, icon: string, label: string }
const props = defineProps<{
  layers: Layer[]
  selected: SearchLayer | null
  empty: boolean
  label: string
}>()
const emit = defineEmits<{ pick: [value: SearchLayer | null], compact: [value: boolean] }>()
const host = useTemplateRef<HTMLElement>('host')
const settings = useUiSettings()
const width = ref(0)
const waiting = ref(false)
const composing = ref(false)
const apart = ref(false)
const selected = computed(() => props.layers.find(layer => layer.id === props.selected))
const slots = computed(() => {
  const room = Math.floor((width.value - 112) / budPitch)
  return room >= 2 && props.layers.length > 1 ? props.layers.slice(0, room) : []
})

// Observe the free width of the input, not the screen. Pinyin composition
// and a result click must never give a delayed droplet the input back.
watch(host, (node, _, cleanup) => {
  const row = node?.parentElement
  if (!row) return
  const focus = () => { waiting.value = row.matches(':focus-within') }
  const blur = (event: FocusEvent) => {
    waiting.value = event.relatedTarget instanceof Node && row.contains(event.relatedTarget)
  }
  const composition = (event: CompositionEvent) => { composing.value = event.type === 'compositionstart' }
  const size = () => { width.value = row.clientWidth }
  const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(size) : null
  observer?.observe(row)
  size()
  focus()
  row.addEventListener('focusin', focus)
  row.addEventListener('focusout', blur)
  row.addEventListener('compositionstart', composition)
  row.addEventListener('compositionend', composition)
  cleanup(() => {
    observer?.disconnect()
    row.removeEventListener('focusin', focus)
    row.removeEventListener('focusout', blur)
    row.removeEventListener('compositionstart', composition)
    row.removeEventListener('compositionend', composition)
  })
}, { flush: 'post' })

watch(() => waiting.value && !composing.value && props.empty && !props.selected && slots.value.length > 1,
  (ready, _, cleanup) => {
    apart.value = false
    if (!ready) return
    const timer = window.setTimeout(() => { apart.value = true }, 2000)
    cleanup(() => window.clearTimeout(timer))
  })

watch(apart, active => emit('compact', active))
const motion = searchBuds()
onBeforeUnmount(() => {
  motion.stop()
  emit('compact', false)
})
watch([apart, () => slots.value.length], ([out], [wasOut], cleanup) => {
  const node = host.value
  if (!node || (!out && !wasOut)) return
  const pace = settings.visualEffects === 'reduced' || window.matchMedia?.('(prefers-reduced-motion: reduce)').matches
    ? 0 : settings.motionScale
  const picked = slots.value.findIndex(item => item.id === props.selected)
  motion.move(node, width.value, out, pace, picked)
  // Only the placeholder yields to the travelling icon. A real keystroke or
  // an IME candidate remains visible, even during a change of scope.
  const row = node.parentElement
  if (row && picked >= 0 && pace && typeof node.animate === 'function') {
    row.setAttribute('data-scope-moving', '')
    const show = () => row.removeAttribute('data-scope-moving')
    const timer = window.setTimeout(show, 290 * pace)
    cleanup(() => { window.clearTimeout(timer); show() })
  }
}, { flush: 'post' })
</script>

<template>
  <div ref="host" class="search-layers" role="group" :aria-label="label" @pointerdown.prevent>
    <button v-if="selected" type="button" class="search-scope"
            :aria-label="selected.label" :title="selected.label" aria-pressed="true" @click="emit('pick', null)">
      <i class="fas" :class="selected.icon" aria-hidden="true"></i>
    </button>
    <div class="search-buds" :class="{ apart }" :aria-hidden="!apart" :inert="!apart">
      <span class="search-stem" :style="{ right: 3 + slots.length * budPitch + 'px' }" aria-hidden="true"></span>
      <template v-for="item in slots" :key="item.id">
        <svg class="search-neck" width="28" height="38" viewBox="0 0 28 38" aria-hidden="true" focusable="false">
          <path d="M0 3 Q14 21 28 3 Q18 19 28 35 Q14 17 0 35 Q10 19 0 3Z" />
        </svg>
        <button type="button" class="search-bud" :aria-label="item.label" :title="item.label" :data-layer="item.id"
                :tabindex="apart ? 0 : -1" @click="emit('pick', item.id)">
          <i class="fas" :class="item.icon" aria-hidden="true"></i>
        </button>
      </template>
    </div>
  </div>
</template>

<style scoped>
.search-layers, .search-buds {
  position: absolute;
  inset: 0;
  pointer-events: none;
}
.search-buds {
  display: flex;
  justify-content: flex-end;
  gap: 2px;
}
.search-stem, .search-neck {
  position: absolute;
  top: 3px;
  left: 3px;
  height: 38px;
  opacity: 0;
  transform-origin: left center;
  pointer-events: none;
}
.search-stem {
  background: var(--search-fill);
  border-radius: 22px;
  box-shadow: inset 0 1px 2px var(--search-line), inset 0 -1px 1px var(--lg-light);
}
.apart .search-stem { opacity: 1; }
.search-neck { left: 100%; fill: var(--search-line); }
.search-bud, .search-scope {
  color: var(--lg-dock-active);
  position: relative;
  display: inline-flex;
  align-items: center;
  justify-content: center;
  height: 44px;
  width: 44px;
  border: 0;
  border-radius: 24px;
  background: transparent;
  font-size: 15px;
}
.search-bud::before, .search-scope::before {
  content: '';
  position: absolute;
  inset: 3px;
  /* The small moving drops need just one highlight. Four colour stops
     can stall a cold compositor the first time a drop starts to scale. */
  background: linear-gradient(140deg, #ffffff3a, #ffffff0c), var(--search-fill);
  border-radius: inherit;
  box-shadow: inset 0 1px 1px var(--lg-light), inset 0 -1px 1px var(--lg-rim), 0 2px 5px #12284b14;
}
i { position: relative; }
.search-bud { opacity: 0; }
.apart .search-bud, .search-scope { opacity: 1; pointer-events: auto; }
.search-scope { position: absolute; left: 0; z-index: 1; }
.search-scope::before { background: var(--lg-selection); }
@media (prefers-reduced-motion: no-preference) {
  .search-bud::before, .search-scope::before { transition: transform .24s var(--lg-ease-spring); }
  .search-bud:active::before, .search-scope:active::before { transform: scale(1.1, .98); }
}
</style>
