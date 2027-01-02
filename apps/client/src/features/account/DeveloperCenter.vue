<script setup lang="ts">
import { computed, onDeactivated, onMounted, onScopeDispose, ref, watch } from 'vue'
import { getCurrentNativeWindow } from '../../platform/native'
import { useLocale } from '../../utils/app_i18n'
import { currentAccount } from './accountApi'
import { environments, scopes, useDeveloper } from './developer'

const { t, locale } = useLocale()
const dialog = ref<HTMLDialogElement>()
const output = ref<HTMLElement>()
const input = ref<HTMLInputElement>()
const label = (key: string) => t('developer.' + key)
const time = (at: number) => new Date(at * 1000).toLocaleString(locale.value)

// 密钥仅短暂存在于弹窗文本或测试输入框中，不进响应式模型、剪贴板或持久缓存。
function clearSensitive() {
  if (input.value) input.value.value = ''
  if (output.value) output.value.textContent = ''
  if (dialog.value?.open) dialog.value.close()
}
function reveal(value: string) {
  if (document.hidden || !dialog.value || !output.value || !dialog.value.showModal) throw new Error('hidden')
  dialog.value.showModal()
  output.value.textContent = value
}
const {
  owner, apps, app, editing, draft, operation, env, callback, requested, sample,
  busy, needsRefresh, notice, refresh, choose, edit, submit, begin, confirm, cancel, suspend, dispose
} = useDeveloper(reveal, clearSensitive)
const feedback = computed(() => {
  if (busy.value) return 'working'
  return ['stopped', 'rotated', 'submitted'].includes(notice.value) ? 'success' : 'failure'
})

function execute() {
  // 不支持弹窗的旧宿主必须在更换前停止，否则旧密钥已失效而新密钥无法交付。
  if (operation.value === 'rotate' && typeof dialog.value?.showModal !== 'function') {
    notice.value = 'upgrade'
    return
  }
  const credential = input.value?.value
  if (input.value) input.value.value = ''
  void confirm(credential)
}

watch(currentAccount, value => { if (value !== owner) dispose() }, { flush: 'sync' })
const hidden = () => { if (document.hidden) suspend() }
let stopped = false
let unlisten: (() => void) | undefined
onMounted(() => {
  document.addEventListener('visibilitychange', hidden)
  window.addEventListener('pagehide', suspend)
  window.addEventListener('blur', suspend)
  void getCurrentNativeWindow().then(async win => {
    if (!win || stopped) return
    const stop = await win.onFocusChanged(event => { if (!event.payload) suspend() })
    if (stopped) stop()
    else unlisten = stop
  }).catch(() => { /* 无原生焦点事件时仍监听文档和窗口。 */ })
  void refresh()
})
onDeactivated(suspend)
onScopeDispose(() => {
  stopped = true
  dispose()
  document.removeEventListener('visibilitychange', hidden)
  window.removeEventListener('pagehide', suspend)
  window.removeEventListener('blur', suspend)
  unlisten?.()
})
</script>

