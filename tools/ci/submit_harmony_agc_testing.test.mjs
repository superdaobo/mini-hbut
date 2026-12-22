import assert from 'node:assert/strict'
import crypto from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import test from 'node:test'

import {
  buildInviteLinkWithCode,
  computeHarmonyReleaseVersionCode,
  computeHarmonyVersionCode,
  createServiceAccountJwt,
  extractShareLinkFromAppInfo,
  isHarmonyAuditSlotBusyError,
  normalizeHarmonyBuildVersion,
  normalizeHarmonyVersionName,
  submitHarmonyInvitedTesting,
} from './submit_harmony_agc_testing.mjs'

test('computeHarmonyReleaseVersionCode 为同主版本提供固定基准 versionCode 且跨主版本严格递增', () => {
  const c150 = computeHarmonyReleaseVersionCode('1.5.0')
  const c151 = computeHarmonyReleaseVersionCode('v1.5.1-beta.1')
  const c152 = computeHarmonyReleaseVersionCode('1.5.2')
  const c160 = computeHarmonyReleaseVersionCode('1.6.0')

  assert.equal(c150, 105000000)
  assert.equal(c151, 105010000)
  assert.equal(c152, 105020000)
  assert.equal(c160, 106000000)
  assert.ok(c151 > 1050002)
  assert.ok(c152 > c151 && c160 > c152)
  assert.ok(c160 < 2_147_483_647)
})

test('normalizeHarmonyBuildVersion 严格遵循华为 AppScope/app.json5 buildVersion 规范', () => {
  assert.equal(normalizeHarmonyBuildVersion('', 1), '1')
  assert.equal(normalizeHarmonyBuildVersion(undefined, 42), '42')
  assert.equal(normalizeHarmonyBuildVersion('7', 99), '7')
  assert.equal(normalizeHarmonyBuildVersion('1.0.2', 1), '1.0.2')
  assert.equal(normalizeHarmonyBuildVersion('2026.12', 1), '2026.12')

  assert.throws(() => normalizeHarmonyBuildVersion('01'), /前导零/)
  assert.throws(() => normalizeHarmonyBuildVersion('1.02'), /前导零/)
  assert.throws(() => normalizeHarmonyBuildVersion('0'), /全为 0/)
  assert.throws(() => normalizeHarmonyBuildVersion('0.0.0'), /全为 0/)
  assert.throws(() => normalizeHarmonyBuildVersion('2026_1'), /数字与点号/)
  assert.throws(() => normalizeHarmonyBuildVersion('1.2.3.4'), /数字与点号/)
  assert.throws(() => normalizeHarmonyBuildVersion('1234567890123456789'), /1~18 字节/)
})

test('computeHarmonyVersionCode 单调递增且严格大于历史 1050002', () => {
  const c1 = computeHarmonyVersionCode('1.5.1-beta.767', 767)
  const c2 = computeHarmonyVersionCode('1.5.1-beta.768', 768)
  const c3 = computeHarmonyVersionCode('1.5.2-beta.1', 1)
  const c4 = computeHarmonyVersionCode('1.4.11', 42)

  assert.equal(c1, 105010767)
  assert.ok(c1 > 1050002)
  assert.ok(c2 > c1)
  assert.ok(c3 > c2)
  assert.equal(c4, 104110042)
  assert.ok(c3 < 2_147_483_647)
  assert.equal(normalizeHarmonyVersionName('v1.5.1-beta.767'), '1.5.1')
})

test('buildInviteLinkWithCode 始终为分享链接补齐或覆盖 invitationCode', () => {
  assert.equal(
    buildInviteLinkWithCode(
      'https://appgallery.huawei.com/link/invite-test-wap?taskId=143511ca67da278e86caeec92e14f143',
      '4NOb1x4Oukg',
    ),
    'https://appgallery.huawei.com/link/invite-test-wap?taskId=143511ca67da278e86caeec92e14f143&invitationCode=4NOb1x4Oukg',
  )
  assert.equal(
    buildInviteLinkWithCode('abc123', '4NOb1x4Oukg'),
    'https://appgallery.huawei.com/link/invite-test-wap?taskId=abc123&invitationCode=4NOb1x4Oukg',
  )
  assert.equal(buildInviteLinkWithCode('', '4NOb1x4Oukg'), '')
})

test('createServiceAccountJwt 生成标准三段 PS256 JWT 且可验签', () => {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('rsa', {
    modulusLength: 2048,
    publicKeyEncoding: { type: 'spki', format: 'pem' },
    privateKeyEncoding: { type: 'pkcs8', format: 'pem' },
  })
  const jwt = createServiceAccountJwt(
    {
      key_id: 'kid-123',
      private_key: privateKey,
      sub_account: 'sub-acct-456',
      token_uri: 'https://connect-api.cloud.huawei.com/api/oauth2/v1/token',
    },
    1700000000,
  )
  const parts = jwt.split('.')
  assert.equal(parts.length, 3)
  const header = JSON.parse(Buffer.from(parts[0], 'base64url').toString('utf8'))
  const payload = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'))
  assert.equal(header.alg, 'PS256')
  assert.equal(header.kid, 'kid-123')
  assert.equal(payload.iss, 'sub-acct-456')
  assert.equal(payload.exp, 1700003600)

  const verified = crypto.verify(
    'sha256',
    Buffer.from(`${parts[0]}.${parts[1]}`),
    {
      key: publicKey,
      padding: crypto.constants.RSA_PKCS1_PSS_PADDING,
      saltLength: crypto.constants.RSA_PSS_SALTLEN_DIGEST,
    },
    Buffer.from(parts[2], 'base64url'),
  )
  assert.equal(verified, true)
})

