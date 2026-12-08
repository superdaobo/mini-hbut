//! 学习通原生课表兜底（`https://kb.chaoxing.com/pc/curriculum/getMyLessons`）。
//!
//! 当学习通登录态下学校超星教务入口（`hbut.jw.chaoxing.com`）维护、502 或超时时，
//! 自动回退拉取学习通原生课表并聚合为标准 `ScheduleCourse` 与当前周次。

use super::super::*;

impl HbutClient {
    /// 学习通原生课表接口（`https://kb.chaoxing.com/pc/curriculum/getMyLessons`）。
    ///
    /// 先请求默认接口获取课表 `uuid`、`schoolYear`、`semester`、`realCurrentWeek`、`maxWeek`，
    /// 再并发拉取 `1..=maxWeek` 的课程列表并按课程/时段去重合并周次。
    pub(crate) async fn fetch_chaoxing_kb_schedule(
        &self,
        requested_semester: Option<&str>,
    ) -> Result<(Vec<ScheduleCourse>, i32), Box<dyn std::error::Error + Send + Sync>> {
        let base_url = "https://kb.chaoxing.com/pc/curriculum/getMyLessons";
        let resp = self
            .client
            .get(base_url)
            .header("Accept", "application/json, text/plain, */*")
            .header(
                "Referer",
                "https://kb.chaoxing.com/res/app/curriculum/schedule.html",
            )
            .timeout(std::time::Duration::from_secs(8))
            .send()
            .await?;
        let status = resp.status();
        let final_url = resp.url().to_string();
        if final_url.contains("passport2.chaoxing.com/login")
            || final_url.contains("passport2.chaoxing.com/mlogin")
        {
            return Err("学习通会话已过期，无法拉取学习通课表".into());
        }
        if !status.is_success() {
            return Err(format!("学习通课表元数据请求失败: {}", status).into());
        }
        let meta_json: serde_json::Value = resp.json().await?;
        if meta_json.get("result").and_then(|v| v.as_i64()) != Some(1) {
            return Err("学习通课表接口未返回有效数据".into());
        }
        let data = meta_json
            .get("data")
            .ok_or("学习通课表响应缺少 data 字段")?;
        let curriculum = data
            .get("curriculum")
            .ok_or("学习通课表响应缺少 curriculum 字段")?;

        let kb_semester = chaoxing_kb_semester_code(curriculum);
        if let (Some(req), Some(actual)) = (
            requested_semester.map(str::trim).filter(|s| !s.is_empty()),
            kb_semester.as_deref(),
        ) {
            if req != actual {
                return Err(format!(
                    "学习通原生课表仅包含当前学期（{}），与所选学期（{}）不一致",
                    actual, req
                )
                .into());
            }
        }

        let current_week = curriculum
            .get("realCurrentWeek")
            .and_then(|v| v.as_i64())
            .map(|w| w.clamp(1, 30) as i32)
            .unwrap_or(1);
        let max_week = curriculum
            .get("maxWeek")
            .and_then(|v| v.as_i64())
            .map(|w| w.clamp(1, 24) as i32)
            .unwrap_or(20);
        let uuid = curriculum
            .get("uuid")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("");

        let mut raw_lessons: Vec<serde_json::Value> = Vec::new();
        if uuid.is_empty() || max_week <= 1 {
            if let Some(arr) = data.get("lessonArray").and_then(|v| v.as_array()) {
                raw_lessons.extend(arr.iter().cloned());
            }
        } else {
            // 限流并发拉取全部周次（最多 5 并发，避免移动端/服务端限流），显式区分空周与失败周，
            // 对失败周次做 1 次重试；若仍有缺失周次则返回错误，避免用残缺课表覆写完整本地缓存。
            use futures::stream::{self, StreamExt};

            async fn fetch_single_kb_week(
                client: &reqwest::Client,
                base_url: &str,
                uuid: &str,
                week: i32,
            ) -> Result<Vec<serde_json::Value>, String> {
                let url = format!(
                    "{}?uuid={}&week={}",
                    base_url,
                    urlencoding::encode(uuid),
                    week
                );
                let resp = client
                    .get(&url)
                    .header("Accept", "application/json, text/plain, */*")
                    .header(
                        "Referer",
                        "https://kb.chaoxing.com/res/app/curriculum/schedule.html",
                    )
                    .timeout(std::time::Duration::from_secs(8))
                    .send()
                    .await
                    .map_err(|e| format!("week={week} 请求失败: {e}"))?;
                let final_url = resp.url().to_string();
                if final_url.contains("passport2.chaoxing.com/login")
                    || final_url.contains("passport2.chaoxing.com/mlogin")
                {
                    return Err(format!("week={week} 会话已过期"));
                }
                if !resp.status().is_success() {
                    return Err(format!("week={week} HTTP {}", resp.status()));
                }
                let j: serde_json::Value = resp
                    .json()
                    .await
                    .map_err(|e| format!("week={week} JSON 解析失败: {e}"))?;
                if j.get("result").and_then(|v| v.as_i64()) != Some(1) {
                    return Err(format!("week={week} result != 1"));
                }
                let arr = j
                    .get("data")
                    .and_then(|d| d.get("lessonArray"))
                    .and_then(|v| v.as_array())
                    .cloned()
                    .unwrap_or_default();
                Ok(arr)
            }

            let first_pass: Vec<(i32, Result<Vec<serde_json::Value>, String>)> =
                stream::iter(1..=max_week)
                    .map(|week| {
                        let client = self.client.clone();
                        let uuid = uuid.to_string();
                        async move {
                            let res = fetch_single_kb_week(&client, base_url, &uuid, week).await;
                            (week, res)
                        }
                    })
                    .buffer_unordered(5)
                    .collect()
                    .await;

            let mut failed_weeks = Vec::new();
            let mut week_entries: Vec<(i32, Vec<serde_json::Value>)> =
                Vec::with_capacity(max_week as usize);
            for (week, res) in first_pass {
                match res {
                    Ok(arr) => week_entries.push((week, arr)),
                    Err(_) => failed_weeks.push(week),
                }
            }

            if !failed_weeks.is_empty() {
                let retry_pass: Vec<(i32, Result<Vec<serde_json::Value>, String>)> =
                    stream::iter(failed_weeks)
                        .map(|week| {
                            let client = self.client.clone();
                            let uuid = uuid.to_string();
                            async move {
                                let res =
                                    fetch_single_kb_week(&client, base_url, &uuid, week).await;
                                (week, res)
                            }
                        })
                        .buffer_unordered(3)
                        .collect()
                        .await;
                let mut still_failed = Vec::new();
                for (week, res) in retry_pass {
                    match res {
                        Ok(arr) => week_entries.push((week, arr)),
                        Err(e) => still_failed.push(e),
                    }
                }
                if !still_failed.is_empty() {
                    return Err(format!(
                        "学习通课表有 {} 周拉取失败（首条：{}），已跳过更新以保护本地课表缓存",
                        still_failed.len(),
                        still_failed[0]
                    )
                    .into());
                }
            }

            week_entries.sort_by_key(|(week, _)| *week);
            for (week, arr) in week_entries {
                for mut lesson in arr {
                    if let Some(obj) = lesson.as_object_mut() {
                        obj.entry("_queriedWeek".to_string())
                            .or_insert_with(|| serde_json::json!(week));
                    }
                    raw_lessons.push(lesson);
                }
            }
        }

        let courses = merge_chaoxing_kb_lessons(&raw_lessons);
        Ok((courses, current_week))
    }
}