<template>
  <section class="developer" :aria-label="label('title')" :aria-busy="busy">
    <header>
      <strong>{{ app?.proposal.name || (editing ? label('new') : label('mine')) }}</strong>
      <button v-if="app && !operation && !editing" type="button" :disabled="busy" @click="choose()">{{ label('back') }}</button>
      <button v-if="!operation && !editing" type="button" :disabled="busy" @click="refresh">{{ t('account.refresh') }}</button>
    </header>
    <p v-if="busy || notice" class="feedback" :class="feedback" :role="feedback === 'failure' ? 'alert' : 'status'">
      <span class="material-symbols-outlined" aria-hidden="true">{{ busy ? 'refresh' : feedback === 'success' ? 'check_circle' : 'error' }}</span>
      {{ busy ? t('account.working') : label(notice) }}
    </p>

    <form v-if="editing" autocomplete="off" @submit.prevent="submit">
      <fieldset :disabled="busy">
        <label>{{ label('name') }}<input v-model="draft.name" required /></label>
        <label>{{ label('description') }}<textarea v-model="draft.description" required rows="2" /></label>
        <label>{{ label('operator') }}<input v-model="draft.operator" required /></label>
        <label>{{ label('launch') }}<input v-model="draft.launch_url" type="url" inputmode="url" required /></label>
        <label>{{ label('callback') }}<input v-model="draft.callback" type="url" inputmode="url" required /></label>
        <p>{{ label('urlError') }}</p>
        <h4>{{ label('purposes') }}</h4>
        <div v-for="scope in scopes" :key="scope">
          <label class="option">
            <input type="checkbox" :checked="scope in draft.purposes" :disabled="scope === 'openid'"
              @change="scope in draft.purposes ? delete draft.purposes[scope] : draft.purposes[scope] = ''" />
            {{ label(scope) }} · {{ scope }}
          </label>
          <label v-if="scope in draft.purposes">{{ label('purpose') }}
            <input v-model="draft.purposes[scope]" :aria-label="label(scope) + ' ' + label('purpose')" required />
          </label>
        </div>
        <p>{{ label('review') }}</p>
        <div class="buttons">
          <button type="button" @click="cancel">{{ t('account.cancel') }}</button>
          <button class="primary" type="submit">{{ label('submit') }}</button>
        </div>
      </fieldset>
    </form>

    <template v-else-if="app">
      <p><strong>{{ label(app.state) }}</strong> · {{ label(app.listed ? 'listed' : 'unlisted') }} · v{{ app.version }}</p>
      <p>{{ app.app_id }}</p>
      <p v-if="app.reason">{{ label('reason') }} · {{ app.reason }}</p>

      <form v-if="operation" autocomplete="off" @submit.prevent="execute">
        <fieldset :disabled="busy">
          <h4>{{ label(env) }} · {{ label(operation) }}</h4>
          <p>{{ label(operation + 'Hint') }}</p>
          <label v-if="env === 'sandbox' && operation !== 'disable'">
            {{ label('sandboxCallback') }}
            <input v-model="callback" type="url" inputmode="url" :required="operation === 'probe'" />
          </label>
          <template v-if="operation === 'probe'">
            <label>{{ label('testSecret') }}
              <input ref="input" type="password" autocomplete="new-password" :spellcheck="false" required />
            </label>
            <template v-for="scope in scopes" :key="scope">
              <label v-if="scope in app.proposal.purposes" class="option">
                <input v-model="requested" type="checkbox" :value="scope" :disabled="scope === 'openid'" />
                {{ label(scope) }}
              </label>
            </template>
          </template>
          <div class="buttons">
            <button type="button" @click="cancel">{{ t('account.cancel') }}</button>
            <button type="submit" :class="operation === 'disable' ? 'danger' : 'primary'">{{ label('confirm') }} · {{ label(operation) }}</button>
          </div>
        </fieldset>
      </form>

      <template v-else>
        <div v-if="sample" role="status"><h4>{{ label('sample') }}</h4><pre>{{ sample }}</pre></div>
        <details v-for="source in (['proposal', 'live'] as const)" v-show="app[source]" :key="source">
          <summary>{{ label(source === 'live' ? 'published' : 'proposal') }}</summary>
          <template v-if="app[source]">
            <p>{{ app[source].name }} · {{ app[source].operator }}</p>
            <p>{{ app[source].description }}</p>
            <p>{{ label('launch') }} · {{ app[source].launch_url }}</p>
            <p>{{ label('callback') }} · {{ app[source].callback }}</p>
            <p v-for="(purpose, key) in app[source].purposes" :key="key">{{ key }} · {{ purpose }}</p>
          </template>
        </details>
        <button type="button" :disabled="busy || needsRefresh" @click="edit">{{ label('edit') }}</button>
        <article v-for="environment in environments" :key="environment">
          <h4>{{ label(environment) }}</h4>
          <p>{{ label('client') }} · {{ (environment === 'sandbox' ? app.sandbox_id : app.live_id) || '—' }}</p>
          <p v-if="environment === 'sandbox'">{{ label(app.sandbox_ready ? 'ready' : 'inactive') }} · {{ app.sandbox_callback || '—' }}</p>
          <p>{{ label('total') }} {{ app.stats[environment]?.total ?? '—' }} · {{ label('errors') }} {{ app.stats[environment]?.errors ?? '—' }}</p>
          <p v-for="(count, code) in app.stats[environment]?.categories" :key="code">{{ code }} · {{ count }}</p>
          <div class="buttons">
            <button type="button" :disabled="busy || needsRefresh || (environment === 'live' && !app.live && app.state !== 'approved')"
              @click="begin('rotate', environment)">{{ label('rotate') }}</button>
            <button type="button" :disabled="busy || needsRefresh || (environment === 'sandbox' ? !app.sandbox_ready : !app.live_id)"
              @click="begin('disable', environment)">{{ label('disable') }}</button>
            <button v-if="environment === 'sandbox'" type="button" :disabled="busy || needsRefresh || !app.sandbox_ready"
              @click="begin('probe', 'sandbox')">{{ label('probe') }}</button>
          </div>
        </article>
        <details>
          <summary>{{ label('recent') }}</summary>
          <p v-for="(event, i) in app.recent" :key="i">{{ time(event.at) }} · {{ event.env }} · {{ event.outcome }}</p>
          <p v-if="!app.recent.length">—</p>
        </details>
        <details>
          <summary>{{ label('audit') }}</summary>
          <p v-for="(event, i) in app.audit" :key="i">{{ time(event.at) }} · {{ event.action }} · v{{ event.version }}</p>
          <p v-if="!app.audit.length">—</p>
        </details>
      </template>
    </template>

    <template v-else-if="apps">
      <div v-if="!apps.length" class="empty">
        <span class="material-symbols-outlined" aria-hidden="true">code</span>
        <p>{{ label('empty') }}</p>
      </div>
      <button type="button" class="primary create" :disabled="busy || needsRefresh" @click="edit">{{ label('new') }}</button>
      <button v-for="item in apps" :key="item.app_id" type="button" class="entry"
        :disabled="busy || needsRefresh" @click="choose(item.app_id)">
        <strong>{{ item.proposal.name }}</strong>
        <span>{{ label(item.state) }} · {{ item.app_id }}</span>
      </button>
    </template>

    <dialog ref="dialog" :aria-label="label('once')" @cancel.prevent="clearSensitive" @close="clearSensitive">
      <h4>{{ label('once') }} · {{ label(env) }}</h4>
      <p>{{ label('secretHint') }}</p>
      <code ref="output" translate="no"></code>
      <button type="button" @click="clearSensitive">{{ label('close') }}</button>
    </dialog>
  </section>
