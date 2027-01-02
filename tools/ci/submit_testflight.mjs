/**
 * TestFlight 自动化提交脚本（由 .github/workflows/ios-testflight.yml 调用）
 *
 * 职责：IPA 上传到 App Store Connect 后，代替人工完成：
 *  1. 轮询等待构建处理完成（PROCESSING_COMPLETE）
 *  2. 填写「测试说明（What to Test）」：
 *     - 优先使用 workflow 输入 TESTFLIGHT_WHATS_NEW（支持字面 \n 换行）
 *     - 留空则自动生成：最近 git 提交 + src/utils/test_account.js 中的演示测试账号
 *  3. 出口合规（Export Compliance）：auto 模式关联已批准的 App Encryption
 *     Declaration；该 App 尚无声明时按「不包含加密算法」自动创建并关联
 *  4. 把构建加入 beta 测试组：
 *     - TESTFLIGHT_BETA_GROUP 支持逗号分隔多个组名精确匹配；留空自动选第一个
 *       外部组（无外部组回落第一个内部组）
 *     - 内部组 = 自动生效，内部测试员立即可安装
 *     - 任一外部组 = 额外提交 Beta App Review（betaAppReviewSubmissions）
 *
 * 认证：App Store Connect API Key（APPSTORE_KEY_ID / APPSTORE_ISSUER_ID /
 * APPSTORE_PRIVATE_KEY_PATH），与 altool 上传用的是同一把钥匙，无需新增密钥。
 * 依赖：Node 18+（全局 fetch / crypto / base64url），GitHub macOS runner 自带。
 */

import crypto from 'node:crypto'
import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve } from 'node:path'
import { resolveWhatsNewFromRepo } from './format_appstore_notes.mjs'

const API_BASE = 'https://api.appstoreconnect.apple.com/v1'
const WHATS_NEW_MAX_LENGTH = 4000
const DEFAULT_TESTFLIGHT_LOCALE = 'zh-Hans'
const JWT_LIFETIME_SECONDS = 1200
const JWT_REFRESH_BEFORE_SECONDS = 300

/* ------------------------------------------------------------------ */
/* 纯函数（可单测）                                                     */
/* ------------------------------------------------------------------ */

/**
 * 生成 App Store Connect API 的 ES256 JWT（aud=appstoreconnect-v1）。
 * @param {{keyId: string, issuerId: string, privateKeyPem: string, now?: number}} params
 * @returns {string} 三段式 JWT
 */
export function createJwt({ keyId, issuerId, privateKeyPem, now = Math.floor(Date.now() / 1000) }) {
  const header = { alg: 'ES256', kid: keyId, typ: 'JWT' }
  const payload = { iss: issuerId, iat: now, exp: now + 1200, aud: 'appstoreconnect-v1' }
  const encode = (obj) => Buffer.from(JSON.stringify(obj)).toString('base64url')
  const signingInput = `${encode(header)}.${encode(payload)}`
  const key = crypto.createPrivateKey({ key: privateKeyPem, format: 'pem' })
  // RFC 7515 / JWS requires ES256 signatures as the fixed-width 64-byte R || S
  // representation. Node's ECDSA default is ASN.1 DER, which verifies locally but
  // is rejected by App Store Connect with HTTP 401.
  const signatureBytes = crypto.sign('sha256', Buffer.from(signingInput), {
    key,
    dsaEncoding: 'ieee-p1363',
  })
  if (signatureBytes.length !== 64) {
    throw new Error(`ES256 signature must be 64 bytes, got ${signatureBytes.length}`)
  }
  return `${signingInput}.${signatureBytes.toString('base64url')}`
}

/**
 * 创建带自动续签能力的 JWT 提供器：每次距过期不足 refreshBeforeSeconds（默认 5 分钟）
 * 自动重新签发新 ES256 JWT，避免长时间轮询（>20 分钟）触发 HTTP 401。
 * @param {{keyId: string, issuerId: string, privateKeyPem: string | Buffer,
 *          refreshBeforeSeconds?: number, nowFn?: () => number}} params
 * @returns {() => string}
 */
export function createTokenProvider({
  keyId,
  issuerId,
  privateKeyPem,
  refreshBeforeSeconds = JWT_REFRESH_BEFORE_SECONDS,
  nowFn = () => Math.floor(Date.now() / 1000),
}) {
  let cachedToken = ''
  let expiresAt = 0
  return () => {
    const now = nowFn()
    if (!cachedToken || now >= expiresAt - refreshBeforeSeconds) {
      cachedToken = createJwt({ keyId, issuerId, privateKeyPem, now })
      expiresAt = now + JWT_LIFETIME_SECONDS
    }
    return cachedToken
  }
}

