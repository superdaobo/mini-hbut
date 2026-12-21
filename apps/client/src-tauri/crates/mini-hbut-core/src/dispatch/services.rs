//! 选课、学生评教、图书馆预约与体育场馆预约域非 Tauri 分发处理。
//!
//! 100% 复用 `mini-hbut-core::modules::{course_selection, teaching_eval, library_reserve*, sports_venue}`，
//! 显式绑定 `CoreContext::db_path()`，图书馆内嵌预约页代理地址在非 Tauri 鸿蒙宿主下默认指向
//! 同源内存桥 `minihbut-app://localhost/bridge`。

use std::collections::BTreeMap;

use serde::Deserialize;
use serde_json::{json, Value};

use super::params::{parse_args, parse_wrapped_args};
use super::{CoreDispatcher, DispatchError};
use crate::app_state::AppState;
use crate::application::chaoxing::verify_session;
use crate::attach_sync_time;
use crate::db;
use crate::http_client::HbutClient;
use crate::modules::course_selection::{
    self, CourseSelectionChildClassesRequest, CourseSelectionDetailRequest,
    CourseSelectionEndTimeRequest, CourseSelectionListRequest, CourseSelectionSelectRequest,
    CourseSelectionSelectedCoursesRequest, CourseSelectionWithdrawRequest,
};
use crate::modules::library_reserve::{
    self, LibraryApp, LibraryReserveError, ERR_CHAOXING_NOT_LOGGED_IN, ERR_INVALID_PARAMS,
    ERR_NETWORK_UNREACHABLE,
};
use crate::modules::library_reserve_pc::{self, CancelReserveRequest, SubmitReserveRequest};
use crate::modules::library_reserve_proxy;
use crate::modules::library_reserve_seat;
use crate::modules::sports_venue;
use crate::modules::teaching_eval::{self, EvalError};

const HARMONY_DEFAULT_BRIDGE_BASE: &str = "minihbut-app://localhost/bridge";

/// 选课、评教、图书馆预约与体育场馆命令清单（44 条，与下方 `dispatch` 分支严格 1:1 对应）。
pub(super) const COMMANDS: &[&str] = &[
    // 选课（9）
    "fetch_course_selection_overview",
    "fetch_course_selection_list",
    "fetch_course_selection_end_time",
    "fetch_course_selection_child_classes",
    "fetch_course_selection_selected_courses",
    "select_course_selection_course",
    "withdraw_course_selection_course",
    "fetch_course_selection_detail_intro",
    "fetch_course_selection_detail_teacher",
    // 学生评教（3）
    "teaching_eval_list",
    "teaching_eval_form",
    "teaching_eval_submit",
    // 图书馆预约（25）
    "library_reserve_list_apps",
    "library_reserve_resolve_entry",
    "library_reserve_resolve_all",
    "library_reserve_item_info",
    "library_reserve_time_list",
    "library_reserve_item_setting",
    "library_reserve_item_occupancy",
    "library_reserve_my_reservations",
    "library_reserve_user_view_flag",
    "library_reserve_open_team",
    "library_reserve_team_list",
    "library_reserve_person_roles",
    "library_reserve_dialog",
    "library_reserve_submit",
    "library_reserve_cancel",
    "library_reserve_seat_config",
    "library_reserve_seat_my_reservations",
    "library_reserve_seat_entrance_config",
    "library_reserve_seat_identity_verify",
    "library_reserve_seat_i18n",
    "library_reserve_seat_rooms",
    "library_reserve_seat_levels",
    "library_reserve_seat_time_range",
    "library_reserve_seat_match",
    "library_reserve_seat_submit_prepare",
    "library_reserve_seat_submit",
    "library_reserve_embed_proxy_url",
    // 体育场馆（7）
    "sports_venue_bootstrap",
    "sports_venue_detail",
    "sports_venue_reserve",
    "sports_venue_orders",
    "sports_venue_records",
    "sports_venue_pay",
    "sports_venue_cancel_pay",
];

#[derive(Debug, Deserialize, Default)]
struct TeachingEvalListArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
}

#[derive(Debug, Deserialize)]
struct TeachingEvalFormArgs {
    #[serde(default, alias = "studentId")]
    student_id: Option<String>,
    #[serde(alias = "evalId")]
    eval_id: String,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveResolveArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize, Default)]
