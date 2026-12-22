/**
 * 华为 AppGallery Connect（AGC）HarmonyOS 邀请测试自动上传与提交脚本。
 *
 * 由 `.github/workflows/harmony-invite-test.yml`（及后续发布流程）调用，通过华为官方
 * Connect API / Publishing API V2/V3 完成：
 *  1. 鉴权（优先 Service Account PS256 JWT，或 Connect API Client OAuth2）
 *  2. 申请 OBS 预签名上传地址并直传已签名 `.app`
 *  3. 创建 HarmonyOS 邀请测试版本（`releaseType=6, testType=3`）
 *  4. 登记测试软件包（`/publish/v2/test/version/pkg`）并轮询编译解析完成
 *  5. 绑定软件包、测试说明、测试时间窗口与公开邀请测试群组
 *  6. 提交邀请测试审核（`/publish/v2/test/app/version/submit`，处理单审核槽位上限）
 *  7. 回读华为服务端解析的 `versionCode`/`buildVersion` 与分享链接，拼入 `invitationCode` 写入 `GITHUB_OUTPUT` / `GITHUB_STEP_SUMMARY`
 *
 * 零第三方 npm 依赖（仅使用 Node 20+ 内置模块），严禁向日志输出任何密钥或令牌。
 */

import crypto from 'node:crypto'
import { appendFileSync, createReadStream, readFileSync, statSync } from 'node:fs'
import http from 'node:http'
import https from 'node:https'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const AGC_API_BASE = 'https://connect-api.cloud.huawei.com/api'
const DEFAULT_COMPILE_POLL_INTERVAL_MS = 10_000
const DEFAULT_COMPILE_POLL_TIMEOUT_MS = 6 * 60_000
const DEFAULT_TEST_WINDOW_DAYS = 30
const DEFAULT_INVITE_BASE = 'https://appgallery.huawei.com/link/invite-test-wap'

/* ------------------------------------------------------------------ */
/* 纯函数（供单测与工作流复用）                                         */
/* ------------------------------------------------------------------ */

/**
 * 计算单调递增的 HarmonyOS `versionCode`（32 位正整数，严格大于历史 1050002）。
 *
 * 公式：`major * 100_000_000 + minor * 1_000_000 + patch * 10_000 + (runNumber % 10_000)`
 * 示例：`1.5.1` + run `767` → `105010767`（< 2,147,483,647，支持 patch 到 99、单 patch 9999 次构建）。
 *
 * @param {string} versionName 三段数字版本号（如 `1.5.1` 或 `1.5.1-beta.767`）
 * @param {number|string} runNumber CI 递增构建号
 * @returns {number}
 */
export function computeHarmonyVersionCode(versionName, runNumber = 1) {
  const core = String(versionName || '')
    .trim()
    .replace(/^v/i, '')
    .split('-', 1)[0]
  const parts = core.split('.').map((seg) => Number.parseInt(seg, 10))
  if (parts.length < 2 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`无效的 HarmonyOS 版本号: ${versionName}`)
  }
  const major = parts[0] || 0
  const minor = parts[1] || 0
  const patch = parts[2] || 0
  if (major > 20 || minor > 99 || patch > 99) {
    throw new Error(`HarmonyOS 版本段超出 versionCode 编码边界: ${versionName}`)
  }
  const run = Math.max(1, Number.parseInt(String(runNumber || 1), 10) || 1)
  return major * 100_000_000 + minor * 1_000_000 + patch * 10_000 + (run % 10_000)
}

/**
 * 计算同一主版本（`versionName`）固定不变的基准 `versionCode`（32 位正整数）。
 *
 * 配合 `AppScope/app.json5` 中的 `buildVersion` 递增策略使用：
 * 同一大版本（如 `1.5.1`）所有测试构建共享固定 `versionCode`（`105010000`），
 * 每次迭代仅递增 `buildVersion`（`"1"`, `"2"`, `"3"`...），以满足华为邀请测试
 * 同主版本快速审核（分钟级审核）机制；升级主版本号（如 `1.5.2`）时 `versionCode` 自然跃升。
 *
 * 公式：`major * 100_000_000 + minor * 1_000_000 + patch * 10_000`
 *
 * @param {string} versionName 三段数字版本号（如 `1.5.1`）
 * @returns {number}
 */
