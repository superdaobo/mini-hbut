<script setup lang="ts">
import { computed, defineAsyncComponent, onActivated, onDeactivated, onScopeDispose, ref, watch } from 'vue'
import { isTauriRuntime } from '../../platform/native'
import { useLocale } from '../../utils/app_i18n'
import { useProfile } from './profile'
import { currentAccount } from './accountApi'
import { useAuthStore } from '../../stores/auth'
import { isViewAllowed } from '../../config/app_store_policy'
import { communityImport } from './communityImport'
import ProfilePreview from './ProfilePreview.vue'

const props = defineProps<{ online: boolean, teacher: boolean, demo: boolean }>()
const { t } = useLocale()
const unavailable = computed(() => {
  if (props.demo) return 'demo'
  if (props.teacher) return 'teacher'
  if (!props.online) return 'offline'
  // 现有绑定设备核验仅覆盖十位学号。其余用户仍可正常使用原有教务入口。
  if (useAuthStore().verifiedStudentId?.length === 9) return 'unsupportedIdentity'
  if (!isTauriRuntime()) return 'nativeOnly'
  return ''
})
const DeveloperCenter = defineAsyncComponent(() => import('./DeveloperCenter.vue'))
const developerOwner = computed(() => unavailable.value ? '' : currentAccount())
type Panel = 'profile' | 'developer'
const opened = ref<Panel>()
const canImport = isViewAllowed('forum', { isLoggedIn: true, isDemoSession: false })
let active = true
onScopeDispose(() => { active = false })
const loadLegacy = canImport ? communityImport(currentAccount(), () => active) : undefined
const {
  draft, saved, incoming, busy, notice, legacy, dirty, invalid, needsRefresh,
  refresh, save, pick, history, adopt
} = useProfile(loadLegacy)

let visible = true
onDeactivated(() => {
  visible = false
  if (opened.value === 'developer') opened.value = undefined
  if (legacy.value) void history('cancel')
})
onActivated(() => {
  visible = true
  if (opened.value === 'profile' && !incoming.value) void refresh()
})
watch(legacy, candidate => {
  // 预览返回时页面可能已经离开，不能把待确认操作留到下一次进入。
  if (!visible && candidate) void history('cancel')
})

async function toggle(which: Panel) {
  if (legacy.value) {
    await history('cancel')
    if (notice.value !== 'cancelled') return
  }
  opened.value = opened.value === which ? undefined : which
  if (opened.value === 'profile' && !incoming.value) void refresh()
}
watch(draft, () => { if (!needsRefresh.value && !busy.value) notice.value = '' }, { deep: true, flush: 'sync' })
</script>

