<script setup lang="ts">
import { computed, onMounted } from 'vue'
import { useI18n } from '../../../utils/app_i18n'
import { useGrants } from '../../account/grants'

const { locale, t } = useI18n()
const { grants, target, notice, busy, refresh, revoke } = useGrants()
const loading = computed(() => !grants.value && (busy.value || !notice.value))
const failed = computed(() => !grants.value && !loading.value && notice.value !== 'verifyNeeded')
const time = (seconds: number) => new Date(seconds * 1000).toLocaleString(locale.value)
const fieldNames = ['nickname', 'avatar_url', 'openid', 'verified_at', 'approved_at', 'sub', 'first_party_game_account']
const fieldName = (field: string) => field === 'bio'
  ? t('developer.profile_bio')
  : fieldNames.includes(field) ? t('account.' + field) : field

onMounted(refresh)
</script>

<template>
  <section class="granted-apps" :aria-busy="busy || loading">
    <div class="grants-heading">
      <h2>{{ t('account.grants') }}</h2>
      <button v-if="grants" type="button" class="refresh" :disabled="busy" @click="refresh()">
        <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        <span>{{ t('account.refresh') }}</span>
      </button>
    </div>

    <p v-if="grants?.length" class="local-note">
      <span class="material-symbols-outlined" aria-hidden="true">info</span>
      {{ t('account.local') }}
    </p>
    <div v-if="!grants" class="grant-state" :class="{ failed }" :role="failed ? 'alert' : 'status'">
      <span class="material-symbols-outlined state-icon" aria-hidden="true">
        <span v-if="loading" class="spinning">progress_activity</span>
        <template v-else>{{ failed ? 'error' : 'verified_user' }}</template>
      </span>
      <h3 v-if="failed">{{ t(notice === 'revokeError' ? 'notify.status.statusUnknown' : 'identity.history.error.title') }}</h3>
      <p>{{ t('account.' + (loading ? 'working' : notice)) }}</p>
      <button v-if="notice === 'verifyNeeded'" type="button" class="verify" :disabled="busy" @click="refresh(true)">
        {{ t('account.verify') }}
      </button>
      <!-- 撤回结果未知时同样只重新读取列表，绝不重放撤回请求。 -->
      <button v-else-if="failed" type="button" class="verify" @click="refresh()">
        {{ t(notice === 'revokeError' ? 'account.refresh' : 'identity.history.error.retry') }}
      </button>
    </div>
    <template v-else>
      <p v-if="notice" class="notice" role="status">
        <span class="material-symbols-outlined" aria-hidden="true">check_circle</span>
        {{ t('account.' + notice) }}
      </p>
      <div v-if="!grants.length" class="grant-state empty" role="status">
        <span class="material-symbols-outlined state-icon" aria-hidden="true">shield</span>
        <h3>{{ t('account.empty') }}</h3>
        <p>{{ t('account.local') }}</p>
      </div>

      <article v-for="g in grants" :key="g.app_id">
        <header class="app-heading">
          <span class="initial" aria-hidden="true">{{ Array.from(g.name.trim())[0] }}</span>
          <div>
            <h3><bdi>{{ g.name }}</bdi></h3>
            <p>{{ t('developer.operator') }} · <bdi>{{ g.operator }}</bdi></p>
            <p class="app-id"><bdi>{{ g.app_id }}</bdi></p>
          </div>
        </header>
        <dl class="permissions">
          <div v-for="s in g.scopes" :key="s.scope">
            <dt>{{ s.fields.map(fieldName).join(' · ') || s.scope }}</dt>
            <dd>{{ s.purpose }}</dd>
          </div>
        </dl>
        <dl class="times">
          <div>
            <dt>{{ t('account.approved_at') }}</dt>
            <dd>{{ time(g.approved_at) }}</dd>
          </div>
          <div>
            <dt>{{ t('account.last') }}</dt>
            <dd>{{ g.last_used_at === null ? t('account.never') : time(g.last_used_at) }}</dd>
          </div>
          <div v-if="g.expires_at !== null">
            <dt>{{ t('account.expires') }}</dt>
            <dd>{{ time(g.expires_at) }}</dd>
          </div>
        </dl>
        <div v-if="target === g" class="confirmation">
          <p role="alert">
            <span class="material-symbols-outlined" aria-hidden="true">warning</span>
            {{ t('account.warning') }}
          </p>
          <div class="actions">
            <button type="button" :disabled="busy" @click="target = undefined">{{ t('account.cancel') }}</button>
            <button type="button" class="danger" :disabled="busy" @click="revoke">
              {{ t(busy ? 'account.working' : 'account.confirm') }}
            </button>
          </div>
        </div>
        <button v-else type="button" class="revoke" :disabled="busy"
          :aria-label="t('account.revoke') + ' · ' + g.name" @click="target = g">
          {{ t('account.revoke') }}
        </button>
      </article>
    </template>

  </section>
