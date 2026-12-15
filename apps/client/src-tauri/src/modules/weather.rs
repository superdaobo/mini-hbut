//! 🌤️ 天气查询模块 - 获取湖北工业大学实时天气
//!
//! 主要职责:
//! 1. 调用 Open-Meteo 免费 API 获取实时天气数据
//! 2. 返回当前天气 + 7 天预报
//! 3. 内置 5 分钟缓存，避免频繁请求
//!
//! API: https://api.open-meteo.com/v1/forecast (无需 API Key)
//! 校区中心与 src/utils/towergo_map.ts 中的 HBUT_LOCATION 对齐，不读取设备位置。

use crate::domain::weather::{parse_weather_response, WeatherData};
use std::sync::{Mutex, OnceLock};
use std::time::Instant;

/// 湖北工业大学坐标
const LATITUDE: f64 = 30.4819;
const LONGITUDE: f64 = 114.313;

/// Open-Meteo API 地址
const API_URL: &str = "https://api.open-meteo.com/v1/forecast";

/// 缓存有效期 (5 分钟)
const CACHE_TTL_SECS: u64 = 300;

// ─── 缓存 ───────────────────────────────────────────────────

static WEATHER_CACHE: OnceLock<Mutex<Option<(Instant, WeatherData)>>> = OnceLock::new();

fn get_cache() -> &'static Mutex<Option<(Instant, WeatherData)>> {
    WEATHER_CACHE.get_or_init(|| Mutex::new(None))
}

// ─── Tauri Command ──────────────────────────────────────────

/// 获取天气数据（带 5 分钟缓存）
#[tauri::command]
pub async fn fetch_weather() -> Result<WeatherData, String> {
    // 检查缓存
    {
        let cache = get_cache()
            .lock()
            .map_err(|e| format!("缓存锁异常: {}", e))?;
        if let Some((ts, data)) = cache.as_ref() {
            if ts.elapsed().as_secs() < CACHE_TTL_SECS {
                return Ok(data.clone());
            }
        }
    }

    // 缓存过期或不存在，请求 API
    let data = request_weather().await?;

    // 写入缓存
    {
        let mut cache = get_cache()
            .lock()
            .map_err(|e| format!("缓存锁异常: {}", e))?;
        *cache = Some((Instant::now(), data.clone()));
    }

    Ok(data)
}

// ─── API 请求与解析 ─────────────────────────────────────────

/// 请求 Open-Meteo 并解析为 WeatherData
async fn request_weather() -> Result<WeatherData, String> {
    let client = reqwest::Client::builder()
        .timeout(std::time::Duration::from_secs(10))
        .build()
        .map_err(|e| format!("创建 HTTP 客户端失败: {}", e))?;

    // 构建请求 URL
    // timezone=Asia/Shanghai 确保返回北京时间
    let url = format!(
        "{}?latitude={}&longitude={}&current=temperature_2m,relative_humidity_2m,weather_code,wind_speed_10m,wind_direction_10m&hourly=temperature_2m,weather_code&daily=weather_code,temperature_2m_max,temperature_2m_min&timezone=Asia/Shanghai&forecast_days=7",
        API_URL, LATITUDE, LONGITUDE
    );

    let resp = client
        .get(&url)
        .send()
        .await
        .map_err(|e| format!("天气 API 请求失败: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("天气 API 返回错误状态: {}", resp.status()));
    }

    let json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("解析天气 JSON 失败: {}", e))?;

    parse_weather_response(&json)
}
