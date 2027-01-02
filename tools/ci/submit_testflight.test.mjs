/**
 * submit_testflight.mjs 纯函数单测（node --test）。
 * 运行：node --test tools/ci/submit_testflight.test.mjs
 */
import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { test } from 'node:test'

import {
  addBuildToBetaGroupWithRetry,
  buildWhatsNew,
  createAppEncryptionDeclarationBody,
  createAppEncryptionDeclarationGetPath,
  createAppEncryptionDeclarationLookupPath,
  createBetaBuildLocalizationBody,
  createBetaGroupBuildsLinkageBody,
  createBetaGroupsLookupPath,
  createBuildEncryptionDeclarationLinkageBody,
  createBuildExemptionPatchBody,
  createJwt,
  createPrereleaseBuildsPath,
  createPrereleaseLookupPath,
  createTokenProvider,
  isAlreadySubmittedOrAssignedError,
  isBuildNotFoundError,
  isTransientBetaGroupAssignError,
  parseTestAccount,
  selectBetaGroups,
  submitBetaAppReviewWithRetry,
  verifyInternalDistribution,
} from './submit_testflight.mjs'

test('内部组自动访问不能代替合规、分发状态和实际关联', async () => {
  const snapshot = (state, ids = [], expired = false) => ({
    data: { id: 'b146', attributes: { processingState: 'VALID', expired }, relationships: {
      buildBetaDetail: { data: { id: 'detail' } },
      betaGroups: { data: ids.map(id => ({ type: 'betaGroups', id })) },
    } },
    included: [{ type: 'buildBetaDetails', id: 'detail', attributes: { internalBuildState: state } }],
  })
  const check = reply => verifyInternalDistribution(async () => reply, 'b146', ['team'], async () => {})
  await assert.rejects(check(snapshot('MISSING_EXPORT_COMPLIANCE', ['team'])), /出口合规/)
  await assert.rejects(check(snapshot('IN_BETA_TESTING', ['other'])), /尚未确认/)
  await assert.rejects(check(snapshot('IN_BETA_TESTING', ['team'], true)), /过期/)
  await assert.rejects(check(snapshot('READY_FOR_BETA_TESTING', ['team'])), /尚未确认/)
  let calls = 0
  await verifyInternalDistribution(async path => {
    assert.equal(path, '/builds/b146?include=buildBetaDetail,betaGroups')
    return snapshot('IN_BETA_TESTING', ++calls > 1 ? ['team'] : [])
  }, 'b146', ['team'], async () => {})
  assert.equal(calls, 2)
})

/** 构造 betaGroups 资源对象（与 ASC 响应结构对齐的最小形态）。 */
const group = (id, name, { internal = false, allBuilds = false } = {}) => ({
  id,
  attributes: { name, isInternalGroup: internal, hasAccessToAllBuilds: allBuilds },
})

test('createPrereleaseLookupPath 过滤 App/版本/平台', () => {
  const path = createPrereleaseLookupPath({ appId: '6787857278', versionName: '1.4.7' })
  assert.match(path, /^\/preReleaseVersions\?/)
  assert.match(path, /filter%5Bapp%5D=6787857278/)
  assert.match(path, /filter%5Bversion%5D=1\.4\.7/)
  assert.match(path, /filter%5Bplatform%5D=IOS/)
})

test('createPrereleaseBuildsPath 定位版本下构建', () => {
  const path = createPrereleaseBuildsPath('prv-123')
  assert.equal(path, '/preReleaseVersions/prv-123/builds?fields%5Bbuilds%5D=version%2CprocessingState%2CuploadedDate%2Cexpired&limit=200')
})

