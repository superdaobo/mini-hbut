//! HarmonyOS NEXT 原生 ArkWeb C ABI（`libohweb.so` + `librawfile.z.so`）IO 线程热路径（#1523）。
//!
//! ## 核心收益
//! 1. 通过 `OH_ArkWeb_SetSchemeHandler` 将 `minihbut-app://localhost` 拦截直接挂在 Chromium
//!    `Chrome_IOThread`，彻底跳过 ArkTS 主线程（`CrBrowserMain`）中转，避免在页面切换或滚动动画期间
//!    18+ 个 ES Module 静态资产与 `/bridge/*` 请求和 UI/GPU 线程争抢时间片；
//! 2. 结合 `librawfile.z.so` 直接在原生层读取 `$rawfile('web/...')` 并维护 16MB 进程级只读 LRU
//!    缓存（附首屏后后台预热高频路由 chunk），缓存命中时在 IO 线程零跨线程、零拷贝同步返回；
//! 3. `/bridge/*` 与本地桥接路由直接通过 `InMemorySchemeBridge` 原始字节流直通，省去 ArkTS 主线程
//!    二次 JSON 序列化与 Base64 往返开销；
//! 4. **100% 动态探测与优雅降级**：全部 `libohweb.so` / `librawfile.z.so` 符号经 POSIX `dlopen`/`dlsym`
//!    运行期加载，零静态链接强依赖，既保证任意 OpenHarmony API 12+ NDK/CI 稳定编过，又在不支持环境
//!    自动返回 `false` 平滑回退至 ArkTS `SchemeRouter`。

use std::collections::{BTreeMap, HashMap, VecDeque};
use std::ffi::{c_void, CStr, CString};
use std::os::raw::{c_char, c_int, c_long};
use std::ptr::null_mut;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex, OnceLock, RwLock};

use mini_hbut_core::scheme_bridge::SchemeRequest;

use crate::runtime::{dispatch_scheme_request_raw_async, get_bridge_session_token, runtime};

/// 零外部依赖 RFC 4648 标准 Base64 编码（避免改动 `mini-hbut-ohos/Cargo.toml` 与 `Cargo.lock`）。
fn encode_base64_standard(input: &[u8]) -> String {
    const TABLE: &[u8; 64] = b"ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
    let mut out = String::with_capacity(input.len().div_ceil(3) * 4);
    let mut idx = 0usize;
    while idx + 3 <= input.len() {
        let n =
            ((input[idx] as u32) << 16) | ((input[idx + 1] as u32) << 8) | (input[idx + 2] as u32);
        out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
        out.push(TABLE[((n >> 6) & 0x3F) as usize] as char);
        out.push(TABLE[(n & 0x3F) as usize] as char);
        idx += 3;
    }
    match input.len() - idx {
        1 => {
            let n = (input[idx] as u32) << 16;
            out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
            out.push('=');
            out.push('=');
        }
        2 => {
            let n = ((input[idx] as u32) << 16) | ((input[idx + 1] as u32) << 8);
            out.push(TABLE[((n >> 18) & 0x3F) as usize] as char);
            out.push(TABLE[((n >> 12) & 0x3F) as usize] as char);
            out.push(TABLE[((n >> 6) & 0x3F) as usize] as char);
            out.push('=');
        }
        _ => {}
    }
    out
}

const HARMONY_SCHEME: &str = "minihbut-app";
const HARMONY_ORIGIN: &str = "minihbut-app://localhost";
const RAWFILE_WEB_ROOT: &str = "web";
const RAWFILE_CACHE_MAX_BYTES: usize = 16 * 1024 * 1024;
const RAWFILE_CACHE_MAX_ENTRY_BYTES: usize = 2 * 1024 * 1024;
const PREWARM_BUDGET_BYTES: usize = 8 * 1024 * 1024;
const MAX_BRIDGE_BODY_BYTES: usize = 4 * 1024 * 1024;
const BODY_READ_CHUNK_SIZE: usize = 64 * 1024;

const RTLD_LAZY: c_int = 1;
const RTLD_LOCAL: c_int = 0;

const BRIDGE_PATH_PREFIXES: &[&str] = &[
    "/bridge/",
    "/api-bridge/",
    "/health",
    "/exports/",
    "/school-website",
    "/reserve-embed",
    "/campus-guide/",
    "/campus-map/",
    "/towergo/",
    "/proxy/video",
    "/resource_share/",
    "/semesters",
    "/qxzkb/",
    "/library/",
    "/electricity_query_account",
    "/fetch_transaction_history",
    "/one_code_token",
    "/campus_code/",
];

const PREWARM_HOT_PREFIXES: &[&str] = &[
    "Dashboard-",
    "ScheduleView-",
    "ScheduleGrid-",
    "NotificationView-",
    "MeView-",
    "GradeView-",
    "ElectricityView-",
    "SettingsView-",
    "ExamView-",
    "TPageHeader",
    "TEmptyState",
    "layout-",
    "time-",
    "i18n_text-",
    "eventTypes-",
    "examTypes-",
    "calendarEvents-",
    "academicRequests-",
];

extern "C" {
    fn dlopen(filename: *const c_char, flag: c_int) -> *mut c_void;
    fn dlsym(handle: *mut c_void, symbol: *const c_char) -> *mut c_void;
}

type ArkWebSchemeHandler = c_void;
type ArkWebResourceRequest = c_void;
type ArkWebResourceHandler = c_void;
type ArkWebResponse = c_void;
type ArkWebRequestHeaderList = c_void;
type ArkWebHttpBodyStream = c_void;
type NativeResourceManager = c_void;
type RawFile = c_void;
type RawDir = c_void;

type OnRequestStartFn = unsafe extern "C" fn(
    scheme_handler: *const ArkWebSchemeHandler,
    resource_request: *mut ArkWebResourceRequest,
    resource_handler: *const ArkWebResourceHandler,
    intercept: *mut bool,
);

