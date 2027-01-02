<script setup lang="ts">
import { onMounted } from 'vue'
import { useI18n } from '../../../utils/app_i18n'
import { useGrants } from '../../account/grants'

const { locale, t } = useI18n()
const { grants, target, notice, busy, refresh, revoke } = useGrants()
const time = (seconds: number) => new Date(seconds * 1000).toLocaleString(locale.value)
const fieldNames = ['nickname', 'avatar_url', 'bio', 'openid', 'verified_at', 'approved_at', 'sub', 'first_party_game_account']
const fieldName = (field: string) => fieldNames.includes(field) ? t('account.' + field) : field

onMounted(refresh)
</script>

<template>
  <section class="granted-apps" :aria-busy="busy">
    <div class="actions">
      <h2>{{ t('account.grants') }}</h2>
      <button type="button" :disabled="busy" @click="refresh(notice === 'verifyNeeded')">
        {{ t(notice === 'verifyNeeded' ? 'account.verify' : 'account.refresh') }}
      </button>
    </div>
    <p>{{ t('account.local') }}</p>
    <p v-if="busy || notice" role="status">{{ t('account.' + (busy ? 'working' : notice)) }}</p>
    <p v-if="grants?.length === 0">{{ t('account.empty') }}</p>
    <article v-for="g in grants" :key="g.app_id">
      <h3>{{ g.name }}</h3>
      <p>{{ g.operator }} · {{ g.app_id }}</p>
      <div v-for="s in g.scopes" :key="s.scope" class="scope">
        <strong>{{ s.purpose }}</strong>
        <p>{{ s.fields.map(fieldName).join(' · ') || s.scope }}</p>
      </div>
      <p>{{ t('account.approved_at') }} {{ time(g.approved_at) }}</p>
      <p>{{ t('account.last') }} {{ g.last_used_at === null ? t('account.never') : time(g.last_used_at) }}</p>
      <p v-if="g.expires_at !== null">{{ t('account.expires') }} {{ time(g.expires_at) }}</p>
      <template v-if="target === g">
        <p role="alert">{{ t('account.warning') }}</p>
        <div class="actions">
          <button type="button" :disabled="busy" @click="target = undefined">{{ t('account.cancel') }}</button>
          <button type="button" class="danger" :disabled="busy" @click="revoke">{{ t('account.confirm') }}</button>
        </div>
      </template>
      <button v-else type="button" :disabled="busy" @click="target = g">{{ t('account.revoke') }}</button>
    </article>
  </section>
</template>

<style scoped>
.granted-apps {
  margin: 16px;
  line-height: 1.55;
  overflow-wrap: anywhere;
  font-size: .94rem;
}
h2, h3 { margin: 0; font-size: 1.05rem; }
p { margin: .5rem 0; }
article {
  margin-top: 14px;
  padding: 16px;
  border-radius: 18px;
  background: var(--ui-surface-card, var(--ui-surface, white));
  border: 1px solid var(--ui-surface-border, rgba(148, 163, 184, .22));
}
.scope {
  padding-inline-start: .75rem;
  border-inline-start: 3px solid var(--ui-primary, #245bc4);
}
.actions {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: .5rem;
  flex-wrap: wrap;
}
button {
  max-width: 100%;
  min-height: 44px;
  padding: .5rem .8rem;
  border: 1px solid var(--ui-border, #d3dae4);
  border-radius: .85rem;
  background: transparent;
  color: inherit;
  font: inherit;
  white-space: normal;
  cursor: pointer;
}
button:disabled { opacity: .55; cursor: default; }
.danger { background: #ad2234; color: white; }
</style>