test('createAppEncryptionDeclarationLookupPath 含 app 过滤与所需字段', () => {
  const path = createAppEncryptionDeclarationLookupPath({ appId: '6787857278' })
  assert.match(path, /^\/appEncryptionDeclarations\?/)
  assert.match(path, /filter%5Bapp%5D=6787857278/)
  assert.match(path, /appEncryptionDeclarationState/)
  assert.match(path, /usesEncryption/)
  const limited = createAppEncryptionDeclarationLookupPath({ appId: 'a1', limit: 50 })
  assert.match(limited, /limit=50/)
})

test('createAppEncryptionDeclarationBody 声明「无自研加密」（Apple 真实 schema）', () => {
  const body = createAppEncryptionDeclarationBody({ appId: 'app-1' })
  assert.equal(body.data.type, 'appEncryptionDeclarations')
  // usesEncryption 是只读派生字段，CREATE 时携带会被 409 拒绝
  assert.equal('usesEncryption' in body.data.attributes, false)
  // Apple 不允许双 false（iOS 应用必然使用系统级加密）：仅系统加密 = 免税路径
  assert.equal(body.data.attributes.containsProprietaryCryptography, false)
  assert.equal(body.data.attributes.containsThirdPartyCryptography, true)
  assert.equal(body.data.attributes.availableOnFrenchStore, true)
  assert.ok(body.data.attributes.appDescription.length > 0)
  assert.deepEqual(body.data.relationships.app.data, { type: 'apps', id: 'app-1' })
})

test('createAppEncryptionDeclarationGetPath 只取审批状态字段', () => {
  const url = new URL(
    `https://example.test${createAppEncryptionDeclarationGetPath('decl/9')}`,
  )
  assert.equal(url.pathname, '/appEncryptionDeclarations/decl%2F9')
  assert.equal(
    url.searchParams.get('fields[appEncryptionDeclarations]'),
    'appEncryptionDeclarationState',
  )
})

test('createBuildExemptionPatchBody 给 build 打「仅系统加密」豁免标记', () => {
  assert.deepEqual(createBuildExemptionPatchBody({ buildId: 'b-7' }), {
    data: {
      type: 'builds',
      id: 'b-7',
      attributes: { usesNonExemptEncryption: false },
    },
  })
})

test('createBetaGroupsLookupPath 过滤 App 并携带内外部标记字段', () => {
  const url = new URL(
    `https://example.test${createBetaGroupsLookupPath({ appId: 'app-1' })}`,
  )
  assert.equal(url.pathname, '/betaGroups')
  assert.equal(url.searchParams.get('filter[app]'), 'app-1')
  assert.equal(
    url.searchParams.get('fields[betaGroups]'),
    'name,isInternalGroup,hasAccessToAllBuilds',
  )
})

test('selectBetaGroups 指定名字精确匹配，支持逗号分隔多个', () => {
  const groups = [group('g1', '内部组', { internal: true }), group('g2', '外部组'), group('g3', '公测')]
  const picked = selectBetaGroups(groups, '外部组, 公测')
  assert.deepEqual(picked.map((g) => g.id), ['g2', 'g3'])
  assert.throws(() => selectBetaGroups(groups, '不存在的组'), /找不到测试组/)
})

test('selectBetaGroups 留空时外部组优先，无外部组回落内部组', () => {
  const withExternal = [group('i1', '内部组', { internal: true }), group('e1', '外部组')]
  assert.deepEqual(selectBetaGroups(withExternal, '').map((g) => g.id), ['e1'])
  // 外部组排在后面也要被选中
  assert.deepEqual(selectBetaGroups(withExternal.slice().reverse(), '').map((g) => g.id), ['e1'])

  const internalOnly = [group('i1', '内部组', { internal: true })]
  assert.deepEqual(selectBetaGroups(internalOnly, '').map((g) => g.id), ['i1'])

  assert.throws(() => selectBetaGroups([], ''), /没有任何测试组/)
})

test('createBuildEncryptionDeclarationLinkageBody 结构正确', () => {
  const body = createBuildEncryptionDeclarationLinkageBody('decl-9')
  assert.deepEqual(body, {
    data: { type: 'appEncryptionDeclarations', id: 'decl-9' },
  })
})

