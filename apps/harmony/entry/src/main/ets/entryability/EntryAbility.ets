/**
 * Mini-HBUT HarmonyOS NEXT 主入口 UIAbility（Stage 模型，#1500）。
 *
 * 生命周期职责：
 * 1. `onCreate`：绑定 `UIAbilityContext`，注册原生 `HostBridge` 回调，使用沙箱 `filesDir` / `cacheDir`
 *    初始化 Rust 核心与内存态 Scheme 路由器；
 * 2. `onWindowStageCreate`：启用沉浸式全屏与状态栏/底部导航安全区实时监听，同步写入 `AppStorage`
 *    供主页面 ArkWeb 注入 CSS 安全区变量，并加载 `pages/Index`。
 */
import { AbilityConstant, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { dispatchEventToWeb } from '../bridge/JsBridgeProxy';
import { HostBridgeOperation, NativeCoreBridge } from '../bridge/NativeCoreBridge';
import { HARMONY_ORIGIN } from '../bridge/SchemeRouter';
import { SystemCapabilities } from '../bridge/SystemCapabilities';
import { HardwareSecretStore } from '../security/HardwareSecretStore';
import { HuksKeyGuard } from '../security/HuksKeyGuard';

export const APP_STORAGE_SAFE_TOP_VP: string = 'miniHbutSafeTopVp';
export const APP_STORAGE_SAFE_BOTTOM_VP: string = 'miniHbutSafeBottomVp';

export default class EntryAbility extends UIAbility {
  private static activeWebController: webview.WebviewController | null = null;

  public static bindWebController(controller: webview.WebviewController | null): void {
    EntryAbility.activeWebController = controller;
  }

  onCreate(_want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    SystemCapabilities.attachContext(this.context);

    // 1. 预热 HUKS TEE 硬件根密钥并率先向 Rust 核心注册硬件级持久化 SecretStore（Asset Store Kit）
    //    确保 initCore 时 secret_store_persistent 即刻为 true，冷启动即可安全回读加密凭据与主密钥。
    HuksKeyGuard.ensureRootKeyReady().catch(() => {
      // HUKS 根密钥预热失败不阻塞应用启动，Asset Store Kit 自身仍具备系统 TEE 保护
    });
    NativeCoreBridge.registerSecretStoreBridge(
      (opJson: string): string => HardwareSecretStore.handleBridgeOperation(opJson),
      true
    );

    // 2. 注册原生宿主能力回调（外链、事件推送等）
    NativeCoreBridge.registerHostBridge((op: HostBridgeOperation): string => {
      if (op.op === 'open_external_url' && op.url) {
        SystemCapabilities.openExternalUrl(op.url);
        return JSON.stringify({ ok: true });
      }
      if (op.op === 'emit_event' && op.event) {
        dispatchEventToWeb(
          EntryAbility.activeWebController,
          op.event,
          op.payloadJson ?? '{}'
        );
        return JSON.stringify({ ok: true });
      }
      return JSON.stringify({
        ok: false,
        error: `HarmonyOS Phase 2 宿主桥暂未接入操作: ${op.op}`
      });
    });

    NativeCoreBridge.initCore(
      this.context.filesDir,
      this.context.cacheDir,
      [HARMONY_ORIGIN]
    );
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    windowStage.getMainWindow((err, win) => {
      if (err.code || !win) {
        return;
      }
      SystemCapabilities.attachWindow(win);
      this.configureImmersiveWindow(win);
    });

    windowStage.loadContent('pages/Index', () => {
      // 主页面加载完成
    });
  }

  private configureImmersiveWindow(win: window.Window): void {
    win.setWindowLayoutFullScreen(true).catch(() => {
      // 忽略部分设备窗口策略不支持全屏时的异常
    });

    const syncAvoidAreas = (): void => {
      try {
        const systemArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
        const navArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
        const topVp = Math.max(0, px2vp(systemArea.topRect.height));
        const bottomVp = Math.max(0, px2vp(navArea.bottomRect.height));
        AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_TOP_VP, topVp);
        AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_BOTTOM_VP, bottomVp);
      } catch {
        AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_TOP_VP, 0);
        AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_BOTTOM_VP, 0);
      }
    };

    syncAvoidAreas();
    win.on('avoidAreaChange', () => {
      syncAvoidAreas();
    });
  }

  onDestroy(): void {
    EntryAbility.bindWebController(null);
  }
}
