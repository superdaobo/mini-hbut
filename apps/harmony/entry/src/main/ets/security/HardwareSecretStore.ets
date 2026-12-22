/**
 * HarmonyOS NEXT 硬件级安全凭据存储（`@kit.AssetStoreKit` + HUKS TEE，#1501）。
 *
 * 安全红线与契约：
 * 1. 基于 HarmonyOS 原生 `Asset Store Kit` 同步 API（`addSync` / `querySync` / `updateSync` / `removeSync`），
 *    所有敏感数据由系统级 TEE/HUKS 硬件加密保护并按 `(service, account)` 严格隔离；
 * 2. 严禁任何明文凭据写入 WebStorage、普通沙箱文件或运行日志；
 * 3. 兼容超过单条关键资产 1024 B 上限的大载荷（如 OIDC 会话 JSON）：自动按 768 B 透明分片存储，
 *    写入失败自动回滚已写分片，读取缺失任一分片严格 fail-closed 报错；
 * 4. 与 Rust `crates/mini-hbut-ohos/src/bridge_protocol.rs` 的 `SecretStoreOpRequest` /
 *    `SecretStoreOpResponse` JSON 契约 1:1 严格对齐。
 */
import { asset } from '@kit.AssetStoreKit';
import { util } from '@kit.ArkTS';
import { HuksKeyGuard } from './HuksKeyGuard';

const VAULT_NAMESPACE_LABEL: string = 'mini-hbut-vault';
const ALIAS_PREFIX: string = 'mhbut:v1:';
const CHUNK_MANIFEST_PREFIX: string = '__mh_chunks__:v1:';
// HarmonyOS Asset Store Kit 单条 SECRET 硬上限为 1024 bytes，留足余量按 768 bytes 分片
const MAX_SINGLE_SECRET_BYTES: number = 768;
const MAX_CHUNKS_PER_ENTRY: number = 64;
const ASSET_NOT_FOUND_CODE: number = 24000002;

interface SecretStoreBridgeRequest {
  op: string;
  service: string;
  account: string;
  value?: string;
}

interface SecretStoreBridgeResponse {
  ok: boolean;
  found?: boolean;
  value?: string;
  error?: string;
}

function encodeUtf8(text: string): Uint8Array {
  const encoder = new util.TextEncoder();
  return encoder.encodeInto(text);
}

function decodeUtf8(bytes: Uint8Array): string {
  const decoder = util.TextDecoder.create('utf-8', { ignoreBOM: true });
  return decoder.decodeToString(bytes);
}

function extractErrorCode(err: Object): number {
  const record = err as Record<string, Object>;
  const code = record['code'];
  return typeof code === 'number' ? code : -1;
}

function isNotFoundError(err: Object): boolean {
  const code = extractErrorCode(err);
  return code === asset.ErrorCode.NOT_FOUND || code === ASSET_NOT_FOUND_CODE;
}

/**
 * 将 `(service, account)` 规范化为稳定的关键资产别名，确保跨账号/跨服务绝对隔离。
 */
function buildEntryAlias(service: string, account: string): string {
  const normalizedService = service.trim();
  const normalizedAccount = account.trim();
  if (normalizedService.length === 0 || normalizedAccount.length === 0) {
    throw new Error('Asset Store service 和 account 不能为空');
  }
  const encodedService = encodeURIComponent(normalizedService);
  const encodedAccount = encodeURIComponent(normalizedAccount);
  const alias = `${ALIAS_PREFIX}${encodedService}:${encodedAccount}`;
  if (encodeUtf8(alias).byteLength > 220) {
    throw new Error('Asset Store 凭据别名超出长度上限');
  }
  return alias;
}

function buildChunkAlias(baseAlias: string, chunkIndex: number): string {
  return `${baseAlias}#c${chunkIndex}`;
}

function writeRawAssetSync(alias: string, secretBytes: Uint8Array): void {
  const attr: asset.AssetMap = new Map();
  attr.set(asset.Tag.ALIAS, encodeUtf8(alias));
  attr.set(asset.Tag.SECRET, secretBytes);
  attr.set(asset.Tag.ACCESSIBILITY, asset.Accessibility.DEVICE_FIRST_UNLOCKED);
  attr.set(asset.Tag.CONFLICT_RESOLUTION, asset.ConflictResolution.OVERWRITE);
  // 注意：不可设置 asset.Tag.IS_PERSISTENT（即便设为 false，HarmonyOS Asset Store Kit
  // 也会在校验该 Tag 时要求 ohos.permission.STORE_PERSISTENT_DATA 并抛 201 权限拒绝）；
  // 缺省不传时默认即随应用卸载清理，且完全免额外敏感权限。
  attr.set(asset.Tag.DATA_LABEL_NORMAL_1, encodeUtf8(VAULT_NAMESPACE_LABEL));
  asset.addSync(attr);
}

