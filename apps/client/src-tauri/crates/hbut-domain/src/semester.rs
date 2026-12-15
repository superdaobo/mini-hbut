//! 学期归属的日期回退规则。官方学期字段优先，调用方负责提供业务日期。

use chrono::{Datelike, NaiveDate};

#[derive(Debug, Clone, Copy, PartialEq, Eq, PartialOrd, Ord)]
pub struct Semester {
    start: i32,
    term: u8,
}

impl Semester {
    pub fn on(date: NaiveDate) -> Self {
        let start = if date.month() >= 9 {
            date.year()
        } else {
            date.year() - 1
        };
        let term = if (2, 15) <= (date.month(), date.day()) && date.month() < 9 {
            2
        } else {
            1
        };
        Self { start, term }
    }

    pub fn from_parts(start: i32, end: i32, term: u8) -> Option<Self> {
        if !(1000..=9998).contains(&start) || end != start + 1 || !(1..=2).contains(&term) {
            return None;
        }
        Some(Self { start, term })
    }

    pub fn key(self) -> String {
        format!("{}-{}-{}", self.start, self.start + 1, self.term)
    }

    pub fn label(self) -> String {
        let term = if self.term == 1 {
            "第一学期"
        } else {
            "第二学期"
        };
        format!("{}-{} {term}", self.start, self.start + 1)
    }
}

/// 学期序号每增加一代表向后一个学期。不接收跨学年、越界或含额外字段的键。
pub fn semester_index(key: &str) -> Option<i32> {
    let mut parts = key.trim().split('-').map(str::trim);
    let semester = Semester::from_parts(
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
        parts.next()?.parse().ok()?,
    )?;
    parts
        .next()
        .is_none()
        .then_some(semester.start * 2 + i32::from(semester.term) - 1)
}

pub fn semester_by_date(date: NaiveDate) -> String {
    Semester::on(date).key()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn spring_turns_on_february_fifteenth_and_years_change_in_september() {
        for (month, day, label, key) in [
            (1, 1, "2025-2026 第一学期", "2025-2026-1"),
            (2, 14, "2025-2026 第一学期", "2025-2026-1"),
            (2, 15, "2025-2026 第二学期", "2025-2026-2"),
            (8, 31, "2025-2026 第二学期", "2025-2026-2"),
            (9, 1, "2026-2027 第一学期", "2026-2027-1"),
            (12, 31, "2026-2027 第一学期", "2026-2027-1"),
        ] {
            let date = NaiveDate::from_ymd_opt(2026, month, day).unwrap();
            assert_eq!(semester_by_date(date), key);
            assert_eq!(Semester::on(date).label(), label);
        }
    }

    #[test]
    fn rejects_inconsistent_years_before_any_arithmetic_can_overflow() {
        for key in [
            "2147483647-0-1",
            "1800-1802-1",
            "0-1-1",
            "2026-2027-3",
            "2026-2027-1-0",
        ] {
            assert_eq!(semester_index(key), None);
        }
        assert_eq!(semester_index(" 2026-2027-2 "), Some(4053));
    }
}
