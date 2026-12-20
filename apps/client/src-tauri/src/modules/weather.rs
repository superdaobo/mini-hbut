//! 天气查询 Tauri 强类型薄壳（#1482：核心查询与缓存已下沉 `mini_hbut_core::modules::weather`）。

use crate::domain::weather::WeatherData;

/// 获取天气数据（强类型直调核心层，带 5 分钟缓存）。
#[tauri::command]
pub async fn fetch_weather() -> Result<WeatherData, String> {
    mini_hbut_core::modules::weather::fetch_weather().await
}
