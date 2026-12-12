//! 智能水电用量时间序列。当前年月由宿主传入，解析器不依赖系统时区或网络。

use serde_json::{json, Value};

/// 学校日用电明细的字段名存在多个版本，统一为前端图表数据。
pub fn map_day_points(week: &[Value]) -> Vec<Value> {
    week.iter()
        .enumerate()
        .map(|(i, p)| {
            let label = p
                .get("date")
                .or_else(|| p.get("daydate"))
                .or_else(|| p.get("rq"))
                .or_else(|| p.get("time"))
                .or_else(|| p.get("day"))
                .cloned()
                .unwrap_or_else(|| json!(format!("D{}", i + 1)));
            let value = p
                .get("dayuse")
                .or_else(|| p.get("use"))
                .or_else(|| p.get("yl"))
                .or_else(|| p.get("value"))
                .or_else(|| p.get("used"))
                .or_else(|| p.get("power"))
                .cloned()
                .unwrap_or(Value::Null);
            json!({
                "label": label,
                "date": label,
                "value": value,
                "unit": "度",
                "weekday": p.get("weekday").cloned().unwrap_or(json!(""))
            })
        })
        .collect()
}

/// 解析服务端年月标签：`YYYY.MM` / `YYYY-MM` / `YYYY/MM` / `YYYYMM` / `YYYY年M月`
fn parse_month_label(raw: &str) -> Option<(i32, u32)> {
    let text = raw.trim();
    if text.is_empty() {
        return None;
    }
    let parts: Vec<&str> = text
        .split(['.', '-', '/', '年', '月'])
        .filter(|p| !p.is_empty())
        .collect();
    let (year, month) = match parts.as_slice() {
        [y, m] => (y.parse::<i32>().ok()?, m.parse::<u32>().ok()?),
        [ym] if ym.len() == 6 && ym.bytes().all(|byte| byte.is_ascii_digit()) => {
            (ym[..4].parse::<i32>().ok()?, ym[4..].parse::<u32>().ok()?)
        }
        _ => return None,
    };
    if !(2000..=2100).contains(&year) || !(1..=12).contains(&month) {
        return None;
    }
    Some((year, month))
}

/// `year-month` 往前推 `back` 个月（跨年安全）
fn months_before(year: i32, month: u32, back: i32) -> (i32, u32) {
    let total = year * 12 + (month as i32 - 1) - back;
    let y = total.div_euclid(12);
    let m = total.rem_euclid(12) + 1;
    (y, m as u32)
}

fn month_entry_value(p: &Value) -> Value {
    p.get("monthuse")
        .or_else(|| p.get("use"))
        .or_else(|| p.get("yl"))
        .or_else(|| p.get("value"))
        .cloned()
        .unwrap_or(Value::Null)
}

fn month_points_with_labels(month: &[Value], labels: &[(i32, u32)]) -> Vec<Value> {
    month
        .iter()
        .zip(labels.iter())
        .map(|(p, (year, mon))| {
            json!({
                "label": format!("{}.{:02}", year, mon),
                "value": month_entry_value(p),
                "unit": "度"
            })
        })
        .collect()
}