type OnRequestStopFn = unsafe extern "C" fn(
    scheme_handler: *const ArkWebSchemeHandler,
    resource_request: *const ArkWebResourceRequest,
);

type HttpBodyStreamInitCb =
    unsafe extern "C" fn(stream: *const ArkWebHttpBodyStream, result: c_int);
type HttpBodyStreamReadCb =
    unsafe extern "C" fn(stream: *const ArkWebHttpBodyStream, buffer: *mut u8, bytes_read: c_int);

struct OhWebApi {
    create_scheme_handler: unsafe extern "C" fn(*mut *mut ArkWebSchemeHandler),
    set_on_request_start: unsafe extern "C" fn(*mut ArkWebSchemeHandler, OnRequestStartFn) -> i32,
    set_on_request_stop: unsafe extern "C" fn(*mut ArkWebSchemeHandler, OnRequestStopFn) -> i32,
    set_scheme_handler:
        unsafe extern "C" fn(*const c_char, *const c_char, *mut ArkWebSchemeHandler) -> bool,
    req_set_user_data: unsafe extern "C" fn(*mut ArkWebResourceRequest, *mut c_void) -> i32,
    req_get_user_data: unsafe extern "C" fn(*const ArkWebResourceRequest) -> *mut c_void,
    req_get_url: unsafe extern "C" fn(*const ArkWebResourceRequest, *mut *mut c_char),
    req_get_method: unsafe extern "C" fn(*const ArkWebResourceRequest, *mut *mut c_char),
    req_get_headers:
        unsafe extern "C" fn(*const ArkWebResourceRequest, *mut *mut ArkWebRequestHeaderList),
    req_get_http_body_stream:
        unsafe extern "C" fn(*const ArkWebResourceRequest, *mut *mut ArkWebHttpBodyStream),
    req_destroy_http_body_stream: unsafe extern "C" fn(*mut ArkWebHttpBodyStream),
    req_destroy: unsafe extern "C" fn(*const ArkWebResourceRequest) -> i32,
    header_list_get_size: unsafe extern "C" fn(*const ArkWebRequestHeaderList) -> i32,
    header_list_get_header: unsafe extern "C" fn(
        *const ArkWebRequestHeaderList,
        i32,
        *mut *mut c_char,
        *mut *mut c_char,
    ),
    header_list_destroy: unsafe extern "C" fn(*mut ArkWebRequestHeaderList),
    body_set_user_data: unsafe extern "C" fn(*mut ArkWebHttpBodyStream, *mut c_void) -> i32,
    body_get_user_data: unsafe extern "C" fn(*const ArkWebHttpBodyStream) -> *mut c_void,
    body_set_read_cb: unsafe extern "C" fn(*mut ArkWebHttpBodyStream, HttpBodyStreamReadCb) -> i32,
    body_init: unsafe extern "C" fn(*mut ArkWebHttpBodyStream, HttpBodyStreamInitCb) -> i32,
    body_read: unsafe extern "C" fn(*const ArkWebHttpBodyStream, *mut u8, c_int),
    body_is_eof: unsafe extern "C" fn(*const ArkWebHttpBodyStream) -> bool,
    create_response: unsafe extern "C" fn(*mut *mut ArkWebResponse),
    destroy_response: unsafe extern "C" fn(*mut ArkWebResponse),
    resp_set_status: unsafe extern "C" fn(*mut ArkWebResponse, c_int) -> i32,
    resp_set_status_text: unsafe extern "C" fn(*mut ArkWebResponse, *const c_char) -> i32,
    resp_set_mime_type: unsafe extern "C" fn(*mut ArkWebResponse, *const c_char) -> i32,
    resp_set_charset: unsafe extern "C" fn(*mut ArkWebResponse, *const c_char) -> i32,
    resp_set_header_by_name:
        unsafe extern "C" fn(*mut ArkWebResponse, *const c_char, *const c_char, bool) -> i32,
    handler_did_receive_response:
        unsafe extern "C" fn(*const ArkWebResourceHandler, *const ArkWebResponse) -> i32,
    handler_did_receive_data:
        unsafe extern "C" fn(*const ArkWebResourceHandler, *const u8, i64) -> i32,
    handler_did_finish: unsafe extern "C" fn(*const ArkWebResourceHandler) -> i32,
    handler_destroy: unsafe extern "C" fn(*const ArkWebResourceHandler) -> i32,
    release_string: unsafe extern "C" fn(*mut c_char),
}

// SAFETY: `OhWebApi` 仅保存经 `dlsym` 解析得到的不可变 C 函数指针。
unsafe impl Send for OhWebApi {}
unsafe impl Sync for OhWebApi {}

struct RawFileApi {
    init_native_res_mgr:
        unsafe extern "C" fn(*mut c_void, *mut c_void) -> *mut NativeResourceManager,
    open_raw_file:
        unsafe extern "C" fn(*const NativeResourceManager, *const c_char) -> *mut RawFile,
    get_raw_file_size: unsafe extern "C" fn(*const RawFile) -> c_long,
    read_raw_file: unsafe extern "C" fn(*const RawFile, *mut c_void, usize) -> c_int,
    close_raw_file: unsafe extern "C" fn(*mut RawFile),
    open_raw_dir: unsafe extern "C" fn(*const NativeResourceManager, *const c_char) -> *mut RawDir,
    get_raw_file_count: unsafe extern "C" fn(*mut RawDir) -> c_int,
    get_raw_file_name: unsafe extern "C" fn(*mut RawDir, c_int) -> *const c_char,
    close_raw_dir: unsafe extern "C" fn(*mut RawDir),
}

// SAFETY: `RawFileApi` 仅保存不可变 C 函数指针。
unsafe impl Send for RawFileApi {}
unsafe impl Sync for RawFileApi {}

struct NativeApiBundle {
    web: OhWebApi,
    raw: RawFileApi,
}