export function computeHarmonyReleaseVersionCode(versionName) {
  const normalized = normalizeHarmonyVersionName(versionName)
  const [major, minor, patch] = normalized.split('.').map((seg) => Number.parseInt(seg, 10))
  if (major > 20 || minor > 99 || patch > 99) {
    throw new Error(`HarmonyOS 版本段超出 versionCode 编码边界: ${versionName}`)
  }
  return major * 100_000_000 + minor * 1_000_000 + patch * 10_000
}

/**
 * 规范化并校验 HarmonyOS `AppScope/app.json5` 中的 `buildVersion` 字符串。
 *
 * 遵循华为官方规范：
 * - 长度 `1 ~ 18` 字节；
 * - 仅允许数字与点号（`.`），最多 3 段（0 ~ 2 个点号）；
 * - 任一段不可存在前导零（如 `"01"` 非法；单段时必须为正整数如 `"1"`, `"2"`）。
 *
 * @param {string|number|undefined|null} rawBuildVersion 手动指定的 buildVersion（留空时回退 fallbackRunNumber）
 * @param {string|number} [fallbackRunNumber=1] CI 递增构建号
 * @returns {string}
 */
export function normalizeHarmonyBuildVersion(rawBuildVersion, fallbackRunNumber = 1) {
  const candidate = String(rawBuildVersion ?? '').trim()
  let value = candidate
  if (!value) {
    const parsedRun = Number.parseInt(String(fallbackRunNumber ?? '1').trim(), 10)
    value = String(Number.isInteger(parsedRun) && parsedRun > 0 ? parsedRun : 1)
  }
  if (value.length < 1 || value.length > 18) {
    throw new Error(`HarmonyOS buildVersion 长度必须在 1~18 字节内: "${value}"`)
  }
  if (!/^\d+(?:\.\d+){0,2}$/.test(value)) {
    throw new Error(`HarmonyOS buildVersion 仅允许 1~3 段数字与点号组合（如 "1" 或 "1.0.2"）: "${value}"`)
  }
  const segments = value.split('.')
  if (segments.some((seg) => seg.length > 1 && seg.startsWith('0'))) {
    throw new Error(`HarmonyOS buildVersion 任意分段不允许前导零: "${value}"`)
  }
  if (segments.every((seg) => Number.parseInt(seg, 10) === 0)) {
    throw new Error(`HarmonyOS buildVersion 不可全为 0: "${value}"`)
  }
  return value
}

/**
 * 规范化 HarmonyOS `app.json5` 的三段纯数字 `versionName`（去除 `-beta.N` 后缀）。
 * @param {string} version
 * @returns {string}
 */
export function normalizeHarmonyVersionName(version) {
  const core = String(version || '')
    .trim()
    .replace(/^v/i, '')
    .split('-', 1)[0]
  const parts = core.split('.').map((seg) => Number.parseInt(seg, 10))
  if (parts.length < 2 || parts.some((n) => !Number.isInteger(n) || n < 0)) {
    throw new Error(`无法提取三段版本号: ${version}`)
  }
  return `${parts[0]}.${parts[1]}.${parts[2] || 0}`
}

/**
 * 为华为邀请测试链接安全追加 `invitationCode` 参数（若已有同名参数则更新）。
 * @param {string} shareLink AGC 返回的分享链接或 taskId
 * @param {string} invitationCode 群组邀请码（如 `4NOb1x4Oukg`）
 * @returns {string}
 */
export function buildInviteLinkWithCode(shareLink, invitationCode = '') {
  const raw = String(shareLink || '').trim()
  const code = String(invitationCode || '').trim()
  if (!raw) return ''
  const target = /^https?:\/\//i.test(raw)
    ? raw
    : `${DEFAULT_INVITE_BASE}?taskId=${encodeURIComponent(raw)}`
  const url = new URL(target)
  if (code) {
    url.searchParams.set('invitationCode', code)
  }
  return url.toString()
}

