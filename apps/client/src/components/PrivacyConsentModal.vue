<script setup lang="ts">
import {
  NON_OFFICIAL_DISCLAIMER_ZH,
  PRIVACY_POLICY_URL,
  getAppDisplayName
} from '../config/app_store_policy'
import { openExternal } from '../utils/external_link'
import { exitNativeApp } from '../platform/native'

const props = defineProps<{
  visible: boolean
}>()

const emit = defineEmits<{
  (e: 'accept'): void
  (e: 'decline'): void
}>()

const appDisplayName = getAppDisplayName()

const openPrivacyPolicy = async () => {
  await openExternal(PRIVACY_POLICY_URL)
}

const handleDecline = async () => {
  emit('decline')
  await exitNativeApp()
}
</script>

<template>
  <Transition name="modal-pop">
    <div
      v-if="props.visible"
      class="privacy-consent-overlay"
      role="dialog"
      aria-modal="true"
      aria-labelledby="privacy-consent-title"
    >
      <div class="privacy-consent-card modal-pop-card">
        <div class="privacy-consent-head">
          <span class="material-symbols-outlined privacy-consent-icon" aria-hidden="true">shield</span>
          <h3 id="privacy-consent-title">隐私政策与使用须知</h3>
        </div>
        <p class="privacy-consent-lead">
          欢迎使用 {{ appDisplayName }}。在您同意本隐私政策前，应用不会发起远程配置拉取、统计上报或读取设备标识。
        </p>
        <ul class="privacy-consent-points">
          <li><strong>最小权限原则</strong>：仅使用必要网络权限用于连接校园教务与一码通服务。</li>
          <li><strong>本地安全存储</strong>：课表、成绩等数据优先缓存在设备本地，记住密码由系统硬件安全存储加密保护。</li>
          <li><strong>随时清空注销</strong>：您可随时在「我的 → 隐私与数据管理」一键清空全部本地数据并注销本地记录。</li>
        </ul>
        <p class="privacy-consent-disclaimer">{{ NON_OFFICIAL_DISCLAIMER_ZH }}</p>
        <button type="button" class="privacy-consent-link" @click="openPrivacyPolicy">
          阅读完整《隐私政策》（{{ PRIVACY_POLICY_URL }}）
        </button>
        <div class="privacy-consent-actions">
          <button type="button" class="btn-secondary" @click="handleDecline">不同意并退出</button>
          <button type="button" class="btn-primary" @click="emit('accept')">同意并继续</button>
        </div>
      </div>
    </div>
  </Transition>
</template>

<style scoped>
.privacy-consent-overlay {
  position: fixed;
  inset: 0;
  z-index: 9999;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 20px;
  background: rgba(15, 23, 42, 0.58);
  backdrop-filter: blur(8px);
}

.privacy-consent-card {
  width: min(440px, 100%);
  max-height: 86vh;
  overflow-y: auto;
  padding: 22px 20px 18px;
  border-radius: 22px;
  background: var(--ui-surface, rgba(255, 255, 255, 0.98));
  color: var(--ui-text, #0f172a);
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, 0.28));
  box-shadow: 0 24px 60px rgba(15, 23, 42, 0.28);
}

.privacy-consent-head {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-bottom: 10px;
}

.privacy-consent-icon {
  color: var(--ui-primary, #3b82f6);
  font-size: 24px;
}

.privacy-consent-head h3 {
  margin: 0;
  font-size: 18px;
  font-weight: 700;
}

.privacy-consent-lead {
  margin: 0 0 12px;
  font-size: 13.5px;
  line-height: 1.6;
}

.privacy-consent-points {
  margin: 0 0 12px;
  padding-left: 18px;
  font-size: 13px;
  line-height: 1.65;
  color: var(--ui-muted, #475569);
}

.privacy-consent-points li + li {
  margin-top: 6px;
}

.privacy-consent-disclaimer {
  margin: 0 0 10px;
  padding: 10px 12px;
  border-radius: 12px;
  font-size: 12px;
  line-height: 1.55;
  background: color-mix(in oklab, var(--ui-primary, #3b82f6) 8%, transparent 92%);
  color: var(--ui-muted, #475569);
}

.privacy-consent-link {
  display: inline-block;
  margin: 0 0 16px;
  padding: 0;
  border: none;
  background: transparent;
  color: var(--ui-primary, #2563eb);
  font-size: 13px;
  font-weight: 600;
  text-decoration: underline;
  cursor: pointer;
  text-align: left;
}

.privacy-consent-actions {
  display: flex;
  gap: 10px;
  justify-content: flex-end;
}

.privacy-consent-actions button {
  min-height: 40px;
  padding: 0 16px;
  border-radius: 12px;
  font-size: 14px;
  font-weight: 600;
  cursor: pointer;
}
</style>