static NATIVE_APIS: OnceLock<Option<NativeApiBundle>> = OnceLock::new();

struct SendResMgr(*mut NativeResourceManager);
// SAFETY: OpenHarmony `NativeResourceManager` 为进程级只读资源管理器，支持多线程并发打开读取 RawFile。
unsafe impl Send for SendResMgr {}
unsafe impl Sync for SendResMgr {}

static NATIVE_RES_MGR: OnceLock<RwLock<Option<Arc<SendResMgr>>>> = OnceLock::new();
static INSTALLED_HANDLERS: OnceLock<Mutex<HashMap<String, usize>>> = OnceLock::new();
static PREWARM_TRIGGERED: AtomicBool = AtomicBool::new(false);

struct StaticAssetCache {
    entries: HashMap<String, Arc<[u8]>>,
    order: VecDeque<String>,
    total_bytes: usize,
}

impl StaticAssetCache {
    fn new() -> Self {
        Self {
            entries: HashMap::new(),
            order: VecDeque::new(),
            total_bytes: 0,
        }
    }

    fn get(&self, key: &str) -> Option<Arc<[u8]>> {
        self.entries.get(key).cloned()
    }

    fn insert(&mut self, key: String, bytes: Arc<[u8]>) {
        let len = bytes.len();
        if key == "index.html" || len == 0 || len > RAWFILE_CACHE_MAX_ENTRY_BYTES {
            return;
        }
        if let Some(old) = self.entries.remove(&key) {
            self.total_bytes = self.total_bytes.saturating_sub(old.len());
            self.order.retain(|k| k != &key);
        }
        while self.total_bytes.saturating_add(len) > RAWFILE_CACHE_MAX_BYTES {
            let Some(oldest_key) = self.order.pop_front() else {
                break;
            };
            if let Some(evicted) = self.entries.remove(&oldest_key) {
                self.total_bytes = self.total_bytes.saturating_sub(evicted.len());
            }
        }
        self.total_bytes = self.total_bytes.saturating_add(len);
        self.order.push_back(key.clone());
        self.entries.insert(key, bytes);
    }
}

static STATIC_CACHE: OnceLock<RwLock<StaticAssetCache>> = OnceLock::new();

fn static_cache() -> &'static RwLock<StaticAssetCache> {
    STATIC_CACHE.get_or_init(|| RwLock::new(StaticAssetCache::new()))
}

fn res_mgr_slot() -> &'static RwLock<Option<Arc<SendResMgr>>> {
    NATIVE_RES_MGR.get_or_init(|| RwLock::new(None))
}

unsafe fn load_sym<T>(handle: *mut c_void, name: &[u8]) -> Option<T> {
    let ptr = dlsym(handle, name.as_ptr() as *const c_char);
    if ptr.is_null() {
        return None;
    }
    Some(std::mem::transmute_copy(&ptr))
}

fn load_native_apis() -> Option<&'static NativeApiBundle> {
    NATIVE_APIS
        .get_or_init(|| unsafe {
            let web_handle = dlopen(c"libohweb.so".as_ptr(), RTLD_LAZY | RTLD_LOCAL);
            if web_handle.is_null() {
                return None;
            }
            let raw_handle = dlopen(c"librawfile.z.so".as_ptr(), RTLD_LAZY | RTLD_LOCAL);
            if raw_handle.is_null() {
                return None;
            }

            let web = OhWebApi {
                create_scheme_handler: load_sym(web_handle, b"OH_ArkWeb_CreateSchemeHandler\0")?,
                set_on_request_start: load_sym(
                    web_handle,
                    b"OH_ArkWebSchemeHandler_SetOnRequestStart\0",
                )?,
                set_on_request_stop: load_sym(
                    web_handle,
                    b"OH_ArkWebSchemeHandler_SetOnRequestStop\0",
                )?,
                set_scheme_handler: load_sym(web_handle, b"OH_ArkWeb_SetSchemeHandler\0")?,
                req_set_user_data: load_sym(web_handle, b"OH_ArkWebResourceRequest_SetUserData\0")?,
                req_get_user_data: load_sym(web_handle, b"OH_ArkWebResourceRequest_GetUserData\0")?,
                req_get_url: load_sym(web_handle, b"OH_ArkWebResourceRequest_GetUrl\0")?,
                req_get_method: load_sym(web_handle, b"OH_ArkWebResourceRequest_GetMethod\0")?,
                req_get_headers: load_sym(
                    web_handle,
                    b"OH_ArkWebResourceRequest_GetRequestHeaders\0",
                )?,
                req_get_http_body_stream: load_sym(
                    web_handle,
                    b"OH_ArkWebResourceRequest_GetHttpBodyStream\0",
                )?,
                req_destroy_http_body_stream: load_sym(
                    web_handle,
                    b"OH_ArkWebResourceRequest_DestroyHttpBodyStream\0",
                )?,
                req_destroy: load_sym(web_handle, b"OH_ArkWebResourceRequest_Destroy\0")?,
                header_list_get_size: load_sym(
                    web_handle,
                    b"OH_ArkWebRequestHeaderList_GetSize\0",
                )?,
                header_list_get_header: load_sym(
                    web_handle,
                    b"OH_ArkWebRequestHeaderList_GetHeader\0",
                )?,
                header_list_destroy: load_sym(web_handle, b"OH_ArkWebRequestHeaderList_Destroy\0")?,
                body_set_user_data: load_sym(web_handle, b"OH_ArkWebHttpBodyStream_SetUserData\0")?,
                body_get_user_data: load_sym(web_handle, b"OH_ArkWebHttpBodyStream_GetUserData\0")?,
                body_set_read_cb: load_sym(
                    web_handle,
                    b"OH_ArkWebHttpBodyStream_SetReadCallback\0",
                )?,
                body_init: load_sym(web_handle, b"OH_ArkWebHttpBodyStream_Init\0")?,
                body_read: load_sym(web_handle, b"OH_ArkWebHttpBodyStream_Read\0")?,
                body_is_eof: load_sym(web_handle, b"OH_ArkWebHttpBodyStream_IsEof\0")?,
                create_response: load_sym(web_handle, b"OH_ArkWeb_CreateResponse\0")?,
                destroy_response: load_sym(web_handle, b"OH_ArkWeb_DestroyResponse\0")?,
                resp_set_status: load_sym(web_handle, b"OH_ArkWebResponse_SetStatus\0")?,
                resp_set_status_text: load_sym(web_handle, b"OH_ArkWebResponse_SetStatusText\0")?,
                resp_set_mime_type: load_sym(web_handle, b"OH_ArkWebResponse_SetMimeType\0")?,
                resp_set_charset: load_sym(web_handle, b"OH_ArkWebResponse_SetCharset\0")?,
                resp_set_header_by_name: load_sym(
                    web_handle,
                    b"OH_ArkWebResponse_SetHeaderByName\0",
                )?,
                handler_did_receive_response: load_sym(
                    web_handle,
                    b"OH_ArkWebResourceHandler_DidReceiveResponse\0",
                )?,
                handler_did_receive_data: load_sym(
                    web_handle,
                    b"OH_ArkWebResourceHandler_DidReceiveData\0",
                )?,
                handler_did_finish: load_sym(web_handle, b"OH_ArkWebResourceHandler_DidFinish\0")?,
                handler_destroy: load_sym(web_handle, b"OH_ArkWebResourceHandler_Destroy\0")?,
                release_string: load_sym(web_handle, b"OH_ArkWeb_ReleaseString\0")?,
            };

            let raw = RawFileApi {
                init_native_res_mgr: load_sym(
                    raw_handle,
                    b"OH_ResourceManager_InitNativeResourceManager\0",
                )?,
                open_raw_file: load_sym(raw_handle, b"OH_ResourceManager_OpenRawFile\0")?,
                get_raw_file_size: load_sym(raw_handle, b"OH_ResourceManager_GetRawFileSize\0")?,
                read_raw_file: load_sym(raw_handle, b"OH_ResourceManager_ReadRawFile\0")?,
                close_raw_file: load_sym(raw_handle, b"OH_ResourceManager_CloseRawFile\0")?,
                open_raw_dir: load_sym(raw_handle, b"OH_ResourceManager_OpenRawDir\0")?,
                get_raw_file_count: load_sym(raw_handle, b"OH_ResourceManager_GetRawFileCount\0")?,
                get_raw_file_name: load_sym(raw_handle, b"OH_ResourceManager_GetRawFileName\0")?,
                close_raw_dir: load_sym(raw_handle, b"OH_ResourceManager_CloseRawDir\0")?,
            };

            Some(NativeApiBundle { web, raw })
        })
        .as_ref()
}

