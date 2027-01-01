<script setup lang="ts">
import { computed, onBeforeUnmount, ref, useTemplateRef, watch } from 'vue'
import { sample, smooth, springAt } from '../appearance/glass/springMotion'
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
  const room = Math.floor((width.value - 112) / 46)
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
onBeforeUnmount(() => emit('compact', false))

watch([apart, () => slots.value.length], ([out, count], [wasOut], cleanup) => {
  const node = host.value
  if ((!out && !wasOut) || props.selected || !node?.animate || !settings.motionScale || settings.visualEffects === 'reduced' ||
      window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return
  const duration = out ? .68 : .22
  const running = Array.from(node.querySelectorAll<HTMLElement>('.search-bud'), (button, index) => {
    const frames = sample(duration, (t, end) => {
      const x = end ? 1 : out ? springAt(t - (count - 1 - index) * .044, 10.8, .75) : springAt(t, 31.46)
      const p = out ? x : 1 - x
      return {
        transform: 'translateX(' + (-46 * (index + .65) * (1 - p)) + 'px) scale(' + (.72 + .28 * p) + ')',
        opacity: smooth(p / .48)
      }
    })
    return button.animate(frames, { duration: duration * 1000 * settings.motionScale })
  })
  cleanup(() => running.forEach(animation => animation.cancel()))
}, { flush: 'post' })
</script>

<template>
  <div ref="host" class="search-layers" role="group" :aria-label="label" @pointerdown.prevent>
    <button v-if="selected" type="button" class="search-scope"
            :aria-label="selected.label" :title="selected.label" aria-pressed="true" @click="emit('pick', null)">
      <i class="fas" :class="selected.icon" aria-hidden="true"></i>
    </button>
    <div v-else class="search-buds" :class="{ apart }" :aria-hidden="!apart" :inert="!apart">
      <button v-for="item in slots" :key="item.id" type="button" class="search-bud"
              :aria-label="item.label" :title="item.label" :data-layer="item.id"
              :tabindex="apart ? 0 : -1" @click="emit('pick', item.id)">
        <i class="fas" :class="item.icon" aria-hidden="true"></i>
      </button>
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
  background: var(--lg-reflection), var(--search-fill);
  border-radius: inherit;
  box-shadow: inset 0 1px 1px var(--lg-light), inset 0 -1px 1px var(--lg-rim), 0 2px 5px #12284b14;
}
i { position: relative; }
.search-bud { opacity: 0; }
.apart .search-bud, .search-scope { opacity: 1; pointer-events: auto; }
.search-scope { width: 44px; }
.search-scope::before { background: var(--lg-selection); }
@media (prefers-reduced-motion: no-preference) {
  .search-bud i { opacity: 0; transform: scale(.4); transition: opacity .12s, transform .2s; }
  .apart .search-bud i { opacity: 1; transform: scale(1); transition-delay: .22s; }
  .search-bud:active::before, .search-scope:active::before { transform: scale(1.1, .98); }
}
</style>
