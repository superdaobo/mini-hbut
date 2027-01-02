<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { TPageHeader } from '../../../components/templates'
import { isTauriRuntime } from '../../../platform/native'
import { useAuthStore } from '../../../stores/auth'
import { useI18n } from '../../../utils/app_i18n'
import { isTestAccountSession, isTestAccountStudentId } from '../../../utils/test_account.js'
import GrantedApps from './GrantedApps.vue'
import DeviceAuthHistory from './DeviceAuthHistory.vue'

const emit = defineEmits(['back'])
const { t } = useI18n()
const auth = useAuthStore()
const demo = computed(() => isTestAccountStudentId(auth.studentId) || isTestAccountSession())
const unavailable = computed(() => {
  if (demo.value) return 'demo'
  if (auth.isTeacher) return 'teacher'
  if (!auth.verifiedStudentId) return 'offline'
  if (auth.verifiedStudentId.length === 9) return 'unsupportedIdentity'
  if (!isTauriRuntime()) return 'nativeOnly'
  return ''
})

// 换号或会话失效时销毁列表和待确认的撤回操作，旧请求只能写回已卸载的组件。
const sessionKey = computed(() => [auth.studentId, auth.role, auth.sessionVerified, demo.value].join('-'))
const historyOpen = ref(false)
watch(sessionKey, () => { historyOpen.value = false }, { flush: 'sync' })
</script>

<template>
  <div class="auth-history-view">
    <TPageHeader :title="t('identity.history.title')" show-back @back="emit('back')" />

    <div class="history-content">
      <section v-if="unavailable" class="unavailable">
        <span class="material-symbols-outlined" aria-hidden="true">lock</span>
        <h2>{{ t('account.grants') }}</h2>
        <p>{{ t('account.' + unavailable) }}</p>
      </section>
      <GrantedApps v-else :key="sessionKey" />

      <!-- 旧记录按设备单独加载，换号时随展开状态一起清空。 -->
      <section v-if="auth.isLoggedIn && !demo" class="device-records">
        <button type="button" class="history-toggle" :aria-expanded="historyOpen" @click="historyOpen = !historyOpen">
          <span class="material-symbols-outlined" aria-hidden="true">history</span>
          <span>{{ t('identity.device.field.device') }} · {{ t('identity.history.title') }}</span>
          <span class="material-symbols-outlined" aria-hidden="true">{{ historyOpen ? 'expand_less' : 'expand_more' }}</span>
        </button>
        <DeviceAuthHistory v-if="historyOpen" />
      </section>
    </div>
  </div>
</template>

<style scoped>
.auth-history-view {
  --line: 1px solid var(--ui-surface-border);
  --danger-text: #b42336;
  --record-caption: calc(.8125rem * var(--ui-font-scale, 1));
  --record-note: calc(.875rem * var(--ui-font-scale, 1));
  --record-body: calc(.9375rem * var(--ui-font-scale, 1));
  font-size: calc(1rem * var(--ui-font-scale, 1));
  max-width: 42rem;
  margin: 0 auto;
  min-height: 100vh;
  min-height: 100dvh;
  background: var(--ui-surface-card);
  color: var(--ui-text);
  line-height: 1.5;
  overflow-wrap: anywhere;
  padding-bottom: calc(96px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px)));
}
html:is(.dark, [data-theme='graphite_night']) .auth-history-view {
  --danger-text: #fda4af;
  --ui-primary: #60a5fa;
}
.auth-history-view :deep([data-lg-toolbar]) {
  height: auto;
  min-height: 56px;
  padding-inline: max(12px, env(safe-area-inset-left, 0px)) max(12px, env(safe-area-inset-right, 0px));
  background: var(--ui-surface-card);
  border-bottom: var(--line);
}
.auth-history-view :deep([data-lg-toolbar] button) { min-width: 44px; min-height: 44px; color: var(--ui-text); }
.auth-history-view :deep([data-lg-toolbar] > :last-child) { min-width: 44px; }
.auth-history-view :deep(h1) { font-size: 1.2em; text-align: center; color: var(--ui-text); }
.history-content {
  --gutter: clamp(16px, 5vw, 28px);
  padding-inline: max(var(--gutter), env(safe-area-inset-left, 0px)) max(var(--gutter), env(safe-area-inset-right, 0px));
}
.unavailable { text-align: center; padding: 3.5rem 1rem; }
.unavailable .material-symbols-outlined {
  color: var(--ui-primary);
  font-size: 2.25rem;
}
.unavailable h2 { margin: 12px 0 6px; font-size: 1.25em; }
.unavailable p { color: var(--ui-muted); font-size: var(--record-note); }
.device-records { border-top: var(--line); }
.history-toggle {
  display: flex;
  align-items: center;
  width: 100%;
  min-height: 48px;
  gap: 10px;
  padding: 15px 0;
  background: transparent;
  border: 0;
  color: var(--ui-muted);
  font: inherit;
  font-size: var(--record-body);
  text-align: start;
  cursor: pointer;
}
.history-toggle > :last-child { margin-inline-start: auto; }
.history-toggle:is(:hover, :active, [aria-expanded="true"]) { color: var(--ui-primary); }
.auth-history-view :deep(button:focus-visible) {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
</style>
