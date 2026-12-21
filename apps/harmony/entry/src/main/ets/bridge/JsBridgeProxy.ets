/**
 * ArkWeb JSBridge 代理对象与 `window.__MINIHBUT_OHOS__` 引导注入器（#1500）。
 *
 * 与前端 `apps/client/src/platform/types.ts` 中的 `HarmonyOhosBridge` 逐项严格对齐：
 * - `invoke(command, argsJson)` -> Promise<string>（异步直通 `libmini_hbut_ohos.so`）
 * - `listen(event, handler)` -> 退订函数（由前端侧 listener map 维护，原生通过 `__dispatchNativeEvent` 推送）
 * - `openExternalUrl(url)` -> Promise<boolean>
 * - `sendLocalNotification(payloadJson)` -> Promise<boolean>
 * - `keepScreenOn(enable)` -> Promise<boolean>
 * - `shareLinkOrFile(target, title?)` -> Promise<boolean>
 * - `getAppVersion()` -> Promise<string>
 * - `exitApp()` -> Promise<void>
 */
import { webview } from '@kit.ArkWeb';
import { DeepLinkRouter } from './DeepLinkRouter';
import { NativeCoreBridge } from './NativeCoreBridge';
import { SystemCapabilities } from './SystemCapabilities';

export const JS_BRIDGE_NATIVE_NAME: string = '__MINIHBUT_OHOS_NATIVE__';
export const JS_BRIDGE_PUBLIC_NAME: string = '__MINIHBUT_OHOS__';

export const JS_BRIDGE_ASYNC_METHODS: string[] = [
  'invoke',
  'openExternalUrl',
  'sendLocalNotification',
  'keepScreenOn',
  'shareLinkOrFile',
  'getAppVersion',
  'exitApp',
  'consumePendingDeepLinks'
];

export class HarmonyJsBridgeObject {
  public async invoke(command: string, argsJson: string): Promise<string> {
    return await NativeCoreBridge.invokeCommand(command, argsJson);
  }

  public async openExternalUrl(url: string): Promise<boolean> {
    return await SystemCapabilities.openExternalUrl(url);
  }

  public async sendLocalNotification(_payloadJson: string): Promise<boolean> {
    // Notification Kit 与 reminderAgentManager 将在 Phase 3 (#1503) 接入；
    // Phase 2 MVP 诚实返回 false，绝不伪造通知已送达。
    return false;
  }

  public async keepScreenOn(enable: boolean): Promise<boolean> {
    return await SystemCapabilities.keepScreenOn(enable);
  }

  public async shareLinkOrFile(target: string, title?: string): Promise<boolean> {
    return await SystemCapabilities.shareLinkOrFile(target, title);
  }

  public async getAppVersion(): Promise<string> {
    return SystemCapabilities.getAppVersion();
  }

  public async exitApp(): Promise<void> {
    await SystemCapabilities.exitApp();
  }

  public async consumePendingDeepLinks(): Promise<string[]> {
    return DeepLinkRouter.consumePendingDeepLinks();
  }
}

/**
 * 在 ArkWeb 文档初始化阶段装配全局 `window.__MINIHBUT_OHOS__` 对象：
 * - 代理全部异步原生方法；
 * - 提供事件订阅 `listen(event, cb)` 与原生事件派发 `__dispatchNativeEvent`；
 * - 提供侧滑返回协调钩子 `__handleBackPress()`（优先通知前端关闭打开的弹层/抽屉）。
 */
export function buildOhosBridgeBootstrapScript(): string {
  return `(function(){
  if (window.__MINIHBUT_OHOS__ && window.__MINIHBUT_OHOS__.__bootstrapped) { return; }
  var nativeBridge = window.${JS_BRIDGE_NATIVE_NAME};
  if (!nativeBridge) { return; }
  var listeners = new Map();
  var bufferedEvents = new Map();
  var api = {
    __bootstrapped: true,
    invoke: function(command, argsJson) {
      return Promise.resolve(nativeBridge.invoke(String(command || ''), typeof argsJson === 'string' ? argsJson : JSON.stringify(argsJson || {})));
    },
    listen: function(eventName, handler) {
      var name = String(eventName || '');
      if (!name || typeof handler !== 'function') { return function() {}; }
      var bucket = listeners.get(name);
      if (!bucket) { bucket = new Set(); listeners.set(name, bucket); }
      bucket.add(handler);
      var pending = bufferedEvents.get(name);
      if (pending && pending.length > 0) {
        bufferedEvents.delete(name);
        Promise.resolve().then(function() {
          pending.forEach(function(item) {
            try { handler(item); } catch (_err) {}
          });
        });
      }
      return function() {
        var current = listeners.get(name);
        if (current) { current.delete(handler); }
      };
    },
    __dispatchNativeEvent: function(eventName, payloadJson) {
      var name = String(eventName || '');
      var payload = payloadJson;
      if (typeof payloadJson === 'string') {
        try { payload = JSON.parse(payloadJson); } catch (_e) {}
      }
      var bucket = listeners.get(name);
      if (!bucket || bucket.size === 0) {
        if (name === 'harmony://deep-link') {
          var queue = bufferedEvents.get(name) || [];
          if (queue.length >= 8) { queue.shift(); }
          queue.push(payload);
          bufferedEvents.set(name, queue);
        }
        return;
      }
      bucket.forEach(function(fn) {
        try { fn(payload); } catch (_err) {}
      });
    },
    __handleBackPress: function() {
      var ev = new Event('hbu-overlay-back', { cancelable: true });
      window.dispatchEvent(ev);
      if (ev.defaultPrevented) { return 'consumed'; }
      var activeModal = document.querySelector('[data-hbu-overlay-close], .el-overlay, .modal-backdrop, [role="dialog"]');
      if (activeModal) {
        window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
        return 'consumed';
      }
      return 'pass';
    },
    openExternalUrl: function(url) { return Promise.resolve(nativeBridge.openExternalUrl(String(url || ''))); },
    sendLocalNotification: function(payloadJson) { return Promise.resolve(nativeBridge.sendLocalNotification(String(payloadJson || '{}'))); },
    keepScreenOn: function(enable) { return Promise.resolve(nativeBridge.keepScreenOn(Boolean(enable))); },
    shareLinkOrFile: function(target, title) { return Promise.resolve(nativeBridge.shareLinkOrFile(String(target || ''), typeof title === 'string' ? title : '')); },
    getAppVersion: function() { return Promise.resolve(nativeBridge.getAppVersion()); },
    exitApp: function() { return Promise.resolve(nativeBridge.exitApp()); },
    consumePendingDeepLinks: function() { return Promise.resolve(nativeBridge.consumePendingDeepLinks()); }
  };
  Object.defineProperty(window, '${JS_BRIDGE_PUBLIC_NAME}', {
    value: api,
    writable: false,
    configurable: true
  });
})();`;
}

/**
 * 原生侧向前端 WebView 推送事件（供 HostBridge `emit_event` 回调与后续深链/通知使用）。
 */
export function dispatchEventToWeb(
  controller: webview.WebviewController | null,
  eventName: string,
  payloadJson: string
): void {
  if (!controller) {
    return;
  }
  const safeEvent = JSON.stringify(eventName);
  const safePayload = JSON.stringify(payloadJson);
  try {
    controller.runJavaScript(
      `window.${JS_BRIDGE_PUBLIC_NAME}?.__dispatchNativeEvent?.(${safeEvent}, ${safePayload});`
    );
  } catch {
    // WebView 尚未完成挂载或已销毁时安全忽略
  }
}
