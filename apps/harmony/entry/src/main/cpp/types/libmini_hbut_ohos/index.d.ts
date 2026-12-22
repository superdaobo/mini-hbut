/**
 * Mini-HBUT Rust Core（`libmini_hbut_ohos.so`）OpenHarmony NAPI 类型声明。
 *
 * 与 `apps/client/src-tauri/crates/mini-hbut-ohos/src/napi_bridge.rs` 导出列表 1:1 严格对齐：
 * - `initCore` / `getBridgeSessionToken` / `registerSecretStoreBridge` / `registerHostBridge` / `resetCore`
 * - 异步非阻塞 Promise：`invokeCommand` / `dispatchSchemeRequest`（后台运行于 Rust Tokio 线程池）
 */

export const initCore: (configJson: string) => string;

export const invokeCommand: (command: string, argsJson?: string) => Promise<string>;

export const dispatchSchemeRequest: (requestJson: string) => Promise<string>;

export const getBridgeSessionToken: () => string;

export const registerSecretStoreBridge: (
  callback: (opJson: string) => string,
  persistent?: boolean
) => string;

export const registerHostBridge: (callback: (opJson: string) => string) => string;

export const resetCore: () => string;

export const attachNativeSchemeHandler: (webTag: string, resourceManager: Object) => boolean;
