/**
 * publish_appstore_release.mjs 单元测试（node --test）
 * 运行：node --test tools/ci/publish_appstore_release.test.mjs
 */

import assert from 'node:assert/strict'
import { test } from 'node:test'

import {
  createAppStoreVersionBuildLinkageBody,
  createAppStoreVersionCreateBody,
  createAppStoreVersionLocalizationPatchBody,
  createAppStoreVersionPatchBody,
  createAppStoreVersionsLookupPath,
  createReviewSubmissionCreateBody,
  createReviewSubmissionItemBody,
  createReviewSubmissionSubmitPatchBody,
  getAppStoreVersionState,
  normalizeReleaseType,
  parseBooleanFlag,
  planAppStoreVersionAction,
  selectBuildForRelease,
  selectTargetLocalizations,
  submitAppStoreVersionForReview,
} from './publish_appstore_release.mjs'

const makeBuild = (id, version, { state = 'VALID', uploadedDate = '2026-12-15T10:00:00Z', expired = false } = {}) => ({
  id,
  attributes: { version, processingState: state, uploadedDate, expired },
})

const makeVersion = (id, versionString, state, releaseType = 'AFTER_APPROVAL') => ({
  id,
  attributes: { versionString, appStoreState: state, releaseType },
})

test('parseBooleanFlag 与 normalizeReleaseType 严格校验输入', () => {
  assert.equal(parseBooleanFlag('true'), true)
  assert.equal(parseBooleanFlag('false'), false)
  assert.equal(parseBooleanFlag('', true), true)
  assert.throws(() => parseBooleanFlag('maybe'))

  assert.equal(normalizeReleaseType(''), 'AFTER_APPROVAL')
  assert.equal(normalizeReleaseType('manual'), 'MANUAL')
  assert.throws(() => normalizeReleaseType('SCHEDULED'))
})

test('selectBuildForRelease 指定 build_number 精确匹配并校验状态', () => {
  const builds = [
    makeBuild('b1', '117', { state: 'VALID', uploadedDate: '2026-12-14T10:00:00Z' }),
    makeBuild('b2', '118', { state: 'VALID', uploadedDate: '2026-12-15T10:00:00Z' }),
    makeBuild('b3', '119', { state: 'PROCESSING', uploadedDate: '2026-12-16T10:00:00Z' }),
    makeBuild('b4', '116', { state: 'VALID', expired: true }),
  ]

  assert.equal(selectBuildForRelease(builds, { versionName: '1.5.0', buildNumber: '117' }).id, 'b1')
  // 留空时选最新 VALID 且未过期的构建（跳过 PROCESSING 的 119）
  assert.equal(selectBuildForRelease(builds, { versionName: '1.5.0', buildNumber: '' }).id, 'b2')

  // 处理中、已过期或不存在均报错
  assert.throws(() => selectBuildForRelease(builds, { versionName: '1.5.0', buildNumber: '119' }), /尚未就绪/)
  assert.throws(() => selectBuildForRelease(builds, { versionName: '1.5.0', buildNumber: '116' }), /已过期/)
  assert.throws(() => selectBuildForRelease(builds, { versionName: '1.5.0', buildNumber: '999' }), /找不到构建/)
})

