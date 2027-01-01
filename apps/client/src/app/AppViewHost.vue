<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useLiquidGlassState } from '../utils/ui_settings'
import type { AppHandlers, AppRuntime } from './contracts/runtime'
import {
  KEEP_ALIVE_VIEW_NAMES,
  buildKeepAliveSessionKey,
  resolveActiveViewDescriptor,
  type AppViewState
} from './viewHostResolver'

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

/**
 * #1445：把账号、登录态与强制重建序号绑定到 KeepAlive 自身 key。
 * 切号 / 登出 / 异常恢复时直接卸载整棵 KeepAlive 子树，确保旧账号缓存实例全部触发 onBeforeUnmount，
 * 避免仅改子组件 key 时旧实例仍滞留在 KeepAlive LRU 缓存中继续响应全局事件。
 */
const keepAliveSessionKey = computed(() =>
  buildKeepAliveSessionKey(
    props.state.studentId.value,
    props.state.isLoggedIn.value,
    props.state.viewRenderNonce.value
  )
)

const transitionEnterActive = computed(() => props.state.viewTransitionEnterActive.value)
const transitionLeaveActive = computed(() => props.state.viewTransitionLeaveActive.value)
const transitionEnterFrom = computed(() => props.state.viewTransitionEnterFrom.value)
const transitionLeaveTo = computed(() => props.state.viewTransitionLeaveTo.value)
const homeScrollRestoring = computed(() => props.state.homeScrollRestoring.value)
const currentModule = computed(() => props.state.currentModule.value)

// 同一账号下四个主标签共享空间，旧页移出时新页就能进来。
// 二级页面、切号、注销以及经典主题沿用原来的串行过渡。
const liquid = useLiquidGlassState()
const overlap = ref(false)
watch([() => activeView.value?.cacheable ? activeView.value.viewId : '', keepAliveSessionKey],
  ([next, session], [prev, oldSession]) => {
    overlap.value = !!prev && !!next && next !== prev && session === oldSession && liquid.active
  })
const pinLeavingTab = (el: Element) => {
  if (!overlap.value || !(el instanceof HTMLElement)) return
  // 固定在离场时的可见位置。新页回顶不能把旧页也拖回顶部。
  const rect = el.getBoundingClientRect()
  el.style.setProperty('--tab-exit-top', rect.top + 'px')
  el.style.setProperty('--tab-exit-left', rect.left + 'px')
  el.style.setProperty('--tab-exit-width', rect.width + 'px')
  el.setAttribute('data-tab-exit', '')
  el.inert = true
}
const unpinTab = (el: Element) => {
  if (!(el instanceof HTMLElement) || !el.hasAttribute('data-tab-exit')) return
  el.removeAttribute('data-tab-exit')
  el.inert = false
  for (const key of ['top', 'left', 'width']) el.style.removeProperty('--tab-exit-' + key)
}
</script>

<template>
  <div
    class="view-transition-root"
    :class="{ 'home-scroll-restoring': homeScrollRestoring }"
  >
    <Transition
      name="module-fade"
      :mode="overlap ? 'default' : 'out-in'"
      @before-leave="pinLeavingTab"
      @leave-cancelled="unpinTab"
      @after-leave="unpinTab"
      @before-enter="unpinTab"
      :enter-active-class="transitionEnterActive"
      :leave-active-class="transitionLeaveActive"
      :enter-from-class="transitionEnterFrom"
      :leave-to-class="transitionLeaveTo"
    >
      <KeepAlive
        :key="keepAliveSessionKey"
        :include="KEEP_ALIVE_VIEW_NAMES"
        :max="4"
      >
        <component
          v-if="activeView && activeView.cacheable"
          :is="activeView.component"
          :key="activeView.viewId"
          v-bind="activeView.props"
          v-on="activeView.listeners"
        />
        <div
          v-else-if="activeView"
          :key="activeView.key"
          class="view-page-frame"
        >
          <component
            :is="activeView.component"
            v-bind="activeView.props"
            v-on="activeView.listeners"
          />
        </div>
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

.view-transition-root :deep(> [data-tab-exit]) {
  position: fixed !important;
  top: var(--tab-exit-top) !important;
  left: var(--tab-exit-left) !important;
  width: var(--tab-exit-width) !important;
  margin: 0 !important;
  pointer-events: none;
  transition-timing-function: ease-in;
}

.view-page-frame {
  width: 100%;
  min-height: 100%;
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

@media (prefers-reduced-motion: reduce) {
  .module-fade-fwd-enter-active,
  .module-fade-fwd-leave-active,
  .module-fade-back-enter-active,
  .module-fade-back-leave-active,
  .module-fade-enter-active,
  .module-fade-leave-active {
    transition: none;
  }

  .module-fade-fwd-enter-from,
  .module-fade-fwd-leave-to,
  .module-fade-back-enter-from,
  .module-fade-back-leave-to,
  .module-fade-enter-from,
  .module-fade-leave-to {
    transform: none;
  }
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
