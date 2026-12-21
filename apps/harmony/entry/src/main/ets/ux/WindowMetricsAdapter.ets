/**
 * HarmonyOS NEXT 深色模式状态栏协同与折叠屏/平板大屏安全区窗口适配器（#1503）。
 *
 * 对齐华为应用市场 AGC 云测试 UX 验收项与 Android HbutSystemBars 一致体验：
 * 1. 支持跟随系统浅/深色模式（`ConfigurationConstant.ColorMode`）以及接收前端实际渲染主题
 *    （`setSystemBarTone('light' | 'dark')`），杜绝「浅色页面出现白色状态栏字」的白底白字反差缺失；
 * 2. 在 `loadContent` 与 `setWindowLayoutFullScreen(true)` 完成后通过 `win.getUIContext().px2vp()`
 *    精准换算状态栏、底部手势导航条及横屏/折叠屏挖孔（`TYPE_CUTOUT`）安全区，写入 `AppStorage`
 *    供 ArkWeb 主页面注入 `--harmony-safe-*` CSS 变量与布局断点（`compact` / `medium` / `expanded`）。
 */
import { ConfigurationConstant } from '@kit.AbilityKit';
import { display, window } from '@kit.ArkUI';

export const APP_STORAGE_SAFE_TOP_VP: string = 'miniHbutSafeTopVp';
export const APP_STORAGE_SAFE_BOTTOM_VP: string = 'miniHbutSafeBottomVp';
export const APP_STORAGE_SAFE_LEFT_VP: string = 'miniHbutSafeLeftVp';
export const APP_STORAGE_SAFE_RIGHT_VP: string = 'miniHbutSafeRightVp';
export const APP_STORAGE_BREAKPOINT: string = 'miniHbutLayoutBreakpoint';
export const APP_STORAGE_COLOR_MODE: string = 'miniHbutColorMode';

export type LayoutBreakpoint = 'compact' | 'medium' | 'expanded';
export type SystemBarTone = 'light' | 'dark';

export function resolveLayoutBreakpoint(widthVp: number): LayoutBreakpoint {
  if (widthVp >= 840) {
    return 'expanded';
  }
  if (widthVp >= 600) {
    return 'medium';
  }
  return 'compact';
}

function convertPxToVp(win: window.Window, pxValue: number): number {
  if (!Number.isFinite(pxValue) || pxValue <= 0) {
    return 0;
  }
  try {
    const uiContext = win.getUIContext();
    const converted = uiContext.px2vp(pxValue);
    if (Number.isFinite(converted) && converted >= 0) {
      return converted;
    }
  } catch {
    // 非组件阶段若 UIContext 尚未就绪则退回 display.densityPixels 计算
  }
  try {
    const density = display.getDefaultDisplaySync().densityPixels;
    if (Number.isFinite(density) && density > 0) {
      return pxValue / density;
    }
  } catch {
    // 忽略 display 查询异常
  }
  try {
    return px2vp(pxValue);
  } catch {
    return 0;
  }
}

export class WindowMetricsAdapter {
  private static activeWindow: window.Window | null = null;
  private static activeTone: SystemBarTone = 'light';
  private static hasExplicitWebTone: boolean = false;

  public static attachMainWindow(
    win: window.Window,
    initialColorMode?: ConfigurationConstant.ColorMode
  ): void {
    WindowMetricsAdapter.activeWindow = win;
    if (!WindowMetricsAdapter.hasExplicitWebTone) {
      const initialDark = initialColorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
      WindowMetricsAdapter.activeTone = initialDark ? 'dark' : 'light';
    }
    AppStorage.setOrCreate<string>(APP_STORAGE_COLOR_MODE, WindowMetricsAdapter.activeTone);

    win.setWindowLayoutFullScreen(true)
      .then(() => {
        WindowMetricsAdapter.applyWindowSystemBarProperties(win, WindowMetricsAdapter.activeTone);
        WindowMetricsAdapter.syncAvoidAreas(win);
        WindowMetricsAdapter.syncWindowSize(win);
      })
      .catch(() => {
        WindowMetricsAdapter.applyWindowSystemBarProperties(win, WindowMetricsAdapter.activeTone);
        WindowMetricsAdapter.syncAvoidAreas(win);
        WindowMetricsAdapter.syncWindowSize(win);
      });

    // 同步先刷新一轮，避免首帧闪跳
    WindowMetricsAdapter.applyWindowSystemBarProperties(win, WindowMetricsAdapter.activeTone);
    WindowMetricsAdapter.syncAvoidAreas(win);
    WindowMetricsAdapter.syncWindowSize(win);

    win.on('avoidAreaChange', () => {
      WindowMetricsAdapter.syncAvoidAreas(win);
    });
    win.on('windowSizeChange', (size: window.Size) => {
      const widthVp = Math.max(0, convertPxToVp(win, size.width));
      AppStorage.setOrCreate<string>(APP_STORAGE_BREAKPOINT, resolveLayoutBreakpoint(widthVp));
      WindowMetricsAdapter.syncAvoidAreas(win);
    });
  }