/**
 * 从 src/utils/test_account.js 源码中提取演示测试账号。
 * @param {string} source 源码文本
 * @returns {{username: string, password: string, studentId?: string} | null}
 */
export function parseTestAccount(source) {
  const field = (key) => {
    const match = source.match(new RegExp(`\\b${key}:\\s*'([^']*)'`))
    return match ? match[1] : undefined
  }
  const username = field('username')
  const password = field('password')
  if (!username || !password) return null
  return { username, password, studentId: field('studentId') }
}

/**
 * 组装「测试说明（What to Test）」。
 * 手动填写优先；留空时自动生成：版本信息 + 最近 git 提交 + 演示测试账号。
 * @param {{manual?: string, versionName: string, buildNumber: string,
 *          commits?: string[], account?: {username: string, password: string, studentId?: string}}} params
 * @returns {string}
 */
export function buildWhatsNew({ manual, versionName, buildNumber, commits = [], account }) {
  if (manual && manual.trim()) {
    // workflow_dispatch 输入是单行文本框，支持字面 \n 转义为换行
    const text = manual.replace(/\\n/g, '\n').trim()
    return text.length > WHATS_NEW_MAX_LENGTH ? `${text.slice(0, WHATS_NEW_MAX_LENGTH - 1)}…` : text
  }
  const lines = [`v${versionName}（build ${buildNumber}）`]
  if (commits.length > 0) {
    lines.push('', '本次更新：')
    for (const commit of commits.slice(0, 10)) lines.push(`- ${commit}`)
  }
  if (account) {
    lines.push('', `演示测试账号：${account.username} / ${account.password}${account.studentId ? `（学号 ${account.studentId}）` : ''}`)
  }
  const text = lines.join('\n')
  return text.length > WHATS_NEW_MAX_LENGTH ? `${text.slice(0, WHATS_NEW_MAX_LENGTH - 1)}…` : text
}

/* ------------------------------------------------------------------ */
/* 内部工具                                                             */
/* ------------------------------------------------------------------ */

export async function apiRequest(tokenOrProvider, pathname, { method = 'GET', body } = {}, retries = 2) {
  let lastError
  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const bearerToken =
        typeof tokenOrProvider === 'function' ? tokenOrProvider() : tokenOrProvider
      const res = await fetch(`${API_BASE}${pathname}`, {
        method,
        headers: {
          Authorization: `Bearer ${bearerToken}`,
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      })
      const text = await res.text()
      let json = null
      try {
        json = JSON.parse(text)
      } catch {
        /* 非 JSON 响应，保留原文用于报错 */
      }
      if (!res.ok) {
        const detail =
          json?.errors?.map((e) => `${e.code}: ${e.detail || e.title}`).join('; ') ||
          text.slice(0, 500)
        // 服务端瞬时错误（5xx）与限流（429）时重试，客户端错误（4xx）不重试
        if ((res.status >= 500 || res.status === 429) && attempt < retries) {
          await sleep(3_000)
          continue
        }
        throw new Error(`App Store Connect API ${method} ${pathname} 失败（HTTP ${res.status}）：${detail}`)
      }
      return json
    } catch (err) {
      lastError = err
      if (attempt < retries && err instanceof Error && !err.message.includes('HTTP')) {
        // 网络层异常（fetch 失败/超时）时短暂等待后重试
        await sleep(3_000)
        continue
      }
      throw err
    }
  }
  throw lastError
}

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export function createPrereleaseLookupPath({ appId, versionName }) {
  const qs = new URLSearchParams({
    'filter[app]': appId,
    'filter[version]': versionName,
    'filter[platform]': 'IOS',
    'fields[preReleaseVersions]': 'version,platform',
    limit: '1',
  })
  return `/preReleaseVersions?${qs}`
}

export function createPrereleaseBuildsPath(preReleaseVersionId) {
  const qs = new URLSearchParams({
    'fields[builds]': 'version,processingState,uploadedDate,expired',
    limit: '200',
  })
  return `/preReleaseVersions/${encodeURIComponent(preReleaseVersionId)}/builds?${qs}`
}

export function createBetaBuildLocalizationBody({ buildId, locale, whatsNew }) {
  return {
    data: {
      type: 'betaBuildLocalizations',
      attributes: { locale, whatsNew },
      relationships: { build: { data: { type: 'builds', id: buildId } } },
    },
  }
}

