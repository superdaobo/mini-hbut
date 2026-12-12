import type { BackgroundCheckBridge, BackgroundCheckConfig, BackgroundCheckState } from '../../platform/types'
import type { OnlineSessionState } from '../../stores/auth'
import type { NotifySettingsFull } from '../../utils/notify_center_util'

type NativeSchedule = Pick<BackgroundCheckBridge, 'getBackgroundCheckState' | 'setBackgroundCheckConfig'
  | 'syncBackgroundCheckContext' | 'clearBackgroundCheckContext'>
type Preferences = Pick<NotifySettingsFull, 'enableBackground' | 'enableGradeNotice' | 'enableExamReminder'
  | 'enableSchoolInbox' | 'intervalMinutes'>
export interface BackgroundSession {
  studentId: string
  session: OnlineSessionState
  teacher: boolean
  demo: boolean
}

const configFor = (preferences: Preferences): BackgroundCheckConfig => {
  const { enableGradeNotice, enableExamReminder, enableSchoolInbox, intervalMinutes } = preferences
  return {
    schemaVersion: 1,
    enabled: preferences.enableBackground && (enableGradeNotice || enableExamReminder || enableSchoolInbox),
    checkGradeChanges: enableGradeNotice,
    checkExamChanges: enableExamReminder,
    checkSchoolInbox: enableSchoolInbox,
    intervalMinutes
  }
}

const off: BackgroundCheckConfig = {
  schemaVersion: 1, enabled: false, checkGradeChanges: false, checkExamChanges: false, checkSchoolInbox: false
}

/**
 * Only one writer for session changes and notification preferences. An in-flight native call
 * cannot be cancelled, so check its generation before issuing a follow-up enable or publishing.
 * Never send credentials or the full preference object across this bridge.
 */
export const createBackgroundSync = (
  bridge: NativeSchedule,
  readPreferences: () => Preferences,
  publish: (state: BackgroundCheckState | null) => void
) => {
  let pending = Promise.resolve()
  let generation = 0
  let lastAccount = ''
  let applied = ''
  let disposed = false

  const stop = async () => {
    applied = ''
    // A failed cancellation must not prevent the cleanup of per-account baselines and keys.
    const state = await bridge.setBackgroundCheckConfig(off).catch(() => null)
    const cleared = await bridge.clearBackgroundCheckContext().catch(() => false)
    return cleared && state && !state.enabled ? state : null
  }

  const sync = (input: BackgroundSession, preferencesChanged = false) => {
    if (disposed) return pending
    const id = input.studentId.trim()
    const ineligible = !id || input.teacher || input.demo || input.session === 'needs_login'
    const changed = !!lastAccount && lastAccount !== id
    lastAccount = ineligible ? '' : id
    let config = off
    if (!ineligible) {
      try {
        config = configFor(readPreferences())
      } catch {
        // If storage is unavailable, there is no reliable opt-in.
      }
    }
    const verified = input.session === 'online'
    // Temporary network loss alone must not erase a previously verified account's reminders.
    // Never bind or enable a new schedule from cached identity alone.
    if (!verified && config.enabled && !changed && !preferencesChanged) return pending
    const enable = verified && config.enabled
    const key = enable ? JSON.stringify([id, config]) : 'off'
    const current = ++generation
    const valid = () => !disposed && current === generation

    pending = pending.then(async () => {
      // Never coalesce a logout with a fast login, even if the same account comes back.
      if ((enable && !valid()) || applied === key) return
      applied = ''
      if (!enable) {
        const result = await stop()
        if (valid()) {
          if (result?.scheduler.status === 'disabled') applied = key
          publish(result)
        }
        return
      }
      // The native command validates the incoming account and retires any previous one
      // before binding this context, including when the old account predates this process.
      const ack = await bridge.syncBackgroundCheckContext({ studentId: id, config }).catch(() => false)
      if (!valid()) return
      if (!ack) {
        await stop()
        if (valid()) publish(null)
        return
      }
      const result = await bridge.setBackgroundCheckConfig(config)
      if (!valid()) return
      if (result.enabled && result.scheduler.status === 'ready') {
        applied = key
      } else {
        await stop()
      }
      if (valid()) publish(result)
    }).catch(async () => {
      if (!valid()) return
      await stop()
      if (valid()) publish(null)
    })
    return pending
  }

  const refresh = async () => {
    const current = generation
    await pending
    if (disposed || generation !== current) return
    const result = await bridge.getBackgroundCheckState().catch(() => null)
    if (!disposed && generation === current) publish(result)
  }

  // Vue teardown is not logout. A user-approved OS schedule outlives the WebView.
  return { sync, refresh, dispose: () => { disposed = true } }
}
