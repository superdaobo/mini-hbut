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

/**
 * 注册到 ArkWeb `javaScriptProxy.methodList` 的唯一轻量同步分发入口：
 * - ArkWeb `asyncMethodList` 在 HarmonyOS 运行期仅做单向异步投递并同步返回状态码 `0`，
 *   不会将 ArkTS `Promise` 的真实解析值传回 Web JS；
 * - 改为 `methodList: ['dispatchAsync']` 立即同步返回 `'accepted'`（<0.1ms，不阻塞渲染/主线程），
 *   ArkTS 后台异步执行完 `NativeCoreBridge` / 系统 Kit 后通过 `webController.runJavaScript`
 *   回调 `window.__MINIHBUT_OHOS__.__settleNativeCall(callId, ok, encodedPayload)` 完成 Promise 兑现。
 */
export const JS_BRIDGE_SYNC_METHODS: string[] = ['dispatchAsync'];
export const JS_BRIDGE_ASYNC_METHODS: string[] = [];

function escapeJsStringForEval(text: string): string {
  return JSON.stringify(text)
    .replace(/\u2028/g, '\\u2028')
    .replace(/\u2029/g, '\\u2029');
}

function formatBridgeError(err: Object | string | number | boolean | null | undefined): string {
  if (err === null || err === undefined) {
    return 'HarmonyOS 原生调用失败';
  }
  if (typeof err === 'string') {
    return err.length > 0 ? err : 'HarmonyOS 原生调用失败';
  }
  if (typeof err === 'object') {
    const rec = err as Record<string, Object>;
    const msg = rec['message'];
    const code = rec['code'];
    if (typeof msg === 'string' && msg.trim().length > 0) {
      return typeof code === 'number' || typeof code === 'string'
        ? `${msg.trim()} (code=${String(code)})`
        : msg.trim();
    }
  }
  return String(err);
}

export class HarmonyJsBridgeObject {
  private webController: webview.WebviewController | null = null;

  public attachController(controller: webview.WebviewController | null): void {
    this.webController = controller;
  }

  /**
   * ArkWeb JS 侧统一调用入口：立即同步返回 `'accepted'`，绝不阻塞 Web 渲染线程。
   */
  public dispatchAsync(callId: string, method: string, argsJson: string): string {
    const safeCallId = String(callId ?? '').trim();
    const safeMethod = String(method ?? '').trim();
    if (safeCallId.length === 0 || safeMethod.length === 0) {
      return 'rejected';
    }
    const rawArgs = typeof argsJson === 'string' ? argsJson : '[]';
    // 放入下一微任务异步派发，确保当前同步代理调用即时返回，不阻塞渲染线程
    Promise.resolve().then(() => {
      this.executeAndSettle(safeCallId, safeMethod, rawArgs);
    });
    return 'accepted';
  }

  private async executeAndSettle(callId: string, method: string, argsJson: string): Promise<void> {
    try {
      let args: Array<Object | string | number | boolean | null | undefined> = [];
      if (argsJson.trim().length > 0) {
        const parsed = JSON.parse(argsJson) as Object;
        if (Array.isArray(parsed)) {
          args = parsed as Array<Object | string | number | boolean | null | undefined>;
        }
      }
      const result = await this.routeMethod(method, args);
      const serialized = JSON.stringify(result === undefined ? null : result);
      this.settleWebCall(callId, true, serialized);
    } catch (err) {
      this.settleWebCall(callId, false, formatBridgeError(err as Object));
    }
  }

  private settleWebCall(callId: string, ok: boolean, payload: string): void {
    const controller = this.webController;
    if (!controller) {
      return;
    }
    const safeCallId = escapeJsStringForEval(callId);
    const safePayload = escapeJsStringForEval(payload);
    const script =
      `window.${JS_BRIDGE_PUBLIC_NAME}?.__settleNativeCall?.(${safeCallId},${ok ? 'true' : 'false'},${safePayload});`;
    try {
      controller.runJavaScript(script);
    } catch {
      // WebView 已销毁或页面切走时安全忽略
    }
  }

