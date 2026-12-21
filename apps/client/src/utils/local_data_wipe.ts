/**
 * 本地个人数据彻底清空与本地账号注销闭环（#1498）。
 *
 * 华为应用市场隐私与账号注销合规要求：
 * - 一键清空应用内所有本地缓存、偏好、记住密码/凭据、后台任务上下文、桌面卡片快照与隐私同意记录；
 * - 任一原生清理步骤在纯 Web 或离线演示环境下不可用时优雅跳过，绝不阻断其余本地数据彻底清除。
 */
import { invokeNative } from '../platform/native'
import { detectRuntime } from '../platform/runtime'
import { revokePrivacyConsent } from './privacy_consent'
import { clearTestAccountSession } from './test_account.js'

export interface LocalDataWipeReport {
  clearedStorageKeys: number
  clearedSessionStorage: boolean
  nativeStepsSucceeded: string[]
  nativeStepsSkipped: string[]
}

const collectRememberedAccountKeys = (): string[] => {
  const keys = new Set<string>()
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return []
    const sid = String(localStorage.getItem('hbu_username') || '').trim()
    if (sid) {
      keys.add(`hbut:${sid}`)
      keys.add(`cx:${sid}`)
      keys.add(`campus:${sid}`)
    }
    const savedRaw = localStorage.getItem('hbu_saved_accounts')
    if (savedRaw) {
      const parsed = JSON.parse(savedRaw)
      if (Array.isArray(parsed)) {
        for (const item of parsed) {
          const id = String(item?.student_id || item?.studentId || '').trim()
          if (id) {
            keys.add(`hbut:${id}`)
            keys.add(`cx:${id}`)
          }
        }
      }
    }
  } catch {
    // ignore
  }
  return [...keys]
}

const tryNativeStep = async (
  label: string,
  command: string,
  args: Record<string, unknown>,
  succeeded: string[],
  skipped: string[]
): Promise<void> => {
  try {
    await invokeNative(command, args)
    succeeded.push(label)
  } catch {
    skipped.push(label)
  }
}

/**
 * 彻底清空全部本地用户数据、会话缓存、凭据记录与隐私同意状态。
 */
export async function wipeAllLocalUserData(): Promise<LocalDataWipeReport> {
  const nativeStepsSucceeded: string[] = []
  const nativeStepsSkipped: string[] = []
  const accountKeys = collectRememberedAccountKeys()

  // 1. 通知原生侧登出、清理硬件安全凭据、桌面卡片快照与后台上下文
  const runtime = detectRuntime()
  if (runtime === 'tauri' || runtime === 'harmony' || runtime === 'capacitor') {
    await tryNativeStep('logout', 'logout', {}, nativeStepsSucceeded, nativeStepsSkipped)
    await tryNativeStep(
      'clear_widget_snapshot',
      'clear_widget_snapshot',
      {},
      nativeStepsSucceeded,
      nativeStepsSkipped
    )
    await tryNativeStep(
      'clear_runtime_logs',
      'clear_runtime_logs',
      {},
      nativeStepsSucceeded,
      nativeStepsSkipped
    )
    for (const accountKey of accountKeys) {
      await tryNativeStep(
        `delete_credential:${accountKey}`,
        'delete_remembered_credential',
        { accountKey, account_key: accountKey },
        nativeStepsSucceeded,
        nativeStepsSkipped
      )
    }
    // 清空后台延迟巡检上下文（停止 WorkScheduler / Android WorkManager，防注销后后台继续轮询）
    try {
      const { platformBridge } = await import('../platform')
      const cleared = await platformBridge.clearBackgroundCheckContext()
      if (cleared) {
        nativeStepsSucceeded.push('clear_background_context')
      } else {
        nativeStepsSkipped.push('clear_background_context')
      }
    } catch {
      nativeStepsSkipped.push('clear_background_context')
    }
    // 清空已登记的系统代理提醒 / 本地定时通知队列（需先于清空 localStorage 读取台账）
    try {
      const scopes = new Set<string>()
      if (typeof localStorage !== 'undefined' && localStorage) {
        const sid = String(localStorage.getItem('hbu_username') || '').trim()
        if (sid) scopes.add(sid)
        const activeScope = String(localStorage.getItem('hbu_local_reminder_active_scope') || '').trim()
        if (activeScope) scopes.add(activeScope)
        const ledgerPrefix = 'hbu_local_reminder_ledger:'
        for (let i = 0; i < localStorage.length; i += 1) {
          const key = localStorage.key(i)
          if (key && key.startsWith(ledgerPrefix)) {
            const scope = key.slice(ledgerPrefix.length).trim()
            if (scope) scopes.add(scope)
          }
        }
      }
      if (scopes.size > 0) {
        const reminderMod = await import('./local_reminder_scheduler')
        for (const scope of scopes) {
          await reminderMod.clearRemindersForLogout(scope)
        }
        nativeStepsSucceeded.push('clear_local_reminders')
      } else {
        nativeStepsSkipped.push('clear_local_reminders')
      }
    } catch {
      nativeStepsSkipped.push('clear_local_reminders')
    }
  }

  // 2. 清空 WebView localStorage（含缓存、远端快照、设备 ID 与偏好设置）
  let clearedStorageKeys = 0
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      const allKeys: string[] = []
      for (let i = 0; i < localStorage.length; i += 1) {
        const key = localStorage.key(i)
        if (key) allKeys.push(key)
      }
      for (const key of allKeys) {
        localStorage.removeItem(key)
      }
      clearedStorageKeys = allKeys.length
    }
  } catch {
    // ignore
  }

  // 3. 清空 sessionStorage
  let clearedSessionStorage = false
  try {
    if (typeof sessionStorage !== 'undefined' && sessionStorage) {
      sessionStorage.clear()
      clearedSessionStorage = true
    }
  } catch {
    // ignore
  }

  // 4. 清理演示会话与撤销隐私同意标记
  clearTestAccountSession()
  revokePrivacyConsent()

  return {
    clearedStorageKeys,
    clearedSessionStorage,
    nativeStepsSucceeded,
    nativeStepsSkipped
  }
}