/** 查询某 App 的出口合规（App Encryption Declarations）列表。 */
export function createAppEncryptionDeclarationLookupPath({ appId, limit = 200 }) {
  const qs = new URLSearchParams({
    'filter[app]': appId,
    'fields[appEncryptionDeclarations]': 'appEncryptionDeclarationState,usesEncryption',
    limit: String(limit),
  })
  return `/appEncryptionDeclarations?${qs}`
}

/** 查询单个出口合规声明的详情（用于轮询审批状态）。 */
export function createAppEncryptionDeclarationGetPath(declarationId) {
  const qs = new URLSearchParams({
    'fields[appEncryptionDeclarations]': 'appEncryptionDeclarationState',
  })
  return `/appEncryptionDeclarations/${encodeURIComponent(declarationId)}?${qs}`
}

/**
 * 把 build 标记为「仅使用非豁免加密之外的系统加密」（usesNonExemptEncryption=false）。
 * 这是 ASC 网页上回答 Export Compliance = No 的直接等价动作：声明资源本身停在
 * CREATED 不会被自动审批（实测 2026-08-25 run 32797202004 轮询 3 分钟无变化），
 * 而 build 打上该标记后才满足「可分配外部组」状态。
 */
export function createBuildExemptionPatchBody({ buildId }) {
  return {
    data: {
      type: 'builds',
      id: buildId,
      attributes: { usesNonExemptEncryption: false },
    },
  }
}

/**
 * 创建「不包含任何（自研）加密算法」的出口合规声明请求体。
 * 对应 TestFlight 网页上 Export Compliance 问卷回答 No（标准免税声明）。
 * Apple 数据模型（实测 2026-08-25 run 32794289891 两次 409 校准）：
 *  - CREATE 不接受 usesEncryption（只读派生字段）；
 *  - 不允许 containsProprietaryCryptography 与 containsThirdPartyCryptography
 *    同时为 false（iOS 应用必然使用系统级加密，归入 third-party 一类）；
 *  - 「无自研加密」的正确表达 = 仅系统加密（third-party=true）+ 法国可分发，
 *    即美国/欧盟出口豁免（exemption）路径，无需逐次人工回答问卷。
 */
export function createAppEncryptionDeclarationBody({ appId }) {
  return {
    data: {
      type: 'appEncryptionDeclarations',
      attributes: {
        appDescription:
          'This app does not implement any proprietary encryption algorithms; it only uses the standard iOS system cryptography libraries (e.g. HTTPS/TLS).',
        availableOnFrenchStore: true,
        containsProprietaryCryptography: false,
        containsThirdPartyCryptography: true,
      },
      relationships: { app: { data: { type: 'apps', id: appId } } },
    },
  }
}

/** 把 build 关联到出口合规声明的 linkage 请求体。 */
export function createBuildEncryptionDeclarationLinkageBody(declarationId) {
  return {
    data: { type: 'appEncryptionDeclarations', id: declarationId },
  }
}

function recentCommits(max = 8) {
  try {
    const out = execFileSync('git', ['log', '--no-merges', '--pretty=format:%h %s', '-n', String(max)], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    })
    return out.split('\n').filter(Boolean)
  } catch {
    return [] // checkout 未带完整历史时静默降级，测试说明仅含版本与账号
  }
}

function loadTestAccount() {
  try {
    // workflow 以仓库根为 cwd 调用本脚本，客户端已迁移至 apps/client/
    return parseTestAccount(readFileSync('apps/client/src/utils/test_account.js', 'utf8'))
  } catch {
    return null // 仓库结构变化时降级，测试说明不含账号段
  }
}

/* ------------------------------------------------------------------ */
/* 主流程                                                               */
/* ------------------------------------------------------------------ */

