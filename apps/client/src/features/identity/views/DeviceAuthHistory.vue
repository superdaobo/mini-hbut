<!--
  旧版设备记录（只读）：展示本机（签名设备）在 Identity 平台（id.湖北工业大学.com）
  批准过的 OAuth 授权历史 —— 哪个应用、何时授权、授权了哪些权限。
  数据源：GET /api/v1/app/devices/me/auth-history（设备签名认证，Rust identity_fetch_auth_history）。
-->
<script setup lang="ts">
import { computed, onMounted, onScopeDispose, ref } from 'vue'
import { fetchAuthHistory } from '../identityService'
import { IdentityServiceError, type IdentityAuthHistoryItem } from '../types'
import { showToast } from '../../../utils/toast'
// #795：响应式 t（locale 变化后模板即时重渲染）
import { useI18n } from '../../../utils/app_i18n'

const { t } = useI18n()

let active = true
onScopeDispose(() => { active = false })

type LoadState = 'loading' | 'ready' | 'error' | 'no_device'

const items = ref<IdentityAuthHistoryItem[]>([])
const loadState = ref<LoadState>('loading')
const errorMessage = ref('')
/** #777：错误态附加指引（如安全存储不可用的重启建议；空字符串表示无附加指引） */
const errorHint = ref('')
const loading = ref(false)

/** 相对时间（刚刚 / N 分钟前 / N 小时前 / N 天前 / 具体日期） */
const formatRelativeTime = (iso: string): string => {
  const t0 = new Date(iso).getTime()
  if (!Number.isFinite(t0)) return ''
  const diff = Date.now() - t0
  const minute = 60_000
  const hour = 60 * minute
  const day = 24 * hour
  if (diff < minute) return t('identity.history.time.just_now')
  if (diff < hour) return t('identity.history.time.minutes_ago').replace('{n}', String(Math.floor(diff / minute)))
  if (diff < day) return t('identity.history.time.hours_ago').replace('{n}', String(Math.floor(diff / hour)))
  if (diff < 7 * day) return t('identity.history.time.days_ago').replace('{n}', String(Math.floor(diff / day)))
  const d = new Date(t0)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`
}

/** 完整时间（用于详情行） */
const formatFullTime = (iso: string): string => {
  const d = new Date(iso)
  if (Number.isNaN(d.getTime())) return ''
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}:${pad(d.getSeconds())}`
}

/** 授权次数 */
const totalCount = computed(() => items.value.length)
/** 涉及的应用数（按应用名去重） */
const appCount = computed(() => new Set(items.value.map((i) => i.client.name)).size)
/** 最近授权时间 */
const lastTime = computed(() => (items.value[0] ? formatRelativeTime(items.value[0].approved_at) : '—'))

/** #777/#776：错误码 → 错误态下一步指引（无指引返回空字符串） */
const errorHintFor = (code: string): string => {
  switch (code) {
    case 'secure_storage_unavailable':
      return t('identity.history.hint.secure_storage_unavailable')
    case 'device_revoked':
      return t('identity.history.hint.device_revoked')
    case 'signature_rejected':
      return t('identity.history.hint.signature_rejected')
    case 'network_unavailable':
      return t('identity.history.hint.network_unavailable')
    case 'client_unavailable':
      return t('identity.history.hint.client_unavailable')
    case 'unknown':
      return t('identity.history.hint.unknown')
    default:
      return ''
  }
}

const load = async () => {
  loading.value = true
  loadState.value = 'loading'
  errorMessage.value = ''
  errorHint.value = ''
  try {
    items.value = await fetchAuthHistory()
    loadState.value = 'ready'
  } catch (err) {
    if (err instanceof IdentityServiceError && err.code === 'device_not_bound') {
      loadState.value = 'no_device'
      errorMessage.value = err.message
    } else {
      loadState.value = 'error'
      errorMessage.value = err instanceof IdentityServiceError ? err.message : t('identity.history.fallback.load_failed')
      // #776：按错误码给出「下一步指引」，而非统一「加载失败」
      if (err instanceof IdentityServiceError) {
        errorHint.value = errorHintFor(err.code)
      }
    }
  } finally {
    loading.value = false
  }
}

const handleRefresh = async () => {
  await load()
  if (active && loadState.value === 'ready') showToast(t('identity.history.toast.refreshed'))
}

onMounted(() => {
  void load()
})
</script>

