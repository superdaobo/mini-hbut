/**
 * Mini-HBUT HarmonyOS NEXT 主入口 UIAbility（Stage 模型，#1500 / #1501 / #1502 / #1503）。
 *
 * 生命周期职责：
 * 1. `onCreate`：绑定 `UIAbilityContext`，捕获冷启动深链/通知点击意图，初始化硬件级安全凭据
 *    （Asset Store Kit + HUKS）与完整原生宿主能力（外链、桌面服务卡片、代理提醒、后台巡检、文件导出）
 *    后启动 Rust 核心与内存态 Scheme 路由器；
 * 2. `onNewWant`：热启动处理 `minihbut://` 深链与通知点击目标视图直达；
 * 3. `onWindowStageCreate` / `onConfigurationUpdate`：委托 `WindowMetricsAdapter` 管理沉浸式状态栏、
 *    浅/深色状态栏反差色同步及折叠屏/平板四向挖孔安全区与布局断点。
 */
import { AbilityConstant, Configuration, UIAbility, Want } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';
import { webview } from '@kit.ArkWeb';
import { BackgroundWorkController } from '../background/BackgroundSyncWorkAbility';
import { DeepLinkRouter } from '../bridge/DeepLinkRouter';
import { dispatchEventToWeb } from '../bridge/JsBridgeProxy';
import { HostBridgeOperation, NativeCoreBridge } from '../bridge/NativeCoreBridge';
import { HARMONY_ORIGIN, registerCustomSchemes } from '../bridge/SchemeRouter';
import { SystemCapabilities } from '../bridge/SystemCapabilities';
import { FileExportService } from '../export/FileExportService';
import {
  LocalNotificationPayload,
  ReminderNotificationService,
  ScheduleReminderPayload
} from '../notification/ReminderNotificationService';
import { HardwareSecretStore } from '../security/HardwareSecretStore';
import { HuksKeyGuard } from '../security/HuksKeyGuard';
import {
  APP_STORAGE_BREAKPOINT,
  APP_STORAGE_COLOR_MODE,
  APP_STORAGE_SAFE_BOTTOM_VP,
  APP_STORAGE_SAFE_LEFT_VP,
  APP_STORAGE_SAFE_RIGHT_VP,
  APP_STORAGE_SAFE_TOP_VP,
  WindowMetricsAdapter
} from '../ux/WindowMetricsAdapter';
import { WidgetSnapshotStore } from '../widget/WidgetSnapshotStore';

export {
  APP_STORAGE_BREAKPOINT,
  APP_STORAGE_COLOR_MODE,
  APP_STORAGE_SAFE_BOTTOM_VP,
  APP_STORAGE_SAFE_LEFT_VP,
  APP_STORAGE_SAFE_RIGHT_VP,
  APP_STORAGE_SAFE_TOP_VP
};

export const HARMONY_NOTIFICATION_ACTION_EVENT: string = 'harmony://notification-action';

interface CancelRemindersPayload {
  ids?: Array<number>;
}

function dispatchNotificationTargetIfPresent(
  want: Want | undefined | null,
  controller: webview.WebviewController | null
): void {
  const targetView = want?.parameters?.['targetView'];
  if (typeof targetView !== 'string' || targetView.trim().length === 0) {
    return;
  }
  dispatchEventToWeb(
    controller,
    HARMONY_NOTIFICATION_ACTION_EVENT,
    JSON.stringify({ targetView: targetView.trim() })
  );
}

export default class EntryAbility extends UIAbility {
  private static activeWebController: webview.WebviewController | null = null;

  public static bindWebController(controller: webview.WebviewController | null): void {
    EntryAbility.activeWebController = controller;
  }

