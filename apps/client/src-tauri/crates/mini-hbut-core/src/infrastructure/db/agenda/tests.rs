#![allow(clippy::unwrap_used)]

use super::*;
use crate::db::{init_db, save_cache};

fn term(db: &Path, key: &str, start: &str, end: &str, label: &str) {
    let semester = key.split_once(':').unwrap().1;
    save_cache(db, "schedule_cache", key, &json!({
        "success":true, "meta":{"semester":semester,"start_date":start,"end_date":end,"total_weeks":20},
        "data":[{"name":label}]
    })).unwrap();
    save_cache(
        db,
        "exams_cache",
        key,
        &json!({
            "success":true, "data":[{"course_name":label}]
        }),
    )
    .unwrap();
}

fn read(db: &Path, kind: Kind, day: &str) -> Option<Value> {
    cached_agenda(db, "student", kind, day.parse().unwrap()).unwrap()
}

#[test]
fn explicit_calendars_work_without_default_or_current_keys() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("agenda.db");
    init_db(&db).unwrap();
    term(&db, "student:2026-2027-1", "2026-08-31", "", "新学期");
    let exams = || read(&db, Kind::Exams, "2026-08-31").unwrap();
    assert_eq!(exams()["meta"]["semester"], "2026-2027-1");
    // 最后查看了旧学期，不能覆盖已经开学的新学期。
    term(
        &db,
        "student:2025-2026-2",
        "2026-03-02",
        "2026-07-05",
        "旧学期",
    );
    assert_eq!(exams()["data"][0]["course_name"], "新学期");
    let timetable = read(&db, Kind::Timetable, "2026-08-31").unwrap();
    assert_eq!(timetable["data"][0]["name"], "新学期");
    assert_eq!(
        read(&db, Kind::Exams, "2026-08-24").unwrap()["data"][0]["course_name"],
        "新学期"
    );
    assert_eq!(
        read(&db, Kind::Exams, "2026-08-23").unwrap()["data"][0]["course_name"],
        "旧学期"
    );
}

#[test]
fn active_term_wins_over_future_or_mismatched_calendars() {
    let dir = tempfile::tempdir().unwrap();
    let db = dir.path().join("agenda.db");
    init_db(&db).unwrap();
    // 日期推算已进入春季，实际秋季尚未结束。其他账号的校历不能参与选择。
    term(
        &db,
        "student:2025-2026-1",
        "2025-09-29",
        "2026-02-15",
        "秋季",
    );
    term(
        &db,
        "student:2025-2026-2",
        "2026-02-16",
        "2026-07-05",
        "春季",
    );
    term(
        &db,
        "student2:2025-2026-2",
        "2026-02-09",
        "2026-06-28",
        "其他账号",
    );
    let exams = |date| read(&db, Kind::Exams, date).unwrap()["data"][0]["course_name"].clone();
    assert_eq!(exams("2026-02-15"), "秋季");
    assert_eq!(exams("2026-02-16"), "春季");
    save_cache(&db,"schedule_cache","student:2025-2026-1", &json!({
        "success":true,"meta":{"semester":"2025-2026-2","start_date":"2025-09-29","end_date":"2026-02-15"},"data":[]
    })).unwrap();
    assert_eq!(exams("2026-02-15"), "春季");
}
