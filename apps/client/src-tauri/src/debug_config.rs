//! 调试工具和热更新各自受控。正式包保留热更新配置读取，不加载调试桥实现。

use serde::{Deserialize, Serialize};
use std::path::PathBuf;
use tauri::{path::BaseDirectory, AppHandle, Manager};

const DEBUG_CONFIG_PATH: &str = "debug/runtime_config.json";

#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DebugRuntimeConfig {
    pub enable_bridge_tools: bool,
    pub enable_hot_update_framework: bool,
}

impl Default for DebugRuntimeConfig {
    fn default() -> Self {
        Self {
            enable_bridge_tools: cfg!(debug_assertions),
            enable_hot_update_framework: false,
        }
    }
}

impl DebugRuntimeConfig {
    fn for_build(mut self) -> Self {
        // 防止开发包遗留配置或环境变量使正式包尝试调用未编译的诊断命令。
        self.enable_bridge_tools &= cfg!(debug_assertions);
        self
    }
}

fn read_env_flag(key: &str) -> Option<bool> {
    std::env::var(key).ok().and_then(|value| {
        let normalized = value.trim().to_ascii_lowercase();
        match normalized.as_str() {
            "1" | "true" | "yes" | "on" => Some(true),
            "0" | "false" | "no" | "off" => Some(false),
            _ => None,
        }
    })
}

fn resolve_debug_config_path(app: &AppHandle) -> Result<PathBuf, String> {
    app.path()
        .resolve(DEBUG_CONFIG_PATH, BaseDirectory::AppData)
        .map_err(|e| format!("解析调试配置路径失败: {}", e))
}

fn load_debug_runtime_config_inner(app: &AppHandle) -> Result<DebugRuntimeConfig, String> {
    let mut config = DebugRuntimeConfig::default();
    let path = resolve_debug_config_path(app)?;
    if path.exists() {
        let raw = std::fs::read_to_string(&path).map_err(|e| format!("读取调试配置失败: {}", e))?;
        if let Ok(parsed) = serde_json::from_str::<DebugRuntimeConfig>(&raw) {
            config = parsed;
        }
    }
    if let Some(flag) = read_env_flag("HBUT_DEBUG_ENABLE_BRIDGE_TOOLS") {
        config.enable_bridge_tools = flag;
    }
    if let Some(flag) = read_env_flag("HBUT_DEBUG_ENABLE_HOT_UPDATE_FRAMEWORK") {
        config.enable_hot_update_framework = flag;
    }
    Ok(config.for_build())
}

fn save_debug_runtime_config_inner(
    app: &AppHandle,
    config: &DebugRuntimeConfig,
) -> Result<DebugRuntimeConfig, String> {
    let path = resolve_debug_config_path(app)?;
    if let Some(parent) = path.parent() {
        std::fs::create_dir_all(parent).map_err(|e| format!("创建调试配置目录失败: {}", e))?;
    }
    let text =
        serde_json::to_string_pretty(config).map_err(|e| format!("序列化调试配置失败: {}", e))?;
    std::fs::write(&path, text).map_err(|e| format!("写入调试配置失败: {}", e))?;
    Ok(config.clone())
}

#[tauri::command]
pub fn get_debug_runtime_config(app: AppHandle) -> Result<DebugRuntimeConfig, String> {
    load_debug_runtime_config_inner(&app)
}

#[tauri::command]
pub fn set_debug_runtime_config(
    app: AppHandle,
    config: DebugRuntimeConfig,
) -> Result<DebugRuntimeConfig, String> {
    save_debug_runtime_config_inner(&app, &config.for_build())
}

#[cfg(all(debug_assertions, feature = "bridge"))]
pub(crate) fn is_bridge_tools_enabled(app: &AppHandle) -> bool {
    load_debug_runtime_config_inner(app)
        .map(|config| config.enable_bridge_tools)
        .unwrap_or(false)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn bridge_setting_never_enables_uncompiled_tools_and_preserves_hot_update() {
        for requested in [false, true] {
            let settings = DebugRuntimeConfig {
                enable_bridge_tools: requested,
                enable_hot_update_framework: true,
            }
            .for_build();
            assert_eq!(
                settings.enable_bridge_tools,
                requested && cfg!(debug_assertions)
            );
            assert!(settings.enable_hot_update_framework);
        }
    }
}