/// 跨异步回调生命周期守护的请求状态，确保 `OnRequestStop` 回收与异步发送绝不产生 UAF / double-free。
struct NativeRequestGuard {
    handler: Mutex<Option<usize>>,
    finished: AtomicBool,
}

impl NativeRequestGuard {
    fn new(handler: *const ArkWebResourceHandler) -> Arc<Self> {
        Arc::new(Self {
            handler: Mutex::new(Some(handler as usize)),
            finished: AtomicBool::new(false),
        })
    }

    fn deliver_response(
        &self,
        web: &OhWebApi,
        status: i32,
        status_text: &str,
        mime: &str,
        headers: &[(&str, &str)],
        body: &[u8],
    ) {
        if self.finished.swap(true, Ordering::AcqRel) {
            return;
        }
        let guard = match self.handler.lock() {
            Ok(g) => g,
            Err(e) => e.into_inner(),
        };
        let Some(handler_addr) = *guard else {
            return;
        };
        let handler = handler_addr as *const ArkWebResourceHandler;
        unsafe {
            let mut resp: *mut ArkWebResponse = null_mut();
            (web.create_response)(&mut resp);
            if resp.is_null() {
                return;
            }
            let _ = (web.resp_set_status)(resp, status);
            if let Ok(c_status) = CString::new(status_text) {
                let _ = (web.resp_set_status_text)(resp, c_status.as_ptr());
            }
            let mime_base = mime
                .split(';')
                .next()
                .unwrap_or("application/octet-stream")
                .trim();
            if let Ok(c_mime) = CString::new(mime_base) {
                let _ = (web.resp_set_mime_type)(resp, c_mime.as_ptr());
            }
            if is_text_like_mime(mime_base) {
                let _ = (web.resp_set_charset)(resp, c"utf-8".as_ptr());
            }
            for (k, v) in headers {
                if let (Ok(ck), Ok(cv)) = (CString::new(*k), CString::new(*v)) {
                    let _ = (web.resp_set_header_by_name)(resp, ck.as_ptr(), cv.as_ptr(), true);
                }
            }
            let _ = (web.handler_did_receive_response)(handler, resp);
            if !body.is_empty() {
                let _ = (web.handler_did_receive_data)(handler, body.as_ptr(), body.len() as i64);
            }
            let _ = (web.handler_did_finish)(handler);
            (web.destroy_response)(resp);
        }
    }

    fn stop_and_destroy(&self, web: &OhWebApi) {
        self.finished.store(true, Ordering::Release);
        let mut guard = match self.handler.lock() {
            Ok(g) => g,
            Err(e) => e.into_inner(),
        };
        if let Some(handler_addr) = guard.take() {
            unsafe {
                let _ = (web.handler_destroy)(handler_addr as *const ArkWebResourceHandler);
            }
        }
    }
}

struct BodyReadContext {
    guard: Arc<NativeRequestGuard>,
    method: String,
    forward_path: String,
    headers: BTreeMap<String, String>,
    stream: usize,
    accumulated: Vec<u8>,
    chunk: Vec<u8>,
}