/// 将学习通课表 `curriculum` 中的 `schoolYear` + `semester` 转换为湖工大学期码（如 `2026-2027-1`）。
fn chaoxing_kb_semester_code(curriculum: &serde_json::Value) -> Option<String> {
    let year = curriculum.get("schoolYear").and_then(|v| {
        v.as_i64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
    })?;
    let sem = curriculum.get("semester").and_then(|v| {
        v.as_i64()
            .or_else(|| v.as_str().and_then(|s| s.trim().parse().ok()))
    })?;
    if !(2000..=2100).contains(&year) || !(1..=3).contains(&sem) {
        return None;
    }
    Some(format!("{}-{}-{}", year, year + 1, sem))
}

/// 解析学习通课表中的周次字符串（如 `"1"`, `"1,2,5"`, `"1-16"`）。
fn parse_kb_weeks_spec(raw: &str, fallback_week: Option<i32>) -> Vec<i32> {
    let mut out = Vec::new();
    for part in raw.split([',', '、', ';', ' ']) {
        let token = part.trim().trim_end_matches('周');
        if token.is_empty() {
            continue;
        }
        if let Some((a, b)) = token.split_once('-') {
            if let (Ok(start), Ok(end)) = (a.trim().parse::<i32>(), b.trim().parse::<i32>()) {
                if start >= 1 && end >= start && end <= 30 {
                    for w in start..=end {
                        out.push(w);
                    }
                }
            }
        } else if let Ok(w) = token.parse::<i32>() {
            if (1..=30).contains(&w) {
                out.push(w);
            }
        }
    }
    if out.is_empty() {
        if let Some(w) = fallback_week.filter(|w| (1..=30).contains(w)) {
            out.push(w);
        }
    }
    out
}

/// 将升序周次压缩成紧凑文案（例如 `[1, 2, 3, 5]` → `"1-3,5周"`）。
fn format_compact_weeks_text(weeks: &[i32]) -> String {
    if weeks.is_empty() {
        return String::new();
    }
    let mut segments: Vec<String> = Vec::new();
    let mut start = weeks[0];
    let mut prev = weeks[0];
    for &w in &weeks[1..] {
        if w == prev + 1 {
            prev = w;
        } else {
            if start == prev {
                segments.push(start.to_string());
            } else {
                segments.push(format!("{}-{}", start, prev));
            }
            start = w;
            prev = w;
        }
    }
    if start == prev {
        segments.push(start.to_string());
    } else {
        segments.push(format!("{}-{}", start, prev));
    }
    format!("{}周", segments.join(","))
}

