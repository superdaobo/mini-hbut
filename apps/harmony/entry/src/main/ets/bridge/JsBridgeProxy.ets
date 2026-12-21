/**
 * ArkWeb JSBridge 代理对象与 `window.__MINIHBUT_OHOS__` 引导注入器（#1500 / #1502 / #1503）。
 *
 * 与前端 `apps/client/src/platform/types.ts` 中的 `HarmonyOhosBridge` 逐项严格对齐：
 * - 核心分发：`invoke`、`listen`、`consumePendingDeepLinks`
 * - 通知与代理提醒：`getNotificationPermission`、`requestNotificationPermission`、`openNotificationSettings`、
 *   `sendLocalNotification`、`scheduleLocalReminder`、`cancelLocalReminders`、`getPendingLocalReminders`
 * - 后台巡检（WorkScheduler）：`getBackgroundCheckState`、`setBackgroundCheckConfig`、`runBackgroundCheckNow`、
 *   `syncBackgroundCheckContext`、`clearBackgroundCheckContext`、`consumeBackgroundEvents`
 * - 文件导出与系统能力：`exportFileWithPicker`、`openExternalUrl`、`keepScreenOn`、`shareLinkOrFile`、`getAppVersion`、`exitApp`
 */
import { webview } from '@kit.ArkWeb';
import {
  BackgroundWorkController,
  HarmonyBackgroundConfig,
  HarmonyBackgroundContext
} from '../background/BackgroundSyncWorkAbility';
import { DeepLinkRouter } from './DeepLinkRouter';
import { NativeCoreBridge } from './NativeCoreBridge';
import { SystemCapabilities } from './SystemCapabilities';
import { FileExportRequest, FileExportService } from '../export/FileExportService';
import {
  LocalNotificationPayload,
  ReminderNotificationService,
  ScheduleReminderPayload
} from '../notification/ReminderNotificationService';
import { WindowMetricsAdapter } from '../ux/WindowMetricsAdapter';

export const JS_BRIDGE_NATIVE_NAME: string = '__MINIHBUT_OHOS_NATIVE__';
export const JS_BRIDGE_PUBLIC_NAME: string = '__MINIHBUT_OHOS__';

export const JS_BRIDGE_ASYNC_METHODS: string[] = [
  'invoke',
  'openExternalUrl',
  'getNotificationPermission',
  'requestNotificationPermission',
  'openNotificationSettings',
  'sendLocalNotification',
  'scheduleLocalReminder',
  'cancelLocalReminders',
  'getPendingLocalReminders',
  'getBackgroundCheckState',
  'setBackgroundCheckConfig',
  'runBackgroundCheckNow',
  'syncBackgroundCheckContext',
  'clearBackgroundCheckContext',
  'consumeBackgroundEvents',
  'exportFileWithPicker',
  'keepScreenOn',
  'shareLinkOrFile',
  'getAppVersion',
  'exitApp',
  'consumePendingDeepLinks',
  'setSystemBarTone',
  'getBridgeSessionToken'
];

export class HarmonyJsBridgeObject {
  public async invoke(command: string, argsJson: string): Promise<string> {
    return await NativeCoreBridge.invokeCommand(command, argsJson);
  }

  public async openExternalUrl(url: string): Promise<boolean> {
    return await SystemCapabilities.openExternalUrl(url);
  }

  public async getNotificationPermission(): Promise<string> {
    return await ReminderNotificationService.getNotificationPermission();
  }

  public async requestNotificationPermission(): Promise<string> {
    return await ReminderNotificationService.requestNotificationPermission();
  }

  public async openNotificationSettings(): Promise<boolean> {
    return await ReminderNotificationService.openNotificationSettings();
  }

  public async sendLocalNotification(payloadJson: string): Promise<boolean> {
    try {
      const parsed = JSON.parse(payloadJson) as LocalNotificationPayload;
      return await ReminderNotificationService.sendLocalNotification(parsed);
    } catch {
      return false;
    }
  }

  public async scheduleLocalReminder(payloadJson: string): Promise<boolean> {
    try {
      const parsed = JSON.parse(payloadJson) as ScheduleReminderPayload;
      return await ReminderNotificationService.scheduleLocalReminder(parsed);
    } catch {
      return false;
    }
  }

  public async cancelLocalReminders(idsJson: string): Promise<boolean> {
    try {
      const parsed = JSON.parse(idsJson) as Array<number>;
      return await ReminderNotificationService.cancelLocalReminders(parsed);
    } catch {
      return false;
    }
  }

  public async getPendingLocalReminders(): Promise<string> {
    const items = await ReminderNotificationService.getPendingLocalReminders();
    return JSON.stringify(items);
  }

  public async getBackgroundCheckState(): Promise<string> {
    return JSON.stringify(BackgroundWorkController.getState());
  }

  public async setBackgroundCheckConfig(configJson: string): Promise<string> {
    try {
      const config = JSON.parse(configJson) as HarmonyBackgroundConfig;
      const nextState = await BackgroundWorkController.setConfig(config);
      return JSON.stringify(nextState);
    } catch {
      return JSON.stringify(BackgroundWorkController.getState());
    }
  }

  public async runBackgroundCheckNow(): Promise<string> {
    return await BackgroundWorkController.executeSilentCheck();
  }

  public async syncBackgroundCheckContext(contextJson: string): Promise<boolean> {
    try {
      const ctx = JSON.parse(contextJson) as HarmonyBackgroundContext;
      return BackgroundWorkController.syncContext(ctx);
    } catch {
      return false;
    }
  }

  public async clearBackgroundCheckContext(): Promise<boolean> {
    return BackgroundWorkController.clearContext();
  }