fn is_bridge_path(pathname: &str) -> bool {
    BRIDGE_PATH_PREFIXES
        .iter()
        .any(|prefix| pathname == *prefix || pathname.starts_with(prefix))
}

fn normalize_bridge_forward_path(path_and_query: &str) -> String {
    if let Some(rest) = path_and_query.strip_prefix("/api-bridge/") {
        return format!("/{rest}");
    }
    if let Some(rest) = path_and_query.strip_prefix("/bridge/") {
        return format!("/{rest}");
    }
    path_and_query.to_string()
}

fn split_url_path_and_query(raw_url: &str) -> String {
    let Some(rest) = raw_url.strip_prefix(HARMONY_ORIGIN) else {
        return "/".to_string();
    };
    let without_hash = rest.split('#').next().unwrap_or(rest);
    if without_hash.is_empty() {
        "/".to_string()
    } else {
        without_hash.to_string()
    }
}

fn extract_pathname(path_and_query: &str) -> &str {
    path_and_query.split('?').next().unwrap_or(path_and_query)
}

fn sanitize_rawfile_path(raw_pathname: &str) -> Option<String> {
    let lower = raw_pathname.to_ascii_lowercase();
    if lower.contains("..")
        || lower.contains('\\')
        || lower.contains("%2e")
        || lower.contains("%5c")
        || lower.contains('\0')
    {
        return None;
    }
    let cleaned = raw_pathname.trim().trim_start_matches('/');
    if cleaned.is_empty() || cleaned.ends_with('/') {
        Some(format!("{cleaned}index.html"))
    } else {
        Some(cleaned.to_string())
    }
}

fn infer_mime_type(path: &str) -> &'static str {
    let lower = path.to_ascii_lowercase();
    if lower.ends_with(".html") || lower.ends_with(".htm") {
        "text/html; charset=utf-8"
    } else if lower.ends_with(".js") || lower.ends_with(".mjs") {
        "application/javascript; charset=utf-8"
    } else if lower.ends_with(".css") {
        "text/css; charset=utf-8"
    } else if lower.ends_with(".json") {
        "application/json; charset=utf-8"
    } else if lower.ends_with(".svg") {
        "image/svg+xml"
    } else if lower.ends_with(".png") {
        "image/png"
    } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
        "image/jpeg"
    } else if lower.ends_with(".webp") {
        "image/webp"
    } else if lower.ends_with(".gif") {
        "image/gif"
    } else if lower.ends_with(".ico") {
        "image/x-icon"
    } else if lower.ends_with(".woff2") {
        "font/woff2"
    } else if lower.ends_with(".woff") {
        "font/woff"
    } else if lower.ends_with(".ttf") {
        "font/ttf"
    } else if lower.ends_with(".wasm") {
        "application/wasm"
    } else if lower.ends_with(".ics") {
        "text/calendar; charset=utf-8"
    } else if lower.ends_with(".txt") {
        "text/plain; charset=utf-8"
    } else {
        "application/octet-stream"
    }
}

fn is_text_like_mime(mime: &str) -> bool {
    let lower = mime.to_ascii_lowercase();
    lower.starts_with("text/")
        || lower.contains("javascript")
        || lower.contains("json")
        || lower.contains("xml")
        || lower.contains("svg")
}

fn read_rawfile_bytes(
    raw_api: &RawFileApi,
    mgr: *const NativeResourceManager,
    rel: &str,
) -> Option<Vec<u8>> {
    let full = format!("{RAWFILE_WEB_ROOT}/{rel}");
    let c_path = CString::new(full).ok()?;
    unsafe {
        let rf = (raw_api.open_raw_file)(mgr, c_path.as_ptr());
        if rf.is_null() {
            return None;
        }
        let size = (raw_api.get_raw_file_size)(rf);
        if size < 0 || size as usize > 32 * 1024 * 1024 {
            (raw_api.close_raw_file)(rf);
            return None;
        }
        let len = size as usize;
        let mut buf = vec![0u8; len];
        let mut offset = 0usize;
        while offset < len {
            let n = (raw_api.read_raw_file)(
                rf,
                buf.as_mut_ptr().add(offset) as *mut c_void,
                len - offset,
            );
            if n <= 0 {
                break;
            }
            offset += n as usize;
        }
        (raw_api.close_raw_file)(rf);
        buf.truncate(offset);
        Some(buf)
    }
}

fn load_static_asset_cached(apis: &NativeApiBundle, rel: &str) -> Option<Arc<[u8]>> {
    if let Ok(cache) = static_cache().read() {
        if let Some(hit) = cache.get(rel) {
            return Some(hit);
        }
    }
    let mgr_arc = res_mgr_slot().read().ok().and_then(|g| g.clone())?;
    let bytes = read_rawfile_bytes(&apis.raw, mgr_arc.0, rel)?;
    let shared: Arc<[u8]> = Arc::from(bytes);
    if let Ok(mut cache) = static_cache().write() {
        cache.insert(rel.to_string(), Arc::clone(&shared));
    }
    Some(shared)
}

fn serve_static_bytes(web: &OhWebApi, guard: &NativeRequestGuard, served_path: &str, body: &[u8]) {
    let mime = infer_mime_type(served_path);
    let cache_ctrl = if served_path == "index.html" {
        "no-cache"
    } else {
        "public, max-age=31536000, immutable"
    };
    let headers = [
        ("Content-Type", mime),
        ("X-Content-Type-Options", "nosniff"),
        ("Access-Control-Allow-Origin", HARMONY_ORIGIN),
        ("Cache-Control", cache_ctrl),
        ("X-MiniHbut-Scheme", "native-io"),
    ];
    guard.deliver_response(web, 200, "OK", mime, &headers, body);
}

