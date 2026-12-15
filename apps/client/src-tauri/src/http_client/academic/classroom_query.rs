//! 一次性确定请求与缓存共用的查询时段。逐行状态仅适用于学生 mobile/jsxx。

use super::calendar::is_valid_semester_label;
use super::classroom_teacher::{cjk_digits_to_ascii, validate_weekday, ClassroomAvailability};
use crate::domain::periods::periods_at;
use chrono::{DateTime, Datelike, Days, Local, NaiveDate, Timelike, Weekday};
use serde_json::{json, Value};

pub(crate) struct ClassroomQuery {
    pub today: NaiveDate,
    pub semester: String,
    pub week: i32,
    pub weekday: i32,
    pub periods: Vec<i32>,
    pub building: Option<String>,
    context: Value,
}

impl ClassroomQuery {
    pub(crate) fn new(
        context: Value,
        now: DateTime<Local>,
        week: Option<i32>,
        weekday: Option<i32>,
        periods: Option<Vec<i32>>,
        building: Option<String>,
    ) -> Self {
        let today = now.date_naive();
        let semester = context
            .get("semester")
            .and_then(Value::as_str)
            .map(str::trim)
            .filter(|s| !s.is_empty())
            .map(str::to_owned)
            .unwrap_or_else(|| crate::semester_catalog::semester_by_date(today));
        let number = |key: &str| {
            context
                .get(key)?
                .as_i64()
                .and_then(|n| i32::try_from(n).ok())
        };
        let week = week
            .or_else(|| number("current_week").filter(|w| *w > 0))
            .unwrap_or(1);
        let weekday = weekday
            .or_else(|| number("current_weekday").filter(|d| validate_weekday(*d)))
            .unwrap_or_else(|| today.weekday().number_from_monday() as i32);
        let mut periods = periods
            .filter(|p| !p.is_empty())
            .unwrap_or_else(|| periods_at(now.hour() * 60 + now.minute()));
        periods.sort_unstable();
        periods.dedup();
        let building = building
            .map(|s| s.trim().to_owned())
            .filter(|s| !s.is_empty());
        Self {
            today,
            semester,
            week,
            weekday,
            periods,
            building,
            context,
        }
    }

    /// 学期历的 start_date 是教学第一周的周一，第零周不参与换算。
    /// 本机日期、估算周次只能用来选筛选条件，不能充当校历证据。
    pub(crate) fn student_date(&self) -> Option<NaiveDate> {
        let calendar_date = |key: &str| {
            NaiveDate::parse_from_str(self.context.get(key)?.as_str()?, "%Y-%m-%d").ok()
        };
        let start = calendar_date("start_date")?;
        let end = calendar_date("end_date")?;
        if start.weekday() != Weekday::Mon
            || !(start..=end).contains(&self.today)
            || !self.context.get("is_in_semester")?.as_bool()?
            || self.context.get("is_vacation")?.as_bool()?
            || !is_valid_semester_label(&self.semester)
            || self.context.get("auto_strategy")?.as_str()? != "current"
            || self.context.get("semester")?.as_str()?.trim() != self.semester
            || self.context.get("current_week")?.as_i64()?
                != (self.today - start).num_days() / 7 + 1
            || self.context.get("current_weekday")?.as_i64()?
                != i64::from(self.today.weekday().number_from_monday())
            || self.week < 1
            || i64::from(self.week) > self.context.get("total_weeks")?.as_i64()?
            || !validate_weekday(self.weekday)
        {
            return None;
        }
        let offset = (self.week as u64 - 1) * 7 + self.weekday as u64 - 1;
        start
            .checked_add_days(Days::new(offset))
            .filter(|date| *date <= end)
    }

