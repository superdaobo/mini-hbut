//! Selection, binding and read order for the smart-meter service.

use serde_json::{json, Value};
use std::time::Duration;
use tokio::time::timeout;

use super::gateway::{Gateway, Swae};
use super::room::{apply_room_selection, json_id, room_id, RoomPath};
use super::trends::{body, fetch_usage_for_room, resolve_floor, Usage};
use crate::application::electricity::{ElectricityReadService, MeterScope};

pub(super) struct Query {
    pub path: Option<RoomPath>,
    pub preferred: String,
    pub alt: String,
    pub label: String,
    pub update_binding: bool,
    pub local_snapshot: bool,
}

impl Query {
    pub fn selection(
        path: Option<Vec<String>>,
        preferred: Option<String>,
        alt: Option<String>,
        label: Option<String>,
        update_binding: bool,
        local_snapshot: bool,
    ) -> Result<Self, String> {
        let path = match path {
            Some(ids) if !ids.is_empty() => Some(RoomPath::parse(&ids).ok_or("宿舍路径不完整")?),
            _ => None,
        };
        let mut preferred = preferred.unwrap_or_default().trim().to_owned();
        if let Some(room) = &path {
            if preferred.is_empty() {
                preferred.clone_from(&room.room);
            }
            if preferred != room.room {
                return Err("房间与选择路径不一致".into());
            }
        }
        Ok(Self {
            update_binding: update_binding && path.is_some() && !preferred.is_empty(),
            alt: alt
                .filter(|a| !preferred.is_empty() && a.trim() != preferred)
                .unwrap_or_default()
                .trim()
                .to_owned(),
            label: label.unwrap_or_default().trim().into(),
            path,
            preferred,
            local_snapshot,
        })
    }
}

#[derive(Default)]
struct Binding {
    room: String,
    name: String,
    updated: bool,
    unconfirmed: bool,
}

async fn try_swae_bind_room_with_response(gateway: &impl Gateway, room: &str) -> Option<Value> {
    // Only the recorded method, and only the selected primary meter.
    let method = "setbindroom";
    gateway.post(method, json!({"roomverify":room})).await
}

async fn binding(gateway: &impl Gateway, query: &Query) -> Binding {
    let prior = gateway
        .post("getbindroom", json!({}))
        .await
        .map(body)
        .unwrap_or_default();
    let prior_bound = room_id(&prior);
    let name = json_id(&prior, &["roomfullname", "roomname"]);
    let pref = query.preferred.as_str();
    let label = query.label.as_str();
    if !query.update_binding || pref == prior_bound {
        return Binding {
            room: prior_bound,
            name,
            ..Binding::default()
        };
    }
    let reply = try_swae_bind_room_with_response(gateway, pref).await;
    let plan = apply_room_selection(pref, label, &prior_bound, reply.as_ref());
    Binding {
        room: plan.effective_bound,
        name: if plan.bound_updated {
            label.to_owned()
        } else {
            name
        },
        updated: plan.bound_updated,
        unconfirmed: !plan.bound_updated,
    }
}

async fn read_room(gateway: &impl Gateway, query: &Query, bound: &Binding) -> Option<Usage> {
    let pref = &query.preferred;
    if pref.is_empty() {
        if bound.room.is_empty() {
            return None;
        }
        return fetch_usage_for_room(gateway, &bound.room).await;
    }
    let mut best = fetch_usage_for_room(gateway, pref).await;
    if best.as_ref().is_some_and(Usage::has_curve) {
        return best;
    }

    // Resolve aliases lazily on the one selected floor. Retain the primary
    // snapshot if an alternate spelling also has no curve.
    if let Some(path) = &query.path {
        if let Some(id) = resolve_floor(gateway, path, &query.label)
            .await
            .filter(|id| id != pref)
        {
            if let Some(next) = fetch_usage_for_room(gateway, &id).await {
                if next.has_curve() {
                    return Some(next);
                }
                if best.is_none() {
                    best = Some(next);
                }
            }
        }
    }
    // Older clients supplied both meters in one request. The alternate must
    // never change the official binding, even if the primary had no series.
    if best.is_none() && !query.alt.is_empty() {
        return fetch_usage_for_room(gateway, &query.alt).await;
    }
    best
}

fn snapshot(data: &Value, query: &Query) -> Option<Value> {
    if data["success"] != true {
        return None;
    }
    let template = data["resultData"]["templateList"].as_array()?;
    let read = |code: &str| {
        template
            .iter()
            .find(|item| item["code"] == code)
            .map(|item| item["value"].clone())
            .unwrap_or_default()
    };
    let quantity = read("quantity");
    let balance = read("balance");
    if quantity.is_null() && balance.is_null() {
        return None;
    }
    Some(json!({
        "success": true, "points": [], "month_points": [], "quantity":quantity, "balance":balance,
        "room_name":query.label, "room_verify":query.preferred, "source":"selected",
        "offline":data["offline"], "sync_time":data["sync_time"], "open_url":null
    }))
}

async fn fetch_smart_electricity_stats(
    service: &ElectricityReadService,
    scope: &MeterScope,
    query: &Query,
) -> (Binding, Option<Value>) {
    let Some(gateway) = Swae::open(service, scope).await else {
        return (
            Binding {
                unconfirmed: query.update_binding,
                ..Binding::default()
            },
            None,
        );
    };
    let bound = if query.update_binding {
        // Serialize the prior read and one write only, never the full chart load.
        let _guard = scope.binding_guard().await;
        if service.check(scope).await.is_err() {
            return Default::default();
        }
        binding(&gateway, query).await
    } else {
        binding(&gateway, query).await
    };
    let data = timeout(Duration::from_secs(15), read_room(&gateway, query, &bound))
        .await
        .ok()
        .flatten()
        .map(|usage| {
            let selected = !query.preferred.is_empty();
            let label = if selected { &query.label } else { &bound.name };
            let mut response = usage.into_response(label, selected);
            // An exact floor lookup may resolve the requested meter to a
            // different identifier. Keep both IDs so clients can distinguish a
            // resolved alias from another meter or a stale bound-room reply.
            if selected
                && response["room_verify"] != query.preferred
                && response["room_verify"] != query.alt
            {
                response["requested_room_verify"] = json!(query.preferred);
            }
            response
        });
    (bound, data)
}

pub(super) async fn usage(
    service: &ElectricityReadService,
    requested: Option<&str>,
    query: Query,
) -> Result<Value, String> {
    let mut scope = service.scope(requested).await.map_err(|e| e.to_string())?;
    scope.begin_trend(query.update_binding);
    let (bound, mut value) = fetch_smart_electricity_stats(service, &scope, &query).await;
    service.check(&scope).await.map_err(|e| e.to_string())?;
    if value.is_none() && !query.local_snapshot {
        if let Some(path) = &query.path {
            if let Ok(account) = service.account_for(&scope, &path.payload()).await {
                value = snapshot(&account, &query);
            }
        }
    }
    service.check(&scope).await.map_err(|e| e.to_string())?;
    let mut value = value.unwrap_or_else(|| {
        json!({
            "success": false, "points":[], "month_points":[], "room_name":query.label,
            "room_verify":query.preferred, "open_url":null
        })
    });
    value["bound_updated"] = json!(bound.updated);
    value["binding_unconfirmed"] = json!(bound.unconfirmed);
    if !query.alt.is_empty() && value["room_verify"] == query.alt {
        value["alternate_meter"] = json!(true);
    }
    Ok(value)
}

#[cfg(test)]
#[path = "electricity_tests.rs"]
mod tests;