  public async consumeBackgroundEvents(): Promise<string> {
    return JSON.stringify(BackgroundWorkController.consumeDetectedEvents());
  }

  public async exportFileWithPicker(reqJson: string): Promise<string> {
    try {
      const req = JSON.parse(reqJson) as FileExportRequest;
      const res = await FileExportService.exportFile(req);
      return JSON.stringify(res);
    } catch (err) {
      return JSON.stringify({
        ok: false,
        canceled: false,
        savedTo: 'none',
        error: `解析导出参数失败: ${String(err)}`
      });
    }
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

  public async setSystemBarTone(tone: string): Promise<boolean> {
    return WindowMetricsAdapter.setSystemBarTone(tone);
  }

  public async getBridgeSessionToken(): Promise<string> {
    return NativeCoreBridge.getBridgeSessionToken();
  }
}

/**
 * 在 ArkWeb 文档初始化阶段装配全局 `window.__MINIHBUT_OHOS__` 对象：
 * - 代理全部异步原生方法；
 * - 提供事件订阅 `listen(event, cb)` 与原生事件派发 `__dispatchNativeEvent`（含早期事件缓冲防竞态）；
 * - 提供侧滑返回协调钩子 `__handleBackPress()`（优先通知前端关闭打开的弹层/抽屉）。
 */
export function buildOhosBridgeBootstrapScript(): string {
  return `(function(){
  if (window.__MINIHBUT_OHOS__ && window.__MINIHBUT_OHOS__.__bootstrapped) { return; }
  var nativeBridge = window.${JS_BRIDGE_NATIVE_NAME};
  if (!nativeBridge) { return; }
  var listeners = new Map();
  var bufferedEvents = new Map();
  var safeJsonParse = function(raw, fallback) {
    if (typeof raw !== 'string') { return raw == null ? fallback : raw; }
    try { return JSON.parse(raw); } catch (_e) { return fallback; }
  };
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
      var payload = safeJsonParse(payloadJson, payloadJson);
      var bucket = listeners.get(name);
      if (!bucket || bucket.size === 0) {
        if (name === 'harmony://deep-link' || name === 'harmony://notification-action') {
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
    getNotificationPermission: function() { return Promise.resolve(nativeBridge.getNotificationPermission()); },
    requestNotificationPermission: function() { return Promise.resolve(nativeBridge.requestNotificationPermission()); },
    openNotificationSettings: function() { return Promise.resolve(nativeBridge.openNotificationSettings()); },
    sendLocalNotification: function(payloadJson) { return Promise.resolve(nativeBridge.sendLocalNotification(String(payloadJson || '{}'))); },
    scheduleLocalReminder: function(payloadJson) { return Promise.resolve(nativeBridge.scheduleLocalReminder(typeof payloadJson === 'string' ? payloadJson : JSON.stringify(payloadJson || {}))); },
    cancelLocalReminders: function(ids) { return Promise.resolve(nativeBridge.cancelLocalReminders(typeof ids === 'string' ? ids : JSON.stringify(Array.isArray(ids) ? ids : []))); },
    getPendingLocalReminders: function() { return Promise.resolve(nativeBridge.getPendingLocalReminders()).then(function(raw) { return safeJsonParse(raw, []); }); },
    getBackgroundCheckState: function() { return Promise.resolve(nativeBridge.getBackgroundCheckState()).then(function(raw) { return safeJsonParse(raw, null); }); },
    setBackgroundCheckConfig: function(config) { return Promise.resolve(nativeBridge.setBackgroundCheckConfig(typeof config === 'string' ? config : JSON.stringify(config || {}))).then(function(raw) { return safeJsonParse(raw, null); }); },
    runBackgroundCheckNow: function() { return Promise.resolve(nativeBridge.runBackgroundCheckNow()); },
    syncBackgroundCheckContext: function(ctx) { return Promise.resolve(nativeBridge.syncBackgroundCheckContext(typeof ctx === 'string' ? ctx : JSON.stringify(ctx || {}))); },
    clearBackgroundCheckContext: function() { return Promise.resolve(nativeBridge.clearBackgroundCheckContext()); },
    consumeBackgroundEvents: function() { return Promise.resolve(nativeBridge.consumeBackgroundEvents()).then(function(raw) { return safeJsonParse(raw, []); }); },
    exportFileWithPicker: function(req) { return Promise.resolve(nativeBridge.exportFileWithPicker(typeof req === 'string' ? req : JSON.stringify(req || {}))).then(function(raw) { return safeJsonParse(raw, { ok: false, canceled: false, savedTo: 'none' }); }); },
    keepScreenOn: function(enable) { return Promise.resolve(nativeBridge.keepScreenOn(Boolean(enable))); },
    shareLinkOrFile: function(target, title) { return Promise.resolve(nativeBridge.shareLinkOrFile(String(target || ''), typeof title === 'string' ? title : '')); },
    getAppVersion: function() { return Promise.resolve(nativeBridge.getAppVersion()); },
    exitApp: function() { return Promise.resolve(nativeBridge.exitApp()); },
    consumePendingDeepLinks: function() { return Promise.resolve(nativeBridge.consumePendingDeepLinks()); },
    setSystemBarTone: function(tone) { return Promise.resolve(nativeBridge.setSystemBarTone(String(tone || 'light'))); },
    getBridgeSessionToken: function() { return Promise.resolve(nativeBridge.getBridgeSessionToken()); }
  };
  Object.defineProperty(window, '${JS_BRIDGE_PUBLIC_NAME}', {
    value: api,
    writable: false,
    configurable: true
  });
})();`;
}

/**
 * 原生侧向前端 WebView 推送事件（供 HostBridge `emit_event` 回调、深链与通知点击使用）。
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