/// 归一化月度序列（#1310）：
/// - 标签全部可解析、无重复且严格递增 → 原样使用（来源 `server`）；
/// - 否则服务端标签不可信（实测首项重复、整体滞后 27 个月），
///   按位置重标：最后一条 = 当前自然月（来源 `derived`）。
pub fn normalize_month_entries(
    month: &[Value],
    now_year: i32,
    now_month: u32,
) -> (Vec<Value>, &'static str) {
    if month.is_empty() {
        return (Vec::new(), "server");
    }
    let parsed: Option<Vec<_>> = month
        .iter()
        .map(|point| {
            let label = point
                .get("yearmonth")
                .or_else(|| point.get("month"))
                .or_else(|| point.get("rq"))?
                .as_str()?;
            parse_month_label(label)
        })
        .collect();
    // 严格递增已排除重复，无需额外构造哈希集合。
    if let Some(labels) = parsed.filter(|labels| labels.windows(2).all(|pair| pair[0] < pair[1])) {
        return (month_points_with_labels(month, &labels), "server");
    }

    let len = month.len() as i32;
    let derived: Vec<(i32, u32)> = (0..len)
        .map(|i| months_before(now_year, now_month, len - 1 - i))
        .collect();
    (month_points_with_labels(month, &derived), "derived")
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn parse_month_label_accepts_common_formats() {
        assert_eq!(parse_month_label("2024.08"), Some((2024, 8)));
        assert_eq!(parse_month_label("2024-8"), Some((2024, 8)));
        assert_eq!(parse_month_label("2024/12"), Some((2024, 12)));
        assert_eq!(parse_month_label("202411"), Some((2024, 11)));
        assert_eq!(parse_month_label("2024年8月"), Some((2024, 8)));
        assert_eq!(parse_month_label("2024.13"), None);
        assert_eq!(parse_month_label("1999.12"), None);
        assert_eq!(parse_month_label(""), None);
    }

    #[test]
    fn months_before_wraps_across_year() {
        assert_eq!(months_before(2026, 11, 5), (2026, 6));
        assert_eq!(months_before(2026, 2, 3), (2025, 11));
        assert_eq!(months_before(2026, 1, 0), (2026, 1));
    }

    #[test]
    fn normalize_month_entries_keeps_consistent_server_labels() {
        let month = vec![
            json!({"yearmonth": "2026.09", "monthuse": 69.0}),
            json!({"yearmonth": "2026.10", "monthuse": 66.9}),
            json!({"yearmonth": "2026.11", "monthuse": 78.9}),
        ];
        let (points, source) = normalize_month_entries(&month, 2026, 11);
        assert_eq!(source, "server");
        let labels: Vec<String> = points
            .iter()
            .map(|p| p["label"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(labels, vec!["2026.09", "2026.10", "2026.11"]);
    }

    #[test]
    fn normalize_month_entries_derives_on_duplicate_labels() {
        // 实测服务端数据：首项 2024.08 重复且整体滞后，应派生为近 6 个月
        let month = vec![
            json!({"yearmonth": "2024.08", "monthuse": 3.2}),
            json!({"yearmonth": "2024.08", "monthuse": 0.0}),
            json!({"yearmonth": "2024.09", "monthuse": 126.9}),
            json!({"yearmonth": "2024.10", "monthuse": 69.0}),
            json!({"yearmonth": "2024.11", "monthuse": 66.9}),
            json!({"yearmonth": "2024.12", "monthuse": 78.9}),
        ];
        let (points, source) = normalize_month_entries(&month, 2026, 11);
        assert_eq!(source, "derived");
        let labels: Vec<String> = points
            .iter()
            .map(|p| p["label"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(
            labels,
            vec!["2026.06", "2026.07", "2026.08", "2026.09", "2026.10", "2026.11"]
        );
        assert_eq!(points.last().unwrap()["value"].as_f64(), Some(78.9));
    }

    #[test]
    fn normalize_month_entries_derives_on_invalid_labels() {
        let month = vec![
            json!({"yearmonth": "", "monthuse": 1.0}),
            json!({"yearmonth": "2026.10", "monthuse": 2.0}),
        ];
        let (points, source) = normalize_month_entries(&month, 2026, 11);
        assert_eq!(source, "derived");
        let labels: Vec<String> = points
            .iter()
            .map(|p| p["label"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(labels, vec!["2026.10", "2026.11"]);
    }

    #[test]
    fn normalize_month_entries_derives_on_non_increasing_labels() {
        let month = vec![
            json!({"yearmonth": "2026.11", "monthuse": 1.0}),
            json!({"yearmonth": "2026.10", "monthuse": 2.0}),
        ];
        let (points, source) = normalize_month_entries(&month, 2026, 11);
        assert_eq!(source, "derived");
        let labels: Vec<String> = points
            .iter()
            .map(|p| p["label"].as_str().unwrap_or("").to_string())
            .collect();
        assert_eq!(labels, vec!["2026.10", "2026.11"]);
    }

    #[test]
    fn normalize_month_entries_empty_stays_empty() {
        let (points, source) = normalize_month_entries(&[], 2026, 11);
        assert!(points.is_empty());
        assert_eq!(source, "server");
    }

    #[test]
    fn malformed_six_byte_label_cannot_split_a_utf8_character() {
        let month = [json!({"yearmonth":"电量", "monthuse":7})];
        let (points, source) = normalize_month_entries(&month, 2026, 1);
        assert_eq!(source, "derived");
        assert_eq!(points, [json!({"label":"2026.01", "value":7, "unit":"度"})]);
    }

    #[test]
    fn day_points_keep_zeroes_and_support_alternate_field_names() {
        let points = map_day_points(&[
            json!({"daydate":"10-20","dayuse":0,"yl":3}),
            json!({"rq":"10-21","yl":4.5}),
        ]);
        assert_eq!(points[0]["label"], "10-20");
        assert_eq!(points[0]["value"], 0);
        assert_eq!(points[1]["date"], "10-21");
        assert_eq!(points[1]["value"], 4.5);
    }

    #[test]
    fn missing_energy_readings_are_not_measured_zeroes() {
        let missing = [json!({"date":"2026-11-02","yearmonth":"202611"})];
        assert!(map_day_points(&missing)[0]["value"].is_null());
        assert!(normalize_month_entries(&missing, 2026, 11).0[0]["value"].is_null());
    }
}
