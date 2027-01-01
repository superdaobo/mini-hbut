<script setup lang="ts">
// SchoolLoginOverlay.vue —— goal-20「用 Mini-HBUT 登录」确认弹窗（新认证测试应用）。
//
// 由 overlayHost.ensureSchoolLoginOverlayMounted() 按需挂载一次；状态全部在 schoolLoginStore（深链 / 扫码 / 粘贴都走 openSchoolLogin）。
// 显示：来源、要共享的字段、钓鱼提示；确认后显示核验与签名进度，完成后说明本次是「首次核验」还是「复用」。

import { computed, ref, watch } from 'vue'
import { retainOverlayBack } from '../../platform/overlayBack'

import {
  SHARED_FIELD_LABELS,
  closeSchoolLogin,
  confirmSchoolLogin,
  denySchoolLogin,
  schoolLoginState as s,
  setRememberAppChecked
} from './schoolLoginStore'

const visible = computed(() => s.phase !== 'idle')
const dialog = ref<HTMLDialogElement>()
const title = ref<HTMLElement>()
const fallback = ref(false)
const iconFailed = ref(false)
const sdkLabels: Record<string, string> = {
  ...SHARED_FIELD_LABELS,
  first_party_game_account: '游戏账号关联信息',
  sub: '本应用专属编号',
  nickname: '昵称',
  avatar_url: '头像',
  bio: '个人简介'
}
const label = (field: string) =>
  Object.prototype.hasOwnProperty.call(sdkLabels, field) ? sdkLabels[field] : field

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
    const controls = Array.from(el.querySelectorAll<HTMLElement>('button, input'))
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
const fieldLabels = computed(() => s.sharedFields.map((field) => SHARED_FIELD_LABELS[field] || field))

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
    <dialog ref="dialog" class="school-login-card" role="dialog" :class="{ fallback }" aria-labelledby="school-login-title"
      aria-modal="true" @cancel.prevent="cancel">
      <template v-if="visible">
        <header class="school-login-head">
          <h2 id="school-login-title" ref="title" tabindex="-1" autofocus>用 Mini-HBUT 登录</h2>
        </header>

        <section v-if="s.phase === 'loading'" class="school-login-body" role="status">
          <p class="school-login-muted">正在检查登录请求和授权记录…</p>
          <button type="button" class="school-login-btn secondary" @click="closeSchoolLogin">取消</button>
        </section>

        <section v-else-if="s.phase === 'confirm'" class="school-login-body">
          <template v-if="s.card">
            <div class="app-info">
              <img v-if="s.card.icon && !iconFailed" :src="s.card.icon" alt=""
                referrerpolicy="no-referrer" @error="iconFailed = true" />
              <span v-else aria-hidden="true">{{ s.clientName.slice(0, 1) }}</span>
              <div>
                <strong>{{ s.clientName }}</strong>
                <div class="school-login-muted">运营方 · {{ s.card.operator }}</div>
              </div>
            </div>
            <p>{{ s.card.identity }}</p>
            <p class="school-login-muted">{{ s.card.incremental ? '仅需确认新增或变更的权限' : '将共享以下信息' }}</p>
            <dl>
              <template v-for="scope in s.card.scopes" :key="scope.scope">
                <dt>{{ scope.fields.map(label).join('、') }}</dt>
                <dd class="school-login-muted">{{ scope.purpose }}</dd>
              </template>
            </dl>
            <p v-if="s.card.game" class="school-login-muted">第一方游戏服务用核验学号和原玩家标识关联历史积分，网页不会获得学号。</p>
          </template>
          <template v-else>
            <p><strong>{{ s.clientName }}</strong> 请求使用你的 Mini-HBUT 身份登录。</p>
            <p class="school-login-muted">确认后将共享：</p>
            <ul class="school-login-fields">
              <li v-for="label in fieldLabels" :key="label">{{ label }}</li>
            </ul>
          </template>
          <p class="school-login-warn">只确认自己刚发起的登录。请勿确认别人发给你的二维码。</p>
          <p v-if="s.expiresIn > 0" class="school-login-muted">请求将在 {{ Math.ceil(s.expiresIn / 60) }} 分钟内过期</p>
          <label v-if="s.canRememberApp" class="school-login-remember">
            <input
              type="checkbox"
              :checked="s.rememberAppChecked"
              @change="handleRememberChange"
            />
            <span>记住此应用，下次从应用中心打开时自动同意（可随时在应用中心撤销）</span>
          </label>
          <div class="school-login-actions">
            <button type="button" class="school-login-btn secondary" @click="denySchoolLogin">拒绝</button>
            <button type="button" class="school-login-btn primary" @click="handleConfirmClick">{{ s.card ? '同意并登录' : '确认登录' }}</button>
          </div>
        </section>

        <section v-else-if="s.phase === 'approving'" class="school-login-body" role="status">
          <p v-if="s.autoApproved || s.card" class="school-login-muted">
            正在{{ s.autoApproved ? '恢复' : '确认' }}「{{ s.clientName }}」的登录，请稍候…
          </p>
          <p v-else class="school-login-muted">正在核验学号并用设备签名确认…</p>
          <p v-if="!s.card && !s.autoApproved" class="school-login-muted">首次在这台设备上使用时需要向学校核验，可能要等几秒。</p>
        </section>

        <section v-else-if="s.phase === 'done'" class="school-login-body">
          <p class="school-login-ok">
            {{ s.autoApproved ? `已为 ${s.clientName} 自动授权` : '已确认登录' }}
          </p>
          <p v-if="s.studentMasked">学号 {{ s.studentMasked }}</p>
          <p v-if="verifyText" class="school-login-muted">{{ verifyText }}</p>
          <p class="school-login-muted">回到发起登录的网页即可看到结果。</p>
          <div class="school-login-actions">
            <button type="button" class="school-login-btn primary" @click="closeSchoolLogin">完成</button>
          </div>
        </section>

        <section v-else-if="s.phase === 'denying'" class="school-login-body" role="status">
          <p class="school-login-muted">正在拒绝这次登录…</p>
        </section>

        <section v-else-if="s.phase === 'denied'" class="school-login-body">
          <p>已拒绝这次登录。</p>
          <div class="school-login-actions">
            <button type="button" class="school-login-btn primary" @click="closeSchoolLogin">关闭</button>
          </div>
        </section>

        <section v-else class="school-login-body">
          <p class="school-login-error" role="alert">{{ s.errorText }}</p>
          <div class="school-login-actions">
            <button type="button" class="school-login-btn primary" @click="closeSchoolLogin">关闭</button>
          </div>
        </section>
      </template>
    </dialog>
  </Teleport>
