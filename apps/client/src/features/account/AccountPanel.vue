<script setup lang="ts">
import { computed, onScopeDispose, ref, shallowRef, watch } from 'vue'
import { isTauriRuntime } from '../../platform/native'
import { useLocale } from '../../utils/app_i18n'
import { useProfile } from './profile'
import { currentAccount } from './accountApi'
import { useAuthStore } from '../../stores/auth'
import { isViewAllowed } from '../../config/app_store_policy'
import { communityImport } from './communityImport'
import ProfilePreview from './ProfilePreview.vue'

const props = defineProps<{ online: boolean, teacher: boolean, demo: boolean, section: string }>()
const { t } = useLocale()
const unavailable = computed(() => {
  if (props.demo) return 'demo'
  if (props.teacher) return 'teacher'
  if (!props.online) return 'offline'
  // 现有绑定设备核验仅覆盖十位学号。其余用户仍可正常使用原有教务入口。
  if (useAuthStore().verifiedStudentId?.length === 9) return 'unsupportedIdentity'
  if (!isTauriRuntime() || !currentAccount()) return 'nativeOnly'
  return ''
})
const developerFailed = ref(false)
const DeveloperCenter = shallowRef<typeof import('./DeveloperCenter.vue')['default']>()
async function loadDeveloper() {
  developerFailed.value = false
  try {
    DeveloperCenter.value = (await import('./DeveloperCenter.vue')).default
  } catch {
    developerFailed.value = true
  }
}
watch(() => props.section === 'developer' && !unavailable.value, visible => {
  if (visible && !DeveloperCenter.value) void loadDeveloper()
}, { immediate: true })
const owner = currentAccount()
const canImport = isViewAllowed('forum', { isLoggedIn: true, isDemoSession: false })
let active = true
onScopeDispose(() => { active = false })
const loadLegacy = canImport && owner ? communityImport(owner, () => active) : undefined
const {
  draft, saved, incoming, busy, notice, legacy, dirty, invalid, needsRefresh,
  refresh, save, pick, history, adopt
} = useProfile(loadLegacy)

const nicknameLength = computed(() => Array.from(draft.value.nickname || '').length)
const bioLength = computed(() => Array.from(draft.value.bio || '').length)
const feedback = computed(() => {
  if (busy.value) return { tone: 'working', icon: 'refresh' }
  if (['saved', 'imported'].includes(notice.value)) return { tone: 'success', icon: 'check_circle' }
  if (['cancelled', 'noCandidate', 'alreadySet', 'verifyNeeded'].includes(notice.value)) {
    return { tone: 'info', icon: 'info' }
  }
  return { tone: 'failure', icon: 'error' }
})

// 分区切换保留普通草稿，离开时取消一次性导入预览，包括迟到的结果。
const editing = computed(() => props.section === 'profile' && !unavailable.value)
watch(editing, visible => {
  if (visible && !saved.value) void refresh()
  if (!visible && legacy.value) void history('cancel')
}, { immediate: true })
watch(legacy, candidate => {
  if (!editing.value && candidate) void history('cancel')
})
watch(draft, () => {
  if (!needsRefresh.value && !busy.value) notice.value = ''
}, { deep: true, flush: 'sync' })
</script>

