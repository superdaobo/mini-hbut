<script setup lang="ts">
import { onBeforeUnmount, onMounted, onUpdated, ref } from 'vue'

defineProps<{ label: string }>()

const rail = ref<HTMLDivElement>()
let selected: HTMLElement | null = null
let observer: ResizeObserver | undefined

// Keep scrolling local to the row. scrollIntoView would also move the page
// behind a sheet or jump past other controls as a background request resolves.
function reveal() {
  const row = rail.value
  if (!row || !selected || !row.clientWidth) return
  const start = selected.offsetLeft
  const width = selected.offsetWidth
  const viewport = row.clientWidth
  if (start >= row.scrollLeft && start + width <= row.scrollLeft + viewport) return
  row.scrollLeft = Math.max(0, start - (viewport - width) / 2)
}

function syncSelection() {
  const current = rail.value?.querySelector<HTMLElement>('button[aria-pressed="true"]') ?? null
  // Changes to another filter or to the results must not undo manual swipes.
  if (current === selected) return
  if (selected) observer?.unobserve(selected)
  selected = current
  if (selected) observer?.observe(selected)
  reveal()
}

onMounted(() => {
  if (typeof ResizeObserver !== 'undefined' && rail.value) {
    observer = new ResizeObserver(reveal)
    observer.observe(rail.value)
  }
  syncSelection()
})
onUpdated(syncSelection)
onBeforeUnmount(() => observer?.disconnect())

const choice = (pressed: boolean) => ({
  type: 'button' as const,
  'aria-pressed': pressed,
  class: [
    'px-3 py-1.5 rounded-full text-xs font-medium shrink-0 border',
    pressed ? 'bg-primary/10 text-primary border-primary/20'
      : 'bg-surface-container-lowest border-outline-variant/50 text-on-surface-variant'
  ]
})
</script>

<template>
  <div ref="rail" class="relative flex min-w-0 gap-2 overflow-x-auto no-scrollbar pb-1" role="group" :aria-label="label">
    <slot :choice="choice" />
  </div>
</template>
