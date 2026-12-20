//! 师生的教室资源域不同。只读快照必须匹配同一账号、来源和时段，不能作为实时空闲证明。

use crate::domain::auth::UserInfo;
use crate::http_client::academic::classroom_query::ClassroomQuery;
use chrono::NaiveDate;
use serde_json::{json, Value};

pub(super) const BUILDINGS_TABLE: &str = "classroom_public_cache";
pub(super) const ROOMS_TABLE: &str = "classroom_cache";

fn scope(user: Option<&UserInfo>, day: NaiveDate) -> Option<String> {
    let user = user?;
    let id = user.student_id.trim();
    if id.is_empty() {
        return None;
    }
    let version = if user.role.is_teacher() { "v2" } else { "v3" };
    Some(format!(
        "{}:{id}:classroom:{version}:{day}",
        user.role.as_str()
    ))
}

pub(super) fn buildings_key(user: Option<&UserInfo>, day: NaiveDate) -> Option<String> {
    Some(format!("{}:buildings", scope(user, day)?))
}

/// 使用当前账号当天已经加载的学生目录，不为选楼额外请求一次教务页面。
pub(super) fn cached_building_code(
    db_path: &std::path::Path,
    user: Option<&UserInfo>,
    query: &ClassroomQuery,
) -> Option<String> {
    let name = query.building.as_deref()?;
    if user?.role.is_teacher() {
        return None;
    }
    let key = buildings_key(user, query.today)?;
    let (catalog, _) = crate::db::get_cache(db_path, BUILDINGS_TABLE, &key).ok()??;
    let list = checked_buildings(catalog, false);
    crate::http_client::academic::classroom_student::building_code(list["data"].as_array()?, name)
}

pub(super) fn rooms_key(user: Option<&UserInfo>, query: &ClassroomQuery) -> Option<String> {
    let scope = scope(user, query.today)?;
    let filters = json!([
        query.semester,
        query.week,
        query.weekday,
        query.periods,
        query.building
    ]);
    Some(format!("{scope}:{filters}"))
}

/// 明确拒绝、非法参数和无法核验的响应不能用旧快照掩盖。断网仍可查看上次结果。
pub(super) fn denies_fallback(table: &str, data: &Value) -> bool {
    matches!(table, BUILDINGS_TABLE | ROOMS_TABLE)
        && (data["availability"] == "unauthorized"
            || data["meta"]["availability"] == "unauthorized"
            || data["error_code"].as_str().is_some_and(|code| {
                code.starts_with("invalid_")
                    || matches!(code, "classroom_rejected" | "classroom_response")
            }))
}

fn mismatched_source() -> Value {
    json!({"success":false, "error":"教室数据来源或查询时段已变化，请重新查询"})
}

pub(super) fn checked_buildings(data: Value, teacher: bool) -> Value {
    if data["success"] == false {
        return data;
    }
    let source = data["meta"]["source"].as_str().unwrap_or_default();
    let expected = if teacher {
        "teacher_resource_domain"
    } else {
        ""
    };
    if data["success"] != true || !data["data"].is_array() || source != expected {
        return mismatched_source();
    }
    data
}