test('submitHarmonyInvitedTesting 完整走通鉴权/上传/解析/建版/绑定/提审并附带邀请码', async () => {
  const tmpDir = mkdtempSync(path.join(os.tmpdir(), 'harmony-agc-test-'))
  const fakeApp = path.join(tmpDir, 'mili-campus-1.5.1.app')
  writeFileSync(fakeApp, Buffer.from('fake-harmony-app-binary'))

  const calls = []
  let compilePollCount = 0
  const fetchImpl = async (url, init) => {
    const parsed = new URL(url)
    const method = init?.method || 'GET'
    const body = init?.body ? JSON.parse(init.body) : undefined
    calls.push({ method, path: parsed.pathname, query: Object.fromEntries(parsed.searchParams), body })

    const json = (obj) => new Response(JSON.stringify(obj), { status: 200 })
    if (parsed.pathname === '/api/oauth2/v1/token') {
      return json({ access_token: 'mock-access-token', expires_in: 3600 })
    }
    if (parsed.pathname === '/api/publish/v2/upload-url/for-obs') {
      return json({
        ret: { code: 0, msg: 'success' },
        urlInfo: {
          url: 'https://obs.example/upload',
          method: 'PUT',
          headers: { Authorization: 'OBS sig' },
          objectId: 'obj-999',
        },
      })
    }
    if (parsed.pathname === '/api/publish/v2/test/version/pkg') {
      return json({ ret: { code: 0, msg: 'success' }, pkgVersion: ['pkg-888'] })
    }
    if (parsed.pathname === '/api/publish/v3/package/compile/status') {
      compilePollCount += 1
      return json({
        ret: { code: 0, msg: 'success' },
        pkgStateList: [{ pkgId: 'pkg-888', successStatus: compilePollCount >= 2 ? 0 : 1 }],
      })
    }
    if (parsed.pathname === '/api/publish/v2/test/app/version' && method === 'POST') {
      return json({ ret: { code: 0, msg: 'success' }, versionId: 'ver-777' })
    }
    if (parsed.pathname === '/api/publish/v2/test/app/version' && method === 'PUT') {
      return json({ ret: { code: 0, msg: 'success' } })
    }
    if (parsed.pathname === '/api/publish/v2/test/app/version/submit') {
      return json({ ret: { code: 0, msg: 'success' } })
    }
    if (parsed.pathname === '/api/publish/v3/app-info') {
      return json({
        ret: { code: 0, msg: 'success' },
        appInfo: {
          versionNumber: '1.5.1',
          versionCode: 105010000,
          buildVersion: '2',
          shareLink: 'https://appgallery.huawei.com/link/invite-test-wap?taskId=test-task-xyz',
        },
      })
    }
    throw new Error(`Unexpected AGC call: ${method} ${url}`)
  }

  let uploadedUrl = ''
  const uploadImpl = async (urlInfo) => {
    uploadedUrl = urlInfo.url
  }

  try {
    const res = await submitHarmonyInvitedTesting(
      {
        clientId: 'cid-1',
        clientSecret: 'csec-1',
        appId: '6917625052910673351',
        appPath: fakeApp,
        groupId: 'fc404351898c434bb9ed3e5ca6cd8885',
        invitationCode: '4NOb1x4Oukg',
        testDesc: '1.5.1 Dev 邀请测试',
        testNotes: '全端底层适配验证',
      },
      { fetchImpl, uploadImpl, sleepImpl: async () => {}, pollIntervalMs: 1 },
    )

    assert.equal(uploadedUrl, 'https://obs.example/upload')
    assert.equal(res.pkgId, 'pkg-888')
    assert.equal(res.versionId, 'ver-777')
    assert.equal(
      res.inviteUrl,
      'https://appgallery.huawei.com/link/invite-test-wap?taskId=test-task-xyz&invitationCode=4NOb1x4Oukg',
    )
    assert.equal(compilePollCount, 2)
    assert.equal(res.agcStatus, 'submitted')
    assert.equal(res.parsedVersionName, '1.5.1')
    assert.equal(res.parsedVersionCode, 105010000)
    assert.equal(res.parsedBuildVersion, '2')
    assert.equal(extractShareLinkFromAppInfo({ appInfo: { shareLink: 'https://x.test/a' } }), 'https://x.test/a')
    assert.equal(extractShareLinkFromAppInfo({ testTaskInfo: { taskId: 'tid-1' } }), 'tid-1')
    assert.equal(
      isHarmonyAuditSlotBusyError({
        code: 204144692,
        msg: '[amis] submit version for review failed, additional msg is [[AppGalleryConnectAppMetaInfoService]the count of harmony test in audit is up to the limit!]',
      }),
      true,
    )
    assert.equal(isHarmonyAuditSlotBusyError({ code: 204144692, msg: 'invalid signature' }), false)
    const createCall = calls.find((c) => c.path === '/api/publish/v2/test/app/version' && c.method === 'POST')
    assert.equal(createCall.body.releaseType, 6)
    assert.equal(createCall.body.testType, 3)
  } finally {
    rmSync(tmpDir, { recursive: true, force: true })
  }
})