<template>
  <section v-if="section !== 'school'" class="account-panel">
    <div v-if="unavailable" class="unavailable" role="status">
      <span class="material-symbols-outlined" aria-hidden="true">lock</span>
      <strong>{{ t(section === 'developer' ? 'developer.title' : 'account.profile') }}</strong>
      <p>{{ t('account.' + unavailable) }}</p>
    </div>
    <template v-else-if="section === 'developer'">
      <div v-if="developerFailed" class="unavailable" role="alert">
        <p>{{ t('account.readError') }}</p>
        <button type="button" @click="loadDeveloper">{{ t('account.refresh') }}</button>
      </div>
      <DeveloperCenter v-else-if="DeveloperCenter" :key="owner" />
      <p v-else role="status">{{ t('account.working') }}</p>
    </template>
    <section v-else :aria-busy="busy" :aria-label="t('account.profile')" class="editor">
      <div v-if="saved" class="preview-row">
        <ProfilePreview :fields="draft" :editable="!incoming && !legacy" :disabled="busy" @pick="pick"
          @remove="draft.avatar_url = null" />
        <button v-if="!incoming && !legacy && !needsRefresh && notice !== 'verifyNeeded'"
          type="button" class="reload" :disabled="busy" :aria-label="t('account.refresh')" @click="refresh()">
          <span class="material-symbols-outlined" aria-hidden="true">refresh</span>
        </button>
      </div>
      <p v-if="busy || notice" class="notice" :class="feedback.tone"
        :role="feedback.tone === 'failure' ? 'alert' : 'status'">
        <span class="material-symbols-outlined" aria-hidden="true">{{ feedback.icon }}</span>
        {{ t('account.' + (busy ? 'working' : notice)) }}
      </p>
      <button v-if="!busy && !incoming && !legacy && (!saved || needsRefresh || notice === 'verifyNeeded')"
        type="button" class="primary" @click="refresh(notice === 'verifyNeeded')">
        {{ t(notice === 'verifyNeeded' ? 'account.verify' : 'account.refresh') }}
      </button>

      <template v-if="saved">
        <section v-if="incoming" class="comparison">
          <h3>{{ t('account.newer') }}</h3>
          <ProfilePreview :fields="incoming" />
          <div class="actions">
            <button type="button" @click="adopt(incoming)">{{ t('account.discard') }}</button>
            <button type="button" class="primary" @click="adopt(incoming, true)">{{ t('account.keep') }}</button>
          </div>
        </section>
        <section v-else-if="legacy" class="comparison">
          <h3>{{ t('account.legacyTitle') }}</h3>
          <ProfilePreview :fields="{ ...draft, nickname: legacy.nickname }" />
          <p>{{ t('account.legacyHint') }}</p>
          <div class="actions">
            <button type="button" @click="history('cancel')">{{ t('account.cancel') }}</button>
            <button type="button" class="primary" @click="history('confirm')">{{ t('account.import') }}</button>
          </div>
        </section>
        <form v-else @submit.prevent="save">
          <fieldset :disabled="busy">
            <label>
              <span>{{ t('account.nickname') }}</span>
              <small :class="{ exceeded: nicknameLength > 32 }">{{ nicknameLength }}/32</small>
              <input v-model="draft.nickname" autocomplete="off" :placeholder="t('account.default')"
                :aria-invalid="nicknameLength > 32" aria-describedby="profile-limits" />
            </label>
            <label>
              <span>{{ t('account.bio') }}</span>
              <small :class="{ exceeded: bioLength > 160 }">{{ bioLength }}/160</small>
              <textarea v-model="draft.bio" rows="3" autocomplete="off" @keydown.enter.prevent
                :aria-invalid="bioLength > 160" aria-describedby="profile-limits" />
            </label>
            <p id="profile-limits" :role="invalid ? 'alert' : undefined">{{ t(invalid ? 'account.invalid' : 'account.limits') }}</p>
            <p class="sharing">
              <span class="material-symbols-outlined" aria-hidden="true">lock</span>
              {{ t('account.visibility') }}
            </p>
            <div class="actions">
              <button v-if="dirty && !needsRefresh" type="button" @click="adopt(saved)">{{ t('account.reset') }}</button>
              <button type="submit" class="primary" :disabled="!dirty || invalid || needsRefresh">{{ t('account.save') }}</button>
            </div>
            <div class="secondary">
              <button v-if="loadLegacy && !saved.nickname && !dirty && !needsRefresh" type="button" @click="history('preview')">{{ t('account.legacy') }}</button>
            </div>
          </fieldset>
        </form>
      </template>
    </section>
  </section>
</template>

