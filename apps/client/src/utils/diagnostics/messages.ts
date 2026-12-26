import { getDebugLogs } from '../debug_logger'
import { formatBootDiagnosticsReport } from '../boot_diagnostics'
import { redactText } from './redaction'
import { useI18n } from '../app_i18n'

export type DiagnosticText =
  | 'module' | 'origin' | 'any' | 'keyword' | 'warnings' | 'network'
  | 'trace' | 'filterTrace' | 'showDetails' | 'export' | 'submit' | 'close'
  | 'message' | 'placeholder' | 'occurred' | 'privacy' | 'identity' | 'needsLogin'
  | 'login' | 'unavailable' | 'collect' | 'pack' | 'uploading' | 'success'
  | 'copyNo' | 'copied' | 'retry' | 'cannotCopy' | 'exportFail' | 'stillExport'
  | 'changed' | 'binding' | 'revoked' | 'auth' | 'throttle' | 'large'
  | 'failure' | 'intro' | 'direct' | 'copyLogs' | 'copiedLogs' | 'details' | 'advanced' | 'allLogs' | 'bootInfo'
  | 'webCopy' | 'manual' | 'receiptHelp' | 'done' | 'copyFailed'

export const useDiagnosticText = () => {
  const { t } = useI18n()
  return { dt: (key: DiagnosticText) => t('settings.diagnostics.' + key) }
}

export const uploadHint = (code:string):DiagnosticText =>
  ({DIAG_SESSION_CHANGED:'changed',DIAG_NO_LOCAL_LOGIN:'needsLogin',DIAG_BINDING_REQUIRED:'binding',DIAG_DEVICE_REVOKED:'revoked',
    DIAG_AUTH_FAILED:'auth',DIAG_UNAVAILABLE:'unavailable',DIAG_PACK_UNAVAILABLE:'unavailable',RATE_LIMITED:'throttle',
    BUNDLE_TOO_LARGE:'large',BUNDLE_EXPAND_TOO_LARGE:'large'} as Record<string,DiagnosticText>)[code] || 'failure'

/** Include recent redacted events, not just the current filter. Also works before any events exist. */
export function copyDiagnosticText() {
  const rows = getDebugLogs(1000)
  const boot = formatBootDiagnosticsReport().split('\n')
  // 保留基本环境行以及「上次启动状态」所在段落（排查闪退/重启的关键信息），跳过中间冗长的文件清单。
  let env = boot
  if (rows.length) {
    const blankIdx = boot.findIndex(line => !line.trim())
    const prevBootIdx = boot.findIndex(line => line.includes('上次启动状态') || /previous.*boot|last.*launch/i.test(line))
    if (blankIdx >= 0 && prevBootIdx > blankIdx) {
      const nextBlank = boot.findIndex((line, i) => i > prevBootIdx && !line.trim())
      env = [...boot.slice(0, blankIdx), '', ...boot.slice(prevBootIdx, nextBlank > 0 ? nextBlank : prevBootIdx + 4)]
    } else {
      env = boot.slice(0, blankIdx >= 0 ? blankIdx : boot.length)
    }
  }
  const lines = rows.map(r => {
    const time = new Date(r.ts).toLocaleTimeString('zh-CN', { hour12: false })
    const code = r.error_code ? ` (${r.error_code})` : ''
    const extra = r.data && typeof r.data === 'object' && Object.keys(r.data).length
      ? ` ${JSON.stringify(r.data)}` : ''
    return `${time} [${String(r.level || 'info').toUpperCase()}] ${r.module}: ${r.message}${code}${extra}`
  })
  return navigator.clipboard.writeText([env.map(redactText).join('\n'), lines.join('\n')].filter(Boolean).join('\n\n'))
}