</template>

<style scoped>
.developer { --line: var(--ui-surface-border, #cbd5e1); overflow-wrap: anywhere; line-height: 1.5; }
.feedback { display: flex; align-items: flex-start; gap: .625rem; padding: .75rem; border-radius: .75rem; background: var(--ui-surface-subtle); }
.feedback span { font-size: 1.25rem; margin-top: .06rem; }
.feedback.failure { color: var(--profile-error, #b42336); }
.feedback.success { color: var(--profile-success, #08724d); }
.feedback.working span { color: var(--ui-primary); }
@media (prefers-reduced-motion: no-preference) {
  .working span { animation: developer-refresh 1s linear infinite; }
}
@keyframes developer-refresh { to { transform: rotate(360deg); } }
.empty { padding: 2rem .5rem 1.25rem; text-align: center; }
.empty .material-symbols-outlined { font-size: 2.5rem; color: var(--ui-primary); }
.create { width: 100%; margin-block: .75rem; }
header, .buttons, .option { display: flex; flex-wrap: wrap; align-items: center; gap: .5rem; }
header strong { margin-inline-end: auto; font-size: 1.2rem; }
header button { color: var(--ui-primary); border: none; }
button, input, textarea {
  max-width: 100%; box-sizing: border-box; font: inherit; color: inherit; background: transparent;
  padding: .625rem .75rem; border: 1px solid var(--line); border-radius: .8rem; min-height: 44px;
}
button, summary { cursor: pointer; }
button:disabled, fieldset:disabled button { cursor: default; color: var(--ui-text-secondary); background: var(--ui-surface-muted); }
button.primary { background: var(--ui-primary, #245bc4); color: var(--profile-on-accent, white); font-weight: 600; }
button:enabled:is(:active, :hover) { box-shadow: inset 0 0 0 100px #64748b1a; }
:is(button, input, textarea, summary):focus-visible { outline: 2px solid var(--ui-primary); outline-offset: 2px; }
input:not([type=checkbox]), textarea { background: var(--ui-surface-subtle); }
.buttons button { flex: 1 1 7rem; }
.danger { background: #ad2234; color: white; }
fieldset { min-width: 0; padding: 0; border: 0; margin: 0; }
label, .entry, .entry span { display: block; margin-top: .6rem; }
.entry, textarea, input:not([type=checkbox]) { width: 100%; display: block; margin-block: .35rem; text-align: start; }
.option { display: flex; min-height: 44px; cursor: pointer; }
.entry { padding: .875rem 0; border: 0; border-bottom: 1px solid var(--line); border-radius: 0; }
.entry span { margin-top: .25rem; color: var(--ui-text-secondary); }
input[type=checkbox] { min-height: auto; inline-size: 1.2rem; block-size: 1.2rem; padding: 0; accent-color: var(--ui-primary); }
article, details { margin-block: .65rem; border-top: 1px solid var(--line); padding-top: .65rem; }
summary { min-height: 44px; line-height: 1.5; padding-block: .625rem; box-sizing: border-box; }
h4, p { margin-block: .5rem; }
p, .entry span { font-size: .94rem; }
dialog { color: var(--ui-text, #182337); background: var(--ui-surface-card, white); width: min(24rem, 88vw);
  max-height: calc(100% - var(--app-safe-top, 0px) - var(--app-safe-bottom, 0px) - 2rem); overflow: auto;
  border: 1px solid var(--line); border-radius: 1.25rem; padding: 1.1rem; box-sizing: border-box; }
dialog::backdrop { background: #10182888; }
pre, code { display: block; white-space: pre-wrap; overflow-wrap: anywhere; margin-block: .75rem;
  border: 1px solid var(--line); padding: .8rem; border-radius: .75rem; user-select: text; -webkit-user-select: text; }
</style>