    pub(super) fn student_response(&self, rows: &[Value], periods_csv: &str) -> Value {
        let date = self.student_date();
        let building = self.building.as_deref().map(student_building_key);
        let mut available = Vec::new();
        let mut unknown = Vec::new();
        let mut unverified = 0_usize;
        for row in rows {
            let name = field(row, "jsmc");
            let room_building = field(row, "jxlmc");
            if building
                .as_ref()
                .is_some_and(|key| *key != student_building_key(room_building))
            {
                if room_building.is_empty() {
                    unverified += 1;
                }
                continue;
            }
            let status = student_room_status(row.get("jyzt"));
            if status == StudentRoomStatus::Occupied {
                continue;
            }
            let code = field(row, "jsbh");
            if name.is_empty() && code.is_empty() {
                unverified += 1;
                continue;
            }
            let confirmed = date.is_some() && status == StudentRoomStatus::Available;
            let room = json!({
                "id": field(row, "id"),
                "name": if name.is_empty() { code } else { name },
                "code": code,
                "building": room_building,
                "campus": field(row, "xqmc"),
                "seats": row.get("zdskrnrs").and_then(Value::as_i64).unwrap_or(0),
                "floor": field(row, "szlc"),
                "type": field(row, "jslx"),
                "department": field(row, "jsglbmmc"),
                "status": if confirmed { "可用" } else { "状态未知" }
            });
            if confirmed {
                available.push(room);
            } else {
                unverified += 1;
                unknown.push(room);
            }
        }

        // 整个列表共用同一枚徽标。未知行不能混进已确认列表，也不能被解释成零间空教室。
        let (rooms, availability) = if date.is_some() && (!available.is_empty() || unverified == 0)
        {
            (available, ClassroomAvailability::PeriodFree)
        } else {
            (unknown, ClassroomAvailability::Unknown)
        };
        let weekday_names = ["", "周一", "周二", "周三", "周四", "周五", "周六", "周日"];
        let weekday_name = weekday_names
            .get(self.weekday as usize)
            .copied()
            .unwrap_or_default();
        let now = Local::now();
        json!({
            "success": true,
            "data": rooms,
            "meta": {
                "semester": self.semester,
                "date_str": date.map(|d| d.format("%Y年%m月%d日").to_string()).unwrap_or_default(),
                "date_iso": date.map(|d| d.to_string()).unwrap_or_default(),
                "date_source": if date.is_some() { "semester_calendar" } else { "unavailable" },
                "week": self.week,
                "weekday": self.weekday,
                "weekday_name": weekday_name,
                "periods": self.periods,
                "periods_str": format!("第{}节", periods_csv),
                "total": rooms.len(),
                "loaded": rooms.len(),
                "unverified_count": unverified,
                "filter_mode": "student_period_query",
                "filters_applied": true,
                "filters_verified": availability.is_period_verified(),
                "availability": availability.as_str(),
                "query_time": now.format("%Y-%m-%d %H:%M:%S").to_string(),
                "auto_strategy": self.context.get("auto_strategy").and_then(Value::as_str).unwrap_or("fallback"),
                "is_vacation": self.context.get("is_vacation").and_then(Value::as_bool).unwrap_or(false),
                "vacation_notice": self.context.get("vacation_notice").and_then(Value::as_str).unwrap_or_default()
            },
            "sync_time": now.to_rfc3339()
        })
    }
}

/// 学生端筛选值可能来自内置简称，也可能来自教务下拉框。
/// 只合并完整的数字楼名，避免「3教」命中「13教」或「3教实训楼」。
fn student_building_key(name: &str) -> String {
    let compact: String = name.chars().filter(|c| !c.is_whitespace()).collect();
    let digits = cjk_digits_to_ascii(&compact);
    for suffix in ["号教学楼", "号教学", "号楼", "教学楼", "教", "号", ""] {
        if let Some(number) = digits.strip_suffix(suffix) {
            if !number.is_empty() && number.bytes().all(|b| b.is_ascii_digit()) {
                return number.to_owned();
            }
        }
    }
    compact.to_lowercase()
}

fn field<'a>(row: &'a Value, key: &str) -> &'a str {
    row.get(key)
        .and_then(Value::as_str)
        .unwrap_or_default()
        .trim()
}

#[derive(Debug, PartialEq, Eq)]
enum StudentRoomStatus {
    Available,
    Occupied,
    Unknown,
}

