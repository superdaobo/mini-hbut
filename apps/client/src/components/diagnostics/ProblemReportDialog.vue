<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { getDebugLogs, recordDiagnostic } from '../../utils/debug_logger'
import { assembleBundle, identityFrom, packBundle, readNativeSnapshot, sessionFence, type PackedReport, type ReportIdentity } from '../../utils/diagnostics/bundle'
import { newEventId } from '../../utils/diagnostics/schema'
import { uploadReport } from '../../utils/diagnostics/uploadClient'
import { detectRuntime } from '../../platform/runtime'
import { copyDiagnosticText, useDiagnosticText, uploadHint } from '../../utils/diagnostics/messages'
const props = defineProps<{ traceId?:string }>()
const emit = defineEmits<{close:[]; login:[]}>()
const {dt}=useDiagnosticText()
const isWeb=detectRuntime()==='web'
const dialog=ref<HTMLDialogElement|null>(null), message=ref('')
const identity=ref<ReportIdentity>({status:'unavailable',masked:''}), loading=ref(true)
const stage=ref<''|'collect'|'pack'|'uploading'>(''), receipt=ref(''), failure=ref(''), note=ref('')
const packed=shallowRef<PackedReport|null>(null)
let reportId=newEventId(), priorIdentity='', sameSession=sessionFence()
const busy=computed(()=>Boolean(stage.value))
watch([message,()=>props.traceId],()=>{ packed.value=null;reportId=newEventId();failure.value='' })
onMounted(async()=>{
  if (dialog.value?.showModal) dialog.value.showModal()
  else dialog.value?.setAttribute('open','')
  identity.value=identityFrom(await readNativeSnapshot()); loading.value=false
})
async function send() {
  if (busy.value || loading.value || identity.value.status!=='logged-in' || receipt.value || message.value.length>2000) return
  stage.value='collect';failure.value='';note.value=''
  try {
    const snapshot=await readNativeSnapshot()
    identity.value=identityFrom(snapshot)
    if (identity.value.status!=='logged-in') return
    if (!sameSession() || priorIdentity && priorIdentity!==identity.value.masked) {
      packed.value=null;reportId=newEventId();sameSession=sessionFence();priorIdentity=identity.value.masked
      failure.value='DIAG_SESSION_CHANGED';return
    }
    priorIdentity=identity.value.masked
    if (!packed.value) {
      const bundle=assembleBundle(getDebugLogs(),snapshot)
      stage.value='pack'
      packed.value=await packBundle(bundle,{userMessage:message.value,occurredAt:new Date().toISOString(),traceId:props.traceId, reportId})
    }
    if (!sameSession()) { packed.value=null; reportId=newEventId(); sameSession=sessionFence(); failure.value='DIAG_SESSION_CHANGED'; return }
    stage.value='uploading'
    const result=await uploadReport(packed.value)
    if (result.ok) { receipt.value=result.report_no; packed.value=null }
    else { failure.value=result.code; if (result.code==='DIAG_NO_LOCAL_LOGIN') identity.value={status:'needs-login',masked:''} }
  } catch { failure.value=stage.value==='pack'?'DIAG_PACK_UNAVAILABLE':'DIAG_UPLOAD_FAILED' }
  finally {
    if (failure.value) recordDiagnostic({module:'diagnostics',action:'submit_report',phase:'failure',level:'warn',message:'提交问题报告未成功',error_code:failure.value})
    stage.value=''
  }
}
async function copyNo(){try{await navigator.clipboard.writeText(receipt.value);note.value=dt('copied')}catch{note.value=dt('cannotCopy')}}
async function copyLogs(){try{await copyDiagnosticText();note.value=dt('copiedLogs')}catch{note.value=dt('copyFailed')}}
function close(){if(!busy.value) emit('close')}
</script>
<template>
  <dialog ref="dialog" class="report-dialog" aria-labelledby="diag-report-title" @cancel.prevent="close">
    <header>
      <h3 id="diag-report-title">{{ receipt ? '✓ ' + dt('success') : dt('submit') }}</h3>
      <button v-if="!receipt" type="button" class="dismiss" :aria-label="dt('close')" :disabled="busy" @click="close">×</button>
    </header>
    <section v-if="receipt" aria-live="polite">
      <p class="muted">{{ dt('receiptHelp') }}</p>
      <strong class="receipt">{{ receipt }}</strong>
      <footer><button class="primary" @click="copyNo">{{ dt('copyNo') }}</button><button @click="close">{{ dt('done') }}</button></footer>
    </section>
    <form v-else @submit.prevent="send">
      <label>{{ dt('message') }}<textarea v-model="message" :disabled="busy" maxlength="2000" rows="3" :placeholder="dt('placeholder')" /></label>
      <p class="muted">{{ dt('privacy') }}<span v-if="identity.status==='logged-in'"> · {{ identity.masked }}</span></p>
      <p v-if="loading" class="muted" role="status">{{ dt('collect') }}…</p>
      <p v-else-if="identity.status==='needs-login' && !isWeb">{{ dt('needsLogin') }} <button type="button" class="text-action" @click="emit('login')">{{ dt('login') }}</button></p>
      <p v-if="failure" role="alert">{{ dt(uploadHint(failure)) }}</p>
      <template v-if="!loading">
        <template v-if="isWeb || identity.status==='unavailable'">
          <button type="button" class="primary wide" @click="copyLogs">{{ dt('copyLogs') }}</button>
          <p class="muted">{{ dt(isWeb ? 'webCopy' : 'unavailable') }}</p>
        </template>
        <template v-else-if="identity.status==='logged-in'">
          <button type="submit" class="primary wide" :disabled="busy">{{ dt(busy ? 'uploading' : failure ? 'retry' : 'direct') }}</button>
          <button v-if="failure" type="button" class="text-action" @click="copyLogs">{{ dt('manual') }}</button>
        </template>
      </template>
    </form>
    <p v-if="note" role="status" class="muted">{{ note }}</p>
  </dialog>