fn spawn_bridge_dispatch(
    guard: Arc<NativeRequestGuard>,
    method: String,
    forward_path: String,
    mut headers: BTreeMap<String, String>,
    body_bytes: Option<Vec<u8>>,
) {
    let Some(apis) = load_native_apis() else {
        return;
    };
    if !headers.keys().any(|k| k.eq_ignore_ascii_case("origin")) {
        headers.insert("Origin".to_string(), HARMONY_ORIGIN.to_string());
    }
    if !headers
        .keys()
        .any(|k| k.eq_ignore_ascii_case("authorization"))
    {
        if let Some(token) = get_bridge_session_token() {
            if !token.is_empty() {
                headers.insert("Authorization".to_string(), format!("Bearer {token}"));
            }
        }
    }
    let body_base64 = body_bytes
        .filter(|b| !b.is_empty())
        .map(|b| encode_base64_standard(&b));
    let req = SchemeRequest {
        method,
        path: forward_path,
        headers,
        body_base64,
        body: None,
    };

    let Ok(rt) = runtime() else {
        let err_body = br#"{"success":false,"error":"OHOS runtime unavailable"}"#;
        let hdrs = [
            ("Content-Type", "application/json; charset=utf-8"),
            ("X-Content-Type-Options", "nosniff"),
            ("Access-Control-Allow-Origin", HARMONY_ORIGIN),
        ];
        guard.deliver_response(
            &apis.web,
            500,
            "Internal Server Error",
            "application/json",
            &hdrs,
            err_body,
        );
        return;
    };

    rt.spawn(async move {
        match dispatch_scheme_request_raw_async(req).await {
            Ok(resp) => {
                let status = i32::from(resp.status);
                let status_text = if (200..300).contains(&status) {
                    "OK"
                } else {
                    "Error"
                };
                let body = resp.decode_body().unwrap_or_default();
                let mut hdr_owned: Vec<(String, String)> = resp
                    .headers
                    .into_iter()
                    .filter(|(k, _)| !k.trim().is_empty())
                    .collect();
                hdr_owned.push(("X-Content-Type-Options".to_string(), "nosniff".to_string()));
                hdr_owned.push((
                    "Access-Control-Allow-Origin".to_string(),
                    HARMONY_ORIGIN.to_string(),
                ));
                hdr_owned.push(("X-MiniHbut-Scheme".to_string(), "native-io".to_string()));
                let hdr_refs: Vec<(&str, &str)> = hdr_owned
                    .iter()
                    .map(|(k, v)| (k.as_str(), v.as_str()))
                    .collect();
                let content_type = if resp.content_type.is_empty() {
                    "application/octet-stream"
                } else {
                    resp.content_type.as_str()
                };
                guard.deliver_response(
                    &apis.web,
                    status,
                    status_text,
                    content_type,
                    &hdr_refs,
                    &body,
                );
            }
            Err(err) => {
                let payload = serde_json::json!({
                    "success": false,
                    "error": err
                })
                .to_string();
                let hdrs = [
                    ("Content-Type", "application/json; charset=utf-8"),
                    ("X-Content-Type-Options", "nosniff"),
                    ("Access-Control-Allow-Origin", HARMONY_ORIGIN),
                ];
                guard.deliver_response(
                    &apis.web,
                    502,
                    "Bad Gateway",
                    "application/json",
                    &hdrs,
                    payload.as_bytes(),
                );
            }
        }
    });
}

unsafe extern "C" fn on_body_stream_init(stream: *const ArkWebHttpBodyStream, result: c_int) {
    let Some(apis) = load_native_apis() else {
        return;
    };
    let user_data = (apis.web.body_get_user_data)(stream);
    if user_data.is_null() {
        return;
    }
    let ctx_ptr = user_data as *mut BodyReadContext;
    if result != 0 {
        let ctx = Box::from_raw(ctx_ptr);
        (apis.web.req_destroy_http_body_stream)(ctx.stream as *mut ArkWebHttpBodyStream);
        spawn_bridge_dispatch(ctx.guard, ctx.method, ctx.forward_path, ctx.headers, None);
        return;
    }
    let ctx = &mut *ctx_ptr;
    (apis.web.body_read)(stream, ctx.chunk.as_mut_ptr(), ctx.chunk.len() as c_int);
}

unsafe extern "C" fn on_body_stream_read(
    stream: *const ArkWebHttpBodyStream,
    buffer: *mut u8,
    bytes_read: c_int,
) {
    let Some(apis) = load_native_apis() else {
        return;
    };
    let user_data = (apis.web.body_get_user_data)(stream);
    if user_data.is_null() {
        return;
    }
    let ctx_ptr = user_data as *mut BodyReadContext;
    let ctx = &mut *ctx_ptr;
    if bytes_read > 0 && !buffer.is_null() {
        let take =
            (bytes_read as usize).min(MAX_BRIDGE_BODY_BYTES.saturating_sub(ctx.accumulated.len()));
        if take > 0 {
            let slice = std::slice::from_raw_parts(buffer, take);
            ctx.accumulated.extend_from_slice(slice);
        }
    }
    let eof = bytes_read <= 0
        || ctx.accumulated.len() >= MAX_BRIDGE_BODY_BYTES
        || (apis.web.body_is_eof)(stream);
    if !eof {
        (apis.web.body_read)(stream, ctx.chunk.as_mut_ptr(), ctx.chunk.len() as c_int);
        return;
    }
    let finished = Box::from_raw(ctx_ptr);
    (apis.web.req_destroy_http_body_stream)(finished.stream as *mut ArkWebHttpBodyStream);
    let body = if finished.accumulated.is_empty() {
        None
    } else {
        Some(finished.accumulated)
    };
    spawn_bridge_dispatch(
        finished.guard,
        finished.method,
        finished.forward_path,
        finished.headers,
        body,
    );
}

unsafe fn take_arkweb_string(web: &OhWebApi, ptr: *mut c_char) -> String {
    if ptr.is_null() {
        return String::new();
    }
    let text = CStr::from_ptr(ptr).to_string_lossy().into_owned();
    (web.release_string)(ptr);
    text
}