test('planAppStoreVersionAction 覆盖创建、同版复用、旧草稿改写、在审阻塞与已上架阻断', () => {
  // 1) 仅有历史已发布 1.4.15 → 新建 1.5.0
  const pCreate = planAppStoreVersionAction(
    [makeVersion('v1', '1.4.15', 'READY_FOR_SALE')],
    { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
  )
  assert.equal(pCreate.action, 'create')
  assert.equal(pCreate.hasPriorPublishedVersion, true)

  // 2) 已有同版本草稿且 releaseType 一致 → 直接复用
  const pReuse = planAppStoreVersionAction(
    [
      makeVersion('v1', '1.4.15', 'READY_FOR_SALE'),
      makeVersion('v2', '1.5.0', 'PREPARE_FOR_SUBMISSION', 'AFTER_APPROVAL'),
    ],
    { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
  )
  assert.equal(pReuse.action, 'reuse')
  assert.equal(pReuse.version.id, 'v2')

  // 3) 已有旧草稿 1.4.16 → 复用并 PATCH 改写版本号和发布策略
  const pRewrite = planAppStoreVersionAction(
    [
      makeVersion('v1', '1.4.15', 'READY_FOR_SALE'),
      makeVersion('v2', '1.4.16', 'PREPARE_FOR_SUBMISSION', 'MANUAL'),
    ],
    { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
  )
  assert.equal(pRewrite.action, 'reuse_and_patch')
  assert.deepEqual(pRewrite.patchAttributes, { versionString: '1.5.0', releaseType: 'AFTER_APPROVAL' })

  // 4) 存在正在审核中的版本 → 安全中止，绝不误撤回
  assert.throws(
    () =>
      planAppStoreVersionAction(
        [makeVersion('v3', '1.4.15', 'IN_REVIEW')],
        { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
      ),
    /正在审核或待发布/,
  )

  // 5) 目标版本已经上架 → 拒绝重复发布
  assert.throws(
    () =>
      planAppStoreVersionAction(
        [makeVersion('v4', '1.5.0', 'READY_FOR_SALE')],
        { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
      ),
    /已存在|已有|存在发布记录/,
  )

  // 6) Apple 新版 appVersionState 枚举：READY_FOR_DISTRIBUTION / READY_FOR_REVIEW / ACCEPTED / 未知状态
  const vNewDraft = {
    id: 'v5',
    attributes: {
      versionString: '1.4.16',
      appVersionState: 'READY_FOR_REVIEW',
      appStoreState: 'PREPARE_FOR_SUBMISSION',
      releaseType: 'MANUAL',
    },
  }
  const vNewLive = {
    id: 'v6',
    attributes: {
      versionString: '1.4.15',
      appVersionState: 'READY_FOR_DISTRIBUTION',
      releaseType: 'AFTER_APPROVAL',
    },
  }
  assert.equal(getAppStoreVersionState(vNewDraft), 'READY_FOR_REVIEW')
  const pNewReuse = planAppStoreVersionAction([vNewLive, vNewDraft], {
    versionName: '1.5.0',
    releaseType: 'AFTER_APPROVAL',
  })
  assert.equal(pNewReuse.action, 'reuse_and_patch')
  assert.equal(pNewReuse.version.id, 'v5')
  assert.equal(pNewReuse.hasPriorPublishedVersion, true)

  assert.throws(
    () =>
      planAppStoreVersionAction(
        [{ id: 'v7', attributes: { versionString: '1.4.16', appVersionState: 'ACCEPTED' } }],
        { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
      ),
    /正在审核或待发布/,
  )

  assert.throws(
    () =>
      planAppStoreVersionAction(
        [{ id: 'v8', attributes: { versionString: '1.4.16', appVersionState: 'SOME_FUTURE_STATE' } }],
        { versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' },
      ),
    /未识别的 App Store 版本状态/,
  )

  assert.match(
    createAppStoreVersionsLookupPath({ appId: '6787857278' }),
    /appVersionState/,
  )
})

test('selectTargetLocalizations 留空覆盖全部语言，指定时精确匹配', () => {
  const locs = [
    { id: 'l1', attributes: { locale: 'zh-Hans' } },
    { id: 'l2', attributes: { locale: 'en-US' } },
  ]
  assert.equal(selectTargetLocalizations(locs, '').length, 2)
  assert.deepEqual(selectTargetLocalizations(locs, 'zh-Hans').map((l) => l.id), ['l1'])
  assert.throws(() => selectTargetLocalizations(locs, 'ja'), /找不到 App Store 语言本地化/)
})

test('ASC 请求体构造函数结构符合官方文档规范', () => {
  assert.deepEqual(
    createAppStoreVersionCreateBody({ appId: '6787857278', versionName: '1.5.0', releaseType: 'AFTER_APPROVAL' }),
    {
      data: {
        type: 'appStoreVersions',
        attributes: { platform: 'IOS', versionString: '1.5.0', releaseType: 'AFTER_APPROVAL' },
        relationships: { app: { data: { type: 'apps', id: '6787857278' } } },
      },
    },
  )
  assert.deepEqual(
    createAppStoreVersionPatchBody({ versionId: 'v2', versionName: '1.5.0', releaseType: 'MANUAL' }),
    {
      data: {
        type: 'appStoreVersions',
        id: 'v2',
        attributes: { versionString: '1.5.0', releaseType: 'MANUAL' },
      },
    },
  )
  assert.deepEqual(createAppStoreVersionBuildLinkageBody('b-118'), {
    data: { type: 'builds', id: 'b-118' },
  })
  assert.deepEqual(
    createAppStoreVersionLocalizationPatchBody({ localizationId: 'loc-1', whatsNew: '更新说明' }),
    {
      data: {
        type: 'appStoreVersionLocalizations',
        id: 'loc-1',
        attributes: { whatsNew: '更新说明' },
      },
    },
  )
  assert.deepEqual(createReviewSubmissionCreateBody({ appId: '6787857278' }), {
    data: {
      type: 'reviewSubmissions',
      attributes: { platform: 'IOS' },
      relationships: { app: { data: { type: 'apps', id: '6787857278' } } },
    },
  })
  assert.deepEqual(
    createReviewSubmissionItemBody({ reviewSubmissionId: 'sub-1', appStoreVersionId: 'ver-1' }),
    {
      data: {
        type: 'reviewSubmissionItems',
        relationships: {
          reviewSubmission: { data: { type: 'reviewSubmissions', id: 'sub-1' } },
          appStoreVersion: { data: { type: 'appStoreVersions', id: 'ver-1' } },
        },
      },
    },
  )
  assert.deepEqual(createReviewSubmissionSubmitPatchBody('sub-1'), {
    data: {
      type: 'reviewSubmissions',
      id: 'sub-1',
      attributes: { submitted: true },
    },
  })
})

test('submitAppStoreVersionForReview 新建并提交审核，且支持幂等复用已有提交单', async () => {
  // 场景 A：无现有提交单 → 创建 → 挂入 item → PATCH submitted=true
  const callsA = []
  const fakeReqA = async (pathname, opts = {}) => {
    callsA.push({ method: opts.method || 'GET', pathname, body: opts.body })
    if (pathname.includes('/reviewSubmissions?')) return { data: [] }
    if (pathname === '/reviewSubmissions' && opts.method === 'POST') return { data: { id: 'sub-new' } }
    if (pathname.includes('/items?')) return { data: [] }
    return { data: { id: 'ok' } }
  }
  const resA = await submitAppStoreVersionForReview(fakeReqA, {
    appId: '6787857278',
    appStoreVersionId: 'ver-150',
    log: () => {},
  })
  assert.equal(resA.reviewSubmissionId, 'sub-new')
  assert.deepEqual(
    callsA.map((c) => `${c.method} ${c.pathname.split('?')[0]}`),
    [
      'GET /apps/6787857278/reviewSubmissions',
      'POST /reviewSubmissions',
      'GET /reviewSubmissions/sub-new/items',
      'POST /reviewSubmissionItems',
      'PATCH /reviewSubmissions/sub-new',
    ],
  )

  // 场景 B：已有 READY_FOR_REVIEW 提交单且已关联当前版本 → 跳过重复创建与关联，直接 PATCH submitted=true
  const callsB = []
  const fakeReqB = async (pathname, opts = {}) => {
    callsB.push({ method: opts.method || 'GET', pathname })
    if (pathname.includes('/reviewSubmissions?')) {
      return { data: [{ id: 'sub-old', attributes: { state: 'READY_FOR_REVIEW' } }] }
    }
    if (pathname.includes('/items?')) {
      return { data: [{ id: 'item-1', relationships: { appStoreVersion: { data: { id: 'ver-150' } } } }] }
    }
    return { data: { id: 'ok' } }
  }
  const resB = await submitAppStoreVersionForReview(fakeReqB, {
    appId: '6787857278',
    appStoreVersionId: 'ver-150',
    log: () => {},
  })
  assert.equal(resB.reviewSubmissionId, 'sub-old')
  assert.deepEqual(
    callsB.map((c) => `${c.method} ${c.pathname.split('?')[0]}`),
    [
      'GET /apps/6787857278/reviewSubmissions',
      'GET /reviewSubmissions/sub-old/items',
      'PATCH /reviewSubmissions/sub-old',
    ],
  )
})
