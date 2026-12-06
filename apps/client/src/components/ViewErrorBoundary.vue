<script setup lang="ts">
import { onErrorCaptured, ref, watch } from 'vue'
import { pushDebugLog } from '../utils/debug_logger'

const props = defineProps<{
  viewKey: string
  viewName?: string
}>()

const emit = defineEmits<{
  (e: 'retry'): void
  (e: 'back-home'): void
}>()

const caughtMessage = ref('')

// 视图切换或手动重试刷新 key 时自动清空旧错误状态
watch(
  () => props.viewKey,
  () => {
    caughtMessage.value = ''
  }
)

onErrorCaptured((err, _instance, info) => {
  const message =
    err instanceof Error
      ? err.message || err.name
      : String(err || '未知页面渲染异常')
  caughtMessage.value = message
  pushDebugLog('ViewErrorBoundary', `视图渲染异常已拦截: ${props.viewName || props.viewKey}`, 'error', {
    view: props.viewName || props.viewKey,
    info,
    message
  })
  // 阻止异常继续冒泡导致整个应用根组件卸载成纯白屏
  return false
})

const handleRetry = () => {
  caughtMessage.value = ''
  emit('retry')
}

const handleBackHome = () => {
  caughtMessage.value = ''
  emit('back-home')
}
</script>

<template>
  <div v-if="caughtMessage" class="view-error-boundary" role="alert">
    <div class="view-error-boundary__card">
      <div class="view-error-boundary__icon" aria-hidden="true">!</div>
      <h2 class="view-error-boundary__title">页面加载遇到异常</h2>
      <p class="view-error-boundary__desc">
        当前页面渲染时发生意外错误，已拦截以防止白屏。你可以尝试重新加载或返回首页。
      </p>
      <p class="view-error-boundary__detail">{{ caughtMessage }}</p>
      <div class="view-error-boundary__actions">
        <button type="button" class="view-error-boundary__btn view-error-boundary__btn--primary" @click="handleRetry">
          重新加载
        </button>
        <button type="button" class="view-error-boundary__btn" @click="handleBackHome">
          返回首页
        </button>
      </div>
    </div>
  </div>
  <slot v-else />
</template>

<style scoped>
.view-error-boundary {
  min-height: 60vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px 16px;
}

.view-error-boundary__card {
  width: 100%;
  max-width: 380px;
  border-radius: 16px;
  padding: 24px 20px;
  background: var(--ui-surface, #ffffff);
  color: var(--ui-text, #0f172a);
  box-shadow: 0 10px 30px rgba(15, 23, 42, 0.08);
  border: 1px solid rgba(148, 163, 184, 0.25);
  text-align: center;
}

.view-error-boundary__icon {
  width: 44px;
  height: 44px;
  margin: 0 auto 12px;
  border-radius: 9999px;
  background: rgba(239, 68, 68, 0.12);
  color: #dc2626;
  font-size: 22px;
  font-weight: 700;
  line-height: 44px;
}

.view-error-boundary__title {
  margin: 0 0 8px;
  font-size: 17px;
  font-weight: 700;
}

.view-error-boundary__desc {
  margin: 0 0 12px;
  font-size: 13px;
  line-height: 1.5;
  opacity: 0.8;
}

.view-error-boundary__detail {
  margin: 0 0 18px;
  padding: 8px 10px;
  border-radius: 8px;
  background: rgba(148, 163, 184, 0.12);
  font-size: 12px;
  word-break: break-word;
  opacity: 0.85;
}

.view-error-boundary__actions {
  display: flex;
  gap: 10px;
  justify-content: center;
}

.view-error-boundary__btn {
  padding: 9px 16px;
  border-radius: 10px;
  border: 1px solid rgba(148, 163, 184, 0.35);
  background: transparent;
  color: inherit;
  font-size: 13px;
  font-weight: 600;
  cursor: pointer;
}

.view-error-boundary__btn--primary {
  background: #2563eb;
  border-color: #2563eb;
  color: #ffffff;
}
</style>