async function waitForBuild(
  tokenOrProvider,
  { appId, versionName, buildNumber, maxAttempts = 90, intervalMs = 20_000 },
) {
  // Apple models the marketing version as preReleaseVersions.version and the
  // CFBundleVersion/build number as builds.version. Uploaded builds can take
  // 10~25 minutes to appear and transition from PROCESSING to VALID.
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    const prereleaseData = await apiRequest(
      tokenOrProvider,
      createPrereleaseLookupPath({ appId, versionName }),
    )
    const prereleaseVersion = prereleaseData.data?.[0]
    let build
    if (prereleaseVersion) {
      const buildsData = await apiRequest(
        tokenOrProvider,
        createPrereleaseBuildsPath(prereleaseVersion.id),
      )
      build = (buildsData.data || []).find(
        (item) => String(item.attributes?.version || '') === String(buildNumber),
      )
    }

    if (build) {
      const state = build.attributes?.processingState
      if (state === 'VALID' || state === 'PROCESSING_COMPLETE') {
        console.log(`✅ 构建 ${versionName} (${buildNumber}) 处理完成，build id=${build.id}`)
        return build
      }
      if (
        state === 'FAILED' ||
        state === 'INVALID' ||
        state === 'PROCESSING_FAILED' ||
        state === 'VALIDATION_FAILED'
      ) {
        throw new Error(`构建处理失败（processingState=${state}），请到 App Store Connect 查看原因`)
      }
      console.log(`⏳ 构建处理中（${state || 'UNKNOWN'}），第 ${attempt}/${maxAttempts} 次轮询，${Math.round(intervalMs / 1000)} 秒后重试…`)
    } else {
      console.log(`⏳ 构建记录尚未可见（第 ${attempt}/${maxAttempts} 次轮询），${Math.round(intervalMs / 1000)} 秒后重试…`)
    }
    await sleep(intervalMs)
  }
  const totalMinutes = Math.round((maxAttempts * intervalMs) / 60_000)
  throw new Error(`等待构建处理完成超时（${totalMinutes} 分钟）。可稍后重试仅后处理 workflow`)
}

async function upsertBetaBuildLocalization(token, { buildId, locale, whatsNew }) {
  const qs = new URLSearchParams({
    'fields[betaBuildLocalizations]': 'locale,whatsNew',
    limit: '200',
  })
  const existingData = await apiRequest(
    token,
    `/builds/${encodeURIComponent(buildId)}/betaBuildLocalizations?${qs}`,
  )
  const existing = (existingData.data || []).find(
    (item) => item.attributes?.locale === locale,
  )

  if (existing) {
    await apiRequest(token, `/betaBuildLocalizations/${encodeURIComponent(existing.id)}`, {
      method: 'PATCH',
      body: {
        data: {
          type: 'betaBuildLocalizations',
          id: existing.id,
          attributes: { whatsNew },
        },
      },
    })
    console.log(`✅ 已更新 ${locale} 测试说明`)
    return existing.id
  }

  const created = await apiRequest(token, '/betaBuildLocalizations', {
    method: 'POST',
    body: createBetaBuildLocalizationBody({ buildId, locale, whatsNew }),
  })
  console.log(`✅ 已创建 ${locale} 测试说明`)
  return created?.data?.id
}

/** 查询某 App 全部 beta 测试组（含内/外部与全构建访问标记）。 */
export function createBetaGroupsLookupPath({ appId, limit = 200 }) {
  const qs = new URLSearchParams({
    'filter[app]': appId,
    'fields[betaGroups]': 'name,isInternalGroup,hasAccessToAllBuilds',
    limit: String(limit),
  })
  return `/betaGroups?${qs}`
}

/**
 * 解析测试组选择输入：按名字精确匹配（可逗号分隔多个）；留空 = 自动模式。
 * 自动模式优先选第一个「外部」测试组（面向公众测试者，配合自动提交 Beta App
 * Review 实现全自动外发），没有外部组时回落第一个内部组。
 */
export function selectBetaGroups(groups, groupNameInput) {
  const names = String(groupNameInput || '')
    .split(',')
    .map((n) => n.trim())
    .filter(Boolean)
  if (names.length > 0) {
    const picked = names.map((name) => {
      const group = groups.find((g) => g.attributes?.name === name)
      if (!group) {
        const available = groups.map((g) => g.attributes?.name).join('、') || '（无可用测试组）'
        throw new Error(`找不到测试组「${name}」。App Store Connect 中该 App 的可用测试组：${available}`)
      }
      return group
    })
    console.log(
      `✅ 使用指定测试组：${picked.map((g) => `「${g.attributes?.name}」${g.attributes?.isInternalGroup ? '（内部）' : '（外部）'}`).join('、')}`,
    )
    return picked
  }

  const external = groups.find((g) => g.attributes?.isInternalGroup === false)
  if (external) {
    console.log(`✅ 自动选择第一个外部测试组「${external.attributes?.name}」（将自动提交 Beta App Review）`)
    return [external]
  }
  const internal = groups.find((g) => g.attributes?.isInternalGroup === true)
  if (!internal) {
    throw new Error('未指定测试组名，且该 App 没有任何测试组。请先在 App Store Connect 创建测试组，或填写 beta_group 输入')
  }
  console.log(`✅ 无外部测试组，自动选择第一个内部测试组「${internal.attributes?.name}」`)
  return [internal]
}

