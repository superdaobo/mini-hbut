//! 从校区预报的时间序列构造展示数据，不访问网络、宿主时间或缓存。
use chrono::{Datelike, NaiveDate, NaiveDateTime, Timelike};
use serde::Serialize;
use serde_json::Value;

/// 天气数据（返回给前端）
#[derive(Debug, Clone, Serialize)]
pub struct WeatherData {
    /// 当前温度 (°C)
    pub temp: i32,
    /// 天气状况（中文：晴/多云/小雨 等）
    pub condition: String,
    /// 湿度百分比
    pub humidity: i32,
    /// 风力描述（如 "东南风 3级"）
    pub wind: String,
    /// Font Awesome 图标 class
    pub icon: String,
    /// 城市名称
    pub city: String,
    /// 最多 7 天预报
    pub forecast: Vec<ForecastDay>,
    /// 逐时预报（未来 24 小时）
    pub hourly: Vec<HourlyItem>,
}

/// 单日预报
#[derive(Debug, Clone, Serialize)]
pub struct ForecastDay {
    /// 日期标签（今天/明天/后天）
    pub day: String,
    /// 最高温度
    pub temp_high: i32,
    /// 最低温度
    pub temp_low: i32,
    /// 天气状况（中文）
    pub condition: String,
    /// Font Awesome 图标 class
    pub icon: String,
}

/// 逐时预报项
#[derive(Debug, Clone, Serialize)]
pub struct HourlyItem {
    /// 时间标签（如 "14:00" 或 "现在"）
    pub time: String,
    /// 温度
    pub temp: i32,
    /// 天气状况
    pub condition: String,
    /// 图标
    pub icon: String,
}

fn rounded(value: &Value) -> Option<i32> {
    let value = value.as_f64()?.round();
    (i32::MIN as f64..=i32::MAX as f64)
        .contains(&value)
        .then_some(value as i32)
}

fn condition(value: &Value) -> Option<String> {
    let code = i32::try_from(value.as_i64()?).ok()?;
    Some(wmo_code_to_condition(code))
}

fn parse_time(value: &Value) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(value.as_str()?, "%Y-%m-%dT%H:%M").ok()
}

fn forecast_days(data: &Value, today: NaiveDate) -> Vec<ForecastDay> {
    let Some(times) = data["time"].as_array() else {
        return Vec::new();
    };
    let names = ["周一", "周二", "周三", "周四", "周五", "周六", "周日"];
    times
        .iter()
        .enumerate()
        .filter_map(|(i, time)| {
            let date = NaiveDate::parse_from_str(time.as_str()?, "%Y-%m-%d").ok()?;
            let day = match (date - today).num_days() {
                0 => "今天",
                1 => "明天",
                2 => "后天",
                3..=6 => names[date.weekday().num_days_from_monday() as usize],
                _ => return None,
            };
            let temp_low = rounded(&data["temperature_2m_min"][i])?;
            let temp_high = rounded(&data["temperature_2m_max"][i])?;
            if temp_high < temp_low {
                return None;
            }
            let condition = condition(&data["weather_code"][i])?;
            Some(ForecastDay {
                day: day.to_string(),
                temp_high,
                temp_low,
                icon: condition_to_icon(&condition),
                condition,
            })
        })
        .take(7)
        .collect()
}

fn forecast_hours(data: &Value, now: NaiveDateTime) -> Vec<HourlyItem> {
    let Some(times) = data["time"].as_array() else {
        return Vec::new();
    };
    let start = now - chrono::Duration::minutes(now.minute().into());
    times
        .iter()
        .enumerate()
        .filter_map(|(i, raw)| {
            let time = parse_time(raw)?;
            let distance = (time - start).num_minutes();
            if !(0..24 * 60).contains(&distance) || time.minute() != 0 {
                return None;
            }
            let condition = condition(&data["weather_code"][i])?;
            Some(HourlyItem {
                time: if distance == 0 {
                    "现在".to_string()
                } else {
                    time.format("%H:%M").to_string()
                },
                temp: rounded(&data["temperature_2m"][i])?,
                icon: condition_to_icon(&condition),
                condition,
            })
        })
        .take(24)
        .collect()
}

/// 服务端返回校区所在时区的时间，各序列必须根据实际时间对齐，不能依赖手机时区和数组下标。
pub fn parse_weather_response(json: &Value) -> Result<WeatherData, String> {
    let current = &json["current"];
    let time = parse_time(&current["time"]).ok_or("天气数据缺少有效观测时间")?;
    let temp = rounded(&current["temperature_2m"]).ok_or("天气数据缺少温度")?;
    let humidity = rounded(&current["relative_humidity_2m"])
        .filter(|n| (0..=100).contains(n))
        .ok_or("天气数据缺少有效湿度")?;
    let condition = condition(&current["weather_code"]).ok_or("天气数据缺少天气代码")?;
    let speed = rounded(&current["wind_speed_10m"])
        .filter(|n| *n >= 0)
        .ok_or("天气数据缺少有效风速")?;
    let direction = rounded(&current["wind_direction_10m"])
        .filter(|n| (0..=360).contains(n))
        .ok_or("天气数据缺少有效风向")?;
    let wind = format!(
        "{} {}级",
        degree_to_direction(direction),
        kmph_to_level(speed)
    );

    Ok(WeatherData {
        temp,
        humidity,
        wind,
        icon: condition_to_icon(&condition),
        condition,
        city: "武汉市洪山区".to_string(),
        forecast: forecast_days(&json["daily"], time.date()),
        hourly: forecast_hours(&json["hourly"], time),
    })
}