</template>

<style scoped>
.legacy-mask {
  position: fixed;
  inset: 0;
  z-index: 3000;
  background: rgba(0, 0, 0, 0.45);
}

.school-login-card:not([open]) { display: none; }

.school-login-card.fallback[open] {
  display: block;
  position: fixed;
  inset: 0;
  height: fit-content;
  z-index: 3001;
}

.school-login-card::backdrop {
  background: rgba(0, 0, 0, 0.45);
}

.school-login-card {
  box-sizing: border-box;
  width: min(26rem, 94vw);
  max-height: 88vh;
  max-height: 88dvh;
  overflow: auto;
  overflow-wrap: anywhere;
  overscroll-behavior: contain;
  margin: auto;
  border: 0;
  padding: 20px;
  border-radius: 16px;
  background: var(--ui-surface, var(--card-bg, #fff));
  color: var(--ui-text, var(--text-primary, #1d2430));
  box-shadow: 0 12px 40px rgba(0, 0, 0, 0.25);
}

@media (max-width: 600px), (pointer: coarse) and (max-height: 500px) {
  .school-login-card {
    margin: auto auto 0;
    width: 100%;
    max-width: 100%;
    border-radius: 22px 22px 0 0;
    padding-bottom: calc(18px + env(safe-area-inset-bottom, 0px));
    padding-inline: max(18px, env(safe-area-inset-left)) max(18px, env(safe-area-inset-right));
  }
}

.app-info {
  display: flex;
  align-items: center;
  gap: 12px;
  margin: 1rem 0;
}

.app-info img, .app-info > span {
  display: grid;
  place-items: center;
  flex: none;
  width: 48px;
  height: 48px;
  object-fit: cover;
  border-radius: 14px;
  background: #2459cb;
  color: white;
  font-size: 1.25rem;
}

dt { font-weight: 600; }
dd { margin: .2rem 0 .85rem; }

.school-login-head {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 12px;
}

.school-login-head h2 {
  margin: 0;
  font-size: 1.125rem;
  outline: none;
}

.school-login-body p {
  margin: 6px 0;
  line-height: 1.6;
}

.school-login-muted {
  color: var(--text-secondary, #596478);
  font-size: .925rem;
  line-height: 1.55;
}

.school-login-warn {
  color: #b45309;
  font-size: .9rem;
}

.school-login-ok {
  color: #15803d;
  font-weight: 600;
}

.school-login-error {
  color: #b91c1c;
}

.school-login-fields {
  margin: 4px 0 8px;
  padding-left: 20px;
}

.school-login-remember {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  margin-top: 10px;
  padding: 10px 12px;
  border-radius: 10px;
  background: color-mix(in oklab, var(--ui-primary, #2563eb) 8%, var(--card-bg, var(--ui-surface, #fff)) 92%);
  font-size: 13px;
  line-height: 1.5;
  color: var(--text-primary, var(--ui-text, #1d2430));
  cursor: pointer;
}

.school-login-remember input {
  margin-top: 3px;
  flex: 0 0 auto;
}

.school-login-actions {
  display: flex;
  flex-wrap: wrap;
  justify-content: flex-end;
  gap: 10px;
  margin-top: 16px;
}

.school-login-btn {
  flex: 1 1 6rem;
  min-height: 48px;
  min-width: 96px;
  padding: 10px 16px;
  border-radius: 10px;
  border: 1px solid transparent;
  font-size: 1rem;
  cursor: pointer;
}

.school-login-btn.primary {
  color: #fff;
  background: #2459cb;
}

.school-login-btn.secondary {
  color: inherit;
  background: transparent;
  border-color: var(--border-color, #d1d5db);
}
html.dark .school-login-card { background: #1c2432; color: #f1f5f9; }
html.dark .school-login-muted, html.dark .school-login-remember { color: #cbd5e1; }
html.dark .school-login-remember { background: #27354a; }
html.dark .school-login-error { color: #fda4af; }
html.dark .school-login-ok { color: #86efac; }
html.dark .school-login-warn { color: #fcd68a; }
</style>
