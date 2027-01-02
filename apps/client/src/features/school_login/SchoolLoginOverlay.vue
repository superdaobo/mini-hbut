<script setup lang="ts">
// 深链、扫码和粘贴共用同一弹窗。只展示 Store 给出的身份和权限，用户操作交由 Store 校验。

import { computed, ref, watch } from 'vue'
import { retainOverlayBack } from '../../platform/overlayBack'
import { useI18n } from '../../utils/app_i18n'

import {
  SHARED_FIELD_LABELS,
  closeSchoolLogin,
  confirmSchoolLogin,
  denySchoolLogin,
  schoolLoginReasonText,
  schoolLoginState as s,
  setRememberAppChecked
} from './schoolLoginStore'

const visible = computed(() => s.phase !== 'idle')
const dialog = ref<HTMLDialogElement>()
const title = ref<HTMLElement>()
const fallback = ref(false)
const iconFailed = ref(false)
const { t } = useI18n()
const sdkFields = ['nickname', 'avatar_url', 'sub', 'openid', 'verified_at', 'approved_at', 'first_party_game_account']
const label = (field: string) => {
  if (field === 'bio') return t('developer.profile_bio')
  if (field === 'app_open_id') return t('account.sub')
  if (field === 'device_id') return t('identity.device.field.device_id')
  if (sdkFields.includes(field)) return t('account.' + field)
  return Object.prototype.hasOwnProperty.call(SHARED_FIELD_LABELS, field) ? SHARED_FIELD_LABELS[field] : field
}

const clientInitial = computed(() => Array.from(s.clientName.trim())[0])
const waiting = computed(() => ['loading', 'approving', 'denying'].includes(s.phase))
// Store 只提供提示文本。决定超时后可能已送达，不能误报失败或鼓励重复提交。
const timingTitle = computed(() => {
  if (s.phase !== 'error') return ''
  if (s.errorText === schoolLoginReasonText('decision_timeout')) return t('notify.status.statusUnknown')
  if (s.errorText === schoolLoginReasonText('client_timeout')) return t('settings.probe.error.timeout')
  if (s.errorText === schoolLoginReasonText('request_expired')) return t('identity.result.expired.title')
  return ''
})
const statusIcon = computed(() => {
  if (waiting.value) return 'progress_activity'
  if (s.phase === 'done') return 'check_circle'
  if (s.phase === 'denied') return 'block'
  return timingTitle.value ? 'schedule' : 'error'
})

const cancel = () => {
  if (s.phase === 'confirm') void denySchoolLogin()
  else closeSchoolLogin()
}

watch([visible, dialog], ([open, el], _, cleanup) => {
  if (!open || !el) return
  const release = retainOverlayBack()
  const onBack = (event: Event) => {
    event.preventDefault()
    event.stopImmediatePropagation()
    cancel()
  }
  // 部分旧版 WebView 缺少原生模态框，保留同样的返回键、焦点与遮罩。
  const previous = document.activeElement
  const keydown = (event: KeyboardEvent) => {
    if (event.key === 'Escape') onBack(event)
    if (event.key !== 'Tab') return
    event.preventDefault()
    const controls = Array.from(el.querySelectorAll<HTMLElement>('[tabindex="0"], button, input'))
    const index = controls.findIndex(control => control === document.activeElement)
    const next = event.shiftKey ? (index <= 0 ? controls.length - 1 : index - 1) : index + 1
    const target = controls[next] || controls[0] || title.value
    target?.focus()
  }
  window.addEventListener('hbu-overlay-back', onBack, true)
  fallback.value = typeof el.showModal !== 'function'
  if (fallback.value) {
    el.setAttribute('open', '')
    title.value?.focus()
    window.addEventListener('keydown', keydown, true)
  } else {
    el.showModal()
  }
  cleanup(() => {
    if (fallback.value) {
      window.removeEventListener('keydown', keydown, true)
      el.removeAttribute('open')
      if (previous instanceof HTMLElement) previous.focus()
    } else {
      el.close()
    }
    release()
    window.removeEventListener('hbu-overlay-back', onBack, true)
  })
}, { flush: 'post', immediate: true })

watch(() => s.phase, () => {
  iconFailed.value = false
  if (visible.value) title.value?.focus()
}, { flush: 'post' })
const verifyText = computed(() =>
  s.verifyStatus === 'verified'
    ? '本次重新向学校教务系统核验了学号'
    : s.verifyStatus === 'reused'
      ? '复用了这台设备最近一次的学号核验结果'
      : ''
)
const fieldLabels = computed(() => s.sharedFields.map(field =>
  field === 'first_party_game_account' ? SHARED_FIELD_LABELS[field] : label(field)
))

