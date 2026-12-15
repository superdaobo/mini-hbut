//! Room selection and meter identity. No network calls in this module.

use serde_json::{json, Value};

use super::gateway::parse_swae_body;

pub(super) struct RoomPath {
    pub area: String,
    pub building: String,
    pub level: String,
    pub room: String,
}

impl RoomPath {
    pub fn parse(path: &[String]) -> Option<Self> {
        let [area, building, level, room] = path else {
            return None;
        };
        let mut level = level.trim();
        if let Some(pair) = level.strip_prefix("merged_") {
            let mut parts = pair.split('_');
            let floor = parts.next()?;
            let light = parts.next()?;
            let ac = parts.next()?;
            if parts.next().is_some() || floor.is_empty() {
                return None;
            }
            level = if light.is_empty() { ac } else { light };
        }
        if [area, building, level, room]
            .iter()
            .any(|part| part.trim().is_empty())
        {
            return None;
        }
        Some(Self {
            area: area.trim().into(),
            building: building.trim().into(),
            level: level.trim().into(),
            room: room.trim().into(),
        })
    }

    pub fn payload(&self) -> Value {
        json!({
            "utilityType": "electric",
            "bigArea": "", "area": self.area,
            "building": self.building, "unit": "",
            "level": self.level, "room": self.room, "subArea": ""
        })
    }

    /// Accept only one exact match on the requested floor. Do not scan the campus
    /// for a substring such as "102" (which could otherwise select "1102").
    pub fn resolve(&self, rows: &[Value], label: &str) -> Option<String> {
        let number = extract_room_number(label, &self.room);
        if number.is_empty() {
            return None;
        }
        let mut matched = None;
        for item in rows {
            let same_part = |keys: &[&str], expected: &str| {
                let id = json_id(item, keys);
                id.is_empty() || id == expected
            };
            if !same_part(&["areaid", "areaId"], &self.area)
                || !same_part(&["buildingid", "buildingId"], &self.building)
                || !same_part(&["floorid", "floorId", "levelid", "levelId"], &self.level)
            {
                continue;
            }
            let id = json_id(
                item,
                &[
                    "roomverify",
                    "room_verify",
                    "roomid",
                    "roomId",
                    "id",
                    "value",
                ],
            );
            if id.is_empty() {
                continue;
            }
            let name = json_id(
                item,
                &["name", "label", "roomname", "roomName", "title", "text"],
            );
            let candidate = extract_room_number(&name, &id);
            if candidate == number {
                if matched.as_ref().is_some_and(|previous| previous != &id) {
                    return None;
                }
                matched = Some(id);
            }
        }
        matched
    }
}

pub(super) fn room_id(value: &Value) -> String {
    json_id(value, &["roomverify", "roomVerify", "room_verify"])
}

pub(super) fn json_id(v: &Value, keys: &[&str]) -> String {
    for key in keys {
        match v.get(key) {
            Some(Value::String(id)) if !id.trim().is_empty() => return id.trim().to_string(),
            Some(Value::Number(id)) => return id.to_string(),
            _ => {}
        }
    }
    String::new()
}

fn successful_code(data: &Value) -> Option<bool> {
    let value = data
        .get("ret")
        .or_else(|| data.get("retcode"))
        .or_else(|| data.get("code"))?;
    Some(
        matches!(value.as_i64(), Some(0 | 200))
            || matches!(value.as_str().map(str::trim), Some("0" | "200" | "success")),
    )
}

pub fn swae_write_response_ok(resp: &Value) -> bool {
    let body = parse_swae_body(resp);
    let inner = body.as_ref().unwrap_or(resp);
    // Explicit failures override messages such as "not successful" or "未成功".
    let outer = successful_code(resp);
    let nested = successful_code(inner);
    if outer == Some(false)
        || nested == Some(false)
        || resp["success"] == false
        || inner["success"] == false
    {
        return false;
    }
    outer == Some(true)
        || nested == Some(true)
        || matches!(
            json_id(inner, &["msg", "message"]).as_str(),
            "成功" | "绑定成功" | "success"
        )
}

