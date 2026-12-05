<script setup lang="ts">
import { computed } from 'vue'
import type { AppHandlers, AppRuntime } from './contracts/runtime'
import { KEEP_ALIVE_VIEW_NAMES, resolveActiveViewDescriptor, type AppViewState } from './viewHostResolver'

const props = defineProps<{
  state: AppViewState
  handlers: AppHandlers
  runtime: AppRuntime
  onDashboardAnnouncementOpen: (notice: unknown) => void
}>()

const activeView = computed(() =>
  resolveActiveViewDescriptor({
    state: props.state,
    handlers: props.handlers,
    runtime: props.runtime,
    onDashboardAnnouncementOpen: props.onDashboardAnnouncementOpen
  })
)

const transitionEnterActive = computed(() => props.state.viewTransitionEnterActive.value)
const transitionLeaveActive = computed(() => props.state.viewTransitionLeaveActive.value)
const transitionEnterFrom = computed(() => props.state.viewTransitionEnterFrom.value)
const transitionLeaveTo = computed(() => props.state.viewTransitionLeaveTo.value)
const homeScrollRestoring = computed(() => props.state.homeScrollRestoring.value)
const currentModule = computed(() => props.state.currentModule.value)
</script>

<template>
  <div
    class="view-transition-root"
    :class="{ 'home-scroll-restoring': homeScrollRestoring }"
  >
    <Transition
      name="module-fade"
      mode="out-in"
      :enter-active-class="transitionEnterActive"
      :leave-active-class="transitionLeaveActive"
      :enter-from-class="transitionEnterFrom"
      :leave-to-class="transitionLeaveTo"
    >
      <KeepAlive :include="KEEP_ALIVE_VIEW_NAMES" :max="4">
        <component
          v-if="activeView"
          :is="activeView.component"
          :key="activeView.key"
          v-bind="activeView.props"
          v-on="activeView.listeners"
        />
        <div v-else key="__coming_soon__" class="coming-soon-page">
          <div class="coming-soon-content">
            <div class="emoji">🚧</div>
            <h2>{{ currentModule }} 模块开发中</h2>
            <p>敬请期待...</p>
            <button @click="handlers.handleBackToDashboard">返回仪表盘</button>
          </div>
        </div>
      </KeepAlive>
    </Transition>
  </div>
</template>

<style scoped>
.view-transition-root {
  width: 100%;
  min-height: 100%;
}

.view-transition-root.home-scroll-restoring {
  opacity: 0;
  pointer-events: none;
}

.module-fade-fwd-enter-active,
.module-fade-fwd-leave-active,
.module-fade-back-enter-active,
.module-fade-back-leave-active {
  transition:
    opacity calc(var(--ui-duration-normal) * var(--ui-motion-scale)) var(--ui-ease-out),
    transform calc(var(--ui-duration-normal) * var(--ui-motion-scale)) var(--ui-ease-out);
}

.module-fade-fwd-enter-from {
  opacity: 0;
  transform: translateY(14px);
}

.module-fade-fwd-leave-to {
  opacity: 0;
  transform: translateY(-6px);
}

.module-fade-back-enter-from {
  opacity: 0;
  transform: translateY(-14px);
}

.module-fade-back-leave-to {
  opacity: 0;
  transform: translateY(6px);
}

.module-fade-enter-active,
.module-fade-leave-active {
  transition:
    opacity calc(0.16s * var(--ui-motion-scale)) ease,
    transform calc(0.16s * var(--ui-motion-scale)) ease;
}

.module-fade-enter-from,
.module-fade-leave-to {
  opacity: 0;
  transform: translateY(4px);
}

.coming-soon-page {
  min-height: calc(var(--app-vh, 1vh) * 100);
  background: var(--ui-bg-gradient);
  display: flex;
  align-items: center;
  justify-content: center;
}

.coming-soon-content {
  text-align: center;
  color: #fff;
}

.coming-soon-content .emoji {
  font-size: 80px;
  margin-bottom: 20px;
}

.coming-soon-content h2 {
  font-size: 28px;
  margin-bottom: 12px;
}

.coming-soon-content p {
  opacity: 0.8;
  margin-bottom: 24px;
}

.coming-soon-content button {
  padding: 12px 32px;
  background: var(--ui-surface);
  color: var(--ui-primary);
  border: none;
  border-radius: 99px;
  font-weight: 600;
  cursor: pointer;
  margin-top: 12px;
  transition: transform 0.2s;
}

.coming-soon-content button:hover {
  transform: scale(1.05);
}
</style>
