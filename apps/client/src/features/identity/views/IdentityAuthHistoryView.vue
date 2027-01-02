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
    <TPageHeader :title="t('identity.history.title')" icon="history" show-back @back="emit('back')" />

    <section v-if="unavailable" class="unavailable">
      <h2>{{ t('account.grants') }}</h2>
      <p>{{ t('account.' + unavailable) }}</p>
    </section>
    <GrantedApps v-else :key="sessionKey" />

    <!-- 旧版按设备查询，只有展开后才挂载，不参与账号授权的统计或撤回。 -->
    <section v-if="auth.isLoggedIn && !demo" class="device-records">
      <button type="button" class="history-toggle" :aria-expanded="historyOpen" @click="historyOpen = !historyOpen">
        <span class="material-symbols-outlined" aria-hidden="true">history</span>
        {{ t('identity.device.field.device') }} · {{ t('identity.history.title') }}
        <span class="material-symbols-outlined" aria-hidden="true">{{ historyOpen ? 'expand_less' : 'expand_more' }}</span>
      </button>
      <DeviceAuthHistory v-if="historyOpen" />
    </section>
  </div>
</template>

<style scoped>
.auth-history-view {
  min-height: 100vh;
  max-width: 448px;
  margin: 0 auto;
  background: var(--md-sys-color-background, var(--ui-bg, #f6fafe));
  color: var(--ui-text, #1e293b);
  padding-bottom: 96px;
}

.unavailable { margin: 16px; }
.unavailable h2 { font-size: 1.05rem; }
.device-records {
  margin-top: 24px;
  border-top: 1px solid var(--ui-surface-border, rgba(148, 163, 184, .22));
}
.history-toggle {
  display: flex;
  align-items: center;
  width: 100%;
  gap: 8px;
  padding: 16px;
  background: transparent;
  border: none;
  color: inherit;
  font: inherit;
  text-align: start;
  cursor: pointer;
}
.history-toggle > :last-child { margin-inline-start: auto; }
</style>
