/**
 * Mini-HBUT Rust Core（`libmini_hbut_ohos.so`）ArkTS 异步桥接封装（#1500）。
 *
 * - 统一管理 Rust 核心初始化、命令异步分发、进程内内存态 Scheme 路由转发与宿主回调注册；
 * - 所有耗时 IO 均由 Rust Tokio 后台线程池执行并通过 Promise 返回，绝不阻塞 ArkUI 主线程。
 */
import nativeCore from 'libmini_hbut_ohos.so';

export interface OhosInitConfig {
  dataDir: string;
  cacheDir: string;
  extraTrustedOrigins: string[];
}

export interface OhosInitData {
  ready: boolean;
  platform: string;
  db_path: string;
  secret_store_persistent: boolean;
  scheme_bridge_ready: boolean;
  supported_commands: string[];
}

export interface NativeEnvelope<T> {
  ok: boolean;
  data?: T;
  code?: string;
  error?: string;
}

export interface SchemeRequestPayload {
  method: string;
  path: string;
  headers: Record<string, string>;
  bodyBase64?: string;
}

export interface SchemeResponsePayload {
  status: number;
  headers: Record<string, string>;
  bodyBase64: string;
  contentType: string;
}

export interface HostBridgeOperation {
  op: string;
  url?: string;
  title?: string;
  body?: string;
  payloadJson?: string;
  kind?: string;
  event?: string;
}

export type HostBridgeHandler = (op: HostBridgeOperation) => string;
export type SecretStoreBridgeHandler = (opJson: string) => string;

export class NativeCoreBridge {
  private static initialized: boolean = false;
  private static initSummary: OhosInitData | null = null;

  public static isInitialized(): boolean {
    return NativeCoreBridge.initialized;
  }

  public static getInitSummary(): OhosInitData | null {
    return NativeCoreBridge.initSummary;
  }

  public static initCore(
    dataDir: string,
    cacheDir: string,
    extraTrustedOrigins: string[]
  ): NativeEnvelope<OhosInitData> {
    const config: OhosInitConfig = {
      dataDir,
      cacheDir,
      extraTrustedOrigins
    };
    const raw = nativeCore.initCore(JSON.stringify(config));
    const parsed = JSON.parse(raw) as NativeEnvelope<OhosInitData>;
    if (parsed.ok && parsed.data) {
      NativeCoreBridge.initialized = true;
      NativeCoreBridge.initSummary = parsed.data;
    }
    return parsed;
  }

  public static async invokeCommand(command: string, argsJson: string): Promise<string> {
    const normalizedArgs = argsJson && argsJson.trim().length > 0 ? argsJson : '{}';
    return await nativeCore.invokeCommand(command, normalizedArgs);
  }

  public static getBridgeSessionToken(): string {
    return nativeCore.getBridgeSessionToken();
  }

  public static async dispatchSchemeRequest(
    request: SchemeRequestPayload
  ): Promise<NativeEnvelope<SchemeResponsePayload>> {
    const headers: Record<string, string> = {};
    const keys = Object.keys(request.headers);
    for (let i = 0; i < keys.length; i++) {
      const key = keys[i];
      headers[key] = request.headers[key];
    }
    if (!headers['Origin'] && !headers['origin']) {
      headers['Origin'] = 'minihbut-app://localhost';
    }
    const token = NativeCoreBridge.getBridgeSessionToken();
    if (token.length > 0 && !headers['Authorization'] && !headers['authorization']) {
      headers['Authorization'] = `Bearer ${token}`;
    }

    const payload: SchemeRequestPayload = {
      method: request.method,
      path: request.path,
      headers,
      bodyBase64: request.bodyBase64
    };
    const raw = await nativeCore.dispatchSchemeRequest(JSON.stringify(payload));
    return JSON.parse(raw) as NativeEnvelope<SchemeResponsePayload>;
  }

  public static registerHostBridge(handler: HostBridgeHandler): string {
    return nativeCore.registerHostBridge((opJson: string): string => {
      try {
        const parsed = JSON.parse(opJson) as HostBridgeOperation;
        return handler(parsed);
      } catch (err) {
        return JSON.stringify({
          ok: false,
          error: `解析 HostBridge 回调载荷失败: ${String(err)}`
        });
      }
    });
  }

  public static registerSecretStoreBridge(
    handler: SecretStoreBridgeHandler,
    persistent: boolean
  ): string {
    return nativeCore.registerSecretStoreBridge(handler, persistent);
  }

  public static resetCore(): string {
    NativeCoreBridge.initialized = false;
    NativeCoreBridge.initSummary = null;
    return nativeCore.resetCore();
  }

  /**
   * 尝试在 Rust 原生层通过 `libohweb.so` + `librawfile.z.so` 在 Chromium IO 线程挂载
   * `minihbut-app://localhost` 拦截器（#1523）。返回 `false` 时宿主平滑回退至 ArkTS SchemeRouter。
   */
  public static attachNativeSchemeHandler(webTag: string, resourceManager: Object): boolean {
    try {
      return nativeCore.attachNativeSchemeHandler(webTag, resourceManager) === true;
    } catch {
      return false;
    }
  }
}
