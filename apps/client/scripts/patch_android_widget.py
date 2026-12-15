#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""
将今日课程桌面小组件注入 Tauri 生成的 Android 工程。

在 `npm run tauri android init` 之后、构建之前执行。
将 android/app/src/main/ 下的 widget 相关文件复制到 src-tauri/gen/android/app/src/main/，
并 patch AndroidManifest.xml 注册 receiver + service。

注意：widget 周期刷新依赖 AndroidX WorkManager，脚本会同步补齐依赖。
"""

from __future__ import annotations

import shutil
import sys
from pathlib import Path

PROJECT_DIR = Path(__file__).resolve().parent.parent
CAPACITOR_ANDROID = PROJECT_DIR / "android" / "app" / "src" / "main"
TAURI_ANDROID = PROJECT_DIR / "src-tauri" / "gen" / "android" / "app" / "src" / "main"


def copy_widget_sources():
    """复制 Kotlin 源文件到 Tauri 生成的 Android 工程。"""
    src_dir = CAPACITOR_ANDROID / "java" / "com" / "hbut" / "mini" / "widget"
    dst_dir = TAURI_ANDROID / "java" / "com" / "hbut" / "mini" / "widget"

    if not src_dir.exists():
        print(f"[WARN] Widget source dir not found: {src_dir}")
        return False

    dst_dir.mkdir(parents=True, exist_ok=True)
    count = 0
    for kt_file in src_dir.glob("*.kt"):
        shutil.copy2(kt_file, dst_dir / kt_file.name)
        count += 1
        print(f"  [COPY] {kt_file.name}")

    print(f"[OK] Copied {count} Kotlin widget files")
    return count > 0


def copy_native_sources():
    """复制 Tauri Android 可直接编译的原生源码（#616：仅 Widget 相关，无保活类）。"""
    source_files: list[str] = []
    # #616：旧 KeepAliveForegroundService / BootCompletedReceiver / Headless /
    # Capacitor-only 插件类一律视为 stale，从生成的 Tauri 工程中移除
    # （widget 自身为 Kotlin，由 copy_widget_sources 复制）。
    stale_capacitor_sources = [
        "java/com/hbut/mini/KeepAliveForegroundService.java",
        "java/com/hbut/mini/BootCompletedReceiver.java",
        "java/com/hbut/mini/HBUTNativePlugin.java",
        "java/com/hbut/mini/MiniHbutWidgetPlugin.java",
        "java/com/hbut/mini/BackgroundFetchHeadlessTask.java",
    ]
    for rel_path in stale_capacitor_sources:
        stale = TAURI_ANDROID / rel_path
        if stale.exists():
            stale.unlink()
            print(f"  [REMOVE] stale Capacitor-only source {rel_path}")

    count = 0
    for rel_path in source_files:
        src = CAPACITOR_ANDROID / rel_path
        dst = TAURI_ANDROID / rel_path
        if not src.exists():
            print(f"  [SKIP] {rel_path} (not found)")
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        count += 1
        print(f"  [COPY] {rel_path}")
    print(f"[OK] Copied {count} native Android files")
    return True


