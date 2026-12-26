import { useI18n } from '../app_i18n'

export type DiagnosticText =
  | 'module' | 'origin' | 'any' | 'keyword' | 'warnings' | 'network'
  | 'trace' | 'filterTrace' | 'showDetails' | 'export' | 'submit' | 'close'
  | 'message' | 'placeholder' | 'occurred' | 'privacy' | 'identity' | 'needsLogin'
  | 'login' | 'unavailable' | 'collect' | 'pack' | 'uploading' | 'success'
  | 'copyNo' | 'copied' | 'retry' | 'cannotCopy' | 'exportFail' | 'stillExport'
  | 'changed' | 'binding' | 'revoked' | 'auth' | 'throttle' | 'large'
  | 'failure'

export const useDiagnosticText = () => {
  const { t } = useI18n()
  return { dt: (key: DiagnosticText) => t('settings.diagnostics.' + key) }
}

export const uploadHint = (code:string):DiagnosticText =>
  ({DIAG_SESSION_CHANGED:'changed',DIAG_NO_LOCAL_LOGIN:'needsLogin',DIAG_BINDING_REQUIRED:'binding',DIAG_DEVICE_REVOKED:'revoked',
    DIAG_AUTH_FAILED:'auth',DIAG_UNAVAILABLE:'unavailable',DIAG_PACK_UNAVAILABLE:'unavailable',RATE_LIMITED:'throttle',
    BUNDLE_TOO_LARGE:'large',BUNDLE_EXPAND_TOO_LARGE:'large'} as Record<string,DiagnosticText>)[code] || 'failure'
