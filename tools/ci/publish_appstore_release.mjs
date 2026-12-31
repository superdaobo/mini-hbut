/**
 * App Store 正式版自动化发布脚本（由 .github/workflows/ios-appstore-release.yml 调用）
 *
 * 职责：把 App Store Connect 中选定的 TestFlight 构建（Build）正式配置并发布为 App Store 版本：
 *  1. 解析目标构建：按 version_name + 可选 build_number（留空自动选最新 VALID 构建）定位构建，
 *     并在缺失出口合规标记时自动补齐 usesNonExemptEncryption=false。
 *  2. 幂等管理 App Store 版本（appStoreVersions）：
 *     - 若目标版本已上架，或存在正在审核/待发布中的活跃版本 → 安全中止，绝不误撤回在审版本；
 *     - 若已有可编辑草稿（PREPARE_FOR_SUBMISSION / REJECTED 等）→ 复用并同步 versionString 与 releaseType；
 *     - 否则新建目标 versionString 的 iOS App Store 版本。
 *  3. 绑定选中的 Build（PATCH /appStoreVersions/{id}/relationships/build）。
 *  4. 写入「此版本的新增内容（whatsNew）」：
 *     - 来源优先级：手动输入 > 专用文件 docs/app-store/RELEASE_vX.Y.Z.txt > 清洗后的 RELEASE_vX.Y.Z.md；
 *     - 更新目标版本下已配置的本地化语言（默认全部已配置语言）。
 *  5. 按开关执行：
 *     - dry_run=true：只读检查 + 预览计划与清洗后的 whatsNew，不产生任何写操作；
 *     - prepare_only=true：停在「准备提交（PREPARE_FOR_SUBMISSION）」；
 *     - 默认：通过 Apple 现行官方 reviewSubmissions 三步流程自动提交 App Review。
 *
 * 认证：复用现有 App Store Connect API Key（APPSTORE_KEY_ID / APPSTORE_ISSUER_ID /
 * APPSTORE_PRIVATE_KEY_PATH），无需新增密钥。
 */

import { appendFileSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

import { resolveWhatsNewFromRepo } from './format_appstore_notes.mjs'
import {
  apiRequest,
  assignExportCompliance,
  createPrereleaseLookupPath,
  createTokenProvider,
} from './submit_testflight.mjs'

export const ALLOWED_RELEASE_TYPES = new Set(['AFTER_APPROVAL', 'MANUAL'])

export const BLOCKING_VERSION_STATES = new Set([
  'WAITING_FOR_REVIEW',
  'IN_REVIEW',
  'ACCEPTED',
  'PENDING_DEVELOPER_RELEASE',
  'PENDING_APPLE_RELEASE',
  'PENDING_CONTRACT',
  'PROCESSING_FOR_APP_STORE',
  'PROCESSING_FOR_DISTRIBUTION',
  'PREORDER_READY_FOR_SALE',
])

export const EDITABLE_VERSION_STATES = new Set([
  'PREPARE_FOR_SUBMISSION',
  'READY_FOR_REVIEW',
  'DEVELOPER_REJECTED',
  'REJECTED',
  'METADATA_REJECTED',
  'INVALID_BINARY',
  'WAITING_FOR_EXPORT_COMPLIANCE',
])

export const PUBLISHED_VERSION_STATES = new Set([
  'READY_FOR_SALE',
  'READY_FOR_DISTRIBUTION',
  'REMOVED_FROM_SALE',
  'REPLACED_WITH_NEW_VERSION',
  'DEVELOPER_REMOVED_FROM_SALE',
])

/** 读取版本当前状态：优先采用 Apple 新版 appVersionState，向后兼容旧版 appStoreState。 */
export function getAppStoreVersionState(version) {
  return String(
    version?.attributes?.appVersionState || version?.attributes?.appStoreState || 'UNKNOWN',
  )
}

/* ------------------------------------------------------------------ */
/* 纯函数（可单测）                                                     */
/* ------------------------------------------------------------------ */

export function parseBooleanFlag(value, defaultValue = false) {
  const raw = String(value ?? '').trim().toLowerCase()
  if (!raw) return defaultValue
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true
  if (['0', 'false', 'no', 'off'].includes(raw)) return false
  throw new Error(`非法布尔参数值：'${value}'（应为 true / false）`)
}

export function normalizeReleaseType(value) {
  const normalized = String(value || 'AFTER_APPROVAL').trim().toUpperCase()
  if (!ALLOWED_RELEASE_TYPES.has(normalized)) {
    throw new Error(
      `不支持的 release_type='${value}'，允许值：${[...ALLOWED_RELEASE_TYPES].join(' / ')}`,
    )
  }
  return normalized
}

export function createPrereleaseBuildsDetailedPath(preReleaseVersionId) {
  const qs = new URLSearchParams({
    'fields[builds]': 'version,processingState,uploadedDate,expired,usesNonExemptEncryption',
    limit: '200',
  })
  return `/preReleaseVersions/${encodeURIComponent(preReleaseVersionId)}/builds?${qs}`
}

export function createAppStoreVersionsLookupPath({ appId, limit = 50 }) {
  const qs = new URLSearchParams({
    'filter[platform]': 'IOS',
    'fields[appStoreVersions]': 'versionString,appStoreState,appVersionState,releaseType,createdDate',
    limit: String(limit),
  })
  return `/apps/${encodeURIComponent(appId)}/appStoreVersions?${qs}`
}

export function createAppStoreVersionCreateBody({ appId, versionName, releaseType }) {
  return {
    data: {
      type: 'appStoreVersions',
      attributes: {
        platform: 'IOS',
        versionString: versionName,
        releaseType,
      },
      relationships: {
        app: { data: { type: 'apps', id: appId } },
      },
    },
  }
}

export function createAppStoreVersionPatchBody({ versionId, versionName, releaseType }) {
  const attributes = {}
  if (versionName) attributes.versionString = versionName
  if (releaseType) attributes.releaseType = releaseType
  return {
    data: {
      type: 'appStoreVersions',
      id: versionId,
      attributes,
    },
  }
}

export function createAppStoreVersionBuildLinkageBody(buildId) {
  return {
    data: { type: 'builds', id: buildId },
  }
}

export function createAppStoreVersionLocalizationPatchBody({ localizationId, whatsNew }) {
  return {
    data: {
      type: 'appStoreVersionLocalizations',
      id: localizationId,
      attributes: { whatsNew },
    },
  }
}

export function createReviewSubmissionCreateBody({ appId }) {
  return {
    data: {
      type: 'reviewSubmissions',
      attributes: { platform: 'IOS' },
      relationships: {
        app: { data: { type: 'apps', id: appId } },
      },
    },
  }
}

export function createReviewSubmissionItemBody({ reviewSubmissionId, appStoreVersionId }) {
  return {
    data: {
      type: 'reviewSubmissionItems',
      relationships: {
        reviewSubmission: { data: { type: 'reviewSubmissions', id: reviewSubmissionId } },
        appStoreVersion: { data: { type: 'appStoreVersions', id: appStoreVersionId } },
      },
    },
  }
}

export function createReviewSubmissionSubmitPatchBody(reviewSubmissionId) {
  return {
    data: {
      type: 'reviewSubmissions',
      id: reviewSubmissionId,
      attributes: { submitted: true },
    },
  }
}

/**
 * 从目标营销版本的构建列表中选出目标构建。
 * - 若指定 buildNumber：精确匹配并校验 VALID 且未过期；
 * - 若留空 buildNumber：从 VALID 且未过期构建中选 uploadedDate 最新（其次数字 build 号最大）的一条。
 */
export function selectBuildForRelease(builds, { versionName, buildNumber = '' }) {
  const list = Array.isArray(builds) ? builds : []
  const summary =
    list
      .map(
        (b) =>
          `build ${b.attributes?.version ?? '?'} (${b.attributes?.processingState ?? 'UNKNOWN'}${b.attributes?.expired ? ', expired' : ''})`,
      )
      .join('、') || '（无构建记录）'

  const wanted = String(buildNumber || '').trim()
  if (wanted) {
    const matched = list.find((b) => String(b.attributes?.version || '') === wanted)
    if (!matched) {
      throw new Error(`版本 ${versionName} 下找不到构建 build ${wanted}。当前可用构建：${summary}`)
    }
    const state = matched.attributes?.processingState
    if (state !== 'VALID' && state !== 'PROCESSING_COMPLETE') {
      throw new Error(
        `版本 ${versionName} 的 build ${wanted} 尚未就绪（processingState=${state || 'UNKNOWN'}），不能绑定为 App Store 正式版`,
      )
    }
    if (matched.attributes?.expired === true) {
      throw new Error(`版本 ${versionName} 的 build ${wanted} 已过期（expired=true），无法用于发布`)
    }
    return matched
  }

  const validBuilds = list.filter((b) => {
    const state = b.attributes?.processingState
    return (state === 'VALID' || state === 'PROCESSING_COMPLETE') && b.attributes?.expired !== true
  })

  if (validBuilds.length === 0) {
    throw new Error(`版本 ${versionName} 下没有可用的 VALID 构建。当前构建：${summary}`)
  }

  const sorted = [...validBuilds].sort((a, b) => {
    const timeA = Date.parse(a.attributes?.uploadedDate || '') || 0
    const timeB = Date.parse(b.attributes?.uploadedDate || '') || 0
    if (timeB !== timeA) return timeB - timeA
    const numA = Number(a.attributes?.version) || 0
    const numB = Number(b.attributes?.version) || 0
    return numB - numA
  })

  return sorted[0]
}

/**
 * 规划 App Store 版本的幂等动作，避免覆盖在审版本或重复提交已发布版本。
 * @returns {{
 *   action: 'reuse' | 'reuse_and_patch' | 'create',
 *   version?: any,
 *   patchAttributes?: { versionString?: string, releaseType?: string },
 *   hasPriorPublishedVersion: boolean,
 * }}
 */
export function planAppStoreVersionAction(versions, { versionName, releaseType }) {
  const list = Array.isArray(versions) ? versions : []
  const hasPriorPublishedVersion = list.some((v) =>
    PUBLISHED_VERSION_STATES.has(getAppStoreVersionState(v)),
  )

  const blocking = list.find((v) => BLOCKING_VERSION_STATES.has(getAppStoreVersionState(v)))
  if (blocking) {
    throw new Error(
      `App Store 当前存在正在审核或待发布的版本 ${blocking.attributes?.versionString}（状态：${getAppStoreVersionState(blocking)}），已安全中止，避免误撤回活跃版本`,
    )
  }

  const alreadyPublished = list.find(
    (v) =>
      String(v.attributes?.versionString || '') === String(versionName) &&
      PUBLISHED_VERSION_STATES.has(getAppStoreVersionState(v)),
  )
  if (alreadyPublished) {
    throw new Error(
      `版本 ${versionName} 已在 App Store 存在发布记录（状态：${getAppStoreVersionState(alreadyPublished)}），不能重复发布同一版本号`,
    )
  }

  const editableSameVersion = list.find(
    (v) =>
      String(v.attributes?.versionString || '') === String(versionName) &&
      EDITABLE_VERSION_STATES.has(getAppStoreVersionState(v)),
  )
  if (editableSameVersion) {
    const needsReleaseTypeUpdate = editableSameVersion.attributes?.releaseType !== releaseType
    return {
      action: needsReleaseTypeUpdate ? 'reuse_and_patch' : 'reuse',
      version: editableSameVersion,
      patchAttributes: needsReleaseTypeUpdate ? { releaseType } : undefined,
      hasPriorPublishedVersion,
    }
  }

  const editableOtherVersion = list.find((v) =>
    EDITABLE_VERSION_STATES.has(getAppStoreVersionState(v)),
  )
  if (editableOtherVersion) {
    return {
      action: 'reuse_and_patch',
      version: editableOtherVersion,
      patchAttributes: {
        versionString: versionName,
        releaseType,
      },
      hasPriorPublishedVersion,
    }
  }

  // Fail-closed：遇到未识别的非已发布状态时不盲目 POST /appStoreVersions，直接报错暴露状态值
  const unknownStateVersion = list.find((v) => {
    const s = getAppStoreVersionState(v)
    return !PUBLISHED_VERSION_STATES.has(s) && !EDITABLE_VERSION_STATES.has(s) && !BLOCKING_VERSION_STATES.has(s)
  })
  if (unknownStateVersion) {
    throw new Error(
      `检测到未识别的 App Store 版本状态：${unknownStateVersion.attributes?.versionString}（appVersionState=${unknownStateVersion.attributes?.appVersionState ?? '-'}，appStoreState=${unknownStateVersion.attributes?.appStoreState ?? '-'}），已安全中止`,
    )
  }

  return {
    action: 'create',
    hasPriorPublishedVersion,
  }
}

/**
 * 筛选需要更新 whatsNew 的 App Store 本地化列表。
 * localesInput 留空时默认覆盖当前版本下全部已配置语言（避免多语言 App 漏填导致送审 409）。
 */
export function selectTargetLocalizations(localizations, localesInput = '') {
  const list = Array.isArray(localizations) ? localizations : []
  const wanted = String(localesInput || '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean)

  if (wanted.length === 0) {
    if (list.length === 0) {
      throw new Error('该 App Store 版本下没有任何已配置的语言本地化（appStoreVersionLocalizations）')
    }
    return list
  }

  return wanted.map((locale) => {
    const matched = list.find((item) => item.attributes?.locale === locale)
    if (!matched) {
      const available = list.map((item) => item.attributes?.locale).join('、') || '（无）'
      throw new Error(`找不到 App Store 语言本地化「${locale}」，当前版本已配置语言：${available}`)
    }
    return matched
  })
}

/* ------------------------------------------------------------------ */
/* 流程编排（支持依赖注入便于单测）                                     */
/* ------------------------------------------------------------------ */

export async function submitAppStoreVersionForReview(
  requestFn,
  { appId, appStoreVersionId, log = console.log },
) {
  // 1) 优先复用已存在的未提交 reviewSubmission（如 READY_FOR_REVIEW / UNRESOLVED_ISSUES）
  const qs = new URLSearchParams({
    'filter[platform]': 'IOS',
    'filter[state]': 'READY_FOR_REVIEW,UNRESOLVED_ISSUES',
    limit: '10',
  })
  const existingData = await requestFn(
    `/apps/${encodeURIComponent(appId)}/reviewSubmissions?${qs}`,
  )
  let submission = (existingData?.data || [])[0] || null

  if (submission) {
    log(`♻️ 复用未完成的审核提交单（reviewSubmission id=${submission.id}，state=${submission.attributes?.state || 'UNKNOWN'}）`)
  } else {
    const created = await requestFn('/reviewSubmissions', {
      method: 'POST',
      body: createReviewSubmissionCreateBody({ appId }),
    })
    submission = created?.data
    if (!submission?.id) {
      throw new Error('创建 reviewSubmission 后未返回 id')
    }
    log(`🆕 已创建审核提交单（reviewSubmission id=${submission.id}）`)
  }

  // 2) 检查该提交单是否已包含当前 appStoreVersion，避免重复挂入触发 409
  const itemsData = await requestFn(
    `/reviewSubmissions/${encodeURIComponent(submission.id)}/items?include=appStoreVersion&limit=50`,
  )
  const alreadyLinked = (itemsData?.data || []).some(
    (item) => item.relationships?.appStoreVersion?.data?.id === appStoreVersionId,
  )

  if (!alreadyLinked) {
    await requestFn('/reviewSubmissionItems', {
      method: 'POST',
      body: createReviewSubmissionItemBody({
        reviewSubmissionId: submission.id,
        appStoreVersionId,
      }),
    })
    log(`📎 已将 App Store 版本 ${appStoreVersionId} 加入审核提交单`)
  } else {
    log(`✅ App Store 版本 ${appStoreVersionId} 已存在于审核提交单中，无需重复关联`)
  }

  // 3) 正式提交审核
  await requestFn(`/reviewSubmissions/${encodeURIComponent(submission.id)}`, {
    method: 'PATCH',
    body: createReviewSubmissionSubmitPatchBody(submission.id),
  })
  log(`🚀 已正式提交 App Review（reviewSubmission id=${submission.id}）`)
  return { reviewSubmissionId: submission.id }
}

function writeStepSummary(summaryPath, lines) {
  if (!summaryPath) return
  appendFileSync(summaryPath, `${lines.join('\n')}\n`, 'utf8')
}

async function main() {
  const {
    APPSTORE_KEY_ID,
    APPSTORE_ISSUER_ID,
    APPSTORE_PRIVATE_KEY_PATH,
    APPLE_APP_ID,
    VERSION_NAME = '',
    BUILD_NUMBER = '',
    RELEASE_TYPE = 'AFTER_APPROVAL',
    PREPARE_ONLY = 'false',
    DRY_RUN = 'false',
    APPSTORE_WHATS_NEW = '',
    APPSTORE_LOCALES = '',
    APPSTORE_EXPORT_COMPLIANCE = 'auto',
    GITHUB_OUTPUT = '',
    GITHUB_STEP_SUMMARY = '',
  } = process.env

  for (const [name, value] of Object.entries({
    APPSTORE_KEY_ID,
    APPSTORE_ISSUER_ID,
    APPSTORE_PRIVATE_KEY_PATH,
    APPLE_APP_ID,
    VERSION_NAME,
  })) {
    if (!String(value || '').trim()) throw new Error(`缺少必填环境变量 ${name}`)
  }

  const versionName = String(VERSION_NAME).trim().replace(/^v/i, '')
  if (!/^[0-9]+(\.[0-9]+){0,2}$/.test(versionName)) {
    throw new Error(`version_name 必须为 1~3 段纯数字版本号（例如 1.5.0），实际收到：'${versionName}'`)
  }
  const buildNumberInput = String(BUILD_NUMBER).trim()
  if (buildNumberInput && !/^[0-9]+$/.test(buildNumberInput)) {
    throw new Error(`build_number 必须为纯数字（例如 118），实际收到：'${buildNumberInput}'`)
  }

  const releaseType = normalizeReleaseType(RELEASE_TYPE)
  const prepareOnly = parseBooleanFlag(PREPARE_ONLY, false)
  const dryRun = parseBooleanFlag(DRY_RUN, false)

  // 1) 提前解析并清洗「此版本的新增内容」（本地即可发现缺失或异常，不白跑网络请求）
  const notesResult = resolveWhatsNewFromRepo({
    versionName,
    manual: APPSTORE_WHATS_NEW,
    target: 'appstore',
    requireNotes: true,
  })
  console.log(
    `📝 新增内容已就绪：来源=${notesResult.source}${notesResult.sourcePath ? ` (${notesResult.sourcePath})` : ''}，长度=${notesResult.text.length}/4000，已过滤=${notesResult.filtered.length} 项`,
  )

  const privateKeyPem = readFileSync(APPSTORE_PRIVATE_KEY_PATH, 'utf8')
  const token = createTokenProvider({
    keyId: APPSTORE_KEY_ID,
    issuerId: APPSTORE_ISSUER_ID,
    privateKeyPem,
  })
  token()
  const req = (pathname, options) => apiRequest(token, pathname, options)

  // 2) 查找目标 TestFlight 构建
  const prereleaseData = await req(
    createPrereleaseLookupPath({ appId: APPLE_APP_ID, versionName }),
  )
  const prereleaseVersion = prereleaseData?.data?.[0]
  if (!prereleaseVersion) {
    throw new Error(
      `App Store Connect 中找不到 iOS 版本 ${versionName} 的 TestFlight 列车（preReleaseVersion）。请先运行 iOS TestFlight Upload 上传该版本构建。`,
    )
  }
  const buildsData = await req(createPrereleaseBuildsDetailedPath(prereleaseVersion.id))
  const selectedBuild = selectBuildForRelease(buildsData?.data || [], {
    versionName,
    buildNumber: buildNumberInput,
  })
  const resolvedBuildNumber = String(selectedBuild.attributes?.version || '')
  const buildId = selectedBuild.id
  const hasCompliance = selectedBuild.attributes?.usesNonExemptEncryption !== null &&
    selectedBuild.attributes?.usesNonExemptEncryption !== undefined
  console.log(
    `✅ 已选中构建：v${versionName} (build ${resolvedBuildNumber})，build id=${buildId}，state=${selectedBuild.attributes?.processingState}，uploadedDate=${selectedBuild.attributes?.uploadedDate || 'unknown'}，usesNonExemptEncryption=${String(selectedBuild.attributes?.usesNonExemptEncryption)}`,
  )

  // 3) 查询现有 App Store 版本并打印诊断清单，随后规划幂等动作
  const versionsData = await req(createAppStoreVersionsLookupPath({ appId: APPLE_APP_ID }))
  const existingVersions = versionsData?.data || []
  console.log(`📚 当前 App Store Connect iOS 版本清单（共 ${existingVersions.length} 条）：`)
  for (const v of existingVersions) {
    console.log(
      `   - ${v.attributes?.versionString || '?'} | id=${v.id} | appVersionState=${v.attributes?.appVersionState || '-'} | appStoreState=${v.attributes?.appStoreState || '-'} | releaseType=${v.attributes?.releaseType || '-'}`,
    )
  }
  const versionPlan = planAppStoreVersionAction(existingVersions, {
    versionName,
    releaseType,
  })
  console.log(
    `📋 App Store 版本动作计划：action=${versionPlan.action}` +
      (versionPlan.version
        ? `（复用 id=${versionPlan.version.id}，原版本=${versionPlan.version.attributes?.versionString}，原状态=${getAppStoreVersionState(versionPlan.version)}）`
        : `（新建 ${versionName}）`) +
      `，releaseType=${releaseType}，hasPriorPublishedVersion=${versionPlan.hasPriorPublishedVersion}`,
  )

  const summaryLines = [
    `## App Store 正式版发布${dryRun ? '（Dry Run 演练）' : prepareOnly ? '（仅准备提交）' : '（已提交审核）'}`,
    '',
    `- **目标版本**：\`${versionName}\``,
    `- **选中构建**：\`build ${resolvedBuildNumber}\`（Build ID: \`${buildId}\`，上传时间：\`${selectedBuild.attributes?.uploadedDate || 'unknown'}\`）`,
    `- **出口合规状态**：\`usesNonExemptEncryption=${String(selectedBuild.attributes?.usesNonExemptEncryption)}\`${!hasCompliance ? '（正式执行时将自动补齐）' : ''}`,
    `- **版本动作**：\`${versionPlan.action}\`（发布策略：\`${releaseType}\`）`,
    `- **新增内容来源**：\`${notesResult.source}\`${notesResult.sourcePath ? `（\`${notesResult.sourcePath}\`）` : ''}，长度 **${notesResult.text.length} / 4000** 字符`,
  ]

  if (dryRun) {
    // 演练模式顺便探测已存在的草稿语言或审核提交只读权限，验证 API Key 权限足够
    if (versionPlan.version?.id) {
      const locs = await req(
        `/appStoreVersions/${encodeURIComponent(versionPlan.version.id)}/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale&limit=50`,
      )
      const localeNames = (locs?.data || []).map((l) => l.attributes?.locale).filter(Boolean)
      summaryLines.push(`- **当前草稿已配置语言**：${localeNames.map((l) => `\`${l}\``).join('、') || '（无）'}`)
    }
    const subCheck = await req(
      `/apps/${encodeURIComponent(APPLE_APP_ID)}/reviewSubmissions?filter[platform]=IOS&limit=5`,
    )
    summaryLines.push(`- **API Key 审核提交接口探测**：可正常读取（历史提交数样例：${(subCheck?.data || []).length}）`)
    summaryLines.push('', '### 清洗后的「此版本的新增内容」预览', '', '```text', notesResult.text, '```')
    if (notesResult.filtered.length > 0) {
      summaryLines.push('', `### 自动过滤审计记录（共 ${notesResult.filtered.length} 项）`, '')
      for (const item of notesResult.filtered) {
        summaryLines.push(`- [${item.scope}] ${item.reason}：${item.excerpt}`)
      }
    }
    writeStepSummary(GITHUB_STEP_SUMMARY, summaryLines)
    console.log('🧪 dry_run=true：只读演练完成，未向 App Store Connect 写入任何更改。')
    return
  }

  // 4) 若选中构建未打出口合规标记，先自动补齐
  if (!hasCompliance && String(APPSTORE_EXPORT_COMPLIANCE).toLowerCase() !== 'off') {
    console.log('🛡️ 选中构建尚未完成出口合规标记，自动补齐中…')
    await assignExportCompliance(token, {
      appId: APPLE_APP_ID,
      buildId,
      mode: APPSTORE_EXPORT_COMPLIANCE,
    })
  }

  // 5) 执行 App Store 版本创建或复用
  let appStoreVersionId
  if (versionPlan.action === 'create') {
    const created = await req('/appStoreVersions', {
      method: 'POST',
      body: createAppStoreVersionCreateBody({
        appId: APPLE_APP_ID,
        versionName,
        releaseType,
      }),
    })
    appStoreVersionId = created?.data?.id
    if (!appStoreVersionId) throw new Error('创建 appStoreVersion 后未返回 id')
    console.log(`🆕 已创建 App Store 版本 ${versionName}（id=${appStoreVersionId}）`)
  } else {
    appStoreVersionId = versionPlan.version.id
    if (versionPlan.action === 'reuse_and_patch' && versionPlan.patchAttributes) {
      await req(`/appStoreVersions/${encodeURIComponent(appStoreVersionId)}`, {
        method: 'PATCH',
        body: createAppStoreVersionPatchBody({
          versionId: appStoreVersionId,
          versionName: versionPlan.patchAttributes.versionString,
          releaseType: versionPlan.patchAttributes.releaseType,
        }),
      })
      console.log(`♻️ 已更新并复用 App Store 草稿版本（id=${appStoreVersionId}）`)
    } else {
      console.log(`♻️ 已复用现有 App Store 草稿版本（id=${appStoreVersionId}）`)
    }
  }

  // 6) 绑定选中的 Build
  await req(`/appStoreVersions/${encodeURIComponent(appStoreVersionId)}/relationships/build`, {
    method: 'PATCH',
    body: createAppStoreVersionBuildLinkageBody(buildId),
  })
  console.log(`🔗 已将 build ${resolvedBuildNumber} (${buildId}) 绑定至 App Store 版本 ${versionName}`)

  // 7) 写入「此版本的新增内容（whatsNew）」
  const updatedLocales = []
  if (!versionPlan.hasPriorPublishedVersion) {
    console.log('ℹ️ 检测到该 App 尚无历史已上架版本，按 Apple 规范跳过首个版本的 whatsNew 字段')
  } else {
    const locData = await req(
      `/appStoreVersions/${encodeURIComponent(appStoreVersionId)}/appStoreVersionLocalizations?fields[appStoreVersionLocalizations]=locale,whatsNew&limit=50`,
    )
    const targets = selectTargetLocalizations(locData?.data || [], APPSTORE_LOCALES)
    for (const loc of targets) {
      await req(`/appStoreVersionLocalizations/${encodeURIComponent(loc.id)}`, {
        method: 'PATCH',
        body: createAppStoreVersionLocalizationPatchBody({
          localizationId: loc.id,
          whatsNew: notesResult.text,
        }),
      })
      updatedLocales.push(loc.attributes?.locale || loc.id)
      console.log(`✅ 已更新 ${loc.attributes?.locale || loc.id} 的「此版本的新增内容」`)
    }
  }

  // 8) 提交 App Review 或停在「准备提交」
  let reviewSubmissionId = ''
  if (prepareOnly) {
    console.log('⏸️ prepare_only=true：已完成建版、绑定构建与填写新增内容，当前停留在「准备提交」状态。')
  } else {
    const res = await submitAppStoreVersionForReview(req, {
      appId: APPLE_APP_ID,
      appStoreVersionId,
    })
    reviewSubmissionId = res.reviewSubmissionId
  }

  if (GITHUB_OUTPUT) {
    appendFileSync(
      GITHUB_OUTPUT,
      [
        `version_name=${versionName}`,
        `build_number=${resolvedBuildNumber}`,
        `build_id=${buildId}`,
        `app_store_version_id=${appStoreVersionId}`,
        `review_submission_id=${reviewSubmissionId}`,
      ].join('\n') + '\n',
      'utf8',
    )
  }

  summaryLines.push(
    `- **App Store Version ID**：\`${appStoreVersionId}\``,
    `- **已更新语言**：${updatedLocales.map((l) => `\`${l}\``).join('、') || '（跳过）'}`,
    `- **审核提交状态**：${prepareOnly ? '已就绪（prepare_only，未送审）' : `已提交 App Review（\`${reviewSubmissionId}\`）`}`,
    '',
    '### 写入的「此版本的新增内容」',
    '',
    '```text',
    notesResult.text,
    '```',
  )
  if (notesResult.filtered.length > 0) {
    summaryLines.push('', `### 自动过滤审计记录（共 ${notesResult.filtered.length} 项）`, '')
    for (const item of notesResult.filtered) {
      summaryLines.push(`- [${item.scope}] ${item.reason}：${item.excerpt}`)
    }
  }
  writeStepSummary(GITHUB_STEP_SUMMARY, summaryLines)
}

const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  main().catch((err) => {
    console.error(`❌ ${err.message}`)
    process.exit(1)
  })
}