struct LibraryReserveResolveAllArgs {
    #[serde(default)]
    force: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveTimeListArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(default, alias = "startTime")]
    start_time: Option<String>,
    #[serde(default, alias = "endTime")]
    end_time: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveItemSettingArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(alias = "itemId")]
    item_id: i64,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveItemOccupancyArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(alias = "itemId")]
    item_id: i64,
    #[serde(alias = "startTime")]
    start_time: String,
    #[serde(alias = "endTime")]
    end_time: String,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveDialogArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(default, alias = "dialogAgreeStatus")]
    dialog_agree_status: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveSubmitArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(default, alias = "aprvId")]
    aprv_id: Option<String>,
    #[serde(default, alias = "aprvStatusTypeId")]
    aprv_status_type_id: Option<String>,
    #[serde(default, alias = "formUserId")]
    form_user_id: Option<String>,
    #[serde(default, alias = "cycleType")]
    cycle_type: Option<i64>,
    #[serde(default, alias = "formData")]
    form_data: BTreeMap<String, String>,
    #[serde(default)]
    extra: BTreeMap<String, String>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveCancelArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    id: String,
    #[serde(default, alias = "allCancel")]
    all_cancel: Option<bool>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveSeatLevelsArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(alias = "levelType")]
    level_type: i64,
    #[serde(default, alias = "firstLevelName")]
    first_level_name: Option<String>,
    #[serde(default, alias = "secondLevelName")]
    second_level_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveSeatMatchArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(alias = "startTime")]
    start_time: String,
    #[serde(alias = "endTime")]
    end_time: String,
    #[serde(default, alias = "firstLevelName")]
    first_level_name: Option<String>,
    #[serde(default, alias = "secondLevelName")]
    second_level_name: Option<String>,
    #[serde(default, alias = "thirdLevelName")]
    third_level_name: Option<String>,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveSeatSubmitArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(alias = "roomId")]
    room_id: i64,
    #[serde(alias = "seatNum")]
    seat_num: String,
    #[serde(alias = "startTime")]
    start_time: String,
    #[serde(alias = "endTime")]
    end_time: String,
    day: String,
    captcha: String,
    enc: String,
}

#[derive(Debug, Deserialize)]
struct LibraryReserveEmbedProxyArgs {
    app: String,
    #[serde(default)]
    force: Option<bool>,
    #[serde(default)]
    kind: Option<String>,
    #[serde(default, alias = "bridgeBase")]
    bridge_base: Option<String>,
}

