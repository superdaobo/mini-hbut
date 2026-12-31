/**
 * Mini-HBUT HarmonyOS NEXT 主容器页面（ArkWeb 离线加载 + JSBridge + 手势协调，#1500）。
 */
import { webview } from '@kit.ArkWeb';
import {
  buildOhosBridgeBootstrapScript,
  HarmonyJsBridgeObject,
  JS_BRIDGE_ASYNC_METHODS,
  JS_BRIDGE_NATIVE_NAME,
  JS_BRIDGE_PORT_MESSAGE_NAME,
  JS_BRIDGE_PUBLIC_NAME,
  JS_BRIDGE_SYNC_METHODS
} from '../bridge/JsBridgeProxy';
import { NativeCoreBridge } from '../bridge/NativeCoreBridge';
import {
  createHarmonySchemeHandler,
  HARMONY_ENTRY_URL,
  HARMONY_ORIGIN,
  HARMONY_SCHEME,
  prewarmHarmonyStaticAssets,
  registerCustomSchemes
} from '../bridge/SchemeRouter';
import { isAllowedExternalUrl, SystemCapabilities } from '../bridge/SystemCapabilities';
import EntryAbility, {
  APP_STORAGE_BREAKPOINT,
  APP_STORAGE_COLOR_MODE,
  APP_STORAGE_SAFE_BOTTOM_VP,
  APP_STORAGE_SAFE_LEFT_VP,
  APP_STORAGE_SAFE_RIGHT_VP,
  APP_STORAGE_SAFE_TOP_VP
} from '../entryability/EntryAbility';

const HARMONY_WEB_TAG: string = 'minihbut_main_web';

@Entry
@Component
struct Index {
  private webController: webview.WebviewController = new webview.WebviewController(HARMONY_WEB_TAG);
  private jsBridge: HarmonyJsBridgeObject = new HarmonyJsBridgeObject();
  private schemeHandler: webview.WebSchemeHandler | null = null;
  private nativeSchemeAttached: boolean = false;
  private lastBackPressAt: number = 0;

  @StorageProp(APP_STORAGE_SAFE_TOP_VP)
  @Watch('onSafeAreaChanged')
  safeTopVp: number = 0;

  @StorageProp(APP_STORAGE_SAFE_BOTTOM_VP)
  @Watch('onSafeAreaChanged')
  safeBottomVp: number = 0;

  @StorageProp(APP_STORAGE_SAFE_LEFT_VP)
  @Watch('onSafeAreaChanged')
  safeLeftVp: number = 0;

  @StorageProp(APP_STORAGE_SAFE_RIGHT_VP)
  @Watch('onSafeAreaChanged')
  safeRightVp: number = 0;

  @StorageProp(APP_STORAGE_BREAKPOINT)
  @Watch('onSafeAreaChanged')
  layoutBreakpoint: string = 'compact';

  @StorageProp(APP_STORAGE_COLOR_MODE)
  @Watch('onSafeAreaChanged')
  colorMode: string = 'light';

  aboutToAppear(): void {
    registerCustomSchemes();
    const ctx = SystemCapabilities.getContext();
    if (ctx) {
      this.schemeHandler = createHarmonySchemeHandler(ctx);
    }
    this.jsBridge.attachController(this.webController);
    EntryAbility.bindWebController(this.webController);
  }

  aboutToDisappear(): void {
    this.jsBridge.attachController(null);
    EntryAbility.bindWebController(null);
  }

  private setupBridgeMessagePort(): void {
    try {
      const ports = this.webController.createWebMessagePorts();
      if (ports.length < 2) {
        return;
      }
      this.jsBridge.attachMessagePort(ports[0]);
      this.webController.postMessage(JS_BRIDGE_PORT_MESSAGE_NAME, [ports[1]], HARMONY_ORIGIN);
    } catch {
      // 页面尚未完全就绪时保留 javaScriptProxy 兜底，待 onPageEnd 再次握手
    }
  }

  private onSafeAreaChanged(): void {
    this.syncSafeAreaCssVariables();
  }

  private syncSafeAreaCssVariables(): void {
    const top = Math.max(0, Math.round(this.safeTopVp));
    const bottom = Math.max(0, Math.round(this.safeBottomVp));
    const left = Math.max(0, Math.round(this.safeLeftVp));
    const right = Math.max(0, Math.round(this.safeRightVp));
    const bp = JSON.stringify(this.layoutBreakpoint || 'compact');
    const mode = JSON.stringify(this.colorMode || 'light');
    const script = `(function(){
      var root = document.documentElement;
      if (!root) return;
      root.style.setProperty('--harmony-safe-top', '${top}px');
      root.style.setProperty('--harmony-safe-bottom', '${bottom}px');
      root.style.setProperty('--app-safe-bottom-fallback', '${bottom}px');
      root.style.setProperty('--harmony-safe-left', '${left}px');
      root.style.setProperty('--harmony-safe-right', '${right}px');
      root.style.setProperty('--app-layout-breakpoint', ${bp});
      root.setAttribute('data-harmony-breakpoint', ${bp});
      root.setAttribute('data-harmony-color-mode', ${mode});
    })();`;
    try {
      this.webController.runJavaScript(script);
    } catch {
      // 页面尚未初始化时忽略，待 onPageBegin / onPageEnd 补刷
    }
  }

