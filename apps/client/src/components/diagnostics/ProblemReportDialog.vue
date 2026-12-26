<script setup lang="ts">
import { computed, onMounted, ref, shallowRef, watch } from 'vue'
import { getDebugLogs, recordDiagnostic } from '../../utils/debug_logger'
import { assembleBundle, exportBundle, identityFrom, packBundle, readNativeSnapshot, sessionFence, type PackedReport, type ReportIdentity } from '../../utils/diagnostics/bundle'
import { newEventId, validTrace } from '../../utils/diagnostics/schema'
import { uploadReport } from '../../utils/diagnostics/uploadClient'
import { useDiagnosticText, uploadHint } from '../../utils/diagnostics/messages'
const props = defineProps<{ traceId?:string }>()
const emit = defineEmits<{close:[]; login:[]}>()
const {dt}=useDiagnosticText()
const dialog=ref<HTMLDialogElement|null>(null), message=ref(''), occurred=ref('')
const identity=ref<ReportIdentity>({status:'unavailable',masked:''}), loading=ref(true)
const stage=ref<''|'collect'|'pack'|'uploading'>(''), receipt=ref(''), failure=ref(''), note=ref('')
const packed=shallowRef<PackedReport|null>(null)
let reportId=newEventId(), priorIdentity='', sameSession=sessionFence()
const busy=computed(()=>Boolean(stage.value))
watch([message,occurred,()=>props.traceId],()=>{ packed.value=null;reportId=newEventId();failure.value='' })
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
      packed.value=await packBundle(bundle,{userMessage:message.value,occurredAt:occurred.value,traceId:props.traceId, reportId})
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
async function save(){try{await exportBundle()}catch{note.value=dt('exportFail')}}
function close(){if(!busy.value) emit('close')}
</script>
<template>
  <dialog ref="dialog" class="report-dialog" aria-labelledby="diag-report-title" @cancel.prevent="close">
    <header><h3 id="diag-report-title">{{ dt('submit') }}</h3><button type="button" :disabled="busy" @click="close">{{ dt('close') }}</button></header>
    <section v-if="receipt" aria-live="polite"><p>{{ dt('success') }}</p><strong class="receipt">{{ receipt }}</strong><button @click="copyNo">{{ dt('copyNo') }}</button></section>
    <form v-else @submit.prevent="send">
      <label>{{ dt('message') }}<textarea v-model="message" :disabled="busy" maxlength="2000" rows="5" :placeholder="dt('placeholder')" autofocus /></label>
      <small>{{ message.length }} / 2000</small>
      <label>{{ dt('occurred') }}<input v-model="occurred" type="datetime-local" :disabled="busy" /></label>
      <p v-if="validTrace(traceId)">{{ dt('trace') }}: <code>{{ traceId }}</code></p>
      <p>{{ dt('privacy') }}</p>
      <p v-if="loading" role="status">{{ dt('collect') }}…</p>
      <p v-else-if="identity.status==='logged-in'"><strong>{{ identity.masked }}</strong> · {{ dt('identity') }}</p>
      <p v-else-if="identity.status==='needs-login'">{{ dt('needsLogin') }} <button type="button" @click="emit('login')">{{ dt('login') }}</button></p>
      <p v-else>{{ dt('unavailable') }}</p>
      <p v-if="failure" role="alert">{{ dt(uploadHint(failure)) }} <code>{{ failure }}</code></p>
      <footer><button type="submit" :disabled="busy || loading || identity.status!=='logged-in'">{{ busy && stage ? dt(stage)+'…' : failure ? dt('retry') : dt('submit') }}</button>
      <button type="button" :disabled="busy" @click="save">{{ dt('stillExport') }}</button></footer>
    </form>
    <p v-if="note" role="status">{{ note }}</p>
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
footer button[type="submit"]:enabled { color: white; background: #175aba; border-color: #175aba; }
button:disabled { opacity: .55; cursor: default; }
</style>