#[derive(Debug, Deserialize)]
struct SportsVenueDetailArgs {
    token: String,
    #[serde(default, alias = "roleId")]
    role_id: Option<String>,
    #[serde(alias = "stadiumId")]
    stadium_id: Value,
    #[serde(alias = "selectDate")]
    select_date: String,
    #[serde(default)]
    half: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct SportsVenueReserveArgs {
    token: String,
    #[serde(default, alias = "roleId")]
    role_id: Option<String>,
    payload: Value,
}

#[derive(Debug, Deserialize)]
struct SportsVenueOrdersArgs {
    token: String,
    #[serde(default, alias = "roleId")]
    role_id: Option<String>,
    #[serde(default, alias = "pageNum")]
    page_num: Option<i64>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i64>,
    #[serde(default, alias = "dateRange")]
    date_range: Option<Value>,
}

#[derive(Debug, Deserialize)]
struct SportsVenueRecordsArgs {
    token: String,
    #[serde(default, alias = "roleId")]
    role_id: Option<String>,
    #[serde(default, alias = "pageNum")]
    page_num: Option<i64>,
    #[serde(default, alias = "pageSize")]
    page_size: Option<i64>,
}

#[derive(Debug, Deserialize)]
struct SportsVenuePayArgs {
    token: String,
    #[serde(default, alias = "roleId")]
    role_id: Option<String>,
    #[serde(alias = "orderId")]
    order_id: Value,
    price: Value,
    password: String,
}

#[derive(Debug, Deserialize)]
struct SportsVenueCancelPayArgs {
    token: String,
    #[serde(default, alias = "roleId")]
    role_id: Option<String>,
    #[serde(alias = "orderId")]
    order_id: Value,
}

fn map_reserve_err(err: LibraryReserveError) -> DispatchError {
    if err.kind == ERR_INVALID_PARAMS {
        DispatchError::InvalidParams(err.message)
    } else {
        DispatchError::RuntimeError(err.message)
    }
}

fn parse_pc_app(raw: &str) -> Result<LibraryApp, DispatchError> {
    let app = LibraryApp::from_key(raw).ok_or_else(|| {
        DispatchError::InvalidParams(format!(
            "未知应用标识「{raw}」；本命令组仅支持 quiet_room（静音仓）/ seminar_room（研讨室）或其 mAppId"
        ))
    })?;
    if matches!(app, LibraryApp::Seat) {
        return Err(DispatchError::InvalidParams(
            "座位预约属于 seatengine 接口体系，不在静音仓/研讨室（reservepc）命令组内".to_string(),
        ));
    }
    Ok(app)
}

fn parse_seat_app(raw: &str) -> Result<LibraryApp, DispatchError> {
    let app = LibraryApp::from_key(raw).ok_or_else(|| {
        DispatchError::InvalidParams(format!(
            "未知应用标识「{raw}」；本命令组仅支持 seat（座位预约）或其 mAppId 19248837"
        ))
    })?;
    if app != LibraryApp::Seat {
        return Err(DispatchError::InvalidParams(
            "静音仓 / 研讨室属于 reservepc 接口体系，不在座位预约（seatengine）命令组内"
                .to_string(),
        ));
    }
    Ok(app)
}

fn verify_eval_owner(snapshot: &HbutClient, active: &HbutClient) -> Result<(), EvalError> {
    verify_session(snapshot, active).map_err(|_| EvalError::SessionChanged)?;
    teaching_eval::check_student(active, None).map_err(|_| EvalError::SessionChanged)
}

async fn read_teaching_eval(
    dispatcher: &CoreDispatcher,
    student_id: Option<&str>,
    eval_id: Option<&str>,
) -> Value {
    let snapshot = dispatcher.client().read().await.clone();
    let response = teaching_eval::query(&snapshot, student_id, eval_id).await;
    let response = match response {
        Ok(data) => verify_eval_owner(&snapshot, &*dispatcher.client().read().await).map(|_| data),
        Err(error) => Err(error),
    };
    match response {
        Ok(data) => {
            let mut result = json!(data);
            result["success"] = json!(true);
            result["protocol_ready"] = json!(true);
            result
        }
        Err(error) => json!({ "success": false, "error_code": error, "protocol_ready": false }),
    }
}

fn resolve_embed_target_url(entry_url: &str, app: LibraryApp, kind: Option<&str>) -> String {
    let trimmed_kind = kind.map(str::trim).unwrap_or("");
    if app == LibraryApp::Seat && trimmed_kind == "live_select" {
        if let Ok(mut parsed) = url::Url::parse(entry_url) {
            parsed.set_path("/front/apps/seatengine/live/select");
            return parsed.to_string();
        }
    }
    entry_url.to_string()
}

fn with_sync_time(data: Value) -> Value {
    let sync_time = chrono::Local::now().to_rfc3339();
    attach_sync_time(data, &sync_time, false)
}

/// 分发选课、评教、图书馆预约与体育场馆域命令；未命中返回 `None`。
pub(super) async fn dispatch(
    dispatcher: &CoreDispatcher,
    command: &str,
    args: Value,
) -> Option<Result<Value, DispatchError>> {
    match command {
        // ── 选课（9） ──
        "fetch_course_selection_overview" => Some(
            async {
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_overview(&client)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "fetch_course_selection_list" => Some(
            async {
                let req: CourseSelectionListRequest =
                    parse_wrapped_args(args, &["req"], "选课列表")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_list(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "fetch_course_selection_end_time" => Some(
            async {
                let req: CourseSelectionEndTimeRequest =
                    parse_wrapped_args(args, &["req"], "选课截止时间")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_end_time(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "fetch_course_selection_child_classes" => Some(
            async {
                let req: CourseSelectionChildClassesRequest =
                    parse_wrapped_args(args, &["req"], "选课教学班")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_child_classes(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "fetch_course_selection_selected_courses" => Some(
            async {
                let req: CourseSelectionSelectedCoursesRequest =
                    parse_wrapped_args(args, &["req"], "已选课程")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_selected_courses(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "select_course_selection_course" => Some(
            async {
                let req: CourseSelectionSelectRequest =
                    parse_wrapped_args(args, &["req"], "选课提交")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::select_course_selection_course(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "withdraw_course_selection_course" => Some(
            async {
                let req: CourseSelectionWithdrawRequest =
                    parse_wrapped_args(args, &["req"], "退课提交")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::withdraw_course_selection_course(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "fetch_course_selection_detail_intro" => Some(
            async {
                let req: CourseSelectionDetailRequest =
                    parse_wrapped_args(args, &["req"], "课程简介")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_detail_intro(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),
        "fetch_course_selection_detail_teacher" => Some(
            async {
                let req: CourseSelectionDetailRequest =
                    parse_wrapped_args(args, &["req"], "课程教师详情")?;
                let client = dispatcher.client().write().await;
                let data = course_selection::fetch_course_selection_detail_teacher(&client, &req)
                    .await
                    .map_err(|e| DispatchError::RuntimeError(e.to_string()))?;
                Ok(with_sync_time(data))
            }
            .await,
        ),

        // ── 学生评教（3） ──
        "teaching_eval_list" => Some(
            async {
                let parsed: TeachingEvalListArgs = parse_args(args, "学生评教列表")?;
                Ok(read_teaching_eval(dispatcher, parsed.student_id.as_deref(), None).await)
            }
            .await,
        ),
        "teaching_eval_form" => Some(
            async {
                let parsed: TeachingEvalFormArgs = parse_args(args, "学生评教表单")?;
                Ok(read_teaching_eval(
                    dispatcher,
                    parsed.student_id.as_deref(),
                    Some(&parsed.eval_id),
                )
                .await)
            }
            .await,
        ),
        "teaching_eval_submit" => Some(Ok(json!({
            "success": false,
            "error_code": "official_required",
            "message": "请在超星「学生评教」中填写并确认提交。"
        }))),

        // ── 图书馆预约（28） ──
        "library_reserve_list_apps" => Some(Ok(json!({
            "success": true,
            "apps": library_reserve::app_catalog(),
            "hint": "此处仅返回稳定标识；enc/fidEnc/uid 等凭证为短时效，需调用 library_reserve_resolve_entry 实时获取",
        }))),
        "library_reserve_resolve_entry" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "解析预约入口")?;
                let app = LibraryApp::from_key(&req.app).ok_or_else(|| {
                    DispatchError::InvalidParams(format!(
                    "未知应用标识「{}」；可选值：seat / quiet_room / seminar_room（或对应 mAppId）",
                    req.app
                ))
                })?;
                let mut client = dispatcher.client().write().await;
                let entry =
                    library_reserve::resolve_entry(&mut client, app, req.force.unwrap_or(false))
                        .await
                        .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "entry": entry }))
            }
            .await,
        ),
        "library_reserve_resolve_all" => Some(
            async {
                let req: LibraryReserveResolveAllArgs =
                    parse_wrapped_args(args, &["req"], "解析全部预约入口")?;
                let force = req.force.unwrap_or(false);
                let mut client = dispatcher.client().write().await;
                let apps = LibraryApp::all();
                let mut entries = Vec::with_capacity(apps.len());
                let mut resolved_count = 0usize;
                for (index, app) in apps.iter().enumerate() {
                    let force_this = force && index == 0;
                    match library_reserve::resolve_entry(&mut client, *app, force_this).await {
                        Ok(entry) => {
                            resolved_count += 1;
                            entries.push(json!({
                                "app": app.key(),
                                "appName": app.name(),
                                "ok": true,
                                "entry": entry,
                            }));
                        }
                        Err(err) => {
                            if matches!(
                                err.kind.as_str(),
                                ERR_CHAOXING_NOT_LOGGED_IN | ERR_NETWORK_UNREACHABLE
                            ) {
                                return Err(map_reserve_err(err));
                            }
                            entries.push(json!({
                                "app": app.key(),
                                "appName": app.name(),
                                "ok": false,
                                "error": err,
                            }));
                        }
                    }
                }
                Ok(json!({
                    "success": resolved_count > 0,
                    "resolvedCount": resolved_count,
                    "total": apps.len(),
                    "entries": entries,
                    "hint": "凭证为短时效值，请勿持久化；每次调用业务接口前重新解析",
                }))
            }
            .await,
        ),
        "library_reserve_item_info" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "预约项详情")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let info = library_reserve_pc::fetch_item_info(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "info": info }))
            }
            .await,
        ),
        "library_reserve_time_list" => Some(
            async {
                let req: LibraryReserveTimeListArgs =
                    parse_wrapped_args(args, &["req"], "可预约时段")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let list = library_reserve_pc::fetch_time_list(
                    &mut client,
                    app,
                    req.start_time.as_deref(),
                    req.end_time.as_deref(),
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "items": list.items,
                    "advanceDays": list.advance_days,
                    "raw": list.raw,
                }))
            }
            .await,
        ),
        "library_reserve_item_setting" => Some(
            async {
                let req: LibraryReserveItemSettingArgs =
                    parse_wrapped_args(args, &["req"], "预约时段设置")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let setting = library_reserve_pc::fetch_item_setting(
                    &mut client,
                    app,
                    req.item_id,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "intervals": setting.intervals,
                    "raw": setting.raw,
                }))
            }
            .await,
        ),
        "library_reserve_item_occupancy" => Some(
            async {
                let req: LibraryReserveItemOccupancyArgs =
                    parse_wrapped_args(args, &["req"], "预约实时占用")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let occupancy = library_reserve_pc::fetch_item_occupancy(
                    &mut client,
                    app,
                    req.item_id,
                    &req.start_time,
                    &req.end_time,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "records": occupancy.records,
                    "serverNow": occupancy.server_now_ms,
                    "unkeyed": occupancy.unkeyed,
                    "raw": occupancy.raw,
                }))
            }
            .await,
        ),
        "library_reserve_my_reservations" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "我的预约")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let cache_key = client
                    .user_info
                    .as_ref()
                    .map(|user| format!("{}:{}", user.student_id, app.key()));
                let fetched = library_reserve_pc::fetch_my_reservations(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await;
                let db_path = dispatcher.context().db_path();
                match fetched {
                    Ok(list) => {
                        let sync_time = chrono::Local::now().to_rfc3339();
                        let payload = attach_sync_time(
                            json!({
                                "success": true,
                                "items": list.items,
                                "total": list.total,
                                "raw": list.raw,
                            }),
                            &sync_time,
                            false,
                        );
                        if let Some(ref key) = cache_key {
                            let _ =
                                db::save_cache(db_path, "library_reservation_cache", key, &payload);
                        }
                        Ok(payload)
                    }
                    Err(error) => {
                        if error.kind == ERR_NETWORK_UNREACHABLE {
                            if let Some(ref key) = cache_key {
                                if let Ok(Some((cached, sync_time))) =
                                    db::get_cache(db_path, "library_reservation_cache", key)
                                {
                                    return Ok(attach_sync_time(cached, &sync_time, true));
                                }
                            }
                        }
                        Err(map_reserve_err(error))
                    }
                }
            }
            .await,
        ),
        "library_reserve_user_view_flag" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "预约视图标记")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let flag = library_reserve_pc::fetch_user_view_flag(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "flag": flag }))
            }
            .await,
        ),
        "library_reserve_open_team" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "团队预约开关")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let team = library_reserve_pc::fetch_open_team(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "openTeam": team }))
            }
            .await,
        ),
        "library_reserve_team_list" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "团队列表")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let teams = library_reserve_pc::fetch_team_list(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "teams": teams }))
            }
            .await,
        ),
        "library_reserve_person_roles" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "预约人员角色")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let roles = library_reserve_pc::fetch_person_roles(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "roles": roles }))
            }
            .await,
        ),
        "library_reserve_dialog" => Some(
            async {
                let req: LibraryReserveDialogArgs =
                    parse_wrapped_args(args, &["req"], "预约提醒弹窗")?;
                let app = parse_pc_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let dialog = library_reserve_pc::fetch_dialog(
                    &mut client,
                    app,
                    req.dialog_agree_status.unwrap_or(false),
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "dialog": dialog }))
            }
            .await,
        ),
        "library_reserve_submit" => Some(
            async {
                let req: LibraryReserveSubmitArgs =
                    parse_wrapped_args(args, &["req"], "提交房间预约")?;
                let app = parse_pc_app(&req.app)?;
                let submit = SubmitReserveRequest {
                    aprv_id: req.aprv_id,
                    aprv_status_type_id: req.aprv_status_type_id,
                    form_user_id: req.form_user_id,
                    cycle_type: req.cycle_type,
                    form_data: req.form_data,
                    extra: req.extra,
                };
                let mut client = dispatcher.client().write().await;
                let outcome = library_reserve_pc::submit_reservation(
                    &mut client,
                    app,
                    &submit,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "message": outcome.message,
                    "data": outcome.data,
                    "raw": outcome.raw,
                }))
            }
            .await,
        ),
        "library_reserve_cancel" => Some(
            async {
                let req: LibraryReserveCancelArgs =
                    parse_wrapped_args(args, &["req"], "取消房间预约")?;
                let app = parse_pc_app(&req.app)?;
                let cancel = CancelReserveRequest {
                    id: req.id,
                    all_cancel: req.all_cancel.unwrap_or(false),
                };
                let mut client = dispatcher.client().write().await;
                let outcome = library_reserve_pc::cancel_reservation(
                    &mut client,
                    app,
                    &cancel,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "message": outcome.message,
                    "data": outcome.data,
                    "raw": outcome.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_config" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位预约配置")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let view = library_reserve_seat::fetch_seat_index(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "config": view.config,
                    "currentReservations": view.current_reservations,
                    "recentReservations": view.recent_reservations,
                    "serverNow": view.server_now,
                    "serverNowSource": view.server_now_source,
                    "raw": view.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_my_reservations" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "我的座位预约")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let mine = library_reserve_seat::fetch_my_reservations(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "current": mine.current,
                    "recent": mine.recent,
                    "serverNow": mine.server_now,
                    "serverNowSource": mine.server_now_source,
                    "raw": mine.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_entrance_config" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位预约入口配置")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let cfg = library_reserve_seat::fetch_entrance_config(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "config": cfg }))
            }
            .await,
        ),
        "library_reserve_seat_identity_verify" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位预约身份校验")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let identity = library_reserve_seat::fetch_identity_verify(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "identity": identity }))
            }
            .await,
        ),
        "library_reserve_seat_i18n" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位预约文案")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let i18n =
                    library_reserve_seat::fetch_i18n(&mut client, app, req.force.unwrap_or(false))
                        .await
                        .map_err(map_reserve_err)?;
                Ok(json!({ "success": true, "i18n": i18n }))
            }
            .await,
        ),
        "library_reserve_seat_rooms" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位房间列表")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let rooms = library_reserve_seat::fetch_seat_rooms(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "rooms": rooms.rooms,
                    "raw": rooms.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_levels" => Some(
            async {
                let req: LibraryReserveSeatLevelsArgs =
                    parse_wrapped_args(args, &["req"], "座位区域列表")?;
                let app = parse_seat_app(&req.app)?;
                if !matches!(
                    req.level_type,
                    library_reserve_seat::LEVEL_TYPE_FIRST
                        | library_reserve_seat::LEVEL_TYPE_SECOND
                        | library_reserve_seat::LEVEL_TYPE_THIRD
                ) {
                    return Err(DispatchError::InvalidParams(format!(
                        "区域层级 level_type={} 非法；应为 0（一级）/ 1（二级）/ 2（三级）",
                        req.level_type
                    )));
                }
                let mut client = dispatcher.client().write().await;
                let levels = library_reserve_seat::fetch_seat_levels(
                    &mut client,
                    app,
                    req.level_type,
                    req.first_level_name.as_deref(),
                    req.second_level_name.as_deref(),
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "levelType": levels.level_type,
                    "levels": levels.levels,
                    "raw": levels.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_time_range" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位可选时间范围")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let range = library_reserve_seat::fetch_seat_time_range(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "ymd": range.ymd,
                    "startOffsetMs": range.start_offset_ms,
                    "endOffsetMs": range.end_offset_ms,
                    "pauseTimes": range.pause_times,
                    "raw": range.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_match" => Some(
            async {
                let req: LibraryReserveSeatMatchArgs =
                    parse_wrapped_args(args, &["req"], "查找空座位")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let result = library_reserve_seat::fetch_seat_match(
                    &mut client,
                    app,
                    &req.start_time,
                    &req.end_time,
                    req.first_level_name.as_deref(),
                    req.second_level_name.as_deref(),
                    req.third_level_name.as_deref(),
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "match": result.matched,
                    "raw": result.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_submit_prepare" => Some(
            async {
                let req: LibraryReserveResolveArgs =
                    parse_wrapped_args(args, &["req"], "座位提交前置准备")?;
                let app = parse_seat_app(&req.app)?;
                let mut client = dispatcher.client().write().await;
                let prepare = library_reserve_seat::prepare_seat_submit(
                    &mut client,
                    app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "captchaUrl": prepare.captcha_url,
                    "submitEnc": prepare.submit_enc,
                    "raw": prepare.raw,
                }))
            }
            .await,
        ),
        "library_reserve_seat_submit" => Some(
            async {
                let req: LibraryReserveSeatSubmitArgs =
                    parse_wrapped_args(args, &["req"], "提交座位预约")?;
                let app = parse_seat_app(&req.app)?;
                let submit = library_reserve_seat::SeatSubmitRequest {
                    room_id: req.room_id,
                    seat_num: req.seat_num,
                    start_time: req.start_time,
                    end_time: req.end_time,
                    day: req.day,
                    captcha: req.captcha,
                    enc: req.enc,
                };
                let mut client = dispatcher.client().write().await;
                let outcome = library_reserve_seat::submit_seat_reservation(
                    &mut client,
                    app,
                    &submit,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                Ok(json!({
                    "success": true,
                    "message": outcome.message,
                    "data": outcome.data,
                    "raw": outcome.raw,
                }))
            }
            .await,
        ),
        "library_reserve_embed_proxy_url" => Some(
            async {
                let req: LibraryReserveEmbedProxyArgs =
                    parse_wrapped_args(args, &["req"], "预约页代理入口")?;
                let library_app = LibraryApp::from_key(&req.app).ok_or_else(|| {
                    DispatchError::InvalidParams(format!("未知应用标识「{}」", req.app))
                })?;
                let mut client = dispatcher.client().write().await;
                let entry = library_reserve::resolve_entry(
                    &mut client,
                    library_app,
                    req.force.unwrap_or(false),
                )
                .await
                .map_err(map_reserve_err)?;
                let entry_url =
                    resolve_embed_target_url(&entry.entry_url, library_app, req.kind.as_deref());
                let bridge_base = req
                    .bridge_base
                    .as_deref()
                    .map(str::trim)
                    .filter(|v| !v.is_empty())
                    .unwrap_or(HARMONY_DEFAULT_BRIDGE_BASE)
                    .to_string();
                let url =
                    library_reserve_proxy::build_reserve_embed_bridge_url(&bridge_base, &entry_url)
                        .map_err(DispatchError::RuntimeError)?;
                Ok(json!({
                    "url": url,
                    "entryUrl": entry_url,
                    "bridgeBase": bridge_base,
                }))
            }
            .await,
        ),

        // ── 体育场馆（7） ──
        "sports_venue_bootstrap" => Some(
            async {
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_bootstrap(&state)
                    .await
                    .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "sports_venue_detail" => Some(
            async {
                let parsed: SportsVenueDetailArgs = parse_args(args, "体育场馆详情")?;
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_detail(
                    &state,
                    parsed.token,
                    parsed.role_id,
                    parsed.stadium_id,
                    parsed.select_date,
                    parsed.half,
                )
                .await
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "sports_venue_reserve" => Some(
            async {
                let parsed: SportsVenueReserveArgs = parse_args(args, "体育场馆预约")?;
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_reserve(
                    &state,
                    parsed.token,
                    parsed.role_id,
                    parsed.payload,
                )
                .await
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "sports_venue_orders" => Some(
            async {
                let parsed: SportsVenueOrdersArgs = parse_args(args, "体育场馆订单")?;
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_orders(
                    &state,
                    parsed.token,
                    parsed.role_id,
                    parsed.page_num,
                    parsed.page_size,
                    parsed.date_range,
                )
                .await
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "sports_venue_records" => Some(
            async {
                let parsed: SportsVenueRecordsArgs = parse_args(args, "体育场馆预约记录")?;
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_records(
                    &state,
                    parsed.token,
                    parsed.role_id,
                    parsed.page_num,
                    parsed.page_size,
                )
                .await
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "sports_venue_pay" => Some(
            async {
                let parsed: SportsVenuePayArgs = parse_args(args, "体育场馆支付")?;
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_pay(
                    &state,
                    parsed.token,
                    parsed.role_id,
                    parsed.order_id,
                    parsed.price,
                    parsed.password,
                )
                .await
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),
        "sports_venue_cancel_pay" => Some(
            async {
                let parsed: SportsVenueCancelPayArgs = parse_args(args, "取消体育场馆支付")?;
                let state = AppState {
                    client: dispatcher.client_handle(),
                };
                sports_venue::sports_venue_cancel_pay(
                    &state,
                    parsed.token,
                    parsed.role_id,
                    parsed.order_id,
                )
                .await
                .map_err(DispatchError::RuntimeError)
            }
            .await,
        ),

        _ => None,
    }
}
