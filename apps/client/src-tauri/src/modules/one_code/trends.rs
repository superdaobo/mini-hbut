//! Read one meter at a time. A room without a curve may still have a snapshot.

use chrono::{Datelike, Local};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::time::timeout;

use super::gateway::{parse_swae_body, Gateway};
use super::room::{json_id, room_id, RoomPath};
use crate::domain::electricity::{map_day_points, normalize_month_entries};

const EXTRA_TIME: Duration = Duration::from_secs(4);
const DAY_METHODS: &[&str] = &[
    "h5_getweekuselist",
    "getweekuselist",
    "h5_getdayuselist",
    "getdayuselist",
    "h5_getusedetail",
    "getusedetail",
    "queryweekuse",
    "getmdusedaylist",
    "h5_getmdusedaylist",
    "getusedaylist",
];
const MONTH_METHODS: &[&str] = &[
    "h5_getmonthuselist",
    "getmonthuselist",
    "querymonthuse",
    "h5_getmonthuse",
    "getmdusemonthlist",
    "h5_getmdusemonthlist",
];
const DAYS: &[&str] = &["weekuselist", "dayuselist", "uselist", "mdusedaylist"];
const MONTHS: &[&str] = &["monthuselist", "mdusemonthlist"];

pub(super) fn body(value: Value) -> Value {
    parse_swae_body(&value).unwrap_or(value)
}

fn list<'a>(value: &'a Value, keys: &[&str]) -> &'a [Value] {
    for key in keys {
        for v in [&value[*key], &value["data"][*key]] {
            if let Some(items) = v.as_array().filter(|rows| !rows.is_empty()) {
                return items;
            }
        }
    }
    &[]
}

fn matches_room(value: &Value, room: &str) -> bool {
    let reported = room_id(value);
    reported.is_empty() || reported == room
}

async fn fetch_list(
    gateway: &impl Gateway,
    methods: &[&str],
    payload: Value,
    keys: &[&str],
) -> Vec<Value> {
    for method in methods {
        let Some(reply) = gateway.post(method, payload.clone()).await else {
            continue;
        };
        let value = body(reply);
        if let Some(room) = payload["roomverify"].as_str() {
            if !matches_room(&value, room) {
                continue;
            }
        }
        let mut rows = list(&value, keys);
        if rows.is_empty() {
            rows = value
                .as_array()
                .map(Vec::as_slice)
                .unwrap_or_else(|| list(&value, &["list", "data"]));
        }
        if rows.is_empty() {
            continue;
        }
        if let Some(room) = payload["roomverify"].as_str() {
            if !rows.iter().all(|row| matches_room(row, room)) {
                continue;
            }
        }
        return rows.to_vec();
    }
    Vec::new()
}

pub(super) async fn resolve_floor(
    gateway: &impl Gateway,
    path: &RoomPath,
    label: &str,
) -> Option<String> {
    let rows = timeout(
        EXTRA_TIME,
        fetch_list(
            gateway,
            &["getroomlist", "h5_getroomlist", "getroom"],
            json!({"areaid": path.area,"buildingid":path.building,"floorid":path.level}),
            &["roomlist", "roomList"],
        ),
    )
    .await
    .ok()?;
    path.resolve(&rows, label)
}

async fn fetch_days(gateway: &impl Gateway, room: &str) -> Vec<Value> {
    let payload = json!({"roomverify":room});
    let mut days = fetch_list(gateway, &DAY_METHODS[..4], payload.clone(), DAYS).await;
    if !days.is_empty() {
        return days;
    }
    // Some rooms expose readings only through a meter ID.
    let meters = fetch_list(
        gateway,
        &["getmdlist"],
        payload.clone(),
        &["mdlist", "meterlist"],
    )
    .await;
    if let [meter] = meters.as_slice() {
        let mdid = json_id(meter, &["mdid", "id", "meterid", "value", "mdId"]);
        if !mdid.is_empty() {
            days = fetch_list(
                gateway,
                &DAY_METHODS[7..],
                json!({"roomverify":room,"mdid":mdid}),
                DAYS,
            )
            .await;
            if !days.is_empty() {
                return days;
            }
        }
    }
    fetch_list(gateway, &DAY_METHODS[4..], payload, DAYS).await
}

fn has_reading(value: &Value) -> bool {
    value
        .as_f64()
        .or_else(|| value.as_str()?.trim().parse().ok())
        .is_some_and(f64::is_finite)
}