def copy_widget_resources():
    """复制 widget 相关的 XML 资源文件。"""
    resource_files = [
        "res/xml/appwidget_today_courses.xml",
        "res/xml/appwidget_electricity.xml",
        "res/xml/appwidget_exam.xml",
        "res/layout/widget_today_courses_4x2.xml",
        "res/layout/widget_today_courses_2x2.xml",
        "res/layout/widget_today_courses_4x1.xml",
        "res/layout/widget_item_course_row.xml",
        "res/layout/widget_electricity.xml",
        "res/layout/widget_exam.xml",
        "res/values/strings_widget.xml",
        "res/values/colors_widget.xml",
        "res/values-night/colors_widget.xml",
        "res/values-v31/colors_widget.xml",
        "res/values-night-v31/colors_widget.xml",
        "res/drawable/widget_background.xml",
        "res/drawable/widget_background_light.xml",
        "res/drawable/widget_background_dark.xml",
        "res/drawable-night/widget_background.xml",
        "res/drawable-v31/widget_background.xml",
        "res/drawable/widget_preview_today_courses.xml",
        "res/drawable/widget_badge_bg.xml",
        "res/drawable/widget_period_badge.xml",
        "res/drawable/widget_dot_accent.xml",
        "res/drawable/widget_capsule_accent.xml",
        "res/drawable/widget_capsule_period.xml",
        "res/drawable/widget_capsule_location.xml",
        "res/drawable/ic_stat_mini_hbut.xml",
        # #1029：毛玻璃 UI 图标（日历 / 时间 / 地点 / 电费 / 考试 / 日程）
        "res/drawable/ic_widget_calendar.xml",
        "res/drawable/ic_widget_clock.xml",
        "res/drawable/ic_widget_location.xml",
        "res/drawable/ic_widget_bolt.xml",
        "res/drawable/ic_widget_exam.xml",
        "res/drawable/ic_widget_event.xml",
    ]

    count = 0
    for rel_path in resource_files:
        src = CAPACITOR_ANDROID / rel_path
        dst = TAURI_ANDROID / rel_path
        if not src.exists():
            print(f"  [SKIP] {rel_path} (not found)")
            continue
        dst.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(src, dst)
        count += 1

    print(f"[OK] Copied {count} resource files")
    return count > 0


