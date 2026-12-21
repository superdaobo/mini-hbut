/**
 * 华为应用市场（HarmonyOS NEXT）首次启动隐私协议同意门控（#1498）。
 *
 * 合规硬红线：
 * - 在鸿蒙商店合规包或 HarmonyOS 运行时中，首次启动用户明确点击「同意」之前，
 *   严禁发起任何非必要网络请求（远程配置拉取、使用统计上传、自动重登、自动检查更新）
 *   或读取/生成持久化设备标识；
 * - 默认桌面 / Android / iOS 及官网演示构建维持原有流程，零打扰、零破坏既有测试。
 */
import * as appStorePolicy from '../config/app_store_policy'
import { detectRuntime } from '../platform/runtime'

const isWebsiteDemoEnv = (): boolean =>
  String((import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_WEBSITE_DEMO || '') === '1'

const isHarmonyStoreEnv = (): boolean => {
  try {
    if (typeof appStorePolicy.isHarmonyStoreBuild === 'function') {
      return appStorePolicy.isHarmonyStoreBuild()
    }
  } catch {
    // 兼容仅 partial mock app_store_policy 的单测环境
  }
  return String((import.meta as ImportMeta & { env?: Record<string, string> }).env?.VITE_HARMONY_STORE_BUILD || '') === '1'
}

export const PRIVACY_CONSENT_STORAGE_KEY = 'hbu_privacy_policy_consent_v1'
export const PRIVACY_CONSENT_VERSION = '2026-04-harmony-v1'
export const PRIVACY_CONSENT_ACCEPTED_EVENT = 'hbu-privacy-consent-accepted'

export interface PrivacyConsentRecord {
  accepted: boolean
  version: string
  acceptedAt: number
}

/** 仅用于单测覆盖；生产路径严禁调用 */
let requireConsentOverride: boolean | null = null

export function setPrivacyConsentRequiredOverrideForTests(value: boolean | null): void {
  requireConsentOverride = value
}

/** 当前运行环境是否启用「首启隐私协议同意前硬阻断网络」门控 */
export function requiresStartupPrivacyConsent(): boolean {
  if (requireConsentOverride !== null) return requireConsentOverride
  if (isWebsiteDemoEnv()) return false
  return isHarmonyStoreEnv() || detectRuntime() === 'harmony'
}

export function readPrivacyConsentRecord(): PrivacyConsentRecord | null {
  try {
    if (typeof localStorage === 'undefined' || !localStorage) return null
    const raw = localStorage.getItem(PRIVACY_CONSENT_STORAGE_KEY)
    if (!raw) return null
    const parsed = JSON.parse(raw) as Partial<PrivacyConsentRecord>
    if (
      parsed &&
      parsed.accepted === true &&
      typeof parsed.version === 'string' &&
      parsed.version.trim() === PRIVACY_CONSENT_VERSION
    ) {
      return {
        accepted: true,
        version: parsed.version.trim(),
        acceptedAt: Number(parsed.acceptedAt) || 0
      }
    }
    return null
  } catch {
    return null
  }
}

/** 用户是否已同意当前版本隐私政策（非门控平台始终返回 true） */
export function hasPrivacyConsent(): boolean {
  if (!requiresStartupPrivacyConsent()) return true
  return readPrivacyConsentRecord() !== null
}

/** 首启后台网络与统计采集总闸门：未获明确同意前返回 false */
export function isBackgroundNetworkAllowed(): boolean {
  return hasPrivacyConsent()
}

/** 记录用户明确同意隐私政策并通知应用运行时恢复正常初始化 */
export function acceptPrivacyConsent(): PrivacyConsentRecord {
  const record: PrivacyConsentRecord = {
    accepted: true,
    version: PRIVACY_CONSENT_VERSION,
    acceptedAt: Date.now()
  }
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.setItem(PRIVACY_CONSENT_STORAGE_KEY, JSON.stringify(record))
    }
  } catch {
    // 忽略存储写入异常
  }
  try {
    if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function') {
      window.dispatchEvent(
        new CustomEvent(PRIVACY_CONSENT_ACCEPTED_EVENT, { detail: record })
      )
    }
  } catch {
    // ignore
  }
  return record
}

/** 撤销隐私同意状态（在用户执行「清除全部本地数据」时调用，下次冷启重新弹窗） */
export function revokePrivacyConsent(): void {
  try {
    if (typeof localStorage !== 'undefined' && localStorage) {
      localStorage.removeItem(PRIVACY_CONSENT_STORAGE_KEY)
    }
  } catch {
    // ignore
  }
}