<style scoped>
.account-panel {
  --line: var(--ui-surface-border, #cbd5e1);
  color: var(--ui-text);
  overflow-wrap: anywhere;
  line-height: 1.5;
}
.editor { display: grid; gap: 1rem; grid-template-columns: minmax(0, 1fr); }
.preview-row { position: relative; }
.preview-row .reload { position: absolute; top: 0; right: 0; }
.comparison {
  display: grid;
  gap: 1rem;
  padding: 1rem;
  border: 1px solid var(--line);
  border-radius: 1rem;
  background: var(--ui-surface-subtle);
}
.editor button, .unavailable button {
  border: none;
  background: transparent;
  font: inherit;
  font-weight: 600;
  color: var(--ui-primary);
  min-height: 44px;
  padding: .625rem;
  cursor: pointer;
  border-radius: .875rem;
  overflow-wrap: anywhere;
}
.editor .reload { flex: none; width: 44px; display: grid; place-items: center; }
.editor button:not(:disabled):hover, .editor button:not(:disabled):active {
  background: color-mix(in srgb, var(--ui-primary) 10%, transparent);
}
.editor button.primary { color: var(--profile-on-accent, #fff); background: var(--ui-primary); min-height: 48px; }
.editor button.primary:not(:disabled):is(:hover, :active) {
  background: color-mix(in srgb, var(--ui-primary) 90%, var(--ui-text));
}
.editor button:disabled { cursor: default; color: var(--ui-text-secondary); }
.editor .primary:disabled { background: var(--ui-surface-muted); color: var(--ui-text-secondary); }
.editor button:focus-visible, .editor :is(input, textarea):focus-visible {
  outline: 2px solid var(--ui-primary);
  outline-offset: 2px;
}
.unavailable { display: grid; justify-items: center; gap: .6rem; text-align: center; padding: 3rem 1rem; }
.unavailable .material-symbols-outlined { font-size: 2rem; color: var(--ui-primary); }
h3, p { margin: 0; }
h3 { font-size: 1rem; }
p, small { font-size: .875rem; color: var(--ui-text-secondary); }
.sharing, .notice {
  display: flex;
  gap: .625rem;
  padding: .75rem .875rem;
  align-items: flex-start;
  border-radius: .875rem;
  background: var(--ui-surface-subtle);
}
.sharing { margin-top: 1rem; }
.sharing span, .notice span { flex: none; font-size: 1.2rem; margin-top: .06rem; }
.sharing span { color: var(--ui-primary); }
.notice {
  color: var(--ui-text);
  font-weight: 500;
  background: color-mix(in srgb, currentColor 6%, var(--ui-surface-card, white));
}
.notice.success { color: var(--profile-success, #08724d); }
.notice.working span, .notice.info span { color: var(--ui-primary); }
[role=alert], .exceeded, .unavailable[role=alert] p { color: var(--profile-error, #b42336); }
@media (prefers-reduced-motion: no-preference) {
  .working span { animation: account-refresh 1s linear infinite; }
}
@keyframes account-refresh { to { transform: rotate(360deg); } }
fieldset { margin: 0; padding: 0; min-width: 0; border: none; }
label { display: grid; grid-template-columns: 1fr auto; align-items: baseline; gap: .5rem; margin-bottom: 1rem; }
label span { font-weight: 600; }
small { font-variant-numeric: tabular-nums; }
.editor input, .editor textarea {
  grid-column: 1 / -1;
  box-sizing: border-box;
  width: 100%;
  min-width: 0;
  min-height: 48px;
  padding: .75rem .875rem;
  border-radius: .75rem;
  border: 1px solid var(--line);
  background: var(--ui-surface-subtle);
  color: inherit;
  font: inherit;
  resize: vertical;
}
.actions, .secondary { display: flex; flex-wrap: wrap; gap: .5rem; justify-content: center; }
form .actions { margin-top: 1rem; }
.editor :is(input, textarea)[aria-invalid=true] {
  border-color: var(--profile-error, #b42336);
  outline-color: var(--profile-error, #b42336);
}
.exceeded { font-weight: 700; }
.actions button { flex: 1 1 7rem; min-width: 0; }
.secondary:not(:empty) { margin-top: .375rem; }
.secondary button { font-size: .875rem; }
</style>
