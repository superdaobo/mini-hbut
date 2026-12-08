<script setup lang="ts">
import { computed } from 'vue'

/**
 * 独立可复用 Apple iOS 26 Liquid Glass 容器组件：
 * - `pill`（默认）：轻量悬浮玻璃胶囊（原生硬件柔雾，适合按钮、搜索条、筛选芯片）
 * - `sheet`：单层光学折射大浮层/弹窗卡片
 * - `lens-bar`：完整双区变模糊光学容器，自动注入 `.lg-rim-layer` 与 `.lg-frost-layer`
 */
const props = withDefaults(
  defineProps<{
    variant?: 'pill' | 'sheet' | 'lens-bar'
    tag?: string
    pressable?: boolean
    force?: boolean
  }>(),
  {
    variant: 'pill',
    tag: 'div',
    pressable: false,
    force: false
  }
)

const surfaceClasses = computed(() => [
  props.variant === 'lens-bar'
    ? 'lg-lens-bar'
    : props.variant === 'sheet'
      ? 'lg-sheet'
      : 'lg-pill',
  {
    'lg-pill-pressable': props.variant === 'pill' && props.pressable,
    'lg-force': props.force
  }
])
</script>

<template>
  <component :is="tag" :class="surfaceClasses">
    <template v-if="variant === 'lens-bar'">
      <span class="lg-rim-layer" aria-hidden="true" />
      <span class="lg-frost-layer" aria-hidden="true" />
    </template>
    <slot />
  </component>
</template>
