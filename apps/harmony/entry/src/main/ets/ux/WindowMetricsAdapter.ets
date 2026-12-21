/**
 * HarmonyOS NEXT 深色模式状态栏协同与折叠屏/平板大屏安全区窗口适配器（#1503）。
 *
 * 对齐华为应用市场 AGC 云测试 UX 验收项：
 * 1. 自动跟随系统浅/深色模式（`ConfigurationConstant.ColorMode`），同步状态栏与底部导航图标反差色，
 *    避免深色模式下状态栏文字/图标反差缺失；
 * 2. 实时监听 `avoidAreaChange`（系统状态栏、手势导航条、横屏/折叠屏挖孔 `TYPE_CUTOUT`）与
 *    `windowSizeChange`，向 `AppStorage` 写入四向安全区与响应式布局断点（`compact` / `medium` / `expanded`），
 *    供 ArkWeb 主页面注入 CSS 安全区变量与折叠屏/平板大屏自适应布局。
 */
import { ConfigurationConstant } from '@kit.AbilityKit';
import { window } from '@kit.ArkUI';

export const APP_STORAGE_SAFE_TOP_VP: string = 'miniHbutSafeTopVp';
export const APP_STORAGE_SAFE_BOTTOM_VP: string = 'miniHbutSafeBottomVp';
export const APP_STORAGE_SAFE_LEFT_VP: string = 'miniHbutSafeLeftVp';
export const APP_STORAGE_SAFE_RIGHT_VP: string = 'miniHbutSafeRightVp';
export const APP_STORAGE_BREAKPOINT: string = 'miniHbutLayoutBreakpoint';
export const APP_STORAGE_COLOR_MODE: string = 'miniHbutColorMode';

export type LayoutBreakpoint = 'compact' | 'medium' | 'expanded';

export function resolveLayoutBreakpoint(widthVp: number): LayoutBreakpoint {
  if (widthVp >= 840) {
    return 'expanded';
  }
  if (widthVp >= 600) {
    return 'medium';
  }
  return 'compact';
}

export class WindowMetricsAdapter {
  private static activeWindow: window.Window | null = null;

  public static attachMainWindow(
    win: window.Window,
    initialColorMode?: ConfigurationConstant.ColorMode
  ): void {
    WindowMetricsAdapter.activeWindow = win;
    win.setWindowLayoutFullScreen(true).catch(() => {
      // 忽略部分设备窗口策略不支持全屏时的异常
    });

    WindowMetricsAdapter.applyColorMode(initialColorMode);
    WindowMetricsAdapter.syncAvoidAreas(win);
    WindowMetricsAdapter.syncWindowSize(win);

    win.on('avoidAreaChange', () => {
      WindowMetricsAdapter.syncAvoidAreas(win);
    });
    win.on('windowSizeChange', (size: window.Size) => {
      const widthVp = Math.max(0, px2vp(size.width));
      AppStorage.setOrCreate<string>(APP_STORAGE_BREAKPOINT, resolveLayoutBreakpoint(widthVp));
      WindowMetricsAdapter.syncAvoidAreas(win);
    });
  }

  public static detachMainWindow(): void {
    WindowMetricsAdapter.activeWindow = null;
  }

  public static applyColorMode(colorMode?: ConfigurationConstant.ColorMode): void {
    const isDark = colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    AppStorage.setOrCreate<string>(APP_STORAGE_COLOR_MODE, isDark ? 'dark' : 'light');

    const win = WindowMetricsAdapter.activeWindow;
    if (!win) {
      return;
    }
    const barProps: window.SystemBarProperties = {
      statusBarColor: '#00000000',
      navigationBarColor: '#00000000',
      statusBarContentColor: isDark ? '#F8FAFC' : '#0F172A',
      navigationBarContentColor: isDark ? '#F8FAFC' : '#0F172A'
    };
    win.setWindowSystemBarProperties(barProps).catch(() => {
      // 忽略不支持透明状态栏的设备异常
    });
  }

  private static syncAvoidAreas(win: window.Window): void {
    try {
      const systemArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_SYSTEM);
      const navArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_NAVIGATION_INDICATOR);
      const cutoutArea = win.getWindowAvoidArea(window.AvoidAreaType.TYPE_CUTOUT);

      const topVp = Math.max(
        0,
        px2vp(systemArea.topRect.height),
        px2vp(cutoutArea.topRect.height)
      );
      const bottomVp = Math.max(0, px2vp(navArea.bottomRect.height));
      const leftVp = Math.max(0, px2vp(cutoutArea.leftRect.width));
      const rightVp = Math.max(0, px2vp(cutoutArea.rightRect.width));

      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_TOP_VP, topVp);
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_BOTTOM_VP, bottomVp);
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_LEFT_VP, leftVp);
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_RIGHT_VP, rightVp);
    } catch {
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_TOP_VP, 0);
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_BOTTOM_VP, 0);
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_LEFT_VP, 0);
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_RIGHT_VP, 0);
    }
  }

  private static syncWindowSize(win: window.Window): void {
    try {
      const props = win.getWindowProperties();
      const widthVp = Math.max(0, px2vp(props.windowRect.width));
      AppStorage.setOrCreate<string>(APP_STORAGE_BREAKPOINT, resolveLayoutBreakpoint(widthVp));
    } catch {
      AppStorage.setOrCreate<string>(APP_STORAGE_BREAKPOINT, 'compact');
    }
  }
}
