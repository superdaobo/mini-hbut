//! 兼容两代教务接口的成绩解析。仅读取借用的 JSON，不复制整份成绩响应。

use super::GradeRecord;
use serde_json::Value;
use std::fmt;

#[derive(Debug, PartialEq, Eq)]
pub enum GradeParseError {
    Rejected { code: i64, message: String },
    InvalidResponse,
}

impl fmt::Display for GradeParseError {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        match self {
            Self::Rejected { code, message } => {
                write!(f, "成绩 API 返回错误: ret={code}, msg={message}")
            }
            Self::InvalidResponse => f.write_str("成绩数据格式不正确"),
        }
    }
}

impl std::error::Error for GradeParseError {}

/// 有效的空列表表示学校确认暂无成绩。协议错误和整页无效行均返回错误，
/// 使宿主能保留已有缓存，避免把解析异常当作远端删除。
pub fn parse_grades(json: &Value) -> Result<Vec<GradeRecord>, GradeParseError> {
    let modern = json.get("results");
    if modern.is_some() || json.get("ret").is_some() {
        let code = json
            .get("ret")
            .and_then(|value| {
                value
                    .as_i64()
                    .or_else(|| value.as_str()?.trim().parse().ok())
            })
            .unwrap_or(-1);
        if code != 0 {
            return Err(GradeParseError::Rejected {
                code,
                message: json
                    .get("msg")
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .to_owned(),
            });
        }
    }
    let rows = modern
        .or_else(|| json.get("items"))
        .and_then(Value::as_array)
        .ok_or(GradeParseError::InvalidResponse)?;
    let mut records = Vec::with_capacity(rows.len());
    records.extend(rows.iter().filter_map(parse_row));
    if !rows.is_empty() && records.is_empty() {
        return Err(GradeParseError::InvalidResponse);
    }
    Ok(records)
}

// 数字零是有效成绩。空白、null 和异常类型才让位给下一套字段名。
fn scalar(row: &Value, fields: &[&str]) -> Option<String> {
    fields.iter().find_map(|key| match row.get(*key)? {
        Value::String(text) if !text.trim().is_empty() => Some(text.trim().to_owned()),
        Value::Number(number) if number.is_f64() => Some(number.as_f64()?.to_string()),
        Value::Number(number) => Some(number.to_string()),
        _ => None,
    })
}