/**
 * 构造华为 AGC Service Account 的 PS256 JWT。
 * @param {{key_id: string, private_key: string, sub_account: string, token_uri: string}} creds
 * @param {number} [nowSec]
 * @returns {string}
 */
export function createServiceAccountJwt(creds, nowSec = Math.floor(Date.now() / 1000)) {
  for (const field of ['key_id', 'private_key', 'sub_account', 'token_uri']) {
    if (!creds?.[field]) {
      throw new Error(`AGC Service Account JSON 缺少必填字段: ${field}`)
    }
  }
  const encode = (obj) => Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url')
  const header = { alg: 'PS256', typ: 'JWT', kid: creds.key_id }
  const payload = {
    iss: creds.sub_account,
    aud: creds.token_uri,
    iat: nowSec,
    exp: nowSec + 3600,
  }
  const signingInput = `${encode(header)}.${encode(payload)}`
  const sig = crypto.sign('sha256', Buffer.from(signingInput), {
    key: creds.private_key,
    padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
    saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
  })
  return `${signingInput}.${sig.toString('base64url')}`
}

/**
 * 计算文件 SHA-256（十六进制小写）。
 * @param {string} filePath
 * @returns {Promise<string>}
 */
export function computeFileSha256(filePath) {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256')
    const stream = createReadStream(filePath)
    stream.on('data', (chunk) => hash.update(chunk))
    stream.on('end', () => resolve(hash.digest('hex')))
    stream.on('error', reject)
  })
}

/**
 * 从 AGC `app-info` 响应里稳健提取 `shareLink` 或 `taskId`。
 * @param {Record<string, any>} appInfoResp
 * @returns {string}
 */
export function extractShareLinkFromAppInfo(appInfoResp) {
  const candidates = [
    appInfoResp?.appInfo?.shareLink,
    appInfoResp?.openTestInfo?.testTaskInfo?.shareLink,
    appInfoResp?.testTaskInfo?.shareLink,
    appInfoResp?.appInfo?.openTestInfo?.testTaskInfo?.shareLink,
    appInfoResp?.openTestInfo?.shareLink,
    appInfoResp?.shareLink,
    appInfoResp?.openTestInfo?.testTaskInfo?.taskId,
    appInfoResp?.testTaskInfo?.taskId,
  ]
  for (const item of candidates) {
    const text = String(item ?? '').trim()
    if (text) return text
  }
  return ''
}

/** 判断提交审核报错是否属于华为 AGC「单应用同时仅允许 1 个鸿蒙测试版本在审」槽位占用。 */
export function isHarmonyAuditSlotBusyError(ret) {
  const code = Number(ret?.code)
  const msg = String(ret?.msg || '').toLowerCase()
  return (
    code === 204144692 &&
    (msg.includes('count of harmony test in audit is up to the limit') ||
      msg.includes('in audit is up to the limit'))
  )
}

/* ------------------------------------------------------------------ */
/* AGC HTTP 客户端                                                     */
/* ------------------------------------------------------------------ */

async function agcJsonRequest(method, apiPath, { headers = {}, query, body, fetchImpl = fetch } = {}) {
  const url = new URL(`${AGC_API_BASE}${apiPath}`)
  if (query) {
    for (const [k, v] of Object.entries(query)) {
      if (v !== undefined && v !== null && String(v) !== '') {
        url.searchParams.set(k, String(v))
      }
    }
  }
  const resp = await fetchImpl(url.toString(), {
    method,
    headers: {
      'Content-Type': 'application/json',
      ...headers,
    },
    body: body !== undefined ? JSON.stringify(body) : undefined,
  })
  const raw = await resp.text()
  if (!resp.ok) {
    throw new Error(`AGC ${method} ${apiPath} HTTP ${resp.status}: ${raw.slice(0, 400)}`)
  }
  try {
    return JSON.parse(raw)
  } catch {
    throw new Error(`AGC ${method} ${apiPath} 返回非 JSON: ${raw.slice(0, 300)}`)
  }
}

/**
 * 鉴权：支持 Service Account JSON 或 Connect API Client ID/Secret。
 */