def patch_manifest():
    """在 Tauri 生成的 AndroidManifest.xml 中注册 widget receiver 和 service。"""
    manifest_path = TAURI_ANDROID / "AndroidManifest.xml"
    if not manifest_path.exists():
        print(f"[WARN] AndroidManifest.xml not found: {manifest_path}")
        return False

    text = manifest_path.read_text(encoding="utf-8")

    # #616：清理旧版脚本注入的保活 service / BOOT receiver 与对应权限
    # （旧生成的 Tauri 工程升级时幂等移除，防止残留类引用导致构建失败）。
    stale_blocks = [
        '''        <service
            android:name=".KeepAliveForegroundService"
            android:enabled="true"
            android:exported="false"
            android:foregroundServiceType="dataSync" />''',
        '''        <receiver
            android:name=".BootCompletedReceiver"
            android:enabled="true"
            android:exported="true">
            <intent-filter>
                <action android:name="android.intent.action.BOOT_COMPLETED" />
                <action android:name="android.intent.action.MY_PACKAGE_REPLACED" />
            </intent-filter>
        </receiver>''',
    ]
    for block in stale_blocks:
        if block in text:
            text = text.replace(block, "", 1)
            print("  [REMOVE] stale KeepAlive/BootCompleted manifest entry")
    for stale_perm in (
        "android.permission.RECEIVE_BOOT_COMPLETED",
        "android.permission.WAKE_LOCK",
        "android.permission.FOREGROUND_SERVICE",
        "android.permission.FOREGROUND_SERVICE_DATA_SYNC",
    ):
        text = text.replace(f'    <uses-permission android:name="{stale_perm}" />\n', "")

    before_application = '    <uses-permission android:name="android.permission.INTERNET" />\n\n    <application'
    if before_application in text:
        # #616：POST_NOTIFICATIONS / REQUEST_IGNORE_BATTERY_OPTIMIZATIONS 保留；
        # RECEIVE_BOOT_COMPLETED / FOREGROUND_SERVICE* / WAKE_LOCK 已随旧
        # BootCompletedReceiver / KeepAliveForegroundService 退役，不再注入。
        required_permissions = [
            "android.permission.POST_NOTIFICATIONS",
            "android.permission.REQUEST_IGNORE_BATTERY_OPTIMIZATIONS",
        ]
        inserts = ""
        for perm in required_permissions:
            if f'android:name="{perm}"' not in text:
                inserts += f'    <uses-permission android:name="{perm}" />\n'
        if inserts:
            text = text.replace(
                before_application,
                '    <uses-permission android:name="android.permission.INTERNET" />\n' + inserts + "\n    <application",
                1,
            )

    application_entries = []
    if "TodayCoursesProvider" not in text:
        application_entries.append('''
        <!-- 今日课程小组件 Provider -->
        <receiver
            android:name="com.hbut.mini.widget.TodayCoursesProvider"
            android:exported="true"
            android:label="@string/widget_today_courses_title">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="com.hbut.mini.widget.ACTION_REFRESH" />
                <action android:name="android.intent.action.DATE_CHANGED" />
                <action android:name="android.intent.action.TIME_SET" />
                <action android:name="android.intent.action.TIMEZONE_CHANGED" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/appwidget_today_courses" />
        </receiver>''')

    # #881：旧的 Tauri 生成工程可能已经有 TodayCoursesProvider，但缺少跨天相关 action。
    # 以自定义刷新 action 为稳定锚点做幂等补丁，确保升级后无需重新 init Android 工程。
    today_refresh_action = '                <action android:name="com.hbut.mini.widget.ACTION_REFRESH" />'
    if today_refresh_action in text:
        extra_today_actions = [
            "android.intent.action.DATE_CHANGED",
            "android.intent.action.TIME_SET",
            "android.intent.action.TIMEZONE_CHANGED",
        ]
        missing_actions = [
            action for action in extra_today_actions
            if f'android:name="{action}"' not in text
        ]
        if missing_actions:
            injected = today_refresh_action + "".join(
                f'\n                <action android:name="{action}" />'
                for action in missing_actions
            )
            text = text.replace(today_refresh_action, injected, 1)
            print("  [PATCH] TodayCoursesProvider date/time refresh actions")

    if "ElectricityWidgetProvider" not in text:
        application_entries.append('''
        <!-- 电费小组件 Provider -->
        <receiver
            android:name="com.hbut.mini.widget.ElectricityWidgetProvider"
            android:exported="true"
            android:label="@string/widget_electricity_title">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="com.hbut.mini.widget.ACTION_ELECTRICITY_REFRESH" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/appwidget_electricity" />
        </receiver>''')

    if "ExamWidgetProvider" not in text:
        application_entries.append('''
        <!-- 考试安排小组件 Provider -->
        <receiver
            android:name="com.hbut.mini.widget.ExamWidgetProvider"
            android:exported="true"
            android:label="@string/widget_exam_title">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
                <action android:name="com.hbut.mini.widget.ACTION_EXAM_REFRESH" />
            </intent-filter>
            <meta-data
                android:name="android.appwidget.provider"
                android:resource="@xml/appwidget_exam" />
        </receiver>''')

    if "TodayCoursesRemoteViewsService" not in text:
        application_entries.append('''
        <!-- 今日课程小组件 RemoteViewsService -->
        <service
            android:name="com.hbut.mini.widget.TodayCoursesRemoteViewsService"
            android:permission="android.permission.BIND_REMOTEVIEWS"
            android:exported="false" />''')

    if application_entries and "</application>" in text:
        widget_xml = "\n".join(application_entries) + "\n"
        text = text.replace("</application>", widget_xml + "\n    </application>")
    elif application_entries:
        print("[WARN] Could not find </application> tag in manifest")
        return False

    if 'android:scheme="minihbut"' not in text:
        deep_link_filter = '''
            <!-- Deep link: minihbut://schedule -->
            <intent-filter android:autoVerify="false">
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="minihbut" android:host="schedule" />
            </intent-filter>
'''
        text = text.replace("</activity>", deep_link_filter + "        </activity>", 1)

    manifest_path.write_text(text, encoding="utf-8")
    print("[OK] Patched AndroidManifest.xml with widget/background entries + deep link")
    return True


