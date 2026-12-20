//! Android 小组件原生桥（#1029 / #1030）。
//!
//! 旧实现由 Rust 直接覆盖 Android SharedPreferences XML，与 Android 端内存缓存
//! 不一致，且在早期的 JNI 广播错误分支可能错误释放外部持有的 Context 引用。
//! 现在仅经 Android 官方 SharedPreferences API 提交数据；具体渲染仍由 Provider 执行。
//! 无 Widget / 无网络时不会尝试唤醒 WebView，更不会把「重绘」伪装为数据更新。

#[cfg(target_os = "android")]
mod android {
    use jni::objects::{JObject, JValue};

    const PREFS_NAME: &str = "mini_hbut_widget";

    pub(super) fn run(entries: Option<&[(&str, &str)]>, refresh: bool) -> Result<(), String> {
        hbut_android_runtime::with_context(|env, context| {
            if let Some(pairs) = entries {
                write_preferences(env, context, pairs)?;
            }
            if refresh {
                send_refresh_broadcasts(env, context)?;
            }
            Ok(())
        })
    }

    fn write_preferences(
        env: &mut jni::JNIEnv<'_>,
        context: &JObject<'_>,
        entries: &[(&str, &str)],
    ) -> Result<(), String> {
        let prefs_name = JObject::from(
            env.new_string(PREFS_NAME)
                .map_err(|e| format!("Widget prefs 名称创建失败: {e}"))?,
        );
        let prefs = env
            .call_method(
                context,
                "getSharedPreferences",
                "(Ljava/lang/String;I)Landroid/content/SharedPreferences;",
                &[JValue::Object(&prefs_name), JValue::Int(0)],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("打开 Widget SharedPreferences 失败: {e}"))?;
        let editor = env
            .call_method(
                &prefs,
                "edit",
                "()Landroid/content/SharedPreferences$Editor;",
                &[],
            )
            .and_then(|v| v.l())
            .map_err(|e| format!("Widget editor 创建失败: {e}"))?;

        for (key, value) in entries {
            let k = JObject::from(env.new_string(key).map_err(|e| e.to_string())?);
            let v = JObject::from(env.new_string(value).map_err(|e| e.to_string())?);
            env.call_method(
                &editor,
                "putString",
                "(Ljava/lang/String;Ljava/lang/String;)Landroid/content/SharedPreferences$Editor;",
                &[JValue::Object(&k), JValue::Object(&v)],
            )
            .map_err(|e| format!("Widget 写入字段 {key} 失败: {e}"))?;
        }

        // last_write_ts 仅表示「写入原生存储」，不能作为联网同步成功时间。
        let now_ms = std::time::SystemTime::now()
            .duration_since(std::time::UNIX_EPOCH)
            .unwrap_or_default()
            .as_millis() as i64;
        let version_key = JObject::from(
            env.new_string("snapshot_version")
                .map_err(|e| e.to_string())?,
        );
        let write_time_key =
            JObject::from(env.new_string("last_write_ts").map_err(|e| e.to_string())?);
        env.call_method(
            &editor,
            "putInt",
            "(Ljava/lang/String;I)Landroid/content/SharedPreferences$Editor;",
            &[JValue::Object(&version_key), JValue::Int(1)],
        )
        .map_err(|e| format!("Widget 保存版本号失败: {e}"))?;
        env.call_method(
            &editor,
            "putLong",
            "(Ljava/lang/String;J)Landroid/content/SharedPreferences$Editor;",
            &[JValue::Object(&write_time_key), JValue::Long(now_ms)],
        )
        .map_err(|e| format!("Widget 保存写入时间失败: {e}"))?;
        let committed = env
            .call_method(&editor, "commit", "()Z", &[])
            .and_then(|v| v.z())
            .map_err(|e| format!("Widget SharedPreferences commit 异常: {e}"))?;
        if !committed {
            return Err("Widget SharedPreferences commit 返回 false".to_string());
        }
        Ok(())
    }

    fn send_refresh_broadcasts(
        env: &mut jni::JNIEnv<'_>,
        context: &JObject<'_>,
    ) -> Result<(), String> {
        let package_name = env
            .call_method(context, "getPackageName", "()Ljava/lang/String;", &[])
            .and_then(|v| v.l())
            .map_err(|e| format!("Widget 包名获取失败: {e}"))?;

        for action in [
            "com.hbut.mini.widget.ACTION_REFRESH",
            "com.hbut.mini.widget.ACTION_ELECTRICITY_REFRESH",
            "com.hbut.mini.widget.ACTION_EXAM_REFRESH",
        ] {
            let action_obj = JObject::from(
                env.new_string(action)
                    .map_err(|e| format!("Widget action 构建失败: {e}"))?,
            );
            let intent = env
                .new_object(
                    "android/content/Intent",
                    "(Ljava/lang/String;)V",
                    &[JValue::Object(&action_obj)],
                )
                .map_err(|e| format!("Widget Intent 创建失败: {e}"))?;
            env.call_method(
                &intent,
                "setPackage",
                "(Ljava/lang/String;)Landroid/content/Intent;",
                &[JValue::Object(&package_name)],
            )
            .map_err(|e| format!("Widget Intent 包名设置失败: {e}"))?;
            env.call_method(
                context,
                "sendBroadcast",
                "(Landroid/content/Intent;)V",
                &[JValue::Object(&intent)],
            )
            .map_err(|e| format!("Widget 刷新广播发送失败: {e}"))?;
        }
        Ok(())
    }
}