export async function authenticateAgc(
  { serviceAccountJson, clientId, clientSecret },
  fetchImpl = fetch,
) {
  if (serviceAccountJson && String(serviceAccountJson).trim()) {
    const creds = JSON.parse(String(serviceAccountJson).trim())
    const jwt = createServiceAccountJwt(creds)
    return {
      mode: 'service_account',
      headers: {
        Authorization: `Bearer ${jwt}`,
        client_id: String(creds.sub_account),
      },
    }
  }
  if (clientId && clientSecret) {
    const tokenResp = await agcJsonRequest('POST', '/oauth2/v1/token', {
      body: {
        grant_type: 'client_credentials',
        client_id: String(clientId).trim(),
        client_secret: String(clientSecret).trim(),
      },
      fetchImpl,
    })
    if (tokenResp?.ret && Number(tokenResp.ret.code) !== 0) {
      throw new Error(`AGC OAuth2 鉴权失败: ${tokenResp.ret.code} ${tokenResp.ret.msg}`)
    }
    const token = String(tokenResp?.access_token || '').trim()
    if (!token) {
      throw new Error('AGC OAuth2 响应未返回 access_token')
    }
    return {
      mode: 'api_client',
      headers: {
        Authorization: `Bearer ${token}`,
        client_id: String(clientId).trim(),
      },
    }
  }
  throw new Error(
    '缺少华为 AGC 凭据：请配置 HARMONY_AGC_SERVICE_ACCOUNT_JSON 或 HARMONY_AGC_CLIENT_ID + HARMONY_AGC_CLIENT_SECRET',
  )
}

/**
 * 向华为 OBS 预签名 URL 直传二进制文件（严格只携带 urlInfo.headers + content-length）。
 */
export function uploadBinaryToPresignedUrl(urlInfo, filePath) {
  const fileBuffer = readFileSync(filePath)
  return new Promise((resolve, reject) => {
    const parsed = new URL(urlInfo.url)
    const headers = {}
    for (const [k, v] of Object.entries(urlInfo.headers || {})) {
      headers[k.toLowerCase()] = v
    }
    headers['content-length'] = String(fileBuffer.length)

    const proto = parsed.protocol === 'https:' ? https : http
    const req = proto.request(
      {
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === 'https:' ? 443 : 80),
        path: parsed.pathname + parsed.search,
        method: urlInfo.method || 'PUT',
        headers,
      },
      (res) => {
        const chunks = []
        res.on('data', (c) => chunks.push(c))
        res.on('end', () => {
          const text = Buffer.concat(chunks).toString('utf8')
          if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
            resolve()
          } else {
            reject(new Error(`OBS 上传失败 HTTP ${res.statusCode}: ${text.slice(0, 400)}`))
          }
        })
      },
    )
    req.on('error', reject)
    req.end(fileBuffer)
  })
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

/**
 * 完整执行 HarmonyOS 邀请测试包上传与提交主流程（支持依赖注入便于单测）。
 */
