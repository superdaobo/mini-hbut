//! 模块受控请求的 Tauri 命令入口（#1167 T06）。
//!
//! 只有**主窗口**可以调用（模块 iframe / 模块独立窗口没有 IPC，且这里再做一次标签校验）。
//! 真正的准入判定在 `modules::module_session_fetch`：能力登记表 + 参数过滤 + 会话 Cookie
//! 自动携带 + 上限。前端 SDK 只是转发，不允许自行发请求。

use crate::app_state::AppState;
use crate::modules::module_instance_registry::registry;
use crate::modules::module_session_fetch::{
    current_account, fetch_with_session, ModuleFetchRequest, ModuleFetchResponse,
};

/// 仅主窗口可发起受控请求。
fn module_fetch_allowed_for_window(label: &str) -> bool {
    label == "main"
}

#[tauri::command]
pub(crate) async fn module_session_fetch(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    request: ModuleFetchRequest,
) -> Result<ModuleFetchResponse, String> {
    if !module_fetch_allowed_for_window(window.label()) {
        return Err("MODULE_FORBIDDEN_WINDOW: 受控请求仅允许宿主主窗口发起".to_string());
    }
    if request.instance_id.trim().is_empty() {
        return Err("MODULE_INSTANCE_REQUIRED: 缺少模块实例".to_string());
    }
    fetch_with_session(&state.client, request)
        .await
        .map_err(|error| error.to_string_with_code())
}

/// 供 `lib.rs` 注册时使用（避免把命令名散落在多处）。
pub(crate) fn window_allows_module_fetch(label: &str) -> bool {
    module_fetch_allowed_for_window(label)
}

#[cfg(test)]
mod tests {
    use super::window_allows_module_fetch;

    #[test]
    fn only_main_window_may_fetch() {
        assert!(window_allows_module_fetch("main"));
        assert!(!window_allows_module_fetch("more-module-1234"));
        assert!(!window_allows_module_fetch("library-reserve-embed"));
        assert!(!window_allows_module_fetch("debug"));
    }
}

/// 宿主登记模块实例（#1167 T06/T07 接缝）。
///
/// 签名清单限制最大权限范围，宿主只提交用户主动勾选的子集。
#[tauri::command]
pub(crate) async fn module_instance_register(
    window: tauri::WebviewWindow,
    state: tauri::State<'_, AppState>,
    ports: tauri::State<'_, std::sync::Arc<crate::ports::CorePorts>>,
    mut request: crate::modules::module_instance_registry::ModuleInstance,
) -> Result<Vec<String>, String> {
    if !module_fetch_allowed_for_window(window.label()) {
        return Err("MODULE_FORBIDDEN_WINDOW: 实例登记仅允许宿主主窗口".to_string());
    }
    if request.instance_id.trim().is_empty() {
        return Err("MODULE_INSTANCE_REQUIRED: 实例 id 不能为空".to_string());
    }
    let verified = crate::modules::module_bundle::read_verified_cached_manifest_with_host(
        ports.modules.as_ref(),
        &request.channel,
        &request.module_id,
        &request.version,
        &request.frame_url,
        request.remote_manifest.take(),
    );
    request.frame_url.clear();
    let client = state.client.read().await;
    registry()
        .register(
            request,
            verified
                .as_ref()
                .map(|manifest| manifest.permissions.as_slice()),
            current_account(&client),
            &client.cookie_jar,
        )
        .map_err(|error| error.to_string_with_code())?;
    Ok(verified
        .map(|manifest| manifest.permissions)
        .unwrap_or_default())
}

/// 注销模块实例（关闭 / 导航 / 撤权时调用）。
#[tauri::command]
pub(crate) fn module_instance_unregister(
    window: tauri::WebviewWindow,
    instance_id: String,
) -> Result<(), String> {
    if !module_fetch_allowed_for_window(window.label()) {
        return Err("MODULE_FORBIDDEN_WINDOW: 实例注销仅允许宿主主窗口".to_string());
    }
    registry().unregister(&instance_id);
    Ok(())
}

/// 切换账号时清空全部实例（在途请求随之作废）。
#[tauri::command]
pub(crate) fn module_instances_clear(window: tauri::WebviewWindow) -> Result<(), String> {
    if !module_fetch_allowed_for_window(window.label()) {
        return Err("MODULE_FORBIDDEN_WINDOW: 实例清理仅允许宿主主窗口".to_string());
    }
    registry().clear();
    Ok(())
}