/// WMO 天气代码 → 中文天气描述
/// 参考: https://open-meteo.com/en/docs#weathervariables
fn wmo_code_to_condition(code: i32) -> String {
    match code {
        0 => "晴".to_string(),
        1 => "晴".to_string(),
        2 => "多云".to_string(),
        3 => "阴".to_string(),
        45 | 48 => "雾".to_string(),
        51 | 53 | 55 => "毛毛雨".to_string(),
        56 | 57 => "冻雨".to_string(),
        61 => "小雨".to_string(),
        63 => "中雨".to_string(),
        65 => "大雨".to_string(),
        66 | 67 => "冻雨".to_string(),
        71 => "小雪".to_string(),
        73 => "中雪".to_string(),
        75 => "大雪".to_string(),
        77 => "雪粒".to_string(),
        80 => "小阵雨".to_string(),
        81 => "中阵雨".to_string(),
        82 => "大阵雨".to_string(),
        85 | 86 => "阵雪".to_string(),
        95 => "雷阵雨".to_string(),
        96 | 99 => "雷暴冰雹".to_string(),
        _ => "未知".to_string(),
    }
}

/// 中文天气状况 → Font Awesome 图标 class
fn condition_to_icon(condition: &str) -> String {
    match condition {
        "晴" => "fa-sun".to_string(),
        "多云" => "fa-cloud-sun".to_string(),
        "阴" => "fa-cloud".to_string(),
        "雾" => "fa-smog".to_string(),
        "毛毛雨" | "小雨" | "小阵雨" => "fa-cloud-rain".to_string(),
        "中雨" | "中阵雨" => "fa-cloud-rain".to_string(),
        "大雨" | "大阵雨" | "雷阵雨" | "雷暴冰雹" => {
            "fa-cloud-showers-heavy".to_string()
        }
        "冻雨" => "fa-cloud-rain".to_string(),
        "小雪" | "中雪" | "大雪" | "雪粒" | "阵雪" => "fa-snowflake".to_string(),
        _ => "fa-cloud".to_string(),
    }
}

/// 风向角度 → 中文方位
fn degree_to_direction(degree: i32) -> &'static str {
    match degree {
        0..=22 | 338..=360 => "北风",
        23..=67 => "东北风",
        68..=112 => "东风",
        113..=157 => "东南风",
        158..=202 => "南风",
        203..=247 => "西南风",
        248..=292 => "西风",
        293..=337 => "西北风",
        _ => "北风",
    }
}

/// 风速 (km/h) → 风力等级
fn kmph_to_level(kmph: i32) -> i32 {
    match kmph {
        0..=1 => 0,
        2..=5 => 1,
        6..=11 => 2,
        12..=19 => 3,
        20..=28 => 4,
        29..=38 => 5,
        39..=49 => 6,
        50..=61 => 7,
        _ => 8,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    fn input() -> Value {
        json!({
            "current": { "time": "2026-12-31T23:45", "temperature_2m": 0.2, "weather_code": 2,
                "relative_humidity_2m": 53, "wind_speed_10m": 12, "wind_direction_10m": 102 },
            "hourly": {
                "time": ["2026-12-31T22:00", "2026-12-31T23:00", "2027-01-01T00:00",
                    "2027-01-01T早", "2027-01-01T02:00", "2027-01-01T03:00", "2027-01-01T23:00"],
                "weather_code": [61, 2, 2, 0, 3, 3, 1],
                "temperature_2m": [4, 2, 0, 8, null, -1.5, 17]
            },
            "daily": {
                "time": ["2026-12-31", "2027-01-01", "2027-01-03", "2027-01-04"],
                "temperature_2m_min": [0, -1, 1, 8], "temperature_2m_max": [8, null, 9, 5],
                "weather_code": [0, 3, 3, 1]
            }
        })
    }

    #[test]
    fn aligns_forecasts_across_midnight_and_skips_broken_samples() {
        let result = parse_weather_response(&input()).unwrap();
        assert_eq!(result.temp, 0);
        assert_eq!(result.hourly.len(), 3);
        assert_eq!(result.hourly[0].time, "现在");
        assert_eq!(result.hourly[1].time, "00:00");
        assert_eq!(result.hourly[2].temp, -2);
        assert_eq!(result.forecast.len(), 2);
        assert_eq!(result.forecast[1].day, "周日");
        assert!(serde_json::to_value(result).unwrap().get("aqi").is_none());
    }

    #[test]
    fn missing_observation_cannot_become_sunny_or_zero_degrees() {
        for field in [
            "time",
            "temperature_2m",
            "weather_code",
            "relative_humidity_2m",
            "wind_speed_10m",
            "wind_direction_10m",
        ] {
            let mut response = input();
            response["current"][field] = Value::Null;
            assert!(parse_weather_response(&response).is_err());
        }
    }

    #[test]
    fn partial_forecasts_do_not_discard_a_valid_observation() {
        let mut response = input();
        response["hourly"] = Value::Null;
        response["daily"]["weather_code"] = json!([]);
        let result = parse_weather_response(&response).unwrap();
        assert!(result.hourly.is_empty());
        assert!(result.forecast.is_empty());
    }
}