test('createBetaBuildLocalizationBody 结构正确', () => {
  const body = createBetaBuildLocalizationBody({ buildId: 'b1', locale: 'zh-Hans', whatsNew: 'hello' })
  assert.equal(body.data.type, 'betaBuildLocalizations')
  assert.equal(body.data.attributes.whatsNew, 'hello')
  assert.equal(body.data.relationships.build.data.id, 'b1')
})

test('createJwt 非 PEM 输入报错（结构校验）', () => {
  // 不使用真实密钥材料：仅验证非法 PM 时抛错，且不触碰 secret-guard 扫描
  assert.throws(() => createJwt({ keyId: 'k1', issuerId: 'i1', privateKeyPem: 'not-a-pem' }))
})

test('buildWhatsNew 手动输入优先并支持字面 \\n', () => {
  const text = buildWhatsNew({ manual: '行一\\n行二', versionName: '1.4.7', buildNumber: '28' })
  assert.equal(text, '行一\n行二')
})

test('buildWhatsNew 自动生成包含版本与 commit、不含账号明文校验', () => {
  const text = buildWhatsNew({
    manual: '',
    versionName: '1.4.7',
    buildNumber: '28',
    commits: ['abc123 修复A'],
    account: { username: 'demo-user', password: 'demo-pwd' },
  })
  assert.ok(text.includes('v1.4.7（build 28）'))
  assert.ok(text.includes('- abc123 修复A'))
  assert.ok(text.includes('演示测试账号：demo-user / demo-pwd'))
})

test('buildWhatsNew 超过 4000 字符截断', () => {
  const text = buildWhatsNew({ manual: 'x'.repeat(4200), versionName: '1', buildNumber: '1' })
  assert.ok(text.length <= 4000)
})

test('parseTestAccount 从源码提取账号', () => {
  const source = "export const TEST_ACCOUNT = { username: 'u1', password: 'p1', studentId: '123' }"
  const acc = parseTestAccount(source)
  assert.equal(acc.username, 'u1')
  assert.equal(acc.password, 'p1')
  assert.equal(acc.studentId, '123')
})

test('parseTestAccount 缺字段返回 null', () => {
  assert.equal(parseTestAccount('export const X = { username: "a" }'), null)
  assert.equal(parseTestAccount(''), null)
})

test('createBetaGroupBuildsLinkageBody 与瞬时错误判定覆盖 ASC 404/422/5xx', () => {
  assert.deepEqual(createBetaGroupBuildsLinkageBody('b-117'), {
    data: [{ type: 'builds', id: 'b-117' }],
  })
  assert.equal(
    isTransientBetaGroupAssignError(
      new Error('App Store Connect API POST /builds/x/relationships/betaGroups 失败（HTTP 404）：NOT_FOUND'),
    ),
    true,
  )
  assert.equal(isBuildNotFoundError(new Error('HTTP 404: NOT_FOUND')), true)
  assert.equal(
    isTransientBetaGroupAssignError(new Error('not in an externally assignable state')),
    true,
  )
  assert.equal(isTransientBetaGroupAssignError(new Error('HTTP 403 FORBIDDEN')), false)
  assert.equal(isAlreadySubmittedOrAssignedError(new Error('ENTITY_ERROR.ALREADY_EXISTS')), true)
})

