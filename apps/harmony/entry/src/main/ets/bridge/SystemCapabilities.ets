/**
 * HarmonyOS NEXT 原生系统能力封装（#1500）。
 *
 * 覆盖 Phase 2 基础宿主能力：外链安全拉起、窗口常亮、版本查询、分享与退出。
 * 遵循最小权限原则，仅调用系统标准 Want / Window / BundleManager API。
 */
import { common, Want } from '@kit.AbilityKit';
import { bundleManager } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

const ALLOWED_EXTERNAL_SCHEMES: string[] = [
  'http://',
  'https://',
  'mailto:',
  'tel:',
  'weixin://',
  'wechat://'
];

export function isAllowedExternalUrl(rawUrl: string): boolean {
  const trimmed = rawUrl.trim().toLowerCase();
  if (trimmed.length === 0) {
    return false;
  }
  for (let i = 0; i < ALLOWED_EXTERNAL_SCHEMES.length; i++) {
    if (trimmed.startsWith(ALLOWED_EXTERNAL_SCHEMES[i])) {
      return true;
    }
  }
  return false;
}

export class SystemCapabilities {
  private static abilityContext: common.UIAbilityContext | null = null;
  private static mainWindow: window.Window | null = null;

  public static attachContext(context: common.UIAbilityContext): void {
    SystemCapabilities.abilityContext = context;
  }

  public static attachWindow(win: window.Window): void {
    SystemCapabilities.mainWindow = win;
  }

  public static getContext(): common.UIAbilityContext | null {
    return SystemCapabilities.abilityContext;
  }

  public static async openExternalUrl(rawUrl: string): Promise<boolean> {
    const target = rawUrl.trim();
    if (!isAllowedExternalUrl(target)) {
      return false;
    }
    const ctx = SystemCapabilities.abilityContext;
    if (!ctx) {
      return false;
    }
    try {
      const want: Want = {
        action: 'ohos.want.action.viewData',
        entities: ['entity.system.browsable'],
        uri: target
      };
      await ctx.startAbility(want);
      return true;
    } catch {
      return false;
    }
  }

  public static async keepScreenOn(enable: boolean): Promise<boolean> {
    const win = SystemCapabilities.mainWindow;
    if (!win) {
      return false;
    }
    try {
      await win.setWindowKeepScreenOn(enable);
      return true;
    } catch {
      return false;
    }
  }

  public static async shareLinkOrFile(target: string, title?: string): Promise<boolean> {
    const trimmed = target.trim();
    if (trimmed.length === 0) {
      return false;
    }
    if (isAllowedExternalUrl(trimmed)) {
      return await SystemCapabilities.openExternalUrl(trimmed);
    }
    const ctx = SystemCapabilities.abilityContext;
    if (!ctx) {
      return false;
    }
    try {
      const want: Want = {
        action: 'ohos.want.action.sendData',
        uri: trimmed,
        parameters: {
          title: title ?? 'Mini-HBUT'
        }
      };
      await ctx.startAbility(want);
      return true;
    } catch {
      return false;
    }
  }

  public static getAppVersion(): string {
    try {
      const info = bundleManager.getBundleInfoForSelfSync(
        bundleManager.BundleFlag.GET_BUNDLE_INFO_DEFAULT
      );
      if (info && info.versionName && info.versionName.length > 0) {
        return info.versionName;
      }
    } catch {
      // 忽略异常并回退默认版本号
    }
    return '1.5.0';
  }

  public static async exitApp(): Promise<void> {
    const ctx = SystemCapabilities.abilityContext;
    if (!ctx) {
      return;
    }
    try {
      await ctx.terminateSelf();
    } catch {
      // 忽略系统拒绝退出时的异常
    }
  }
}