#[derive(Default)]
pub(super) struct Usage {
    week: Vec<Value>,
    month: Vec<Value>,
    meter: Value,
    pub room: String,
    pub verified: bool,
}

impl Usage {
    fn from_index(index: Value, room: &str) -> Option<Self> {
        if !matches_room(&index, room) {
            return None;
        }
        let index = body(index);
        if !matches_room(&index, room) {
            return None;
        }
        let modules = list(&index, &["modlist"]);
        // Prefer a matching series as a whole. An index containing only the
        // room number must not hide a child's readings, nor splice two meters.
        let selected = modules
            .iter()
            .chain(std::iter::once(&index))
            .filter(|entry| matches_room(entry, room))
            .max_by_key(|entry| {
                (
                    !list(entry, DAYS).is_empty(),
                    !list(entry, MONTHS).is_empty(),
                    has_reading(&entry["todayuse"]) || has_reading(&entry["odd"]),
                    room_id(entry) == room,
                )
            })?;
        let owned = |rows: &[Value]| {
            if rows.iter().all(|item| matches_room(item, room)) {
                rows.to_vec()
            } else {
                Vec::new()
            }
        };
        let exact = room_id(&index) == room || room_id(selected) == room;
        Some(Self {
            week: owned(list(selected, DAYS)),
            month: owned(list(selected, MONTHS)),
            meter: selected.clone(),
            room: room.to_owned(),
            verified: exact && (modules.len() <= 1 || room_id(selected) == room),
        })
    }

    pub fn has_curve(&self) -> bool {
        !self.week.is_empty() || !self.month.is_empty()
    }

    async fn complete(&mut self, gateway: &impl Gateway) {
        let days = async {
            if !self.week.is_empty() {
                return Vec::new();
            }
            timeout(EXTRA_TIME, fetch_days(gateway, &self.room))
                .await
                .unwrap_or_default()
        };
        let months = async {
            if !self.month.is_empty() {
                return Vec::new();
            }
            timeout(
                EXTRA_TIME,
                fetch_list(
                    gateway,
                    MONTH_METHODS,
                    json!({"roomverify":self.room}),
                    MONTHS,
                ),
            )
            .await
            .unwrap_or_default()
        };
        let (week, month) = tokio::join!(days, months);
        if self.week.is_empty() {
            self.week = week;
        }
        if self.month.is_empty() {
            self.month = month;
        }
    }

    pub fn into_response(self, name: &str, selected: bool) -> Value {
        let now = Local::now();
        let points = map_day_points(&self.week);
        let (months, source) = normalize_month_entries(&self.month, now.year(), now.month());
        let label = if name.is_empty() {
            json_id(&self.meter, &["roomnumber", "roomNumber", "roomname"])
        } else {
            name.to_owned()
        };
        json!({
            "success":true, "points":points, "month_points":months, "month_label_source":source,
            "today_use":self.meter["todayuse"], "quantity":self.meter["odd"],
            "price":self.meter["price"], "device_name":self.meter["devicename"],
            "line_status":self.meter["linestatus"][0]["desc"],
            "room_name":label, "room_verify":self.room, "meter_verified":self.verified,
            "source": if selected { "selected" } else { "bound" },
            "open_url":Value::Null
        })
    }
}

pub(super) async fn fetch_usage_for_room(gateway: &impl Gateway, room: &str) -> Option<Usage> {
    let mut snapshot = None;
    for id in roomverify_variants(room) {
        let Some(index) = gateway
            .post("h5_getstuindexpage", json!({"roomverify":id}))
            .await
        else {
            continue;
        };
        let Some(mut usage) = Usage::from_index(index, &id) else {
            continue;
        };
        usage.complete(gateway).await;
        if usage.has_curve() {
            return Some(usage);
        }
        if snapshot.is_none()
            && (has_reading(&usage.meter["todayuse"]) || has_reading(&usage.meter["odd"]))
        {
            snapshot = Some(usage);
        }
    }
    snapshot
}

fn roomverify_variants(room: &str) -> Vec<String> {
    let mut out = Vec::new();
    let base = room.trim().to_string();
    if base.is_empty() {
        return out;
    }
    out.push(base.clone());
    let compact = base.replace(' ', "");
    if compact != base {
        out.push(compact);
    }
    let single_dash = base.replace("--", "-");
    if single_dash != base {
        out.push(single_dash);
    }
    out.dedup();
    out
}