  public static detachMainWindow(): void {
    WindowMetricsAdapter.activeWindow = null;
  }

  public static applyColorMode(colorMode?: ConfigurationConstant.ColorMode): void {
    const isDark = colorMode === ConfigurationConstant.ColorMode.COLOR_MODE_DARK;
    const tone: SystemBarTone = isDark ? 'dark' : 'light';
    if (!WindowMetricsAdapter.hasExplicitWebTone) {
      WindowMetricsAdapter.activeTone = tone;
    }
    AppStorage.setOrCreate<string>(APP_STORAGE_COLOR_MODE, WindowMetricsAdapter.activeTone);
    const win = WindowMetricsAdapter.activeWindow;
    if (win) {
      WindowMetricsAdapter.applyWindowSystemBarProperties(win, WindowMetricsAdapter.activeTone);
    }
  }

  /**
   * 接收前端实际生效的浅/深色主题（与 Android `HbutSystemBars.postMessage('dark' | 'light')` 对齐）：
   * - `'light'`：浅色页面背景 -> 深色状态栏图标文字 (`#0F172A`)；
   * - `'dark'`：深色页面背景 -> 浅色状态栏图标文字 (`#F8FAFC`)。
   */
  public static setSystemBarTone(rawTone: string): boolean {
    const normalized: SystemBarTone = rawTone === 'dark' ? 'dark' : 'light';
    WindowMetricsAdapter.hasExplicitWebTone = true;
    WindowMetricsAdapter.activeTone = normalized;
    AppStorage.setOrCreate<string>(APP_STORAGE_COLOR_MODE, normalized);

    const win = WindowMetricsAdapter.activeWindow;
    if (!win) {
      return false;
    }
    WindowMetricsAdapter.applyWindowSystemBarProperties(win, normalized);
    return true;
  }

  private static applyWindowSystemBarProperties(win: window.Window, tone: SystemBarTone): void {
    const isDark = tone === 'dark';
    const barProps: window.SystemBarProperties = {
      statusBarColor: '#00000000',
      navigationBarColor: '#00000000',
      statusBarContentColor: isDark ? '#F8FAFC' : '#0F172A',
      navigationBarContentColor: isDark ? '#F8FAFC' : '#0F172A',
      enableStatusBarAnimation: true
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
        convertPxToVp(win, systemArea.topRect.height),
        convertPxToVp(win, cutoutArea.topRect.height)
      );
      const bottomVp = Math.max(0, convertPxToVp(win, navArea.bottomRect.height));
      const leftVp = Math.max(0, convertPxToVp(win, cutoutArea.leftRect.width));
      const rightVp = Math.max(0, convertPxToVp(win, cutoutArea.rightRect.width));

      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_TOP_VP, Math.round(topVp));
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_BOTTOM_VP, Math.round(bottomVp));
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_LEFT_VP, Math.round(leftVp));
      AppStorage.setOrCreate<number>(APP_STORAGE_SAFE_RIGHT_VP, Math.round(rightVp));
    } catch {
      // 读取失败时保留已有安全区，不强行覆盖为 0
    }
  }

  private static syncWindowSize(win: window.Window): void {
    try {
      const props = win.getWindowProperties();
      const widthVp = Math.max(0, convertPxToVp(win, props.windowRect.width));
      AppStorage.setOrCreate<string>(APP_STORAGE_BREAKPOINT, resolveLayoutBreakpoint(widthVp));
    } catch {
      AppStorage.setOrCreate<string>(APP_STORAGE_BREAKPOINT, 'compact');
    }
  }
}
