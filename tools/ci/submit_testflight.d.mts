// 测试 fixture：tools/ci/submit_testflight.mjs 类型声明（与导出对齐）
export interface JwtOptions {
  keyId: string
  issuerId: string
  privateKeyPem: string | Buffer
  now?: number
}

export interface TestAccount {
  studentId?: string
  playerName?: string
  [key: string]: unknown
}

export interface WhatsNewOptions {
  manual?: string
  versionName?: string
  buildNumber?: string
  commits?: unknown[]
  account?: TestAccount | null
}

export function createJwt(options: JwtOptions): string
export function createTokenProvider(
  options: JwtOptions & {
    refreshBeforeSeconds?: number
    nowFn?: () => number
  },
): () => string
export function assignExportCompliance(
  token: string | (() => string),
  options: { appId: string; buildId: string; mode?: string },
): Promise<void>
export function parseTestAccount(source: string): TestAccount
export function buildWhatsNew(options?: WhatsNewOptions): string
export function createPrereleaseLookupPath(options: { appId: string; versionName: string }): string
export function createPrereleaseBuildsPath(preReleaseVersionId: string): string
export function createBetaBuildLocalizationBody(options: {
  buildId: string
  locale: string
  whatsNew: string
}): unknown

export function createAppEncryptionDeclarationLookupPath(options: {
  appId: string
  limit?: number
}): string

export function createAppEncryptionDeclarationBody(options: {
  appId: string
}): unknown

export function createBetaGroupsLookupPath(options: {
  appId: string
  limit?: number
}): string

export function selectBetaGroups(groups: unknown[], groupNameInput: string | undefined): unknown[]

export function createBuildEncryptionDeclarationLinkageBody(
  declarationId: string,
): {
  data: { type: string; id: string }
}

export function apiRequest(
  token: string | (() => string),
  pathname: string,
  options?: { method?: string; body?: unknown },
  retries?: number,
): Promise<any>

export function createBetaGroupBuildsLinkageBody(buildId: string): {
  data: Array<{ type: string; id: string }>
}

export function isTransientBetaGroupAssignError(err: unknown): boolean
export function isBuildNotFoundError(err: unknown): boolean
export function isAlreadySubmittedOrAssignedError(err: unknown): boolean

export function addBuildToBetaGroupWithRetry(
  requestFn: (pathname: string, options?: { method?: string; body?: unknown }) => Promise<any>,
  options: {
    buildId: string
    group: { id: string; attributes?: { name?: string } }
    sleepFn?: (ms: number) => Promise<void>
    delaysMs?: number[]
    log?: (msg: string) => void
  },
): Promise<{ endpoint: string; attempts: number; alreadyAssigned?: boolean }>

export function submitBetaAppReviewWithRetry(
  requestFn: (pathname: string, options?: { method?: string; body?: unknown }) => Promise<any>,
  options: {
    buildId: string
    sleepFn?: (ms: number) => Promise<void>
    delaysMs?: number[]
    log?: (msg: string) => void
  },
): Promise<{ submitted: boolean; alreadySubmitted?: boolean; attempts: number }>
export declare function verifyInternalDistribution(
  get: (path: string) => Promise<unknown>,
  buildId: string,
  groupIds: string[],
  delay?: (ms: number) => Promise<void>,
): Promise<void>
