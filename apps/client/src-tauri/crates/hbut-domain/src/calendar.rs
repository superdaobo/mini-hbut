//! 教务校历的民用日期。保留学校报出的日历日，避免按 UTC 换日。
use chrono::{Datelike, NaiveDate, Weekday};
use serde_json::Value;

fn number(text: &str, len: usize) -> Option<u32> {
    if text.is_empty() || text.len() > len || !text.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }
    text.parse().ok()
}

fn year(text: &str) -> Option<i32> {
    number(text, 4).filter(|&n| n >= 1000).map(|n| n as i32)
}

fn full_date(value: &str) -> Option<NaiveDate> {
    let date = value.split(['T', ' ']).next()?;
    let delimiter = date.chars().find(|c| matches!(c, '-' | '/' | '.'))?;
    let mut parts = date.split(delimiter);
    let y = year(parts.next()?)?;
    let m = number(parts.next()?, 2)?;
    let d = number(parts.next()?, 2)?;
    if parts.next().is_some() {
        return None;
    }
    NaiveDate::from_ymd_opt(y, m, d)
}

fn day_number(text: &str) -> Option<u32> {
    // 单元格还可能是“周一(01)”或多个值，沿用客户端取末个非空值的约定。
    let token = text.rsplit(',').map(str::trim).find(|s| !s.is_empty())?;
    if token.starts_with(['-', '+']) {
        return None;
    }
    let mut groups = token
        .split(|c: char| !c.is_ascii_digit())
        .filter(|s| !s.is_empty());
    let d = number(groups.next()?, 2)?;
    (groups.next().is_none() && (1..=31).contains(&d)).then_some(d)
}

/// #741 / #1435 同一周可能合并了两个月的行。优先匹配本月，必要时用星期判定相邻月。
pub fn calendar_date(row: &Value, field: &str) -> Option<NaiveDate> {
    let raw = row.get(field)?;
    let d = if let Some(text) = raw.as_str() {
        let text = text.trim();
        if let Some(date) = full_date(text) {
            return Some(date);
        }
        day_number(text)?
    } else {
        raw.as_u64().filter(|day| (1..=31).contains(day))? as u32
    };
    let (y, m) = row.get("ny")?.as_str()?.trim().split_once('-')?;
    let y = year(y)?;
    let m = number(m, 2).filter(|m| (1..=12).contains(m))?;
    let expected = match field {
        "monday" => Weekday::Mon,
        "tuesday" => Weekday::Tue,
        "wednesday" => Weekday::Wed,
        "thursday" => Weekday::Thu,
        "friday" => Weekday::Fri,
        "saturday" => Weekday::Sat,
        "sunday" => Weekday::Sun,
        _ => return NaiveDate::from_ymd_opt(y, m, d),
    };
    let base = NaiveDate::from_ymd_opt(y, m, d);
    if base.is_some_and(|date| date.weekday() == expected) {
        return base;
    }
    // A week can extend at most six days into a neighbouring month.
    let first = NaiveDate::from_ymd_opt(y, m, 1)?;
    let last = first
        .checked_add_months(chrono::Months::new(1))?
        .pred_opt()?;
    let adjacent = if d <= 6 {
        last.succ_opt()?.with_day(d)
    } else if d >= 23 {
        let end = first.pred_opt()?;
        (d + 6 > end.day()).then(|| end.with_day(d)).flatten()
    } else {
        None
    };
    adjacent.filter(|date| date.weekday() == expected).or(base)
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn shared_calendar_examples() {
        let examples: Vec<(Value, String, Value, Option<String>)> =
            serde_json::from_str(include_str!("../fixtures/calendar-days.json")).unwrap();
        for (ny, field, value, expected) in examples {
            let row = json!({"ny": ny, (field.clone()): value});
            assert_eq!(
                calendar_date(&row, &field).map(|d| d.to_string()),
                expected,
                "{row}"
            );
        }
    }
}