/// 合并学习通按周返回的课程数组，按（课程名、教师、教室、星期、起始节、连堂节数）去重并聚合周次。
fn merge_chaoxing_kb_lessons(raw_lessons: &[serde_json::Value]) -> Vec<ScheduleCourse> {
    use std::collections::BTreeMap;

    #[derive(PartialEq, Eq, PartialOrd, Ord)]
    struct GroupKey {
        weekday: i32,
        period: i32,
        djs: i32,
        name: String,
        teacher: String,
        room: String,
    }

    struct GroupAcc {
        weeks: std::collections::BTreeSet<i32>,
        class_name: String,
    }

    let mut grouped: BTreeMap<GroupKey, GroupAcc> = BTreeMap::new();
    for item in raw_lessons {
        let name = item
            .get("name")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        if name.is_empty() {
            continue;
        }
        let weekday = item.get("dayOfWeek").and_then(|v| v.as_i64()).unwrap_or(0) as i32;
        let period = item
            .get("beginNumber")
            .and_then(|v| v.as_i64())
            .unwrap_or(0) as i32;
        let djs = item
            .get("length")
            .and_then(|v| v.as_i64())
            .unwrap_or(2)
            .clamp(1, 6) as i32;
        if !(1..=7).contains(&weekday) || !(1..=12).contains(&period) {
            continue;
        }
        let teacher = item
            .get("teacherName")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let room = item
            .get("location")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let class_name = item
            .get("className")
            .and_then(|v| v.as_str())
            .map(str::trim)
            .unwrap_or("")
            .to_string();
        let weeks_raw = item.get("weeks").and_then(|v| v.as_str()).unwrap_or("");
        let fallback_week = item
            .get("_queriedWeek")
            .and_then(|v| v.as_i64())
            .map(|w| w as i32);
        let weeks = parse_kb_weeks_spec(weeks_raw, fallback_week);
        if weeks.is_empty() {
            continue;
        }

        let key = GroupKey {
            weekday,
            period,
            djs,
            name,
            teacher,
            room,
        };
        let acc = grouped.entry(key).or_insert_with(|| GroupAcc {
            weeks: std::collections::BTreeSet::new(),
            class_name: String::new(),
        });
        for w in weeks {
            acc.weeks.insert(w);
        }
        if acc.class_name.is_empty() && !class_name.is_empty() {
            acc.class_name = class_name;
        }
    }

    grouped
        .into_iter()
        .enumerate()
        .map(|(idx, (key, acc))| {
            let weeks: Vec<i32> = acc.weeks.into_iter().collect();
            let weeks_text = format_compact_weeks_text(&weeks);
            let building = key
                .room
                .split('-')
                .next()
                .map(str::trim)
                .unwrap_or("")
                .to_string();
            ScheduleCourse {
                id: format!("cxkb-{}-{}-{}", idx + 1, key.weekday, key.period),
                name: key.name,
                teacher: key.teacher,
                room: key.room.clone(),
                room_code: key.room,
                building,
                weekday: key.weekday,
                period: key.period,
                djs: key.djs,
                weeks,
                weeks_text,
                credit: String::new(),
                class_name: acc.class_name,
                class_size: None,
                teach_type: None,
            }
        })
        .collect()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn chaoxing_kb_semester_and_lesson_merge_produce_valid_courses() {
        let curriculum = serde_json::json!({
            "schoolYear": 2026,
            "semester": 1,
            "realCurrentWeek": 15
        });
        assert_eq!(
            chaoxing_kb_semester_code(&curriculum).as_deref(),
            Some("2026-2027-1")
        );

        let lessons = vec![
            serde_json::json!({
                "name": "大学物理(一)-2",
                "teacherName": "张老师",
                "location": "3-005",
                "dayOfWeek": 2,
                "beginNumber": 3,
                "length": 2,
                "weeks": "1",
                "className": "测试1班"
            }),
            serde_json::json!({
                "name": "大学物理(一)-2",
                "teacherName": "张老师",
                "location": "3-005",
                "dayOfWeek": 2,
                "beginNumber": 3,
                "length": 2,
                "weeks": "2,3,5",
                "className": "测试1班"
            }),
            serde_json::json!({
                "name": "大学物理(一)-2",
                "teacherName": "张老师",
                "location": "3-005",
                "dayOfWeek": 2,
                "beginNumber": 3,
                "length": 2,
                "weeks": "1",
                "className": "测试1班"
            }),
        ];
        let courses = merge_chaoxing_kb_lessons(&lessons);
        assert_eq!(courses.len(), 1);
        assert_eq!(courses[0].name, "大学物理(一)-2");
        assert_eq!(courses[0].teacher, "张老师");
        assert_eq!(courses[0].room, "3-005");
        assert_eq!(courses[0].weekday, 2);
        assert_eq!(courses[0].period, 3);
        assert_eq!(courses[0].djs, 2);
        assert_eq!(courses[0].weeks, vec![1, 2, 3, 5]);
        assert_eq!(courses[0].weeks_text, "1-3,5周");
    }
}