const handleRememberChange = (event: Event): void => {
  const input = event.target as HTMLInputElement | null
  setRememberAppChecked(Boolean(input?.checked))
}

const handleConfirmClick = (): void => {
  void confirmSchoolLogin()
}
</script>

<template>
  <Teleport to="body">
    <div v-if="visible && fallback" class="legacy-mask" aria-hidden="true"></div>
    <dialog ref="dialog" class="school-login-card" role="dialog" :class="{ fallback }"
      aria-labelledby="school-login-title" aria-modal="true" @cancel.prevent="cancel">
      <template v-if="visible">
        <header class="school-login-head">
          <span class="material-symbols-outlined" aria-hidden="true">lock</span>
          <h2 id="school-login-title" ref="title" tabindex="-1" autofocus>{{ t('identity.overlay.title') }}</h2>
        </header>

        <section v-if="s.phase === 'confirm'" class="school-login-body" tabindex="0"
          :aria-label="t('developer.purposes')">
          <div class="app-info">
            <img v-if="s.card?.icon && !iconFailed" :src="s.card.icon" alt=""
              referrerpolicy="no-referrer" @error="iconFailed = true" />
            <span v-else-if="clientInitial" class="initial" aria-hidden="true">{{ clientInitial }}</span>
            <span v-else class="initial material-symbols-outlined" aria-hidden="true">apps</span>
            <div>
              <h3><bdi>{{ s.clientName.trim() || t('identity.client.unknown_name') }}</bdi></h3>
              <p v-if="s.card" class="muted">{{ t('developer.operator') }} · <bdi>{{ s.card.operator }}</bdi></p>
              <p v-else class="muted">请求使用你的 Mini-HBUT 身份登录。</p>
            </div>
          </div>
          <p v-if="s.card" class="identity">
            <span class="material-symbols-outlined" aria-hidden="true">account_circle</span>
            <bdi>{{ s.card.identity }}</bdi>
          </p>

          <h4>{{ s.card?.incremental ? '仅需确认新增或变更的权限' : t('me.legal.privacy.shareLabel') }}</h4>
          <template v-if="s.card">
            <dl class="scopes">
              <div v-for="scope in s.card.scopes" :key="scope.scope">
                <dt>{{ scope.fields.map(label).join(' · ') }}</dt>
                <dd class="muted">{{ scope.purpose }}</dd>
              </div>
            </dl>
            <p v-if="s.card.game" class="game-note muted">
              第一方游戏服务用核验学号和原玩家标识关联历史积分，网页不会获得学号。
            </p>
          </template>
          <ul v-else class="legacy-fields">
            <li v-for="(field, index) in fieldLabels" :key="index">{{ field }}</li>
          </ul>

          <p class="caution">
            <span class="material-symbols-outlined" aria-hidden="true">warning</span>
            只确认自己刚发起的登录。请勿确认别人发给你的二维码。
          </p>
          <p v-if="s.expiresIn > 0" class="expiry muted">
            <span class="material-symbols-outlined" aria-hidden="true">schedule</span>
            请求将在 {{ Math.ceil(s.expiresIn / 60) }} 分钟内过期
          </p>
          <label v-if="s.canRememberApp" class="school-login-remember">
            <input type="checkbox" :checked="s.rememberAppChecked" @change="handleRememberChange" />
            <span>记住此应用，下次从应用中心打开时自动同意（可随时在应用中心撤销）</span>
          </label>
        </section>

        <section v-else class="school-login-body response" :class="timingTitle ? 'timing' : s.phase"
          :role="s.phase === 'error' ? 'alert' : 'status'">
          <span class="material-symbols-outlined status-icon" :class="{ spinning: waiting }" aria-hidden="true">
            {{ statusIcon }}
          </span>
          <h3 v-if="s.phase === 'loading'">{{ t('identity.overlay.loading.title') }}</h3>
          <template v-else-if="s.phase === 'approving'">
            <h3 v-if="s.autoApproved">正在恢复「<bdi>{{ s.clientName }}</bdi>」的登录，请稍候…</h3>
            <template v-else-if="s.card">
              <h3>{{ t('identity.overlay.approving.title') }}</h3>
              <p><bdi>{{ s.clientName }}</bdi></p>
            </template>
            <template v-else>
              <h3>正在核验学号并用设备签名确认…</h3>
              <p class="muted">首次在这台设备上使用时需要向学校核验，可能要等几秒。</p>
            </template>
          </template>
          <template v-else-if="s.phase === 'done'">
            <h3 v-if="s.autoApproved">已为 <bdi>{{ s.clientName }}</bdi> 自动授权</h3>
            <h3 v-else>{{ t('identity.result.approved.title') }}</h3>
            <p v-if="s.studentMasked">{{ t('me.account.studentId') }} {{ s.studentMasked }}</p>
            <p v-if="verifyText" class="muted">{{ verifyText }}</p>
            <p class="muted">{{ t('identity.result.approved.desc.fallback') }}</p>
          </template>
          <h3 v-else-if="s.phase === 'denying'">正在拒绝这次登录…</h3>
          <h3 v-else-if="s.phase === 'denied'">{{ t('identity.result.denied.title') }}</h3>
          <template v-else>
            <h3>{{ timingTitle || t('identity.result.error.title') }}</h3>
            <p>{{ s.errorText || t('identity.result.error.desc.fallback') }}</p>
          </template>
          <p v-if="s.phase === 'approving' || s.phase === 'denying'" class="muted">
            {{ t('identity.overlay.busy.hint') }}
          </p>
        </section>

        <footer v-if="s.phase === 'confirm'" class="school-login-actions">
          <button type="button" class="secondary" @click="denySchoolLogin">{{ t('identity.overlay.action.deny') }}</button>
          <button type="button" class="primary" @click="handleConfirmClick">{{ t('identity.overlay.action.allow') }}</button>
        </footer>
        <footer v-else-if="s.phase === 'loading' || !waiting" class="school-login-actions">
          <button type="button" :class="s.phase === 'loading' ? 'secondary' : 'primary'" @click="closeSchoolLogin">
            {{ s.phase === 'loading' ? t('identity.overlay.action.cancel')
              : s.phase === 'done' ? t('identity.result.action.done') : t('common.close') }}
          </button>
        </footer>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