unsafe extern "C" fn on_native_request_start(
    _scheme_handler: *const ArkWebSchemeHandler,
    resource_request: *mut ArkWebResourceRequest,
    resource_handler: *const ArkWebResourceHandler,
    intercept: *mut bool,
) {
    if resource_request.is_null() || resource_handler.is_null() || intercept.is_null() {
        return;
    }
    let Some(apis) = load_native_apis() else {
        *intercept = false;
        return;
    };

    let outcome = std::panic::catch_unwind(|| {
        let mut raw_url: *mut c_char = null_mut();
        (apis.web.req_get_url)(resource_request, &mut raw_url);
        let url = take_arkweb_string(&apis.web, raw_url);
        if !url.starts_with(&format!("{HARMONY_ORIGIN}/")) && url != HARMONY_ORIGIN {
            *intercept = false;
            return;
        }

        *intercept = true;
        let guard = NativeRequestGuard::new(resource_handler);
        let raw_guard_ptr = Arc::into_raw(Arc::clone(&guard)) as *mut c_void;
        let _ = (apis.web.req_set_user_data)(resource_request, raw_guard_ptr);

        let path_and_query = split_url_path_and_query(&url);
        let pathname = extract_pathname(&path_and_query);

        // 1. 进程内桥接路由：直接在 Chromium IO 线程提取参数，零 ArkTS 往返进入 Rust Tokio
        if is_bridge_path(pathname) {
            let mut raw_method: *mut c_char = null_mut();
            (apis.web.req_get_method)(resource_request, &mut raw_method);
            let method_str = take_arkweb_string(&apis.web, raw_method);
            let method = if method_str.is_empty() {
                "GET".to_string()
            } else {
                method_str
            };

            let mut headers = BTreeMap::new();
            let mut header_list: *mut ArkWebRequestHeaderList = null_mut();
            (apis.web.req_get_headers)(resource_request, &mut header_list);
            if !header_list.is_null() {
                let count = (apis.web.header_list_get_size)(header_list);
                for idx in 0..count {
                    let mut k: *mut c_char = null_mut();
                    let mut v: *mut c_char = null_mut();
                    (apis.web.header_list_get_header)(header_list, idx, &mut k, &mut v);
                    let key = take_arkweb_string(&apis.web, k);
                    let val = take_arkweb_string(&apis.web, v);
                    if !key.is_empty() {
                        headers.insert(key, val);
                    }
                }
                (apis.web.header_list_destroy)(header_list);
            }

            let forward_path = normalize_bridge_forward_path(&path_and_query);
            let mut body_stream: *mut ArkWebHttpBodyStream = null_mut();
            (apis.web.req_get_http_body_stream)(resource_request, &mut body_stream);
            if !body_stream.is_null() {
                let ctx = Box::new(BodyReadContext {
                    guard,
                    method,
                    forward_path,
                    headers,
                    stream: body_stream as usize,
                    accumulated: Vec::new(),
                    chunk: vec![0u8; BODY_READ_CHUNK_SIZE],
                });
                let ctx_ptr = Box::into_raw(ctx) as *mut c_void;
                let _ = (apis.web.body_set_user_data)(body_stream, ctx_ptr);
                let _ = (apis.web.body_set_read_cb)(body_stream, on_body_stream_read);
                if (apis.web.body_init)(body_stream, on_body_stream_init) != 0 {
                    let fallback = Box::from_raw(ctx_ptr as *mut BodyReadContext);
                    (apis.web.req_destroy_http_body_stream)(body_stream);
                    spawn_bridge_dispatch(
                        fallback.guard,
                        fallback.method,
                        fallback.forward_path,
                        fallback.headers,
                        None,
                    );
                }
            } else {
                spawn_bridge_dispatch(guard, method, forward_path, headers, None);
            }
            return;
        }

        // 2. Vue 3 离线静态资源：严格路径穿越拦截 + IO 线程直出内存缓存 / librawfile 读取
        let Some(relative_path) = sanitize_rawfile_path(pathname) else {
            let hdrs = [
                ("Content-Type", "text/plain; charset=utf-8"),
                ("X-Content-Type-Options", "nosniff"),
                ("Access-Control-Allow-Origin", HARMONY_ORIGIN),
            ];
            guard.deliver_response(
                &apis.web,
                400,
                "Bad Request",
                "text/plain",
                &hdrs,
                b"Invalid offline resource path",
            );
            return;
        };

        if let Some(hit) = load_static_asset_cached(apis, &relative_path) {
            serve_static_bytes(&apis.web, &guard, &relative_path, &hit);
            return;
        }

        // SPA History Fallback：无扩展名路由回退离线 index.html，带扩展名缺失返回 404
        let last_dot = relative_path.rfind('.');
        let last_slash = relative_path.rfind('/');
        let has_extension = match (last_dot, last_slash) {
            (Some(d), Some(s)) => d > s,
            (Some(_), None) => true,
            _ => false,
        };
        if has_extension {
            let msg = format!("Offline asset not found: {relative_path}");
            let hdrs = [
                ("Content-Type", "text/plain; charset=utf-8"),
                ("X-Content-Type-Options", "nosniff"),
                ("Access-Control-Allow-Origin", HARMONY_ORIGIN),
            ];
            guard.deliver_response(
                &apis.web,
                404,
                "Not Found",
                "text/plain",
                &hdrs,
                msg.as_bytes(),
            );
            return;
        }

        if let Some(index_bytes) = load_static_asset_cached(apis, "index.html") {
            serve_static_bytes(&apis.web, &guard, "index.html", &index_bytes);
        } else {
            let hdrs = [
                ("Content-Type", "text/plain; charset=utf-8"),
                ("X-Content-Type-Options", "nosniff"),
                ("Access-Control-Allow-Origin", HARMONY_ORIGIN),
            ];
            guard.deliver_response(
                &apis.web,
                503,
                "Service Unavailable",
                "text/plain",
                &hdrs,
                b"Offline web bundle missing.",
            );
        }
    });

    if outcome.is_err() {
        *intercept = false;
    }
}