</template>

<style scoped>
.granted-apps {
  --danger-surface: #fff1f2;
  --success-text: #08724d;
  --on-primary: #fff;
  padding-top: 12px;
  overflow-wrap: anywhere;
}
html:is(.dark, [data-theme='graphite_night']) .granted-apps {
  --ui-primary: #60a5fa;
  --on-primary: #0b1930;
  --danger-text: #fda4af;
  --danger-surface: #402633;
  --success-text: #86efac;
}
.grants-heading, .app-heading, .notice, .actions, .local-note {
  display: flex;
  gap: 10px;
  align-items: center;
}
.grants-heading { justify-content: space-between; flex-wrap: wrap; min-height: 44px; }
h2, h3, dt { font-weight: 650; }
h2 { font-size: 1.25em; }
h3 { font-size: 1.125em; }
p, dd { color: var(--ui-muted); font-size: var(--record-note, .875rem); }
button {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  min-height: 44px;
  min-width: 0;
  max-width: 100%;
  padding: 8px 14px;
  border: 0;
  border-radius: 11px;
  background: var(--ui-surface-muted);
  color: var(--ui-text);
  font: inherit;
  font-size: var(--record-body, .9375rem);
  font-weight: 600;
  white-space: normal;
  cursor: pointer;
}
button:disabled { opacity: .55; cursor: default; }
button:enabled:is(:hover, :active) { filter: brightness(.92); }
.refresh, .revoke {
  background: transparent;
  color: var(--ui-primary);
  padding-inline: 8px;
  margin-inline-end: -8px;
}
.refresh .material-symbols-outlined { font-size: 1.25rem; }
.refresh:enabled:is(:hover, :active), .revoke:enabled:is(:hover, :active) { background: var(--ui-surface-muted); }
@media (prefers-reduced-motion: no-preference) {
  .spinning { animation: spin 1s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }
}
.grant-state {
  min-height: 14rem;
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: center;
  gap: 14px;
  text-align: center;
  padding: 32px 12px;
}
.grant-state p { max-width: 25rem; font-size: var(--record-body, .9375rem); }
.grant-state h3 + p { margin-top: -6px; }
.empty { min-height: clamp(15rem, 40vh, 22rem); }
.initial, .state-icon {
  display: grid;
  place-items: center;
  flex: none;
  background: var(--ui-primary-soft);
  color: var(--ui-primary);
}
.state-icon { width: 76px; height: 76px; border-radius: 50%; font-size: 38px; }
.failed .state-icon { background: var(--danger-surface); color: var(--danger-text, #b42336); }
.verify { background: var(--ui-primary, #2563eb); color: var(--on-primary); min-width: min(8rem, 100%); }
.notice { padding-block: 10px; color: var(--success-text); }
article { padding: 18px 0 6px; border-top: var(--line, 1px solid var(--ui-surface-border, #d7e0eb)); }
.app-heading { gap: 13px; }
.initial { width: 48px; height: 48px; border-radius: 14px; font-size: 1.35rem; font-weight: 650; }
.app-id { font: 400 var(--record-caption, .8125rem)/1.5 ui-monospace, Consolas, monospace; }
.permissions {
  margin-block: 16px;
  padding-inline-start: 12px;
  border-inline-start: 3px solid var(--ui-primary-soft-strong);
}
.permissions div + div { margin-top: 10px; }
.permissions dt { font-size: var(--record-body, .9375rem); }
.permissions dd { margin-top: 2px; }
.times div {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  justify-content: space-between;
  margin-block: 5px;
}
.times dt { color: var(--ui-muted); font-size: var(--record-note, .875rem); font-weight: 400; }
.times dd { color: var(--ui-text-secondary); font-variant-numeric: tabular-nums; }
.revoke { display: flex; margin-inline-start: auto; color: var(--danger-text, #b42336); }
.confirmation { margin: 16px 0 12px; padding: 14px; border-radius: 12px; background: var(--danger-surface); }
.confirmation p { display: flex; gap: 8px; align-items: flex-start; color: var(--danger-text, #b42336); }
.confirmation .material-symbols-outlined { font-size: 1.25rem; }
.actions { margin-top: 12px; flex-wrap: wrap; }
.actions button { flex: 1 1 5rem; }
.actions .danger { flex: 2 1 10rem; background: #b42336; color: white; }
.local-note { align-items: flex-start; margin-block: 4px 16px; font-size: var(--record-caption, .8125rem); }
.local-note .material-symbols-outlined { font-size: 1.125rem; }
</style>