</template>
<style scoped>
.report-dialog {
  position: fixed; inset: 0; margin: auto; box-sizing: border-box;
  width: min(32rem, calc(100vw - 2rem)); max-height: min(85dvh, 46rem);
  height: fit-content; overflow: auto; overscroll-behavior: contain;
  color: var(--text-primary, CanvasText); background: var(--bg-primary, Canvas);
  border: 1px solid var(--border-color, #94a3b8); border-radius: 1rem;
  padding: clamp(1rem, 3vw, 1.5rem); box-shadow: 0 18px 52px #10182835;
}
.report-dialog::backdrop { background: rgb(20 28 40 / 55%); }
header, footer { display: flex; gap: .65rem; align-items: center; justify-content: space-between; flex-wrap: wrap; }
header h3 { font-size: 1.125rem; font-weight: 700; }
label { display: grid; gap: .35rem; margin-top: .9rem; font-weight: 600; }
textarea, input, button { font: inherit; color: inherit; }
textarea, input { min-width: 0; border: 1px solid var(--border-color, #94a3b8); border-radius: .5rem; padding: .5rem; background: transparent; font-weight: 400; }
small { display: block; text-align: end; color: var(--text-secondary, GrayText); }
p { margin-block: .5rem; line-height: 1.5; } footer { margin-top: 1rem; }
.receipt { display: block; font: 700 1.4rem monospace; margin: .75rem 0; user-select: all; overflow-wrap: anywhere; }
button { border: 1px solid var(--border-color, #94a3b8); border-radius: .5rem; padding: .45rem .7rem; cursor: pointer; }
button.primary:enabled { color: white; background: #175aba; border-color: #175aba; }
.muted { color: var(--text-secondary, GrayText); font-size: .8rem; }
.dismiss, .text-action { background: transparent; border: 0; }
.dismiss { font-size: 1.5rem; line-height: 1; }
.text-action { color: var(--ui-primary, #175aba); text-decoration: underline; }
.wide { width: 100%; margin-top: .65rem; }
footer { justify-content: flex-start; } textarea { width: 100%; box-sizing: border-box; }
button:disabled { opacity: .55; cursor: default; }
</style>