  /**
   * 协调系统侧滑 / 物理返回手势与 Vue 前端内部视图栈：
   * 1. 优先尝试通知前端关闭当前弹层或抽屉；
   * 2. 若 ArkWeb 存在内部导航历史则执行后退；
   * 3. 根页面连续两次 1.5s 内返回才交还系统退出，防止轻滑误退应用。
   */
  onBackPress(): boolean {
    try {
      if (this.webController.accessBackward()) {
        this.webController.backward();
        this.lastBackPressAt = 0;
        return true;
      }
      this.webController.runJavaScript(
        `window.${JS_BRIDGE_PUBLIC_NAME}?.__handleBackPress?.() || 'pass'`,
        (err, result) => {
          if (!err && result && result.includes('consumed')) {
            // 前端弹层已消费本次返回手势，清零防误退窗口，避免连续关闭两层弹层误退应用
            this.lastBackPressAt = 0;
          }
        }
      );
    } catch {
      // 控制器未就绪时走时间窗防误退
    }

    const now = Date.now();
    if (now - this.lastBackPressAt < 1500) {
      return false;
    }
    this.lastBackPressAt = now;
    return true;
  }

  build() {
    Column() {
      Web({
        src: HARMONY_ENTRY_URL,
        controller: this.webController,
        renderMode: RenderMode.ASYNC_RENDER
      })
        .width('100%')
        .height('100%')
        .overScrollMode(OverScrollMode.ALWAYS)
        .cacheMode(CacheMode.Default)
        .javaScriptAccess(true)
        .domStorageAccess(true)
        .databaseAccess(true)
        .fileAccess(false)
        .imageAccess(true)
        .onlineImageAccess(true)
        .mixedMode(MixedMode.Compatible)
        // 对齐 iOS WKWebView：让 prefers-color-scheme 自动跟随系统深浅色，但禁用系统强制反色破坏页面配色
        .darkMode(WebDarkMode.Auto)
        .forceDarkAccess(false)
        .backgroundColor(this.colorMode === 'dark' ? '#0F172A' : $r('app.color.start_window_background'))
        .javaScriptOnDocumentStart([
          {
            script: buildOhosBridgeBootstrapScript(),
            // 按 ArkWeb web.d.ts 规则 5：自定义非 HTTP(S) 协议必须以 `://` 结尾，否则整条 scriptRules 失效
            scriptRules: [`${HARMONY_SCHEME}://`]
          }
        ])
        .javaScriptProxy({
          object: this.jsBridge,
          name: JS_BRIDGE_NATIVE_NAME,
          methodList: JS_BRIDGE_SYNC_METHODS,
          asyncMethodList: JS_BRIDGE_ASYNC_METHODS,
          controller: this.webController
        })
        .onControllerAttached(() => {
          const ctx = SystemCapabilities.getContext();
          if (ctx) {
            this.nativeSchemeAttached = NativeCoreBridge.attachNativeSchemeHandler(
              HARMONY_WEB_TAG,
              ctx.resourceManager
            );
          }
          if (!this.nativeSchemeAttached && this.schemeHandler) {
            this.webController.setWebSchemeHandler(HARMONY_SCHEME, this.schemeHandler);
          }
        })
        .onPageBegin(() => {
          this.jsBridge.detachMessagePort();
          try {
            this.webController.runJavaScript(buildOhosBridgeBootstrapScript());
          } catch {
            // 忽略早期未挂载异常
          }
          this.syncSafeAreaCssVariables();
        })
        .onPageEnd(() => {
          this.setupBridgeMessagePort();
          this.syncSafeAreaCssVariables();
          const ctx = SystemCapabilities.getContext();
          if (ctx && !this.nativeSchemeAttached) {
            prewarmHarmonyStaticAssets(ctx);
          }
        })
        .onLoadIntercept((event) => {
          const targetUrl = event.data.getRequestUrl();
          if (
            targetUrl.startsWith(`${HARMONY_ORIGIN}/`) ||
            targetUrl === HARMONY_ORIGIN ||
            targetUrl.startsWith('about:') ||
            targetUrl.startsWith('data:') ||
            targetUrl.startsWith('blob:')
          ) {
            return false;
          }
          if (event.data.isMainFrame() && isAllowedExternalUrl(targetUrl)) {
            SystemCapabilities.openExternalUrl(targetUrl);
            return true;
          }
          return false;
        })
    }
    .width('100%')
    .height('100%')
    .backgroundColor(this.colorMode === 'dark' ? '#0F172A' : $r('app.color.start_window_background'))
  }
}