function readRawAssetSync(alias: string): Uint8Array | null {
  const query: asset.AssetMap = new Map();
  query.set(asset.Tag.ALIAS, encodeUtf8(alias));
  query.set(asset.Tag.RETURN_TYPE, asset.ReturnType.ALL);
  try {
    const list: Array<asset.AssetMap> = asset.querySync(query);
    if (!list || list.length === 0) {
      return null;
    }
    const secret = list[0].get(asset.Tag.SECRET);
    if (secret instanceof Uint8Array) {
      return secret;
    }
    throw new Error('Asset Store 返回的密文字段类型异常');
  } catch (err) {
    if (isNotFoundError(err as Object)) {
      return null;
    }
    throw err as Error;
  }
}

function removeRawAssetSync(alias: string): void {
  const query: asset.AssetMap = new Map();
  query.set(asset.Tag.ALIAS, encodeUtf8(alias));
  try {
    asset.removeSync(query);
  } catch (err) {
    if (!isNotFoundError(err as Object)) {
      throw err as Error;
    }
  }
}

function parseChunkCount(manifestText: string): number | null {
  if (!manifestText.startsWith(CHUNK_MANIFEST_PREFIX)) {
    return null;
  }
  const rawCount = manifestText.substring(CHUNK_MANIFEST_PREFIX.length).trim();
  const parsed = Number.parseInt(rawCount, 10);
  if (!Number.isFinite(parsed) || parsed < 1 || parsed > MAX_CHUNKS_PER_ENTRY) {
    throw new Error('Asset Store 分片清单损坏');
  }
  return parsed;
}

function removeTrailingChunksSync(baseAlias: string, startIndex: number): void {
  for (let idx = startIndex; idx < MAX_CHUNKS_PER_ENTRY; idx++) {
    const chunkAlias = buildChunkAlias(baseAlias, idx);
    const existing = readRawAssetSync(chunkAlias);
    if (existing === null) {
      break;
    }
    removeRawAssetSync(chunkAlias);
  }
}

export class HardwareSecretStore {
  /**
   * 同步读取指定 `(service, account)` 的敏感凭据；不存在返回 `null`，硬件异常则抛错（fail-closed）。
   */
  public static getSecretSync(service: string, account: string): string | null {
    const baseAlias = buildEntryAlias(service, account);
    const primaryBytes = readRawAssetSync(baseAlias);
    if (primaryBytes === null) {
      return null;
    }

    const primaryText = decodeUtf8(primaryBytes);
    const chunkCount = parseChunkCount(primaryText);
    if (chunkCount === null) {
      return primaryText;
    }

    const chunks: Array<Uint8Array> = [];
    let totalLength = 0;
    for (let idx = 0; idx < chunkCount; idx++) {
      const part = readRawAssetSync(buildChunkAlias(baseAlias, idx));
      if (part === null) {
        throw new Error(`Asset Store 缺少分片 ${idx}/${chunkCount}，拒绝返回截断凭据`);
      }
      chunks.push(part);
      totalLength += part.byteLength;
    }

    const merged = new Uint8Array(totalLength);
    let offset = 0;
    for (let idx = 0; idx < chunks.length; idx++) {
      merged.set(chunks[idx], offset);
      offset += chunks[idx].byteLength;
    }
    return decodeUtf8(merged);
  }

  /**
   * 同步加密写入或原子覆盖 `(service, account)` 的敏感凭据。
   */
  public static setSecretSync(service: string, account: string, value: string): void {
    const baseAlias = buildEntryAlias(service, account);
    const payloadBytes = encodeUtf8(value);
    if (payloadBytes.byteLength === 0) {
      HardwareSecretStore.deleteSecretSync(service, account);
      return;
    }

    if (payloadBytes.byteLength <= MAX_SINGLE_SECRET_BYTES) {
      writeRawAssetSync(baseAlias, payloadBytes);
      // 若之前该槽位存过分片大值，清理遗留分片避免垃圾残留
      removeTrailingChunksSync(baseAlias, 0);
      return;
    }

    const chunkCount = Math.ceil(payloadBytes.byteLength / MAX_SINGLE_SECRET_BYTES);
    if (chunkCount > MAX_CHUNKS_PER_ENTRY) {
      throw new Error(`凭据体积超出硬件存储上限 (${payloadBytes.byteLength} bytes)`);
    }

    let writtenChunks = 0;
    try {
      for (let idx = 0; idx < chunkCount; idx++) {
        const start = idx * MAX_SINGLE_SECRET_BYTES;
        const end = Math.min(start + MAX_SINGLE_SECRET_BYTES, payloadBytes.byteLength);
        const slice = payloadBytes.slice(start, end);
        writeRawAssetSync(buildChunkAlias(baseAlias, idx), slice);
        writtenChunks = idx + 1;
      }
      writeRawAssetSync(baseAlias, encodeUtf8(`${CHUNK_MANIFEST_PREFIX}${chunkCount}`));
      removeTrailingChunksSync(baseAlias, chunkCount);
    } catch (err) {
      // 写入任一分片或清单失败时立即回滚本次写入，保持 fail-closed
      for (let idx = 0; idx < writtenChunks; idx++) {
        try {
          removeRawAssetSync(buildChunkAlias(baseAlias, idx));
        } catch {
          // 忽略回滚清理次生异常
        }
      }
      throw err as Error;
    }
  }