<template>
  <section class="account-panel">
    <template v-if="unavailable">
      <strong>{{ t('account.profile') }}</strong>
      <p>{{ t('account.' + unavailable) }}</p>
    </template>
    <template v-else>
      <button class="heading" :aria-expanded="opened === 'profile'" :disabled="busy" @click="toggle('profile')">
        <span class="material-symbols-outlined" aria-hidden="true">badge</span>
        {{ t('account.profile') }}
        <span class="material-symbols-outlined" aria-hidden="true">{{ opened === 'profile' ? 'expand_less' : 'expand_more' }}</span>
      </button>
      <section v-if="opened === 'profile'" :aria-busy="busy">
        <p>{{ t('account.visibility') }}</p>
        <p v-if="busy || notice" role="status">{{ t('account.' + (busy ? 'working' : notice)) }}</p>
        <button v-if="!incoming && !legacy" :disabled="busy" @click="refresh(notice === 'verifyNeeded')">
          {{ t(notice === 'verifyNeeded' ? 'account.verify' : 'account.refresh') }}
        </button>
        <template v-if="saved">
          <h3>{{ t('account.preview') }}</h3>
          <ProfilePreview :fields="draft" />
          <template v-if="incoming">
            <h3>{{ t('account.newer') }}</h3>
            <ProfilePreview :fields="incoming" />
            <div class="actions">
              <button @click="adopt(incoming)">{{ t('account.discard') }}</button>
              <button @click="adopt(incoming, true)">{{ t('account.keep') }}</button>
            </div>
          </template>
          <template v-else-if="legacy">
            <h3>{{ t('account.legacyTitle') }}</h3>
            <ProfilePreview :fields="{ ...draft, nickname: legacy.nickname }" />
            <p>{{ t('account.legacyHint') }}</p>
            <div class="actions">
              <button @click="history('cancel')">{{ t('account.cancel') }}</button>
              <button class="primary" @click="history('confirm')">{{ t('account.import') }}</button>
            </div>
          </template>
          <fieldset v-else :disabled="busy">
            <label>{{ t('account.nickname') }}
              <input v-model="draft.nickname" autocomplete="off" :placeholder="t('account.default')" />
            </label>
            <label>{{ t('account.bio') }}
              <input v-model="draft.bio" autocomplete="off" />
            </label>
            <label>{{ t('account.avatar_url') }}
              <input type="file" accept="image/jpeg,image/png" @change="pick" />
            </label>
            <p :role="invalid ? 'alert' : undefined">{{ t(invalid ? 'account.invalid' : 'account.limits') }}</p>
            <div class="actions">
              <button v-if="draft.avatar_url" @click="draft.avatar_url = null">{{ t('account.remove') }}</button>
              <button v-if="loadLegacy && !saved.nickname && !dirty && !needsRefresh" @click="history('preview')">{{ t('account.legacy') }}</button>
              <button v-if="dirty && !needsRefresh" @click="adopt(saved)">{{ t('account.reset') }}</button>
              <button class="primary" :disabled="!dirty || invalid || needsRefresh" @click="save">{{ t('account.save') }}</button>
            </div>
          </fieldset>
        </template>
      </section>
      <template v-if="developerOwner">
        <button type="button" class="heading" :aria-expanded="opened === 'developer'"
          :disabled="busy" @click="toggle('developer')">
          <span class="material-symbols-outlined" aria-hidden="true">code</span>
          {{ t('developer.title') }}
          <span class="material-symbols-outlined" aria-hidden="true">{{ opened === 'developer' ? 'expand_less' : 'expand_more' }}</span>
        </button>
        <DeveloperCenter v-if="opened === 'developer'" :key="developerOwner" />
      </template>
    </template>
  </section>
</template>

<style scoped>
.account-panel {
  margin-block: 1rem;
  padding: .75rem 1rem;
  border-radius: 1.25rem;
  color: var(--ui-text, #182337);
  background: var(--ui-surface-card, var(--ui-surface, white));
  overflow-wrap: anywhere;
  line-height: 1.55;
  --line: var(--ui-border, #d3dae4);
}
html[data-ui-appearance='liquid-glass'] .account-panel {
  background: color-mix(in srgb, var(--ui-surface-card, var(--ui-surface)) 82%, transparent);
  backdrop-filter: blur(18px);
}
section, .heading + .heading { border-top: 1px solid var(--line); padding-block: .75rem; }
h3, p { margin: .5rem 0; }
p { font-size: .94rem; }
button, input {
  max-width: 100%;
  min-height: 2.75rem;
  font: inherit;
  color: inherit;
  background: transparent;
  border: 1px solid var(--line);
  border-radius: .85rem;
  padding: .5rem .8rem;
  box-sizing: border-box;
  white-space: normal;
}
button { cursor: pointer; }
button:disabled { opacity: .55; cursor: default; }
.heading {
  display: flex;
  align-items: center;
  gap: .6rem;
  width: 100%;
  font-weight: 600;
  padding-inline: 0;
  text-align: start;
  border: none;
  border-radius: 0;
}
.heading > :first-child { color: var(--ui-primary, #245bc4); }
.heading > :last-child { margin-inline-start: auto; }
.primary { background: var(--ui-primary, #245bc4); color: var(--ui-on-primary, #fff); }
fieldset { min-width: 0; border: none; padding: 0; margin: 0; }
label, input { display: block; width: 100%; margin-block: .5rem; }
.actions { display: flex; gap: .5rem; flex-wrap: wrap; margin-top: .75rem; }
</style>