/**
 * 自动出口合规（"允许出口"）：把构建关联到 App 已批准的 App Encryption Declaration。
 * mode: 'auto'（默认）/ 'off'（跳过）/ 其它值视为显式声明 id。
 * auto 模式下若该 App 尚无任何声明，自动按「不包含加密算法」创建新声明并关联，
 * 全程无需打开 App Store Connect 网页。
 */
export async function assignExportCompliance(token, { appId, buildId, mode }) {
  const normalized = String(mode || 'auto').trim().toLowerCase()
  if (normalized === 'off') {
    console.log('⏭️ 已跳过出口合规（export_compliance=off）')
    return
  }
  let declarationId = ''
  if (normalized !== 'auto') {
    declarationId = normalized // 视为显式声明 id
  } else {
    const data = await apiRequest(token, createAppEncryptionDeclarationLookupPath({ appId }))
    const list = data.data || []
    const approved = list.find(
      (item) => item.attributes?.appEncryptionDeclarationState === 'APPROVED',
    )
    declarationId = (approved || list[0])?.id || ''
    if (!declarationId) {
      // 首次上传：App 还没有加密合规声明。按「不包含加密算法」（usesEncryption=false）
      // 自动创建并关联，等价于在网页上回答 Export Compliance = No。
      console.log('🆕 该 App 尚无出口合规声明，自动创建「不包含加密算法」声明…')
      const created = await apiRequest(token, '/appEncryptionDeclarations', {
        method: 'POST',
        body: createAppEncryptionDeclarationBody({ appId }),
      })
      declarationId = created?.data?.id || ''
      const state = created?.data?.attributes?.appEncryptionDeclarationState
      console.log(
        `🆕 已自动创建「不包含加密算法」出口合规声明（id=${declarationId}，state=${state || 'UNKNOWN'}）`,
      )
      // 新建声明的可分配状态在 Apple 侧有秒级同步延迟，稍等再关联
      await sleep(5_000)
    }
  }
  if (!declarationId) {
    console.warn('⚠️ 未关联出口合规声明，需核对 Apple 的实际测试状态')
    return
  }

  // Apple 对新建声明不做自动审批（实测 run 32797202004 轮询 3 分钟恒为 CREATED），
  // 短暂重查几次即可；真正让 build 可分配外部组的是下方对 build 的豁免标记。
  for (let attempt = 1; attempt <= 6; attempt++) {
    const detail = await apiRequest(token, createAppEncryptionDeclarationGetPath(declarationId))
    const state = detail?.data?.attributes?.appEncryptionDeclarationState
    if (state === 'APPROVED') {
      console.log(`✅ 出口合规声明已生效（APPROVED，第 ${attempt} 次查询）`)
      break
    }
    if (attempt < 6) {
      console.log(`⏳ 出口合规声明状态 ${state || 'UNKNOWN'}，10 秒后重查（${attempt}/6）…`)
      await sleep(10_000)
    } else {
      console.warn(`⚠️ 声明状态仍为 ${state || 'UNKNOWN'}，改用 build 豁免标记兜底`)
    }
  }

  await apiRequest(
    token,
    `/builds/${encodeURIComponent(buildId)}/relationships/appEncryptionDeclaration`,
    {
      method: 'PATCH',
      body: createBuildEncryptionDeclarationLinkageBody(declarationId),
    },
  )
  console.log(`✅ 已关联出口合规声明（声明 id=${declarationId}）`)

  // 网页问卷「不使用加密」的等价动作：直接给 build 打非豁免加密=false 标记
  try {
    await apiRequest(token, `/builds/${encodeURIComponent(buildId)}`, {
      method: 'PATCH',
      body: createBuildExemptionPatchBody({ buildId }),
    })
    console.log('✅ 已标记构建仅使用系统加密（usesNonExemptEncryption=false）')
  } catch (err) {
    // 个别账号/状态下 Apple 可能拒绝直改，降级告警：外部组投递会再给出明确报错
    console.warn(`⚠️ 构建豁免标记失败：${err.message}`)
  }
}

/** 把 build 关联到 betaGroup 的反向 linkage 请求体（POST /betaGroups/{groupId}/relationships/builds）。 */
export function createBetaGroupBuildsLinkageBody(buildId) {
  return {
    data: [{ type: 'builds', id: buildId }],
  }
}