.legacy-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgb(8 18 36 / 52%);
}
.school-login-card::backdrop { background: rgb(8 18 36 / 52%); }
.school-login-card:not([open]) { display: none; }
.school-login-card {
  --inset: 24px;
  --line: 1px solid var(--ui-surface-border);
  --caution: #924300;
  --success-text: #127248;
  --error-text: #b42336;
  --on-primary: #fff;
  position: fixed;
  inset: 0;
  display: flex;
  flex-direction: column;
  box-sizing: border-box;
  width: min(30rem, 94vw);
  height: fit-content;
  max-height: 90vh;
  max-height: min(90dvh, calc(100dvh - var(--app-safe-top, 0px) - 10px));
  padding: 0;
  border: 0;
  margin: auto;
  border-radius: 22px;
  background: var(--ui-surface-card, #fff);
  color: var(--ui-text, #0f172a);
  box-shadow: 0 18px 56px rgb(0 12 35 / 24%);
  font: inherit;
  font-size: calc(1rem * var(--ui-font-scale, 1));
  line-height: 1.5;
  overflow: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
}
.school-login-card.fallback[open] { z-index: 3001; }
html:is(.dark, [data-theme='graphite_night']) .school-login-card {
  --ui-primary: #60a5fa;
  --caution: #fcd68a;
  --success-text: #86efac;
  --error-text: #fda4af;
  --on-primary: #0b1930;
}
.school-login-card > * { padding-inline: var(--inset); }
.school-login-head {
  flex: none;
  display: flex;
  align-items: center;
  gap: 8px;
  padding-block: 18px;
  border-bottom: var(--line);
}
.school-login-head .material-symbols-outlined { font-size: 1.375rem; color: var(--ui-primary); }
.school-login-head h2 { font-size: 1.2em; line-height: 1.3; font-weight: 650; outline: none; }
.school-login-body {
  overflow-y: auto;
  overscroll-behavior: contain;
  min-height: 5rem;
  padding-block: 20px;
}
.muted { font-size: .875em; color: var(--ui-muted); }
.app-info, .identity, .caution, .expiry, .school-login-remember {
  display: flex;
  align-items: center;
  gap: 10px;
}
.app-info { gap: 14px; }
.app-info img, .initial {
  flex: none;
  width: 54px;
  height: 54px;
  border-radius: 15px;
  background: var(--ui-primary-soft);
  object-fit: cover;
}
.initial { display: grid; place-items: center; font-weight: 650; font-size: 1.5rem; color: var(--ui-primary); }
.app-info h3 { font-size: 1.3em; line-height: 1.35; font-weight: 700; margin-bottom: 3px; }
.identity {
  margin-top: 16px;
  padding: 11px 12px;
  border-radius: 12px;
  background: var(--ui-surface-muted);
  font-size: .9375em;
  font-weight: 550;
}
.identity .material-symbols-outlined { color: var(--ui-primary); }
h4 { margin: 20px 0 10px; font-size: .875em; font-weight: 600; color: var(--ui-muted); }
.scopes > div { border-inline-start: 3px solid var(--ui-primary-soft-strong); padding-inline-start: 12px; }
.scopes > div + div { margin-top: 14px; }
dt { font-weight: 600; }
dd { margin-top: 2px; }
.legacy-fields { list-style: disc; padding-inline-start: 20px; }
.legacy-fields li::marker { color: var(--ui-primary); }
.game-note { margin-top: 12px; }
.caution, .expiry, .school-login-remember { align-items: flex-start; font-size: .875em; }
.caution { padding-top: 15px; margin-top: 18px; border-top: var(--line); color: var(--caution); }
.expiry { margin-top: 8px; }
.caution .material-symbols-outlined, .expiry .material-symbols-outlined {
  font-size: 1.125rem;
  margin-top: .09rem;
}
.school-login-remember {
  margin-top: 12px;
  padding-block: 8px;
  min-height: 44px;
  cursor: pointer;
}
.school-login-remember input {
  flex: none;
  margin-top: 1px;
  width: 20px;
  height: 20px;
  accent-color: var(--ui-primary);
}
.response { padding-block: 32px; text-align: center; }
.response:last-child { padding-bottom: calc(36px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px))); }
.status-icon { display: block; width: fit-content; margin: 0 auto 16px; font-size: 2.75rem; color: var(--ui-primary); }
.done .status-icon { color: var(--success-text); }
.denied .status-icon { color: var(--ui-muted); }
.error .status-icon { color: var(--error-text); }
.timing .status-icon { color: var(--caution); }
.response h3 { font-size: 1.0625em; font-weight: 600; }
.response p { margin-top: 8px; }
.school-login-actions {
  flex: none;
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding-block: 14px 20px;
  border-top: var(--line);
}
.school-login-actions button {
  min-height: 48px;
  min-width: 0;
  flex: 1 1 7em;
  border-radius: 12px;
  border: 1px solid transparent;
  padding: 10px;
  font: inherit;
  font-weight: 600;
  white-space: normal;
  cursor: pointer;
}
.school-login-actions .primary { color: var(--on-primary); background: var(--ui-primary, #2563eb); }
.school-login-actions .secondary { color: var(--ui-text); background: var(--ui-surface-muted); border-color: var(--ui-border-strong); }
.school-login-actions button:is(:hover, :active) { filter: brightness(.92); }
.school-login-card :is(button, input):focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 3px; }
.school-login-body:focus-visible { outline: 2px solid var(--ui-primary); outline-offset: -2px; }
@media (prefers-reduced-motion: no-preference) {
  .spinning { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
}
@media (max-width: 600px), (pointer: coarse) and (max-height: 500px) {
  .school-login-card {
    --inset: clamp(16px, 5vw, 24px);
    margin: auto auto 0;
    width: 100%;
    max-width: 100%;
    border-radius: 22px 22px 0 0;
  }
  .school-login-card::before {
    content: '';
    flex: none;
    width: 36px;
    height: 4px;
    margin: 9px auto 0;
    border-radius: 2px;
    background: var(--ui-border-strong);
  }
  .school-login-head { padding-block: 12px 16px; }
  @media (prefers-reduced-motion: no-preference) {
    .school-login-card[open] { animation: enter-sheet 160ms ease-out; }
    @keyframes enter-sheet { from { opacity: .5; transform: translateY(12px); } }
  }
  .school-login-card > * {
    padding-inline: max(var(--inset), env(safe-area-inset-left, 0px)) max(var(--inset), env(safe-area-inset-right, 0px));
  }
  .school-login-actions { padding-bottom: calc(16px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px))); }
}
@media (max-height: 460px) {
  .school-login-head { padding-block: 10px; }
  .school-login-body { padding-block: 12px; }
  .school-login-actions { padding-block: 8px calc(8px + var(--app-safe-bottom, env(safe-area-inset-bottom, 0px))); }
}
</style>