unsafe extern "C" fn on_native_request_stop(
    _scheme_handler: *const ArkWebSchemeHandler,
    resource_request: *const ArkWebResourceRequest,
) {
    if resource_request.is_null() {
        return;
    }
    let Some(apis) = load_native_apis() else {
        return;
    };
    let _ = std::panic::catch_unwind(|| {
        let user_data = (apis.web.req_get_user_data)(resource_request);
        if !user_data.is_null() {
            let guard = Arc::from_raw(user_data as *const NativeRequestGuard);
            guard.stop_and_destroy(&apis.web);
        }
        let _ = (apis.web.req_destroy)(resource_request);
    });
}

fn is_hot_prewarm_asset(name: &str) -> bool {
    if !name.ends_with(".js") && !name.ends_with(".css") {
        return false;
    }
    PREWARM_HOT_PREFIXES
        .iter()
        .any(|prefix| name.starts_with(prefix))
}

fn trigger_background_prewarm() {
    if PREWARM_TRIGGERED.swap(true, Ordering::AcqRel) {
        return;
    }
    let Some(apis) = load_native_apis() else {
        return;
    };
    let _ = std::thread::Builder::new()
        .name("mini-hbut-ohos-prewarm".to_string())
        .spawn(move || {
            // 避开冷启动首屏 350ms 渲染高峰，在后台低负载预热高频切页 JS/CSS chunk
            std::thread::sleep(std::time::Duration::from_millis(350));
            let Some(mgr_arc) = res_mgr_slot().read().ok().and_then(|g| g.clone()) else {
                return;
            };
            let mut warmed = 0usize;
            for fixed in ["favicon.svg", "splash/app_icon_sm.webp"] {
                if let Some(buf) = load_static_asset_cached(apis, fixed) {
                    warmed = warmed.saturating_add(buf.len());
                }
            }
            let Ok(c_dir) = CString::new(format!("{RAWFILE_WEB_ROOT}/assets")) else {
                return;
            };
            unsafe {
                let raw_dir = (apis.raw.open_raw_dir)(mgr_arc.0, c_dir.as_ptr());
                if raw_dir.is_null() {
                    return;
                }
                let count = (apis.raw.get_raw_file_count)(raw_dir);
                for idx in 0..count {
                    if warmed >= PREWARM_BUDGET_BYTES {
                        break;
                    }
                    let name_ptr = (apis.raw.get_raw_file_name)(raw_dir, idx);
                    if name_ptr.is_null() {
                        continue;
                    }
                    let name = CStr::from_ptr(name_ptr).to_string_lossy();
                    if !is_hot_prewarm_asset(&name) {
                        continue;
                    }
                    let rel = format!("assets/{name}");
                    if let Some(buf) = load_static_asset_cached(apis, &rel) {
                        warmed = warmed.saturating_add(buf.len());
                    }
                }
                (apis.raw.close_raw_dir)(raw_dir);
            }
        });
}

/// 在指定 `webTag` 上挂载 Rust 原生 IO 线程 `ArkWeb_SchemeHandler`（支持幂等重复挂载与自动降级）。
///
/// 返回 `Ok(true)` 表示已成功接入原生热路径；`Ok(false)` 表示当前设备不支持全部所需 NDK 符号，
/// 宿主应平滑回退至 ArkTS `SchemeRouter`。
pub(crate) unsafe fn attach_native_scheme_handler(
    env: *mut c_void,
    web_tag: &str,
    js_resource_manager: *mut c_void,
) -> Result<bool, String> {
    let trimmed_tag = web_tag.trim();
    if trimmed_tag.is_empty() || js_resource_manager.is_null() {
        return Ok(false);
    }
    let Some(apis) = load_native_apis() else {
        return Ok(false);
    };

    // 1. 仅在尚未初始化时绑定进程级只读 NativeResourceManager（避免重复泄露旧句柄）
    {
        let mut slot = res_mgr_slot()
            .write()
            .unwrap_or_else(|poisoned| poisoned.into_inner());
        if slot.is_none() {
            let mgr = (apis.raw.init_native_res_mgr)(env, js_resource_manager);
            if mgr.is_null() {
                return Ok(false);
            }
            *slot = Some(Arc::new(SendResMgr(mgr)));
        }
    }

    // 2. 为该 webTag 创建或复用原生 SchemeHandler 并挂载至 `minihbut-app`
    let c_scheme =
        CString::new(HARMONY_SCHEME).map_err(|e| format!("构造 scheme CString 失败: {e}"))?;
    let c_tag = CString::new(trimmed_tag).map_err(|e| format!("构造 webTag CString 失败: {e}"))?;

    let handlers_lock = INSTALLED_HANDLERS.get_or_init(|| Mutex::new(HashMap::new()));
    let mut handlers = handlers_lock
        .lock()
        .unwrap_or_else(|poisoned| poisoned.into_inner());

    let handler_ptr = if let Some(&existing) = handlers.get(trimmed_tag) {
        existing as *mut ArkWebSchemeHandler
    } else {
        let mut created: *mut ArkWebSchemeHandler = null_mut();
        (apis.web.create_scheme_handler)(&mut created);
        if created.is_null() {
            return Ok(false);
        }
        let rc_start = (apis.web.set_on_request_start)(created, on_native_request_start);
        let rc_stop = (apis.web.set_on_request_stop)(created, on_native_request_stop);
        if rc_start != 0 || rc_stop != 0 {
            return Ok(false);
        }
        handlers.insert(trimmed_tag.to_string(), created as usize);
        created
    };

    let ok = (apis.web.set_scheme_handler)(c_scheme.as_ptr(), c_tag.as_ptr(), handler_ptr);
    if ok {
        trigger_background_prewarm();
    }
    Ok(ok)
}