  private async routeMethod(
    method: string,
    args: Array<Object | string | number | boolean | null | undefined>
  ): Promise<Object | string | number | boolean | null | undefined> {
    switch (method) {
      case 'invoke':
        return await this.invoke(String(args[0] ?? ''), String(args[1] ?? '{}'));
      case 'openExternalUrl':
        return await this.openExternalUrl(String(args[0] ?? ''));
      case 'getNotificationPermission':
        return await this.getNotificationPermission();
      case 'requestNotificationPermission':
        return await this.requestNotificationPermission();
      case 'openNotificationSettings':
        return await this.openNotificationSettings();
      case 'sendLocalNotification':
        return await this.sendLocalNotification(String(args[0] ?? '{}'));
      case 'scheduleLocalReminder':
        return await this.scheduleLocalReminder(String(args[0] ?? '{}'));
      case 'cancelLocalReminders':
        return await this.cancelLocalReminders(String(args[0] ?? '[]'));
      case 'getPendingLocalReminders':
        return await this.getPendingLocalReminders();
      case 'getBackgroundCheckState':
        return await this.getBackgroundCheckState();
      case 'setBackgroundCheckConfig':
        return await this.setBackgroundCheckConfig(String(args[0] ?? '{}'));
      case 'runBackgroundCheckNow':
        return await this.runBackgroundCheckNow();
      case 'syncBackgroundCheckContext':
        return await this.syncBackgroundCheckContext(String(args[0] ?? '{}'));
      case 'clearBackgroundCheckContext':
        return await this.clearBackgroundCheckContext();
      case 'consumeBackgroundEvents':
        return await this.consumeBackgroundEvents();
      case 'exportFileWithPicker':
        return await this.exportFileWithPicker(String(args[0] ?? '{}'));
      case 'keepScreenOn':
        return await this.keepScreenOn(Boolean(args[0]));
      case 'shareLinkOrFile':
        return await this.shareLinkOrFile(
          String(args[0] ?? ''),
          typeof args[1] === 'string' ? args[1] : undefined
        );
      case 'getAppVersion':
        return await this.getAppVersion();
      case 'exitApp':
        await this.exitApp();
        return null;
      case 'consumePendingDeepLinks':
        return await this.consumePendingDeepLinks();
      case 'setSystemBarTone':
        return await this.setSystemBarTone(String(args[0] ?? 'light'));
      case 'getBridgeSessionToken':
        return await this.getBridgeSessionToken();
      default:
        throw new Error(`HarmonyOS JSBridge 未知方法: ${method}`);
    }
  }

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
  if (!nativeBridge || typeof nativeBridge.dispatchAsync !== 'function') { return; }
  var listeners = new Map();
  var bufferedEvents = new Map();
  var pendingCalls = new Map();
  var nextCallSeq = 0;
  var safeJsonParse = function(raw, fallback) {
    if (typeof raw !== 'string') { return raw == null ? fallback : raw; }
    try { return JSON.parse(raw); } catch (_e) { return fallback; }
  };
  var callNative = function(method, argsList) {
    return new Promise(function(resolve, reject) {
      var callId = 'ohos_' + (++nextCallSeq);
      pendingCalls.set(callId, { resolve: resolve, reject: reject });
      try {
        var status = nativeBridge.dispatchAsync(callId, String(method || ''), JSON.stringify(argsList || []));
        if (status !== 'accepted') {
          pendingCalls.delete(callId);
          reject(new Error('HarmonyOS JSBridge 拒绝派发: ' + String(method || '') + ' (' + String(status) + ')'));
        }
      } catch (err) {
        pendingCalls.delete(callId);
        reject(err instanceof Error ? err : new Error(String(err || 'HarmonyOS JSBridge 调用异常')));
      }
    });
  };
  var api = {
    __bootstrapped: true,
    __settleNativeCall: function(callId, ok, payloadStr) {
      var entry = pendingCalls.get(callId);
      if (!entry) { return; }
      pendingCalls.delete(callId);
      if (ok) {
        try {
          entry.resolve(JSON.parse(payloadStr));
        } catch (_err) {
          entry.resolve(payloadStr);
        }
      } else {
        entry.reject(new Error(String(payloadStr || 'HarmonyOS 原生调用失败')));
      }
    },
    invoke: function(command, argsJson) {
      return callNative('invoke', [
        String(command || ''),
        typeof argsJson === 'string' ? argsJson : JSON.stringify(argsJson || {})
      ]);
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
    openExternalUrl: function(url) { return callNative('openExternalUrl', [String(url || '')]); },
    getNotificationPermission: function() { return callNative('getNotificationPermission', []); },
    requestNotificationPermission: function() { return callNative('requestNotificationPermission', []); },
    openNotificationSettings: function() { return callNative('openNotificationSettings', []); },
    sendLocalNotification: function(payloadJson) { return callNative('sendLocalNotification', [String(payloadJson || '{}')]); },
    scheduleLocalReminder: function(payloadJson) { return callNative('scheduleLocalReminder', [typeof payloadJson === 'string' ? payloadJson : JSON.stringify(payloadJson || {})]); },
    cancelLocalReminders: function(ids) { return callNative('cancelLocalReminders', [typeof ids === 'string' ? ids : JSON.stringify(Array.isArray(ids) ? ids : [])]); },
    getPendingLocalReminders: function() { return callNative('getPendingLocalReminders', []).then(function(raw) { return safeJsonParse(raw, []); }); },
    getBackgroundCheckState: function() { return callNative('getBackgroundCheckState', []).then(function(raw) { return safeJsonParse(raw, null); }); },
    setBackgroundCheckConfig: function(config) { return callNative('setBackgroundCheckConfig', [typeof config === 'string' ? config : JSON.stringify(config || {})]).then(function(raw) { return safeJsonParse(raw, null); }); },
    runBackgroundCheckNow: function() { return callNative('runBackgroundCheckNow', []); },
    syncBackgroundCheckContext: function(ctx) { return callNative('syncBackgroundCheckContext', [typeof ctx === 'string' ? ctx : JSON.stringify(ctx || {})]); },
    clearBackgroundCheckContext: function() { return callNative('clearBackgroundCheckContext', []); },
    consumeBackgroundEvents: function() { return callNative('consumeBackgroundEvents', []).then(function(raw) { return safeJsonParse(raw, []); }); },
    exportFileWithPicker: function(req) { return callNative('exportFileWithPicker', [typeof req === 'string' ? req : JSON.stringify(req || {})]).then(function(raw) { return safeJsonParse(raw, { ok: false, canceled: false, savedTo: 'none' }); }); },
    keepScreenOn: function(enable) { return callNative('keepScreenOn', [Boolean(enable)]); },
    shareLinkOrFile: function(target, title) { return callNative('shareLinkOrFile', [String(target || ''), typeof title === 'string' ? title : '']); },
    getAppVersion: function() { return callNative('getAppVersion', []); },
    exitApp: function() { return callNative('exitApp', []); },
    consumePendingDeepLinks: function() { return callNative('consumePendingDeepLinks', []); },
    setSystemBarTone: function(tone) { return callNative('setSystemBarTone', [String(tone || 'light')]); },
    getBridgeSessionToken: function() { return callNative('getBridgeSessionToken', []); }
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
