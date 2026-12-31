//! MCP 只把绑定到本次日程查询的短时签名送到回环端口，避免 App 未运行时把长期令牌交给其他进程。
use super::{ensure_local_data_auth, ok, Error, Kind, Response};
use crate::http_server::auth::{local_data_error, local_token_invalid_error};
use axum::http::{header, HeaderMap, StatusCode};
use axum::response::IntoResponse;
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use ring::hmac;
use serde_json::{json, Value};
use std::collections::HashMap;

pub(super) enum Access {
    LocalToken,
    Signed { key: hmac::Key, request: String },
}

impl Access {
    pub(super) fn authorize(
        headers: &HeaderMap,
        token: Option<&str>,
        kind: Kind,
        now: i64,
    ) -> Result<Self, Error> {
        let Some(proof) = headers
            .get(header::AUTHORIZATION)
            .and_then(|v| v.to_str().ok())
            .and_then(|v| v.strip_prefix("LocalAgenda "))
        else {
            // 兼容既有的本机 Agent。签名只在这两个 GET 路由生效。
            ensure_local_data_auth(headers, token)?;
            return Ok(Self::LocalToken);
        };
        let token = token
            .filter(|s| !s.is_empty())
            .ok_or_else(local_token_invalid_error)?;
        let (stamp, signed) = proof
            .split_once('.')
            .ok_or_else(local_token_invalid_error)?;
        let (nonce, tag) = signed
            .split_once('.')
            .ok_or_else(local_token_invalid_error)?;
        let issued = stamp
            .parse::<i64>()
            .map_err(|_| local_token_invalid_error())?;
        if issued > now
            || now.abs_diff(issued) > 10
            || nonce.len() != 32
            || !nonce.bytes().all(|b| b.is_ascii_hexdigit())
            || tag.len() != 43
        {
            return Err(local_token_invalid_error());
        }
        let path = match kind {
            Kind::Timetable => "/local/timetable",
            Kind::Exams => "/local/exams",
        };
        let request = format!("mini-hbut-agenda-v1\nGET\n{path}\n{stamp}\n{nonce}");
        let key = hmac::Key::new(hmac::HMAC_SHA256, token.as_bytes());
        let signature = URL_SAFE_NO_PAD
            .decode(tag)
            .map_err(|_| local_token_invalid_error())?;
        hmac::verify(&key, request.as_bytes(), &signature)
            .map_err(|_| local_token_invalid_error())?;
        Ok(Self::Signed { key, request })
    }

    pub(super) fn respond(self, kind: Kind, mut payload: Value) -> Response {
        let mut response = match self {
            Self::LocalToken => ok(payload).into_response(),
            Self::Signed { key, request } => {
                if matches!(kind, Kind::Timetable) {
                    payload = timetable_fields(&payload);
                }
                let body = serde_json::to_vec(&ok(payload).0).map_err(|_| {
                    local_data_error(StatusCode::INTERNAL_SERVER_ERROR, "DB_READ_FAILED")
                })?;
                // 对实际传输的字节签名，双方无需约定 JSON 字段顺序。
                let mut digest = hmac::Context::with_key(&key);
                digest.update(format!("response\n{request}\n").as_bytes());
                digest.update(&body);
                let tag = URL_SAFE_NO_PAD.encode(digest.sign().as_ref());
                (
                    [
                        ("content-type", "application/json".to_owned()),
                        ("x-hbut-agenda-proof", tag),
                    ],
                    body,
                )
                    .into_response()
            }
        };
        response.headers_mut().insert(
            header::CACHE_CONTROL,
            header::HeaderValue::from_static("no-store"),
        );
        Ok(response)
    }
}

/// 普通 LocalToken 维持原始课表契约。签名调用只传计算教学周、连堂、教室所需的字段。
fn timetable_fields(payload: &Value) -> Value {
    let meta = &payload["meta"];
    let mut groups = HashMap::new();
    let mut courses = Vec::new();
    for raw in payload["data"].as_array().into_iter().flatten() {
        // 教师及班级只参与同一门课的连堂判定，用本次响应内的序号代替原始标识。
        let group = ["id", "source_id", "teacher", "class_name"].map(|k| &raw[k]);
        let index = groups.len() + 1;
        let id = groups.entry(group).or_insert(index);
        let mut course = json!({"id": *id});
        for field in [
            "name",
            "weekday",
            "period",
            "start_period",
            "end_period",
            "djs",
            "duration",
            "periods",
            "weeks",
            "building",
            "room",
            "room_code",
            "location",
        ] {
            if let Some(value) = raw.get(field) {
                course[field] = value.clone();
            }
        }
        courses.push(course);
    }
    json!({
        "success":true, "sync_time":payload["sync_time"], "data":courses,
        "meta":{"semester":meta["semester"], "start_date":meta["start_date"],
            "end_date":meta["end_date"], "total_weeks":meta["total_weeks"]},
    })
}

#[test]
fn signed_timetable_preserves_groups_without_identifiers() {
    let data = timetable_fields(&json!({
        "student_id":"private", "meta":{"semester":"2026-2027-1","notes":"private"},
        "data":[
            {"id":"private","teacher":"private","class_name":"private","period":1,"extra":"private"},
            {"id":"private","teacher":"private","class_name":"private","period":2},
            {"id":"private","teacher":"private","class_name":"private-other","period":3}
        ]
    }));
    assert!(!data.to_string().contains("private"));
    assert_eq!(data["data"][0]["id"], data["data"][1]["id"]);
    assert_ne!(data["data"][0]["id"], data["data"][2]["id"]);
}