  /**
   * 同步彻底删除 `(service, account)` 对应的主资产与所有分片（不存在视为幂等成功）。
   */
  public static deleteSecretSync(service: string, account: string): void {
    const baseAlias = buildEntryAlias(service, account);
    const existing = readRawAssetSync(baseAlias);
    let knownChunks = 0;
    if (existing !== null) {
      try {
        const count = parseChunkCount(decodeUtf8(existing));
        if (count !== null) {
          knownChunks = count;
        }
      } catch {
        knownChunks = 0;
      }
    }
    removeRawAssetSync(baseAlias);
    for (let idx = 0; idx < knownChunks; idx++) {
      removeRawAssetSync(buildChunkAlias(baseAlias, idx));
    }
    removeTrailingChunksSync(baseAlias, knownChunks);
  }

  /**
   * 清空本应用命名空间下的全部硬件安全凭据并重置 HUKS 根密钥（用于退登/清除全部本地数据）。
   */
  public static clearAllSync(): void {
    const query: asset.AssetMap = new Map();
    query.set(asset.Tag.DATA_LABEL_NORMAL_1, encodeUtf8(VAULT_NAMESPACE_LABEL));
    try {
      asset.removeSync(query);
    } catch (err) {
      if (!isNotFoundError(err as Object)) {
        throw err as Error;
      }
    }
    HuksKeyGuard.resetRootKey().catch(() => {
      // 异步销毁 HUKS 根密钥，不阻塞同步回调返回
    });
  }

  /**
   * 供 Rust `libmini_hbut_ohos.so` 通过 NAPI `registerSecretStoreBridge` 调用的同步 JSON 桥接入口。
   */
  public static handleBridgeOperation(opJson: string): string {
    let req: SecretStoreBridgeRequest;
    try {
      req = JSON.parse(opJson) as SecretStoreBridgeRequest;
    } catch (err) {
      return HardwareSecretStore.encodeResponse({
        ok: false,
        error: `解析 SecretStore 请求 JSON 失败: ${String(err)}`
      });
    }

    try {
      switch (req.op) {
        case 'get': {
          const secret = HardwareSecretStore.getSecretSync(req.service, req.account);
          if (secret === null) {
            return HardwareSecretStore.encodeResponse({ ok: true, found: false });
          }
          return HardwareSecretStore.encodeResponse({ ok: true, found: true, value: secret });
        }
        case 'set': {
          if (typeof req.value !== 'string') {
            return HardwareSecretStore.encodeResponse({
              ok: false,
              error: 'SecretStore set 操作缺少字符串 value'
            });
          }
          HardwareSecretStore.setSecretSync(req.service, req.account, req.value);
          return HardwareSecretStore.encodeResponse({ ok: true });
        }
        case 'delete': {
          HardwareSecretStore.deleteSecretSync(req.service, req.account);
          return HardwareSecretStore.encodeResponse({ ok: true });
        }
        case 'clear_all': {
          HardwareSecretStore.clearAllSync();
          return HardwareSecretStore.encodeResponse({ ok: true });
        }
        default: {
          return HardwareSecretStore.encodeResponse({
            ok: false,
            error: `未知的 SecretStore 操作: ${String(req.op)}`
          });
        }
      }
    } catch (err) {
      return HardwareSecretStore.encodeResponse({
        ok: false,
        error: `HarmonyOS Asset Store 执行 '${String(req.op)}' 失败: ${String(err)}`
      });
    }
  }

  private static encodeResponse(resp: SecretStoreBridgeResponse): string {
    return JSON.stringify(resp);
  }
}