fn student_room_status(value: Option<&Value>) -> StudentRoomStatus {
    match value {
        Some(Value::String(s)) if s.trim() == "0" => StudentRoomStatus::Available,
        Some(Value::String(s)) if s.trim() == "1" => StudentRoomStatus::Occupied,
        Some(Value::Number(n)) if n.as_f64() == Some(0.0) => StudentRoomStatus::Available,
        Some(Value::Number(n)) if n.as_f64() == Some(1.0) => StudentRoomStatus::Occupied,
        _ => StudentRoomStatus::Unknown,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use chrono::TimeZone;

    fn requested() -> ClassroomQuery {
        ClassroomQuery::new(
            json!({
                "semester": "2026-2027-1", "start_date": "2026-11-09", "end_date": "2027-01-10",
                "is_in_semester":true, "is_vacation":false, "total_weeks":9, "current_week":8,
                "current_weekday":7, "auto_strategy":"current"
            }),
            Local.with_ymd_and_hms(2027, 1, 3, 19, 0, 0).unwrap(),
            Some(9),
            Some(1),
            Some(vec![2, 1, 2]),
            None,
        )
    }

    #[test]
    fn explicit_next_monday_overrides_sunday_and_evening_defaults() {
        let query = requested();
        let result = query.student_response(&[json!({"jsmc":"101","jyzt":0})], "1,2");
        assert_eq!(result["meta"]["date_iso"], "2027-01-04");
        assert_eq!(result["meta"]["weekday"], 1);
        assert_eq!(result["meta"]["week"], 9);
        assert_eq!(result["meta"]["periods"], json!([1, 2]));
        assert_eq!(result["meta"]["availability"], "period_free");
    }

    #[test]
    fn missing_expired_or_inconsistent_calendar_never_fabricates_today_or_availability() {
        for (key, replacement) in [
            ("start_date", json!("")),
            ("start_date", json!("2026-11-10")),
            ("end_date", json!("2027-01-03")),
            ("total_weeks", json!(8)),
            ("current_week", json!(7)),
            ("current_weekday", json!(6)),
            ("auto_strategy", json!("fallback")),
            ("auto_strategy", json!("current_expected")),
            ("is_vacation", json!(true)),
            ("is_in_semester", json!(false)),
            ("semester", Value::Null),
        ] {
            let mut query = requested();
            query.context[key] = replacement;
            let result = query.student_response(&[json!({"jsmc":"101","jyzt":"0"})], "1,2");
            assert_eq!(result["meta"]["availability"], "unknown", "{key}");
            assert_eq!(result["meta"]["date_iso"], "", "{key}");
            assert_eq!(result["meta"]["date_str"], "");
            assert_eq!(result["meta"]["date_source"], "unavailable");
            assert_eq!(result["data"][0]["status"], "状态未知");
        }
    }

    #[test]
    fn extreme_or_invalid_period_dates_are_not_wrapped() {
        let mut query = requested();
        query.context["total_weeks"] = json!(i32::MAX);
        for week in [i32::MIN, 0, i32::MAX] {
            query.week = week;
            assert_eq!(query.student_date(), None);
        }
        query.week = 9;
        for weekday in [i32::MIN, 0, 8, i32::MAX] {
            query.weekday = weekday;
            assert_eq!(query.student_date(), None);
        }
    }

    #[test]
    fn student_building_filter_matches_full_names_and_fallback_aliases_only() {
        let mut query = requested();
        let rows = [
            "3号教学楼",
            "三 教",
            "13教",
            "3教实训楼",
            "艺术楼",
            "设计艺术楼",
        ]
        .iter()
        .map(|building| json!({"jsmc":"101", "jxlmc":building, "jyzt":0}))
        .collect::<Vec<_>>();
        for alias in ["3教", "三号楼", "3号教学楼"] {
            query.building = Some(alias.to_owned());
            let result = query.student_response(&rows, "1,2");
            assert_eq!(result["meta"]["total"], 2);
            assert_eq!(result["data"][0]["building"], "3号教学楼");
            assert_eq!(result["data"][1]["building"], "三 教");
        }
        query.building = Some("艺术楼".to_owned());
        let result = query.student_response(&rows, "1,2");
        assert_eq!(result["meta"]["total"], 1);
        assert_eq!(result["data"][0]["building"], "艺术楼");
    }

    #[test]
    fn students_only_get_explicit_zeroes_as_available() {
        let result = requested().student_response(
            &[
                json!({"jsmc":"101","jyzt":0}),
                json!({"jsmc":"102","jyzt":" 0 "}),
                json!({"jsmc":"103","jyzt":"1"}),
                json!({"jsmc":"104","jyzt":1}),
                json!({"jsmc":"105"}),
                json!({"jsmc":"106","jyzt":2}),
            ],
            "1,2",
        );
        assert_eq!(result["meta"]["availability"], "period_free");
        assert_eq!(result["meta"]["total"], 2);
        assert_eq!(result["meta"]["unverified_count"], 2);
        assert_eq!(result["data"][0]["name"], "101");
        assert_eq!(result["data"][1]["name"], "102");
        assert_eq!(result["data"][1]["status"], "可用");
    }

    #[test]
    fn unknown_rows_are_neither_occupied_nor_a_verified_empty_result() {
        for room in [
            json!({"jsmc":"101"}),
            json!({"jsmc":"101","jyzt":false}),
            json!({"jsmc":"101","jyzt":null}),
            json!({"jsmc":"101","jyzt":"2"}),
            json!({"jsmc":"101","jyzt":" "}),
            json!({"jsmc":"101","jyzt":-1}),
        ] {
            let result =
                requested().student_response(&[room, json!({"jsmc":"102","jyzt":1})], "1,2");
            assert_eq!(result["meta"]["availability"], "unknown");
            assert_eq!(result["meta"]["filters_verified"], false);
            assert_eq!(result["meta"]["total"], 1);
            assert_eq!(result["data"][0]["status"], "状态未知");
        }
        for rows in [
            vec![],
            vec![
                json!({"jsmc":"101","jyzt":1}),
                json!({"jsmc":"102","jyzt":"1"}),
            ],
        ] {
            let result = requested().student_response(&rows, "1,2");
            assert_eq!(result["meta"]["availability"], "period_free");
            assert_eq!(result["data"], json!([]));
        }
    }
}