/** 判定加入测试组时是否为 ASC 最终一致性/瞬时状态错误（适合退避重试）。 */
export function isTransientBetaGroupAssignError(err) {
  const msg = String(err?.message || err || '')
  return (
    /not in an externally assignable state/i.test(msg) ||
    /HTTP 404\b/i.test(msg) ||
    /NOT_FOUND/i.test(msg) ||
    /HTTP 429\b/i.test(msg) ||
    /HTTP 5\d\d\b/i.test(msg) ||
    /STATE_ERROR/i.test(msg)
  )
}

/** 判定是否为 HTTP 404 / NOT_FOUND（可能命中 ASC 刚 PATCH build 后的副本同步滞后）。 */
export function isBuildNotFoundError(err) {
  const msg = String(err?.message || err || '')
  return /HTTP 404\b/i.test(msg) || /NOT_FOUND/i.test(msg)
}

/** 判定是否属于「已关联/已提交审核」类幂等冲突，可安全视为成功。 */
export function isAlreadySubmittedOrAssignedError(err) {
  const msg = String(err?.message || err || '')
  return (
    /ALREADY_EXISTS/i.test(msg) ||
    /already\s+(?:in|added|assigned|submitted|exists)/i.test(msg) ||
    /ENTITY_ERROR\.RELATIONSHIP\.INVALID.*already/i.test(msg)
  )
}

/**
 * 把构建加入测试组（带渐进退避重试与反向端点兜底，支持依赖注入便于单测）。
 *
 * 背景：实测 2026-12-08 run 48075013992 在 PATCH usesNonExemptEncryption=false 后 1.8s
 * 立即 POST /builds/{id}/relationships/betaGroups 时，ASC 返回瞬时 HTTP 404 NOT_FOUND。
 * 处理策略：
 *  1. 优先调用 POST /builds/{buildId}/relationships/betaGroups；
 *  2. 遇到 HTTP 404 时立即尝试反向官方端点 POST /betaGroups/{groupId}/relationships/builds；
 *  3. 若仍命中 404 / 422 not externally assignable / 429 / 5xx，按退避序列重试最多 5 次；
 *  4. 若命中已关联冲突则按幂等成功返回。
 */
export async function addBuildToBetaGroupWithRetry(
  requestFn,
  {
    buildId,
    group,
    sleepFn = sleep,
    delaysMs = [10_000, 15_000, 20_000, 30_000, 30_000],
    log = console.log,
  },
) {
  const forwardPath = `/builds/${encodeURIComponent(buildId)}/relationships/betaGroups`
  const forwardBody = { data: [{ type: 'betaGroups', id: group.id }] }
  const reversePath = `/betaGroups/${encodeURIComponent(group.id)}/relationships/builds`
  const reverseBody = createBetaGroupBuildsLinkageBody(buildId)

  let lastError
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      await requestFn(forwardPath, { method: 'POST', body: forwardBody })
      return { endpoint: 'builds->betaGroups', attempts: attempt + 1 }
    } catch (err) {
      if (isAlreadySubmittedOrAssignedError(err)) {
        return { endpoint: 'builds->betaGroups', attempts: attempt + 1, alreadyAssigned: true }
      }
      lastError = err

      // 正向端点报 404 时立即补试官方反向端点 POST /betaGroups/{groupId}/relationships/builds
      if (isBuildNotFoundError(err)) {
        try {
          await requestFn(reversePath, { method: 'POST', body: reverseBody })
          return { endpoint: 'betaGroups->builds', attempts: attempt + 1 }
        } catch (revErr) {
          if (isAlreadySubmittedOrAssignedError(revErr)) {
            return { endpoint: 'betaGroups->builds', attempts: attempt + 1, alreadyAssigned: true }
          }
          lastError = revErr
        }
      }

      if (!isTransientBetaGroupAssignError(lastError) || attempt >= delaysMs.length) {
        throw lastError
      }
      const waitMs = delaysMs[attempt]
      log(
        `⏳ 构建加入测试组遇到瞬时状态异常（${lastError.message}），${Math.round(waitMs / 1000)} 秒后重试（${attempt + 1}/${delaysMs.length}）…`,
      )
      await sleepFn(waitMs)
    }
  }
  throw lastError
}

/**
 * 提交 Beta App Review（对 ASC 瞬时 404/429/5xx 做有限退避重试，已提交冲突按幂等成功处理）。
 */
