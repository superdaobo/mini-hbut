//! 兼容原有 Rust 调用方。沿用学生教务查询和校历，桌面及移动应用走 AcademicReadService。
use crate::domain::periods::periods_at;
use crate::http_client::academic::{
    classroom_query::student_building_key,
    classroom_student::{self, Filters},
    classroom_teacher::{format_periods_csv, validate_weekday},
};
use crate::http_client::HbutClient;
use chrono::{Datelike, Local, NaiveDate, Timelike};
use reqwest::Client;
use serde::{Deserialize, Serialize};
use serde_json::Value;

const JWXT_BASE_URL: &str = "https://jwxt.hbut.edu.cn";

/// 教室实体
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Classroom {
    /// 教室名称 (如 "教一-101")
    pub name: String,
    /// 所属教学楼
    pub building: String,
    /// 容量 (座位数)
    pub capacity: i32,
    /// 具体地址
    pub address: String,
    /// 校区
    pub campus: String,
}

/// 教学楼实体
#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct Building {
    pub id: String,
    pub name: String,
    pub campus: String,
}

pub struct ClassroomModule {
    client: Client,
    semester: String,
    semester_start: Option<NaiveDate>,
}

impl ClassroomModule {
    pub fn new(client: Client) -> Self {
        Self {
            client,
            semester: crate::semester_catalog::current_semester_by_date(),
            semester_start: None,
        }
    }

    pub fn set_semester(&mut self, semester: &str, start_date: NaiveDate) {
        self.semester = semester.trim().to_owned();
        self.semester_start = Some(start_date);
    }

    /// 仅用于同步显示默认值。没有设置开学日时，实际查询按校历获取周次。
    pub fn get_current_week(&self) -> i32 {
        let today = Local::now().date_naive();
        if let Some(start) = self.semester_start {
            return ((today - start).num_days() / 7 + 1).clamp(1, 25) as i32;
        }
        HbutClient::estimate_current_week_by_semester(&self.semester, today, 25).unwrap_or(1)
    }

    pub fn get_current_weekday(&self) -> i32 {
        Local::now().date_naive().weekday().number_from_monday() as i32
    }

    pub fn get_current_periods(&self) -> Vec<i32> {
        let now = Local::now();
        periods_at(now.hour() * 60 + now.minute())
    }

    pub async fn get_buildings(
        &self,
    ) -> Result<Vec<Building>, Box<dyn std::error::Error + Send + Sync>> {
        let list = classroom_student::buildings(&self.client, JWXT_BASE_URL).await?;
        Ok(list
            .iter()
            .map(|item| Building {
                id: field(item, "code").to_owned(),
                name: field(item, "name").to_owned(),
                campus: String::new(),
            })
            .collect())
    }

    pub async fn query_empty_classrooms(
        &self,
        week: Option<i32>,
        weekday: Option<i32>,
        periods: Option<Vec<i32>>,
        campus: Option<&str>,
        building: Option<&str>,
        min_seats: Option<i32>,
        max_seats: Option<i32>,
    ) -> Result<Vec<Classroom>, Box<dyn std::error::Error + Send + Sync>> {
        let weekday = weekday.unwrap_or_else(|| self.get_current_weekday());
        if !validate_weekday(weekday) || week.is_some_and(|value| value <= 0) {
            return Err("周次或星期无效".into());
        }
        let periods = periods.unwrap_or_else(|| self.get_current_periods());
        let periods = format_periods_csv(&periods).ok_or("节次无效")?;
        let week = match (week, self.semester_start) {
            (Some(week), _) => week,
            (None, Some(_)) => self.get_current_week(),
            (None, None) => {
                classroom_student::current_week(&self.client, JWXT_BASE_URL, &self.semester).await?
            }
        };
        let filters = Filters {
            semester: &self.semester,
            week,
            weekday,
            periods: &periods,
            campus: campus
                .map(str::trim)
                .filter(|v| !v.is_empty())
                .unwrap_or("1"),
            building: "",
        };
        let rows = classroom_student::rooms(&self.client, JWXT_BASE_URL, &filters).await?;
        Ok(matching_rooms(&rows, building, min_seats, max_seats))
    }
}

fn field<'a>(row: &'a Value, key: &str) -> &'a str {
    row[key].as_str().unwrap_or_default().trim()
}

fn matching_rooms(
    rows: &[Value],
    building: Option<&str>,
    min: Option<i32>,
    max: Option<i32>,
) -> Vec<Classroom> {
    let selected = building.map(str::trim).filter(|v| !v.is_empty());
    let key = selected.map(student_building_key);
    rows.iter()
        .filter_map(|row| {
            let name = field(row, "jsmc");
            let building_name = field(row, "jxlmc");
            if let (Some(selected), Some(key)) = (selected, key.as_ref()) {
                if field(row, "jxldm") != selected && student_building_key(building_name) != *key {
                    return None;
                }
            }
            let capacity = row["zdskrnrs"]
                .as_i64()
                .and_then(|n| i32::try_from(n).ok())
                .or_else(|| field(row, "zdskrnrs").parse().ok());
            if min.is_some_and(|n| capacity.is_none_or(|v| v < n))
                || max.is_some_and(|n| capacity.is_none_or(|v| v > n))
            {
                return None;
            }
            Some(Classroom {
                name: if name.is_empty() {
                    field(row, "jsbh")
                } else {
                    name
                }
                .to_owned(),
                building: building_name.to_owned(),
                capacity: capacity.unwrap_or_default(),
                address: field(row, "jsdz").to_owned(),
                campus: field(row, "xqmc").to_owned(),
            })
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn classroom_compatibility_keeps_building_and_capacity_filters() {
        let rows = [
            json!({"jsmc":"101","jxldm":"24","jxlmc":"3号楼","zdskrnrs":"45"}),
            json!({"jsmc":"102","jxldm":"24","jxlmc":"3号楼","zdskrnrs":75}),
            json!({"jsmc":"103","jxldm":"24","jxlmc":"3号楼"}),
            json!({"jsmc":"104","jxldm":"52","jxlmc":"13教","zdskrnrs":45}),
        ];
        for label in ["三教", "24"] {
            let chosen = matching_rooms(&rows, Some(label), Some(40), Some(50));
            assert_eq!(chosen.len(), 1);
            assert_eq!(chosen[0].name, "101");
            assert_eq!(chosen[0].capacity, 45);
        }
        assert_eq!(matching_rooms(&rows, None, None, None).len(), 4);
    }
}