  onCreate(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    // 尽早注册 minihbut-app 自定义安全 Scheme 与预热 ArkWeb 渲染引擎（须在首次创建 Web 组件前完成）
    try {
      registerCustomSchemes();
    } catch {
      // 兜底由 Index.aboutToAppear 再次幂等注册
    }
    try {
      webview.WebviewController.initializeWebEngine();
    } catch {
      // 部分预览/测试容器可能无需显式预热，忽略异常不阻塞冷启动
    }
    SystemCapabilities.attachContext(this.context);
    ReminderNotificationService.attachAbilityContext(this.context);
    BackgroundWorkController.attachContext(this.context);
    FileExportService.attachAbilityContext(this.context);

    // 0. 捕获冷启动 minihbut:// 深链（经白名单校验后入队，待 ArkWeb 挂载完毕消费）
    DeepLinkRouter.enqueueColdStartWant(want);

    // 1. 预热 HUKS TEE 硬件根密钥并率先向 Rust 核心注册硬件级持久化 SecretStore（Asset Store Kit）
    //    确保 initCore 时 secret_store_persistent 即刻为 true，冷启动即可安全回读加密凭据与主密钥。
    HuksKeyGuard.ensureRootKeyReady().catch(() => {
      // HUKS 根密钥预热失败不阻塞应用启动，Asset Store Kit 自身仍具备系统 TEE 保护
    });
    NativeCoreBridge.registerSecretStoreBridge(
      (opJson: string): string => HardwareSecretStore.handleBridgeOperation(opJson),
      true
    );

    // 2. 注册原生宿主能力回调（外链、通知/代理提醒、桌面服务卡片快照、事件推送）
    NativeCoreBridge.registerHostBridge((op: HostBridgeOperation): string => {
      if (op.op === 'open_external_url' && op.url) {
        SystemCapabilities.openExternalUrl(op.url);
        return JSON.stringify({ ok: true });
      }
      if (op.op === 'send_local_notification') {
        const notifyReq: LocalNotificationPayload = {
          title: op.title ?? '觅里校园',
          body: op.body ?? ''
        };
        if (op.payloadJson) {
          try {
            const parsed = JSON.parse(op.payloadJson) as Record<string, Object>;
            notifyReq.targetView = String(parsed['targetView'] ?? 'notifications');
            if (typeof parsed['id'] === 'number') {
              notifyReq.id = Number(parsed['id']);
            }
          } catch {
            notifyReq.targetView = op.payloadJson;
          }
        }
        ReminderNotificationService.sendLocalNotification(notifyReq).catch(() => {});
        return JSON.stringify({ ok: true });
      }
      if (op.op === 'schedule_local_notification' && op.payloadJson) {
        try {
          const req = JSON.parse(op.payloadJson) as ScheduleReminderPayload;
          ReminderNotificationService.scheduleLocalReminder(req).catch(() => {});
          return JSON.stringify({ ok: true });
        } catch (err) {
          return JSON.stringify({ ok: false, error: `解析定时提醒载荷失败: ${String(err)}` });
        }
      }
      if (op.op === 'cancel_local_notifications' && op.payloadJson) {
        try {
          const parsed = JSON.parse(op.payloadJson) as CancelRemindersPayload | Array<number>;
          const ids = Array.isArray(parsed) ? parsed : (parsed.ids ?? []);
          ReminderNotificationService.cancelLocalReminders(ids).catch(() => {});
          return JSON.stringify({ ok: true });
        } catch (err) {
          return JSON.stringify({ ok: false, error: `解析取消提醒 ID 失败: ${String(err)}` });
        }
      }
      if (op.op === 'write_widget_snapshot') {
        try {
          WidgetSnapshotStore.handleSnapshotFromCore(
            this.context,
            op.kind ?? 'refresh',
            op.payloadJson ?? ''
          );
          return JSON.stringify({ ok: true });
        } catch (err) {
          return JSON.stringify({
            ok: false,
            error: `桌面服务卡片快照写入失败: ${String(err)}`
          });
        }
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
        error: `HarmonyOS 宿主桥暂未接入操作: ${op.op}`
      });
    });

    NativeCoreBridge.initCore(
      this.context.filesDir,
      this.context.cacheDir,
      [HARMONY_ORIGIN]
    );
  }

  onNewWant(want: Want, _launchParam: AbilityConstant.LaunchParam): void {
    // 单例模式热启动唤醒：安全校验 minihbut:// 深链并实时推送至已挂载的 ArkWeb
    const handledDeepLink = DeepLinkRouter.handleWarmWant(want, EntryAbility.activeWebController);
    if (!handledDeepLink) {
      dispatchNotificationTargetIfPresent(want, EntryAbility.activeWebController);
    }
  }

  onConfigurationUpdate(newConfig: Configuration): void {
    WindowMetricsAdapter.applyColorMode(newConfig.colorMode);
  }

  onWindowStageCreate(windowStage: window.WindowStage): void {
    const attachWindow = (): void => {
      windowStage.getMainWindow((err, win) => {
        if (err.code || !win) {
          return;
        }
        SystemCapabilities.attachWindow(win);
        WindowMetricsAdapter.attachMainWindow(win, this.context.config.colorMode);
      });
    };

    // 先加载主页面，再在 loadContent 完成回调中配置沉浸式全屏与状态栏反差色，
    // 防止 loadContent 重置 systemBarProperties 回默认白字（#E5FFFFFF）。
    windowStage.loadContent('pages/Index', () => {
      attachWindow();
    });
  }

  onDestroy(): void {
    WindowMetricsAdapter.detachMainWindow();
    EntryAbility.bindWebController(null);
  }
}