export async function submitHarmonyInvitedTesting(config, deps = {}) {
  const fetchImpl = deps.fetchImpl || fetch
  const uploadImpl = deps.uploadImpl || uploadBinaryToPresignedUrl
  const sleepImpl = deps.sleepImpl || sleep
  const nowFn = deps.nowFn || (() => Date.now())
  const pollIntervalMs = deps.pollIntervalMs ?? DEFAULT_COMPILE_POLL_INTERVAL_MS
  const pollTimeoutMs = deps.pollTimeoutMs ?? DEFAULT_COMPILE_POLL_TIMEOUT_MS

  const appId = String(config.appId || '').trim()
  const appPath = String(config.appPath || '').trim()
  const groupId = String(config.groupId || '').trim()
  const groupName = String(config.groupName || '').trim()
  const invitationCode = String(config.invitationCode || '').trim()
  const testDesc = String(config.testDesc || 'HarmonyOS Dev 邀请测试').trim().slice(0, 50)
  const testNotes = String(config.testNotes || testDesc).trim()
  const validDays = Number(config.validDays || DEFAULT_TEST_WINDOW_DAYS)

  if (!appId) throw new Error('缺少 HARMONY_AGC_APP_ID')
  if (!appPath) throw new Error('缺少 HARMONY_APP_PATH')

  const fileName = path.basename(appPath)
  const fileSize = statSync(appPath).size
  const sha256 = await computeFileSha256(appPath)

  console.log(`[harmony-agc] 准备上传: file=${fileName}, size=${fileSize}, sha256=${sha256.slice(0, 12)}...`)

  // 1. 鉴权
  const auth = await authenticateAgc(
    {
      serviceAccountJson: config.serviceAccountJson,
      clientId: config.clientId,
      clientSecret: config.clientSecret,
    },
    fetchImpl,
  )
  console.log(`[harmony-agc] AGC 鉴权成功 (mode=${auth.mode})`)

  // 2. 申请 OBS 上传地址（releaseType=6 代表 HarmonyOS 测试发布）
  const uploadUrlResp = await agcJsonRequest('GET', '/publish/v2/upload-url/for-obs', {
    headers: auth.headers,
    query: {
      appId,
      fileName,
      contentLength: String(fileSize),
      sha256,
      releaseType: '6',
    },
    fetchImpl,
  })
  const objectId = String(uploadUrlResp?.urlInfo?.objectId || uploadUrlResp?.objectId || '').trim()
  if (Number(uploadUrlResp?.ret?.code) !== 0 || !uploadUrlResp?.urlInfo?.url || !objectId) {
    throw new Error(
      `申请上传地址失败: ${uploadUrlResp?.ret?.code} ${uploadUrlResp?.ret?.msg || 'missing urlInfo/objectId'}`,
    )
  }
  console.log(`[harmony-agc] 已获取 OBS 上传通道 (objectId=${objectId.slice(0, 16)}...)`)

  // 3. 上传 .app 二进制至 OBS
  await uploadImpl(uploadUrlResp.urlInfo, appPath)
  console.log('[harmony-agc] .app 二进制上传 OBS 完成')

  // 4. 创建邀请测试版本（releaseType=6, testType=3）
  const createResp = await agcJsonRequest('POST', '/publish/v2/test/app/version', {
    headers: auth.headers,
    query: { appId },
    body: {
      releaseType: 6,
      testType: 3,
      testDesc,
      onshelfSelfDetect: 0,
    },
    fetchImpl,
  })
  if (Number(createResp?.ret?.code) !== 0 || !createResp?.versionId) {
    throw new Error(`创建邀请测试版本失败: ${createResp?.ret?.code} ${createResp?.ret?.msg || 'missing versionId'}`)
  }
  const versionId = String(createResp.versionId)
  console.log(`[harmony-agc] 已创建邀请测试版本 (versionId=${versionId})`)

  // 5. 登记测试软件包并轮询编译解析
  const pkgResp = await agcJsonRequest('POST', '/publish/v2/test/version/pkg', {
    headers: auth.headers,
    query: { appId },
    body: {
      distributeMode: 2,
      file: { fileName, objectId },
    },
    fetchImpl,
  })
  if (Number(pkgResp?.ret?.code) !== 0 || !Array.isArray(pkgResp?.pkgVersion) || !pkgResp.pkgVersion[0]) {
    throw new Error(`登记测试软件包失败: ${pkgResp?.ret?.code} ${pkgResp?.ret?.msg || 'missing pkgVersion'}`)
  }
  const pkgId = String(pkgResp.pkgVersion[0])
  console.log(`[harmony-agc] 测试软件包已登记 (pkgId=${pkgId})，开始轮询解析状态...`)

  const pollStart = nowFn()
  let compiled = false
  while (nowFn() - pollStart < pollTimeoutMs) {
    const statusResp = await agcJsonRequest('GET', '/publish/v3/package/compile/status', {
      headers: auth.headers,
      query: { appId, pkgIds: pkgId },
      fetchImpl,
    })
    if (Number(statusResp?.ret?.code) !== 0) {
      throw new Error(`查询包解析状态失败: ${statusResp?.ret?.code} ${statusResp?.ret?.msg}`)
    }
    const state = statusResp?.pkgStateList?.[0]
    const successStatus = state?.successStatus
    console.log(`[harmony-agc] 解析状态轮询: successStatus=${successStatus}`)
    if (successStatus === 0) {
      compiled = true
      break
    }
    if (typeof successStatus === 'number' && successStatus < 0) {
      throw new Error(`AGC 解析软件包失败: successStatus=${successStatus}`)
    }
    await sleepImpl(pollIntervalMs)
  }
  if (!compiled) {
    throw new Error('等待 AGC 软件包解析超时')
  }

  // 6. 确定测试群组（优先使用显式 groupId，否则按名称查找）
  let resolvedGroupId = groupId
  if (!resolvedGroupId && groupName) {
    const groupResp = await agcJsonRequest('GET', '/app-test/v1/test-group/list', {
      headers: { ...auth.headers, appId },
      fetchImpl,
    })
    const matched = (groupResp?.groups || []).find((g) => g.groupName === groupName)
    if (matched?.groupId) {
      resolvedGroupId = String(matched.groupId)
      console.log(`[harmony-agc] 命中已有测试群组: ${groupName} (${resolvedGroupId})`)
    }
  }

  // 7. 绑定软件包、测试说明与群组时间窗口
  const startTime = nowFn()
  const endTime = startTime + validDays * 24 * 60 * 60 * 1000
  const updateBody = {
    versionId,
    pkgId,
    languages: [
      {
        language: 'zh-CN',
        newFeatures: testNotes,
      },
    ],
    openTestInfo: {
      testDesc,
      ...(resolvedGroupId
        ? {
            startTime,
            endTime,
            testTaskInfo: {
              groupInfos: [{ groupId: resolvedGroupId }],
              displayArea: '1',
            },
          }
        : {}),
    },
  }
  const updateResp = await agcJsonRequest('PUT', '/publish/v2/test/app/version', {
    headers: auth.headers,
    query: { appId },
    body: updateBody,
    fetchImpl,
  })
  if (Number(updateResp?.ret?.code) !== 0) {
    throw new Error(`更新邀请测试版本配置失败: ${updateResp?.ret?.code} ${updateResp?.ret?.msg}`)
  }
  console.log('[harmony-agc] 已绑定软件包、测试说明与测试群组')

  // 8. 提交审核（华为 AGC 限制同应用同时仅 1 个鸿蒙测试版本在审；槽位占用时保留已上传绑定好的草稿并优雅返回）
  let agcStatus = 'submitted'
  const submitResp = await agcJsonRequest('POST', '/publish/v2/test/app/version/submit', {
    headers: auth.headers,
    query: { appId },
    body: { versionId },
    fetchImpl,
  })
  if (Number(submitResp?.ret?.code) !== 0) {
    if (isHarmonyAuditSlotBusyError(submitResp?.ret)) {
      agcStatus = 'draft_audit_slot_busy'
      console.warn(
        `[harmony-agc] ⚠️ 华为 AGC 当前已有 1 个鸿蒙测试版本正在审核中（单应用审核槽位上限=1）。新版本 versionId=${versionId} 已完成上传、解析并绑定测试群组（待提交状态），本次不阻断六端 Dev Build 发布。`,
      )
    } else {
      throw new Error(`提交邀请测试审核失败: ${submitResp?.ret?.code} ${submitResp?.ret?.msg}`)
    }
  } else {
    console.log('[harmony-agc] 已成功提交华为 AGC 邀请测试审核！')
  }

  // 9. 查询分享链接与华为服务端解析出的版本元数据，并强制拼入 invitationCode
  let rawShareLink = ''
  let parsedBuildVersion = ''
  let parsedVersionCode = null
  let parsedVersionName = ''
  try {
    const infoResp = await agcJsonRequest('GET', '/publish/v3/app-info', {
      headers: auth.headers,
      query: { appId, releaseType: '6', versionId },
      fetchImpl,
    })
    rawShareLink = extractShareLinkFromAppInfo(infoResp)
    parsedBuildVersion = String(infoResp?.appInfo?.buildVersion ?? '').trim()
    parsedVersionName = String(infoResp?.appInfo?.versionNumber ?? '').trim()
    if (infoResp?.appInfo?.versionCode !== undefined && infoResp?.appInfo?.versionCode !== null) {
      parsedVersionCode = Number(infoResp.appInfo.versionCode)
    }
    console.log(
      `[harmony-agc] 服务端解析确认: versionName=${parsedVersionName || '-'}, versionCode=${parsedVersionCode ?? '-'}, buildVersion=${parsedBuildVersion || '(empty)'}`,
    )
  } catch (err) {
    console.warn(`[harmony-agc] 查询分享链接失败（不影响已创建版本）: ${err.message}`)
  }

  const inviteUrl = buildInviteLinkWithCode(rawShareLink, invitationCode)
  return {
    pkgId,
    versionId,
    groupId: resolvedGroupId,
    rawShareLink,
    inviteUrl,
    agcStatus,
    parsedVersionName,
    parsedVersionCode,
    parsedBuildVersion,
  }
}