def patch_gradle_dependencies():
    """补齐 Tauri Android 工程中的 WorkManager 依赖。"""
    generated_app_dir = TAURI_ANDROID.parents[1]
    candidates = [
        generated_app_dir / "build.gradle.kts",
        generated_app_dir / "build.gradle",
        TAURI_ANDROID.parent / "build.gradle.kts",
        TAURI_ANDROID.parent / "build.gradle",
    ]
    patched = False
    for gradle_path in candidates:
        if not gradle_path.exists():
            continue
        text = gradle_path.read_text(encoding="utf-8")
        if "androidx.work:work-runtime-ktx" in text:
            print(f"[OK] WorkManager dependency already exists in {gradle_path.name}")
            return True
        if "dependencies {" not in text:
            continue
        if gradle_path.suffix == ".kts":
            dep = '    implementation("androidx.work:work-runtime-ktx:2.9.0")\n'
        else:
            dep = "    implementation 'androidx.work:work-runtime-ktx:2.9.0'\n"
        text = text.replace("dependencies {", "dependencies {\n" + dep, 1)
        gradle_path.write_text(text, encoding="utf-8")
        print(f"[OK] Added WorkManager dependency to {gradle_path.name}")
        patched = True
        break
    if not patched:
        print("[WARN] Could not patch WorkManager dependency; Gradle file not found or unsupported")
    return patched


def patch_activity_context(text: str) -> str:
    """Attach the process ApplicationContext before Tauri starts restoring accounts."""
    class_marker = "class MainActivity : TauriActivity() {"
    super_marker = "super.onCreate(savedInstanceState)"
    declaration = "private external fun initNdkContext(activity: android.app.Activity)"
    call = "initNdkContext(this)"
    marker = "// Mini-HBUT application context"
    init = f'{marker}\n    System.loadLibrary("hbut_helper_lib")\n    {call}\n    {super_marker}'
    if text.count(class_marker) != 1 or text.count(super_marker) != 1:
        raise ValueError("Unexpected MainActivity structure")
    if marker in text:
        if init not in text or text.count(call) != 1 or text.count(declaration) != 1:
            raise ValueError("Incomplete Android context installation")
        return text
    # Upgrade an already generated project with the previous post-onCreate hook.
    old_hook = (
        "\n\n    // #1029：TauriActivity 完成 attach 后注入 JNI 上下文；\n"
        "    // 失败只让 Widget 桥返回可诊断错误，不影响 App 启动。\n"
        "    " + call
    )
    text = text.replace(old_hook, "")
    if call in text or text.count(declaration) > 1:
        raise ValueError("Conflicting Android context hook")
    if declaration not in text:
        text = text.replace(class_marker, f"{class_marker}\n  {declaration}\n", 1)
    return text.replace(super_marker, init, 1)


def patch_main_activity_ndk_context() -> bool:
    path = TAURI_ANDROID / "java/com/hbut/mini/MainActivity.kt"
    text = path.read_text(encoding="utf-8")
    updated = patch_activity_context(text)
    if text != updated:
        path.write_text(updated, encoding="utf-8")
        print("[OK] Installed Android application context before Tauri startup")
    return True


def main() -> int:
    print("=" * 60)
    print("Patch Tauri Android project with Widget support")
    print("=" * 60)

    if not TAURI_ANDROID.exists():
        print(f"[ERROR] Tauri Android project not found: {TAURI_ANDROID}")
        print("  Run 'npm run tauri android init' first.")
        return 1

    if not CAPACITOR_ANDROID.exists():
        print(f"[ERROR] Capacitor Android source not found: {CAPACITOR_ANDROID}")
        return 1

    ok = True
    ok = copy_native_sources() and ok
    ok = copy_widget_sources() and ok
    ok = copy_widget_resources() and ok
    ok = patch_manifest() and ok
    ok = patch_gradle_dependencies() and ok
    ok = patch_main_activity_ndk_context() and ok

    if ok:
        print("\n[OK] All widget patches applied successfully.")
    else:
        print("\n[WARN] Some patches may have failed, check output above.")

    return 0


if __name__ == "__main__":
    sys.exit(main())