pub(super) fn checked_rooms(mut data: Value, teacher: bool, query: &ClassroomQuery) -> Value {
    if data["success"] == false {
        return data;
    }
    let mode = if teacher {
        "teacher_period_query"
    } else {
        "student_period_query"
    };
    let meta = &data["meta"];
    if data["success"] != true
        || !data["data"].is_array()
        || meta["filter_mode"] != mode
        || meta["semester"] != query.semester
        || meta["week"] != query.week
        || meta["weekday"] != query.weekday
        || meta["periods"] != json!(query.periods)
    {
        return mismatched_source();
    }
    let mut unverified = data["offline"] == true;
    if !teacher {
        // 同一天内刷新校历也可能改变学期首日。日期冲突时不展示旧时段，
        // 当前无法核对日期时仍允许查看离线教室名，但去掉日期与空闲判断。
        if let Some(date) = query.student_date() {
            if meta["date_source"] != "semester_calendar" || meta["date_iso"] != date.to_string() {
                return mismatched_source();
            }
        } else {
            unverified = true;
            data["meta"]["date_source"] = json!("unavailable");
            data["meta"]["date_iso"] = json!("");
            data["meta"]["date_str"] = json!("");
        }
    }
    if unverified {
        data["meta"]["availability"] = json!("unknown");
        data["meta"]["filters_verified"] = json!(false);
        if let Some(rooms) = data["data"].as_array_mut() {
            for room in rooms {
                if let Some(status) = room.get_mut("status") {
                    *status = json!("状态未知");
                }
            }
        }
    }
    data
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::domain::auth::IdentityRole;
    use chrono::{Local, TimeZone};

    fn account(id: &str, role: IdentityRole) -> UserInfo {
        UserInfo {
            student_id: id.to_owned(),
            role,
            ..UserInfo::default()
        }
    }

    fn query() -> ClassroomQuery {
        ClassroomQuery::new(
            json!({"semester":"2026-2027-1","current_week":8,"current_weekday":7}),
            Local.with_ymd_and_hms(2027, 1, 3, 8, 0, 0).unwrap(),
            None,
            None,
            None,
            None,
        )
    }

    #[test]
    fn both_resource_keys_isolate_role_account_and_civil_date() {
        let student = account("one", IdentityRole::Student);
        let mut slot = query();
        assert_eq!((slot.week, slot.weekday), (8, 7));
        assert_eq!(slot.periods, vec![1, 2, 3, 4]);
        let rooms = rooms_key(Some(&student), &slot);
        let buildings = buildings_key(Some(&student), slot.today);
        for other in [
            account("one", IdentityRole::Teacher),
            account("two", IdentityRole::Student),
        ] {
            assert_ne!(rooms, rooms_key(Some(&other), &slot));
            assert_ne!(buildings, buildings_key(Some(&other), slot.today));
        }
        assert_eq!(buildings_key(None, slot.today), None);
        assert_eq!(
            rooms_key(Some(&account("  ", IdentityRole::Student)), &slot),
            None
        );
        slot.today = slot.today.succ_opt().unwrap();
        assert_ne!(rooms, rooms_key(Some(&student), &slot));
        assert_ne!(buildings, buildings_key(Some(&student), slot.today));
        let mut other_term = query();
        other_term.semester = "2026-2027-2".to_owned();
        assert_ne!(rooms, rooms_key(Some(&student), &other_term));
        let mut other_periods = query();
        other_periods.periods = vec![5, 6];
        assert_ne!(rooms, rooms_key(Some(&student), &other_periods));
    }

    #[test]
    fn stale_or_missing_student_calendar_cannot_verify_a_cached_date() {
        let data = json!({"success":true,"data":[{"name":"A","status":"可用"}],"meta":{
            "semester":"2026-2027-1","week":8,"weekday":7,"periods":[1,2,3,4],
            "filter_mode":"student_period_query","availability":"period_free","filters_verified":true,
            "date_iso":"2027-01-03","date_source":"semester_calendar"
        }});
        let unknown = checked_rooms(data.clone(), false, &query());
        assert_eq!(unknown["meta"]["date_iso"], "");
        assert_eq!(unknown["meta"]["availability"], "unknown");
        assert_eq!(unknown["data"][0]["status"], "状态未知");

        let request = ClassroomQuery::new(
            json!({
                "semester":"2026-2027-1","current_week":8,"current_weekday":7,"total_weeks":9,
                "start_date":"2026-11-09","end_date":"2027-01-10","is_in_semester":true,"is_vacation":false,
                "auto_strategy":"current"
            }),
            Local.with_ymd_and_hms(2027, 1, 3, 8, 0, 0).unwrap(),
            None,
            None,
            None,
            None,
        );
        assert_eq!(checked_rooms(data.clone(), false, &request), data);
        for (field, value) in [
            ("date_iso", "2027-01-10"),
            ("date_source", "server_week_dates"),
        ] {
            let mut invalid = data.clone();
            invalid["meta"][field] = json!(value);
            assert_eq!(checked_rooms(invalid, false, &request)["success"], false);
        }
    }

    #[test]
    fn mismatched_roles_and_sources_cannot_change_the_building_selector_or_room_status() {
        let teacher =
            json!({"success":true, "data":[], "meta":{"source":"teacher_resource_domain"}});
        let student = json!({"success":true, "data":[]});
        assert_eq!(checked_buildings(teacher.clone(), true), teacher);
        assert_eq!(checked_buildings(teacher, false)["success"], false);
        assert_eq!(checked_buildings(student.clone(), false), student);
        assert_eq!(checked_buildings(student, true)["success"], false);

        let request = query();
        let mut data = json!({"success":true,"data":[{"name":"A"}],"meta":{
            "semester":request.semester,"week":8,"weekday":7,"periods":[1,2,3,4],
            "filter_mode":"teacher_period_query","availability":"period_free"
        }});
        assert_eq!(checked_rooms(data.clone(), true, &request), data);
        assert_eq!(
            checked_rooms(data.clone(), false, &request)["success"],
            false
        );
        data["meta"]["week"] = json!(9);
        assert_eq!(checked_rooms(data, true, &request)["success"], false);
    }
}