#[cfg(not(target_os = "android"))]
mod android {
    pub(super) fn run(_entries: Option<&[(&str, &str)]>, _refresh: bool) -> Result<(), String> {
        // Android-only Tauri 命令不会影响桌面/iOS；Web 与桌面在 JS 侧也不发起写入。
        Ok(())
    }
}

const MAX_WIDGET_JSON_BYTES: usize = 512 * 1024;

/// 供 `TauriHostBridge::write_widget_snapshot` 复用的同步写入入口（与命令层保持一致的容量和键名契约）。
pub(crate) fn write_widget_field_sync(kind: &str, payload_json: &str) -> Result<(), String> {
    if payload_json.len() > MAX_WIDGET_JSON_BYTES {
        return Err("Widget 快照超过 512KB 限制".to_string());
    }
    let field = match kind.trim() {
        "schedule" | "snapshot" | "snapshot_json" => "snapshot_json",
        "electricity" | "electricity_json" => "electricity_json",
        "exam" | "exam_json" => "exam_json",
        "events" | "events_json" => "events_json",
        "theme_color" => "theme_color",
        "theme_mode" => "theme_mode",
        other => return Err(format!("未知 Widget 快照类型: {other}")),
    };
    let entries = [(field, payload_json)];
    android::run(Some(&entries), false)
}

async fn persist_fields(fields: Vec<(&'static str, String)>) -> Result<(), String> {
    if fields
        .iter()
        .any(|(_, value)| value.len() > MAX_WIDGET_JSON_BYTES)
    {
        return Err("Widget 快照超过 512KB 限制".to_string());
    }
    tokio::task::spawn_blocking(move || {
        let borrowed = fields
            .iter()
            .map(|(key, value)| (*key, value.as_str()))
            .collect::<Vec<_>>();
        android::run(Some(&borrowed), false)
    })
    .await
    .map_err(|e| format!("Widget 原生写入任务失败: {e}"))?
}

#[tauri::command]
pub(crate) async fn write_widget_snapshot(
    _app: tauri::AppHandle,
    snapshot_json: String,
) -> Result<(), String> {
    persist_fields(vec![("snapshot_json", snapshot_json)]).await
}

#[tauri::command]
pub(crate) async fn write_electricity_snapshot(
    _app: tauri::AppHandle,
    json: String,
) -> Result<(), String> {
    persist_fields(vec![("electricity_json", json)]).await
}

#[tauri::command]
pub(crate) async fn write_exam_snapshot(
    _app: tauri::AppHandle,
    json: String,
) -> Result<(), String> {
    persist_fields(vec![("exam_json", json)]).await
}

/// #1029：把「今日日程」写进 Widget 独立存储（与课程快照解耦）。
/// 前端在日程增删改后调用；原生端渲染时按快照日期过滤，跨天自动只显示当天日程。
#[tauri::command]
pub(crate) async fn write_widget_events(
    _app: tauri::AppHandle,
    events_json: String,
) -> Result<(), String> {
    persist_fields(vec![("events_json", events_json)]).await
}

#[tauri::command]
pub(crate) async fn write_widget_theme_color(
    _app: tauri::AppHandle,
    color: String,
) -> Result<(), String> {
    if color.len() != 7
        || !color.starts_with('#')
        || !color[1..].bytes().all(|b| b.is_ascii_hexdigit())
    {
        return Err("Widget 主题色不是 #RRGGBB".to_string());
    }
    persist_fields(vec![("theme_color", color)]).await
}

#[tauri::command]
pub(crate) async fn write_widget_theme_mode(
    _app: tauri::AppHandle,
    mode: String,
) -> Result<(), String> {
    if !matches!(mode.as_str(), "system" | "light" | "dark") {
        return Err("Widget 模式必须是 system/light/dark".to_string());
    }
    persist_fields(vec![("theme_mode", mode)]).await
}

#[tauri::command]
pub(crate) async fn clear_widget_snapshot(_app: tauri::AppHandle) -> Result<(), String> {
    // 单事务清空账号数据，不删除用户的 Widget 主题偏好。
    persist_fields(vec![
        ("snapshot_json", String::new()),
        ("electricity_json", String::new()),
        ("exam_json", String::new()),
        ("events_json", String::new()),
    ])
    .await
}

#[tauri::command]
pub(crate) async fn request_widget_refresh() -> Result<(), String> {
    tokio::task::spawn_blocking(|| android::run(None, true))
        .await
        .map_err(|e| format!("Widget 原生刷新任务失败: {e}"))?
}

#[tauri::command]
pub(crate) async fn debug_widget_paths(
    _app: tauri::AppHandle,
) -> Result<serde_json::Value, String> {
    // 调试 API 不再泄露包含学号/课表等敏感信息的 SharedPreferences XML 内容。
    Ok(serde_json::json!({
        "platform": std::env::consts::OS,
        "backend": "android-jni-sharedpreferences",
        "persistence": "mini_hbut_widget",
        "details": "diagnostics do not expose user data"
    }))
}