fn parse_row(row: &Value) -> Option<GradeRecord> {
    let name = row.get("kcmc")?.as_str()?;
    let course_name = name.split_once(']').map_or(name, |(_, text)| text).trim();
    if course_name.is_empty() {
        return None;
    }
    let term = scalar(row, &["xnxq"]).unwrap_or_else(|| {
        match (scalar(row, &["xnmmc"]), scalar(row, &["xqmmc"])) {
            (Some(year), Some(semester)) => format!("{year}-{semester}"),
            (Some(year), None) => year,
            (None, Some(semester)) => semester,
            (None, None) => String::new(),
        }
    });
    let course_nature_code = scalar(row, &["kcxz"]).unwrap_or_default();
    let course_nature = if course_nature_code.is_empty() {
        scalar(row, &["kcxzmc"]).unwrap_or_default()
    } else {
        course_nature_code.clone()
    };
    Some(GradeRecord {
        term,
        course_name: course_name.to_owned(),
        grade_id: scalar(row, &["id"]),
        course_code: scalar(row, &["kch", "kcbh"]),
        course_nature,
        course_nature_code,
        course_credit: scalar(row, &["xf"]).unwrap_or_else(|| "0".into()),
        final_score: scalar(row, &["zhcj", "cj"]).unwrap_or_default(),
        earned_credit: scalar(row, &["hdxf", "jd"]).unwrap_or_else(|| "0".into()),
        xfjd: scalar(row, &["xfjd", "fxcj"]).unwrap_or_default(),
        sfbk: scalar(row, &["sfbk"]).unwrap_or_default(),
        sfsq: scalar(row, &["sfsq"]).unwrap_or_default(),
        cjbj: scalar(row, &["cjbj"]).unwrap_or_default(),
        teacher: scalar(row, &["cjlrjsxm", "jsxm"]),
        kcbh: scalar(row, &["kcbh", "kch"]),
        course_teacher: None,
    })
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::grade::{grade_terms, GradeOutcome, GradePointSource};
    use serde_json::json;

    #[test]
    fn parsed_rows_match_the_shared_android_and_ios_baseline() {
        let response = include_str!(
            "../../../../plugins/tauri-plugin-hbut-background/contract-fixtures/grades-response.json"
        );
        let signatures: Value = serde_json::from_str(include_str!(
            "../../../../plugins/tauri-plugin-hbut-background/contract-fixtures/grades-signature-v1.json"
        ))
        .unwrap();
        let baseline = signatures["cases"]
            .as_array()
            .unwrap()
            .iter()
            .find(|c| c["name"] == "first-baseline")
            .unwrap();
        let expected = baseline["records"].as_array().unwrap();
        let rows = parse_grades(&serde_json::from_str(response).unwrap()).unwrap();
        assert_eq!(rows.len(), expected.len());
        for (row, record) in rows.iter().zip(expected) {
            assert_eq!(record["courseName"], row.course_name);
            assert_eq!(record["courseType"], row.course_nature);
            assert_eq!(record["credit"].as_f64(), row.course_credit.parse().ok());
            let score = &record["score"];
            let score = score
                .as_str()
                .map(str::to_owned)
                .unwrap_or_else(|| score.to_string());
            assert_eq!(row.final_score, score);
        }
        assert!(grade_terms(&rows).is_empty());
    }

    #[test]
    fn legacy_fields_and_identifiers_survive_the_wire_contract() {
        let rows = parse_grades(&json!({"items": [{
            "id": 9007199254740993_u64, "xnmmc":"2025-2026", "xqmmc":"2",
            "kcmc":"[A1] 微积分", "kch":"A1", "kcbh":"CODE", "xf":2.5,
            "kcxzmc":"选修", "zhcj":null, "cj":84.5, "hdxf":" ", "jd":2.5,
            "xfjd":null, "fxcj":3.0, "cjlrjsxm":"", "jsxm":"示例教师", "sfbk":1
        }]}))
        .unwrap();
        assert_eq!(
            serde_json::to_value(&rows[0]).unwrap(),
            json!({
                "grade_id":"9007199254740993","term":"2025-2026-2","course_name":"微积分",
                "course_code":"A1","kcbh":"CODE","course_credit":"2.5","course_nature_code":"",
                "course_nature":"选修","final_score":"84.5","earned_credit":"2.5","xfjd":"3",
                "teacher":"示例教师","course_teacher":null,"sfbk":"1","sfsq":"","cjbj":""
            })
        );
        assert_eq!(rows[0].outcome(), GradeOutcome::Retake);
    }

    #[test]
    fn missing_scores_are_pending_and_do_not_shadow_real_zeroes() {
        let rows = parse_grades(&json!({"ret":"0","results":[
            {"kcmc":"待录入"}, {"kcmc":"零分","zhcj":0,"cj":100,"xfjd":0,"fxcj":4},
            {"kcmc":"估算","zhcj":85}, {"kcmc":"异常数字","zhcj":"NaN","xfjd":"inf"}
        ]}))
        .unwrap();
        assert_eq!(rows[0].outcome(), GradeOutcome::Pending);
        assert_eq!(rows[0].grade_point(), None);
        assert_eq!(rows[1].final_score, "0");
        assert_eq!(rows[1].grade_point_source(), GradePointSource::Official);
        assert_eq!(rows[1].grade_point(), Some(0.0));
        assert_eq!(rows[2].grade_point(), Some(3.5));
        assert_eq!(rows[3].grade_point(), None);
    }

    #[test]
    fn malformed_payloads_do_not_discard_existing_caches() {
        for response in [
            json!({"items":[null, {}, {"kcmc":"[A] "}, "bad"]}),
            json!({"ret":0,"results":false,"items":[]}),
            json!({"ret":7,"items":[]}),
            json!({"ret":-1,"results":[]}),
            json!({"results":[]}),
            json!({}),
        ] {
            assert!(parse_grades(&response).is_err());
        }
        assert!(parse_grades(&json!({"ret":0,"results":[]}))
            .unwrap()
            .is_empty());
        assert!(parse_grades(&json!({"items":[]})).unwrap().is_empty());
    }
}
