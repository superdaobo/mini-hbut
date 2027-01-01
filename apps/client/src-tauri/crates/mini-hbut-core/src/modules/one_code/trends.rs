//! Read one meter at a time. A room without a curve may still have a snapshot.

use chrono::{Datelike, Local};
use serde_json::{json, Value};
use std::time::Duration;
use tokio::time::timeout;

use super::gateway::{parse_swae_body, Gateway};
use super::room::{json_id, room_id, RoomPath};
use crate::domain::electricity::{
    day_usage_value, map_day_points, month_usage_value, normalize_month_entries,
};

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
#[derive(Clone, Copy)]
enum List {
    Days,
    Months,
    Named(&'static [&'static str]),
}

pub(super) fn body(value: Value) -> Value {
    parse_swae_body(&value).unwrap_or(value)
}

fn matches_room(value: &Value, room: &str) -> bool {
    let reported = room_id(value);
    reported.is_empty() || reported == room
}

impl List {
    fn keys(self) -> &'static [&'static str] {
        match self {
            Self::Days => &[
                "weekuselist",
                "weekUseList",
                "dayuselist",
                "dayUseList",
                "uselist",
                "mdusedaylist",
            ],
            Self::Months => &["monthuselist", "monthUseList", "mdusemonthlist"],
            Self::Named(keys) => keys,
        }
    }

    fn usable(self, rows: &[Value], room: Option<&str>) -> bool {
        if let Some(id) = room {
            if !rows.iter().all(|row| matches_room(row, id)) {
                return false;
            }
        }
        match self {
            Self::Days => rows.iter().any(|row| day_usage_value(row).is_some()),
            Self::Months => rows.iter().any(|row| month_usage_value(row).is_some()),
            Self::Named(_) => !rows.is_empty(),
        }
    }

    fn find<'a>(self, value: &'a Value, room: Option<&str>, generic: bool) -> &'a [Value] {
        let nested = &value["data"];
        let allow_nested = room.is_none_or(|id| matches_room(nested, id));
        let extra: &[&str] = if generic { &["list", "data"] } else { &[] };
        for key in self.keys().iter().chain(extra) {
            for parent in std::iter::once(value).chain(allow_nested.then_some(nested)) {
                if let Some(rows) = parent[*key]
                    .as_array()
                    .filter(|rows| self.usable(rows, room))
                {
                    return rows;
                }
            }
        }
        if generic {
            if let Some(rows) = value.as_array().filter(|rows| self.usable(rows, room)) {
                return rows;
            }
        }
        &[]
    }

    fn reply(self, reply: Value, room: Option<&str>, require_id: bool) -> Vec<Value> {
        let outer_id = room_id(&reply);
        let value = body(reply);
        if let Some(id) = room {
            if (!outer_id.is_empty() && outer_id != id) || !matches_room(&value, id) {
                return Vec::new();
            }
        }
        let rows = self.find(&value, room, true);
        if let Some(id) = room {
            if require_id
                && outer_id != id
                && room_id(&value) != id
                && !rows.iter().all(|row| room_id(row) == id)
            {
                return Vec::new();
            }
        }
        rows.to_vec()
    }
}

async fn fetch_list(
    gateway: &impl Gateway,
    methods: &[&str],
    payload: Value,
    list: List,
) -> Vec<Value> {
    for method in methods {
        let Some(reply) = gateway.post(method, payload.clone()).await else {
            continue;
        };
        let rows = list.reply(reply, payload["roomverify"].as_str(), false);
        if !rows.is_empty() {
            return rows;
        }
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
            List::Named(&["roomlist", "roomList"]),
        ),
    )
    .await
    .ok()?;
    path.resolve(&rows, label)
}

async fn fetch_days(gateway: &impl Gateway, room: &str) -> Vec<Value> {
    let payload = json!({"roomverify":room});
    let mut days = fetch_list(gateway, &DAY_METHODS[..4], payload.clone(), List::Days).await;
    if !days.is_empty() {
        return days;
    }
    // Some rooms expose readings only through a meter ID.
    let meters = fetch_list(
        gateway,
        &["getmdlist"],
        payload.clone(),
        List::Named(&["mdlist", "meterlist"]),
    )
    .await;
    if let [meter] = meters.as_slice() {
        let mdid = json_id(meter, &["mdid", "id", "meterid", "value", "mdId"]);
        if !mdid.is_empty() {
            days = fetch_list(
                gateway,
                &DAY_METHODS[7..],
                json!({"roomverify":room,"mdid":mdid}),
                List::Days,
            )
            .await;
            if !days.is_empty() {
                return days;
            }
        }
    }
    fetch_list(gateway, &DAY_METHODS[4..], payload, List::Days).await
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
        let named_index = room_id(&index) == room;
        let index = body(index);
        if !matches_room(&index, room) {
            return None;
        }
        let modules = List::Named(&["modlist", "modList"]).find(&index, None, false);
        // Choose an entire module, counting only series with real readings for
        // this room. A placeholder must not outrank another module's valid data.
        let (selected, week, month) = modules
            .iter()
            .chain(std::iter::once(&index))
            .filter(|entry| matches_room(entry, room))
            .map(|entry| {
                (
                    entry,
                    List::Days.find(entry, Some(room), false),
                    List::Months.find(entry, Some(room), false),
                )
            })
            .max_by_key(|(entry, week, month)| {
                (
                    !week.is_empty(),
                    !month.is_empty(),
                    has_reading(&entry["todayuse"]) || has_reading(&entry["odd"]),
                    room_id(entry) == room,
                )
            })?;
        let exact = named_index || room_id(&index) == room || room_id(selected) == room;
        Some(Self {
            week: week.to_vec(),
            month: month.to_vec(),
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
                    List::Months,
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

// With no index at all, try only the two primary history methods once for
// the original selection. An unlabelled default-room reply is ambiguous here.
async fn direct_history(gateway: &impl Gateway, room: &str) -> Option<Usage> {
    let read = |method: &'static str, kind: List| async move {
        let reply = gateway.post(method, json!({"roomverify":room})).await;
        reply
            .map(|v| kind.reply(v, Some(room), true))
            .unwrap_or_default()
    };
    let (week, month) = tokio::join!(
        read(DAY_METHODS[0], List::Days),
        read(MONTH_METHODS[0], List::Months)
    );
    let usage = Usage {
        week,
        month,
        room: room.to_owned(),
        verified: true,
        ..Usage::default()
    };
    usage.has_curve().then_some(usage)
}

pub(super) async fn fetch_usage_for_room(gateway: &impl Gateway, room: &str) -> Option<Usage> {
    let mut snapshot = None;
    let mut received_index = false;
    for id in roomverify_variants(room) {
        let Some(index) = gateway
            .post("h5_getstuindexpage", json!({"roomverify":id}))
            .await
        else {
            continue;
        };
        received_index = true;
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
    if !received_index && !room.trim().is_empty() {
        return timeout(EXTRA_TIME, direct_history(gateway, room.trim()))
            .await
            .ok()
            .flatten();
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