export async function submitBetaAppReviewWithRetry(
  requestFn,
  { buildId, sleepFn = sleep, delaysMs = [10_000, 15_000, 20_000], log = console.log },
) {
  const body = {
    data: {
      type: 'betaAppReviewSubmissions',
      relationships: { build: { data: { type: 'builds', id: buildId } } },
    },
  }
  let lastError
  for (let attempt = 0; attempt <= delaysMs.length; attempt++) {
    try {
      await requestFn('/betaAppReviewSubmissions', { method: 'POST', body })
      return { submitted: true, attempts: attempt + 1 }
    } catch (err) {
      if (isAlreadySubmittedOrAssignedError(err)) {
        return { submitted: true, alreadySubmitted: true, attempts: attempt + 1 }
      }
      lastError = err
      if (!isTransientBetaGroupAssignError(err) || attempt >= delaysMs.length) {
        throw err
      }
      const waitMs = delaysMs[attempt]
      log(
        `⏳ 提交 Beta App Review 遇到瞬时状态异常（${err.message}），${Math.round(waitMs / 1000)} 秒后重试（${attempt + 1}/${delaysMs.length}）…`,
      )
      await sleepFn(waitMs)
    }
  }
  throw lastError
}

async function addBuildToBetaGroup(token, { buildId, group }) {
  return addBuildToBetaGroupWithRetry(
    (pathname, options) => apiRequest(token, pathname, options),
    { buildId, group },
  )
}

async function main() {
  const {
    APPSTORE_KEY_ID,
    APPSTORE_ISSUER_ID,
    APPSTORE_PRIVATE_KEY_PATH,
    APPLE_APP_ID,
    VERSION_NAME,
    BUILD_NUMBER,
    TESTFLIGHT_WHATS_NEW = '',
    TESTFLIGHT_BETA_GROUP = '',
    TESTFLIGHT_LOCALE = DEFAULT_TESTFLIGHT_LOCALE,
    TESTFLIGHT_EXPORT_COMPLIANCE = 'auto',
  } = process.env

  for (const [name, value] of Object.entries({
    APPSTORE_KEY_ID,
    APPSTORE_ISSUER_ID,
    APPSTORE_PRIVATE_KEY_PATH,
    APPLE_APP_ID,
    VERSION_NAME,
    BUILD_NUMBER,
  })) {
    if (!value) throw new Error(`缺少环境变量 ${name}`)
  }

  const privateKeyPem = readFileSync(APPSTORE_PRIVATE_KEY_PATH, 'utf8')
  const token = createTokenProvider({
    keyId: APPSTORE_KEY_ID,
    issuerId: APPSTORE_ISSUER_ID,
    privateKeyPem,
  })
  // 立即触发一次签发以在开局即校验私钥合法性
  token()
  console.log(`🔑 JWT 自动续签提供器已就绪（kid=${APPSTORE_KEY_ID}），目标 App ${APPLE_APP_ID}，版本 ${VERSION_NAME} (${BUILD_NUMBER})`)

  // 1) 等待构建处理完成（最长 30 分钟，JWT 自动续签）
  const build = await waitForBuild(token, { appId: APPLE_APP_ID, versionName: VERSION_NAME, buildNumber: BUILD_NUMBER })
  const buildId = build.id
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `build_id=${buildId}\n`)
  }

  // 2) 组装并填写测试说明：手动输入 > 专用文案/RELEASE_vX.Y.Z.md > git 提交 + 演示账号回退
  const commits = recentCommits()
  const account = loadTestAccount()
  const repoNotes = TESTFLIGHT_WHATS_NEW.trim()
    ? null
    : resolveWhatsNewFromRepo({
        versionName: VERSION_NAME,
        target: 'testflight',
        requireNotes: false,
      })

  let whatsNew
  if (repoNotes) {
    whatsNew = repoNotes.text
    console.log(
      `📝 测试说明来源：${repoNotes.sourcePath}（${whatsNew.length} 字符，已过滤 ${repoNotes.filtered.length} 项非 iOS/仓库噪音）`,
    )
  } else {
    whatsNew = buildWhatsNew({
      manual: TESTFLIGHT_WHATS_NEW,
      versionName: VERSION_NAME,
      buildNumber: BUILD_NUMBER,
      commits,
      account,
    })
    // 日志打印不含测试账号的版本（凭据不落 workflow 日志；说明全文见 TestFlight）
    const logLines = [`v${VERSION_NAME}（build ${BUILD_NUMBER}）`]
    if (commits.length > 0) {
      logLines.push('', '本次更新：')
      for (const commit of commits.slice(0, 10)) logLines.push(`- ${commit}`)
    }
    console.log('📝 测试说明（What to Test）：')
    console.log(logLines.map((line) => `   ${line}`).join('\n'))
    if (!TESTFLIGHT_WHATS_NEW.trim()) {
      console.log('   （演示测试账号已自动附于说明中，详见 TestFlight）')
    }
  }
  await upsertBetaBuildLocalization(token, {
    buildId,
    locale: TESTFLIGHT_LOCALE,
    whatsNew,
  })
  console.log('✅ 测试说明已填写')

  // 先尝试关联，再从 Apple 回读实际分发状态。处理成功不能证明已可测试。
  try {
    await assignExportCompliance(token, {
      appId: APPLE_APP_ID,
      buildId,
      mode: TESTFLIGHT_EXPORT_COMPLIANCE,
    })
  } catch (err) {
    console.warn(`⚠️ 出口合规关联失败，需核对实际测试状态：${err.message}`)
  }

  // 3) 加入测试组，外部组额外提交 Beta App Review。
  const groupsData = await apiRequest(token, createBetaGroupsLookupPath({ appId: APPLE_APP_ID }))
  const pickedGroups = selectBetaGroups(groupsData.data || [], TESTFLIGHT_BETA_GROUP)
  let needsBetaReview = false
  for (const group of pickedGroups) {
    if (group.attributes?.hasAccessToAllBuilds === true) {
      console.log(`✅ 测试组「${group.attributes?.name}」已配置自动访问所有构建，无需重复关联`)
    } else {
      await addBuildToBetaGroup(token, { buildId, group })
      console.log(`✅ 构建已加入测试组「${group.attributes?.name}」`)
    }
    if (group.attributes?.isInternalGroup === false) needsBetaReview = true
  }

  if (needsBetaReview) {
    try {
      const reviewRes = await submitBetaAppReviewWithRetry(
        (pathname, options) => apiRequest(token, pathname, options),
        { buildId },
      )
      if (reviewRes.alreadySubmitted) {
        console.log('✅ 该构建此前已提交过 Beta App Review，无需重复提交')
      } else {
        console.log('✅ 已提交 Beta App Review，等待审核通过后外部测试员可见')
      }
    } catch (err) {
      // 常见原因：Beta 测试信息（联系邮箱/隐私政策）未配置完整，或已有待审核提交
      console.warn(`⚠️ 提交 Beta App Review 失败（不影响内部测试）：${err.message}`)
    }
  }
  const internal = pickedGroups.filter(g => g.attributes?.isInternalGroup === true)
  if (internal.length) {
    await verifyInternalDistribution(path => apiRequest(token, path), buildId, internal.map(g => g.id))
    console.log('✅ Apple 已确认内部测试状态和目标组关联。具体设备安装情况需在 TestFlight 核对。')
  }
}

