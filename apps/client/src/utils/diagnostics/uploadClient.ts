import { invokeNative } from '../../platform/native'
import { detectRuntime } from '../../platform/runtime'
import { isTestAccountSession } from '../test_account.js'
import type { PackedReport } from './bundle'

export type UploadResult = {ok:true; report_no:string; duplicate:boolean} | {ok:false; code:string}
const known = new Set(['DIAG_NO_LOCAL_LOGIN','DIAG_BINDING_REQUIRED','DIAG_DEVICE_REVOKED','DIAG_AUTH_FAILED','RATE_LIMITED','BUNDLE_TOO_LARGE','BUNDLE_EXPAND_TOO_LARGE','MESSAGE_TOO_LONG','BUNDLE_SHA_MISMATCH','DIAG_PACK_UNAVAILABLE'])
export async function uploadReport(report:PackedReport): Promise<UploadResult> {
  if (isTestAccountSession()) return {ok:false,code:'DIAG_NO_LOCAL_LOGIN'}
  if (!['tauri','harmony'].includes(detectRuntime())) return {ok:false,code:'DIAG_UNAVAILABLE'}
  try {
    // The host exclusively owns the endpoint, device key, nonce and one binding-recovery retry.
    // No JS fetch fallback: an unsigned browser cannot prove a school/device binding.
    const r=await invokeNative<{ok:boolean;report_no?:string;duplicate?:boolean;code?:string}>('diag_upload_diagnostic_report',{
      metaJson:report.metaJson,bundleGzBytes:Array.from(report.bytes),autoVerify:true
    })
    if (r?.ok && typeof r.report_no==='string' && /^R[A-Z0-9-]{3,64}$/.test(r.report_no)) return {ok:true,report_no:r.report_no,duplicate:r.duplicate===true}
    return {ok:false,code:r?.code && known.has(r.code)?r.code:'DIAG_UPLOAD_FAILED'}
  } catch { return {ok:false,code:'DIAG_UPLOAD_FAILED'} }
}