<template>
  <div class="device-history" :aria-busy="loading">
    <div class="history-description">
      <p class="history-footnote">{{ t('identity.history.footnote') }}</p>
      <button type="button" class="history-refresh-btn" :aria-label="t('identity.history.refresh.aria')" :disabled="loading" @click="handleRefresh">
        <span class="material-symbols-outlined" aria-hidden="true" :class="{ spinning: loading }">refresh</span>
      </button>
    </div>

    <p v-if="loading" class="device-tip" role="status">{{ t('account.working') }}</p>

    <!-- 统计概览 -->
    <dl v-if="loadState === 'ready' && items.length > 0" class="device-stats">
      <div>
        <dt>{{ t('identity.history.stat.total') }}</dt>
        <dd>{{ totalCount }}</dd>
      </div>
      <div>
        <dt>{{ t('identity.history.stat.apps') }}</dt>
        <dd>{{ appCount }}</dd>
      </div>
      <div>
        <dt>{{ t('identity.history.stat.last') }}</dt>
        <dd>{{ lastTime }}</dd>
      </div>
    </dl>

    <section v-if="loadState === 'no_device'" class="device-tip" role="status">
      <span class="material-symbols-outlined" aria-hidden="true">devices</span>
      <h3>{{ t('identity.history.no_device.title') }}</h3>
      <p>{{ errorMessage }}</p>
      <p>{{ t('identity.history.no_device.desc') }}</p>
    </section>

    <section v-if="loadState === 'error'" class="device-tip" role="alert">
      <span class="material-symbols-outlined error" aria-hidden="true">error</span>
      <h3>{{ t('identity.history.error.title') }}</h3>
      <p>{{ errorMessage }}</p>
      <p v-if="errorHint">{{ errorHint }}</p>
      <button type="button" class="history-retry-btn" @click="load">{{ t('identity.history.error.retry') }}</button>
    </section>

    <section v-if="loadState === 'ready' && items.length === 0" class="device-tip" role="status">
      <span class="material-symbols-outlined" aria-hidden="true">history</span>
      <p>{{ t('identity.history.empty') }}</p>
    </section>

    <section v-if="loadState === 'ready' && items.length > 0">
      <article v-for="item in items" :key="item.request_id">
        <header>
          <h3>{{ item.client.name || t('identity.history.app.unnamed') }}</h3>
          <span v-if="item.client.is_test" class="history-test-badge">{{ t('identity.history.badge.test') }}</span>
          <span class="relative-time">{{ formatRelativeTime(item.approved_at) }}</span>
        </header>
        <p v-if="item.client.homepage_host">{{ item.client.homepage_host }}</p>
        <ul v-if="item.scopes.length">
          <li v-for="scope in item.scopes" :key="scope.id" class="history-scope-tag"
            :class="{ 'history-scope-tag--sensitive': scope.risk === 'sensitive' }">
            <span v-if="scope.risk === 'sensitive'" class="material-symbols-outlined"
              role="img" :aria-label="t('identity.scope.group.sensitive')">warning</span>
            {{ scope.label }}
          </li>
        </ul>
        <time :datetime="item.approved_at">{{ formatFullTime(item.approved_at) }}</time>
      </article>
    </section>
  </div>
</template>

<style scoped>
.device-history { color: var(--ui-muted); font-size: var(--record-note, .875rem); }
html:is(.dark, [data-theme='graphite_night']) .device-history {
  --ui-primary: #60a5fa;
  --danger-text: #fda4af;
}
.history-description {
  display: flex;
  align-items: flex-start;
  gap: 12px;
  padding: 4px 0 14px;
  font-size: var(--record-caption, .8125rem);
}
.device-history .history-footnote { color: inherit; }
button {
  min-height: 44px;
  min-width: 44px;
  border-radius: 10px;
  border: none;
  background: var(--ui-surface-muted);
  color: var(--ui-primary);
  font: inherit;
  font-weight: 600;
  cursor: pointer;
}
button:disabled { cursor: default; opacity: .55; }
button:enabled:is(:hover, :active) { background: var(--ui-primary-soft); }
.history-refresh-btn { display: grid; place-items: center; flex: none; margin-inline-start: auto; }
.history-retry-btn { margin-top: 10px; padding-inline: 24px; }
@media (prefers-reduced-motion: no-preference) {
  .spinning { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
}
.device-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 12px;
  padding: 14px;
  background: var(--ui-surface-subtle);
  border-radius: 12px;
}
.device-stats div { flex: 1 1 4.5rem; }
.device-stats div:last-child { flex-grow: 1.8; }
.device-stats dt { font-size: var(--record-caption, .8125rem); }
.device-stats dd, h3 { color: var(--ui-text); font-size: calc(1rem * var(--ui-font-scale, 1)); font-weight: 600; }
.device-tip { padding: 1.5rem .75rem; text-align: center; }
.device-tip > span { font-size: 2rem; margin-bottom: 6px; }
.device-tip p { margin: 6px auto 0; max-width: 26rem; }
.error { color: var(--danger-text, #b42336); }
article { padding-block: 16px; }
article + article { border-top: var(--line, 1px solid var(--ui-surface-border, #d7e0eb)); }
header, ul, li { display: flex; align-items: center; gap: 6px; }
header, ul { flex-wrap: wrap; }
ul { margin-top: 10px; list-style: none; }
.relative-time { margin-inline-start: auto; }
time { display: block; margin-top: 8px; font-size: var(--record-caption, .8125rem); font-variant-numeric: tabular-nums; }
.history-scope-tag, .history-test-badge {
  font-size: var(--record-caption, .8125rem);
  border-radius: 6px;
  padding: 3px 7px;
  background: var(--ui-surface-muted);
  color: var(--ui-text-secondary);
}
.history-test-badge { background: #fff2ce; color: #865700; }
.history-scope-tag--sensitive { color: var(--danger-text, #b42336); background: #ffe9ed; }
html:is(.dark, [data-theme='graphite_night']) .history-scope-tag--sensitive { color: #fda4af; background: #402633; }
html:is(.dark, [data-theme='graphite_night']) .history-test-badge { color: #fcd68a; background: #453621; }
.history-scope-tag .material-symbols-outlined { font-size: 1rem; }
</style>