/** 只回读当前构建，不因延迟重复上传、提交问卷或关联测试组。 */
export async function verifyInternalDistribution(get, buildId, groupIds, delay = sleep) {
  if (!buildId || !groupIds.length) throw new Error('缺少内部测试构建或目标组')
  const path = `/builds/${encodeURIComponent(buildId)}?include=buildBetaDetail,betaGroups`
  let state
  for (const ms of [0, 3000, 7000, 12000]) {
    if (ms) await delay(ms)
    const { data, included = [] } = await get(path)
    if (data?.id !== buildId || data?.attributes?.expired === true) {
      throw new Error('Apple 返回的构建不匹配或已过期')
    }
    const detailId = data.relationships?.buildBetaDetail?.data?.id
    state = included.find(d => d.type === 'buildBetaDetails' && d.id === detailId)?.attributes?.internalBuildState
    if (state === 'MISSING_EXPORT_COMPLIANCE') {
      throw new Error('构建已上传，但 Apple 尚缺出口合规信息。请在 App Store Connect 核实后完成该构建的合规申报。')
    }
    const linked = data.relationships?.betaGroups?.data ?? []
    if (state === 'IN_BETA_TESTING' && data.attributes?.expired === false &&
        groupIds.every(id => linked.some(g => g.type === 'betaGroups' && g.id === id))) return
  }
  throw new Error(`构建已上传，尚未确认所有目标组可用，内部测试状态为 ${state || '未知'}`)
}

/* 直接运行（node tools/ci/submit_testflight.mjs）时才执行主流程；
   vitest import 本文件做纯函数单测时不执行。 */
const isMain =
  process.argv[1] && fileURLToPath(import.meta.url) === resolve(process.argv[1])
if (isMain) {
  main().catch((err) => {
    console.error(`❌ ${err.message}`)
    process.exit(1)
  })
}