pub(super) fn extract_room_number(label: &str, roomverify: &str) -> String {
    let label = label.trim().trim_end_matches("房间").trim();
    let start = label.trim_end_matches(|ch: char| ch.is_ascii_digit()).len();
    let suffix = &label[start..];
    let part = if suffix.is_empty() {
        roomverify.rsplit('-').next().unwrap_or("").trim()
    } else {
        suffix
    };
    if (2..=8).contains(&part.len()) && part.bytes().all(|ch| ch.is_ascii_digit()) {
        part.to_string()
    } else {
        String::new()
    }
}

/// 选房后参与趋势查询的 roomverify 候选（纯函数：preferred + 绑定模板改房号）
/// 供 electricity_usage_stats 与单测共用，保证「切换房间」路径可测。
pub fn build_selected_roomverify_candidates(
    preferred: &str,
    bound_room: &str,
    room_label: &str,
) -> Vec<String> {
    let pref = preferred.trim();
    let mut out = Vec::new();
    if pref.is_empty() {
        if !bound_room.trim().is_empty() {
            out.push(bound_room.trim().to_string());
        }
        return out;
    }
    out.push(pref.to_string());
    let room_no = extract_room_number(room_label, pref);
    // Never transfer an unrelated building/floor from the previous binding.
    if let Some(syn) = synthesize_roomverify_from_bound(bound_room, &room_no).filter(|id| {
        id.rsplit_once('-').is_some_and(|(prefix, _)| {
            pref.rsplit_once('-')
                .is_some_and(|(root, _)| root == prefix)
        })
    }) {
        if !out.iter().any(|x| x == &syn) {
            out.push(syn);
        }
    }
    out
}

/// 选房 + 绑定响应 → 查询候选 / 是否绑定成功（纯函数；生产 try_swae_bind 后必调）
///
/// `bind_response`：SWAE setbindroom 等原始 JSON（fixtures/swae_setbindroom_ok.json）
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct RoomSelectionPlan {
    pub query_rooms: Vec<String>,
    pub bound_updated: bool,
    pub effective_bound: String,
}

pub fn apply_room_selection(
    selected_roomverify: &str,
    selected_label: &str,
    prior_bound_room: &str,
    bind_response: Option<&Value>,
) -> RoomSelectionPlan {
    let candidates =
        build_selected_roomverify_candidates(selected_roomverify, prior_bound_room, selected_label);
    let selected = selected_roomverify.trim();
    let bound_updated = !selected.is_empty()
        && bind_response.is_some_and(|response| {
            let body = parse_swae_body(response);
            let echoed = room_id(body.as_ref().unwrap_or(response));
            swae_write_response_ok(response) && (echoed.is_empty() || echoed == selected)
        });
    let effective_bound = if bound_updated {
        selected.to_string()
    } else {
        prior_bound_room.trim().to_string()
    };
    RoomSelectionPlan {
        query_rooms: candidates,
        bound_updated,
        effective_bound,
    }
}

/// 绑定房 roomverify 末段换成目标房号
pub(super) fn synthesize_roomverify_from_bound(bound: &str, room_no: &str) -> Option<String> {
    let room_no = room_no.trim();
    if bound.is_empty() || room_no.is_empty() {
        return None;
    }
    // 处理 `101-7--254-101`：按 `-` 切分，保留空段（对应 --）
    let mut parts: Vec<String> = bound.split('-').map(|s| s.to_string()).collect();
    if parts.is_empty() {
        return None;
    }
    // 从后往前找第一个纯数字段替换
    for i in (0..parts.len()).rev() {
        if !parts[i].is_empty() && parts[i].chars().all(|c| c.is_ascii_digit()) {
            parts[i] = room_no.to_string();
            return Some(parts.join("-"));
        }
    }
    None
}