test('addBuildToBetaGroupWithRetry 在正向 404 时立即尝试反向端点并在瞬时 404 后重试成功', async () => {
  const calls = []
  const slept = []
  let seq = 0
  const fakeReq = async (pathname, opts) => {
    calls.push({ pathname, opts })
    seq += 1
    // 第 1 次正向 404 → 第 2 次反向也 404 → 退避等待 → 第 3 次正向 404 → 第 4 次反向成功
    if (seq <= 3) {
      throw new Error(`App Store Connect API POST ${pathname} 失败（HTTP 404）：NOT_FOUND`)
    }
    return { ok: true }
  }
  const result = await addBuildToBetaGroupWithRetry(fakeReq, {
    buildId: 'b-117',
    group: { id: 'g-ext', attributes: { name: '外部组' } },
    sleepFn: async (ms) => {
      slept.push(ms)
    },
    delaysMs: [10, 20],
    log: () => {},
  })
  assert.equal(result.endpoint, 'betaGroups->builds')
  assert.equal(result.attempts, 2)
  assert.deepEqual(slept, [10])
  assert.equal(calls[0].pathname, '/builds/b-117/relationships/betaGroups')
  assert.equal(calls[1].pathname, '/betaGroups/g-ext/relationships/builds')
  assert.equal(calls[3].pathname, '/betaGroups/g-ext/relationships/builds')
})

test('addBuildToBetaGroupWithRetry 遇到不可重试 403 直接失败，遇到已存在视为幂等成功', async () => {
  await assert.rejects(
    () =>
      addBuildToBetaGroupWithRetry(
        async () => {
          throw new Error('App Store Connect API POST 失败（HTTP 403）：FORBIDDEN')
        },
        {
          buildId: 'b-117',
          group: { id: 'g-ext' },
          sleepFn: async () => {},
          delaysMs: [10],
          log: () => {},
        },
      ),
    /HTTP 403/,
  )

  const idempotent = await addBuildToBetaGroupWithRetry(
    async () => {
      throw new Error('HTTP 409: ALREADY_EXISTS')
    },
    {
      buildId: 'b-117',
      group: { id: 'g-ext' },
      sleepFn: async () => {},
      delaysMs: [10],
      log: () => {},
    },
  )
  assert.equal(idempotent.alreadyAssigned, true)
})

test('submitBetaAppReviewWithRetry 对瞬时 404 退避重试并对已提交冲突幂等放行', async () => {
  let n = 0
  const slept = []
  const ok = await submitBetaAppReviewWithRetry(
    async () => {
      n += 1
      if (n === 1) throw new Error('HTTP 404: NOT_FOUND')
      return {}
    },
    {
      buildId: 'b-117',
      sleepFn: async (ms) => slept.push(ms),
      delaysMs: [5, 10],
      log: () => {},
    },
  )
  assert.equal(ok.submitted, true)
  assert.equal(ok.attempts, 2)
  assert.deepEqual(slept, [5])

  const dup = await submitBetaAppReviewWithRetry(
    async () => {
      throw new Error('HTTP 409: ALREADY_EXISTS')
    },
    {
      buildId: 'b-117',
      sleepFn: async () => {},
      delaysMs: [5],
      log: () => {},
    },
  )
  assert.equal(dup.alreadySubmitted, true)
})

test('createTokenProvider 在有效期内复用 JWT，临近过期时自动续签新令牌', () => {
  const { privateKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'prime256v1' })
  const privateKeyPem = privateKey.export({ type: 'pkcs8', format: 'pem' })
  let currentSec = 1_700_000_000
  const getToken = createTokenProvider({
    keyId: 'KID1',
    issuerId: 'ISS1',
    privateKeyPem,
    refreshBeforeSeconds: 300,
    nowFn: () => currentSec,
  })

  const t1 = getToken()
  // 10 分钟后仍在安全窗口内（1200 - 300 = 900s），应复用旧 token
  currentSec += 600
  assert.equal(getToken(), t1)

  // 16 分钟后跨过 900s 续签阈值，应自动签发新 token
  currentSec += 360
  const t2 = getToken()
  assert.notEqual(t2, t1)
  const payload = JSON.parse(Buffer.from(t2.split('.')[1], 'base64url').toString('utf8'))
  assert.equal(payload.iat, 1_700_000_960)
  assert.equal(payload.exp, 1_700_000_960 + 1200)
})