async function main() {
  const result = await submitHarmonyInvitedTesting({
    serviceAccountJson: process.env.HARMONY_AGC_SERVICE_ACCOUNT_JSON || '',
    clientId: process.env.HARMONY_AGC_CLIENT_ID || '',
    clientSecret: process.env.HARMONY_AGC_CLIENT_SECRET || '',
    appId: process.env.HARMONY_AGC_APP_ID || '',
    appPath: process.env.HARMONY_APP_PATH || '',
    groupId: process.env.HARMONY_AGC_TEST_GROUP_ID || '',
    groupName: process.env.HARMONY_AGC_TEST_GROUP_NAME || '公开邀请测试群组',
    invitationCode: process.env.HARMONY_AGC_INVITATION_CODE || '',
    testDesc: process.env.HARMONY_AGC_TEST_DESC || 'HarmonyOS Dev 邀请测试',
    testNotes: process.env.HARMONY_AGC_TEST_NOTES || '',
  })

  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(
      process.env.GITHUB_OUTPUT,
      [
        `pkg_id=${result.pkgId}`,
        `version_id=${result.versionId}`,
        `invite_url=${result.inviteUrl}`,
        `agc_status=${result.agcStatus}`,
        `agc_build_version=${result.parsedBuildVersion}`,
      ].join('\n') + '\n',
    )
  }

  if (process.env.GITHUB_STEP_SUMMARY) {
    const title =
      result.agcStatus === 'draft_audit_slot_busy'
        ? '### 🟠 HarmonyOS 邀请测试包已上传至 AGC（审核槽位占用，已存为就绪草稿）'
        : '### 🟠 HarmonyOS 邀请测试已自动提交至华为 AGC'
    const lines = [
      title,
      `- **状态**: \`${result.agcStatus}\``,
      `- **Version ID**: \`${result.versionId}\``,
      `- **Package ID**: \`${result.pkgId}\``,
    ]
    if (result.parsedVersionName || result.parsedVersionCode !== null || result.parsedBuildVersion) {
      lines.push(
        `- **AGC 识别版本**: \`${result.parsedVersionName || '-'}\` (versionCode \`${result.parsedVersionCode ?? '-'}\`, buildVersion \`${result.parsedBuildVersion || '未设置'}\`)`,
      )
    }
    if (result.inviteUrl) {
      lines.push(`- **邀请测试链接（含邀请码）**: ${result.inviteUrl}`)
    }
    appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${lines.join('\n')}\n`)
  }

  console.log(
    JSON.stringify({
      ok: true,
      agcStatus: result.agcStatus,
      pkgId: result.pkgId,
      versionId: result.versionId,
      parsedVersionName: result.parsedVersionName,
      parsedVersionCode: result.parsedVersionCode,
      parsedBuildVersion: result.parsedBuildVersion,
      inviteUrl: result.inviteUrl,
    }),
  )
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url) === path.resolve(process.argv[1])
if (isMain) {
  main().catch((err) => {
    console.error(`[harmony-agc] ERROR: ${err.message}`)
    process.exit(1)
  })
}
