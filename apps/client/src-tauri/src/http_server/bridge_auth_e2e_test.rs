// #1163 T02-D：Bridge 鉴权的**整链**验收（真实 HTTP + 真实中间件 + 真实状态码）。
//
// 与 `auth::t02_bridge_auth_matrix` 的分工：
// - 那边测「判定函数」（纯逻辑、输入输出）；
// - 这里在 loopback 上起真实的 axum 服务（`127.0.0.1:0`），用 reqwest 发真实请求，
//   断言状态码与响应体。覆盖「策略映射 + 中间件 + 敏感路由」，并可证明
//   「CORS 放行不等于鉴权通过」「401 不回显凭据」。
//
// 不用 `tower::ServiceExt`（避免为测试新增依赖）：真实 socket 更接近线上。
// stub handler 只复刻真实路由的**路径**（策略由路径决定），不触碰业务状态。
#[cfg(all(test, feature = "bridge"))]
mod t02_bridge_e2e {
    use axum::middleware;
    use axum::routing::{any, get, post};
    use axum::Router;
    use reqwest::header::{HeaderName, HeaderValue};
    use std::sync::Arc;

    use crate::http_server::auth::{bridge_access_middleware, bridge_cors_layer, BridgeAuthState};

    const TOKEN: &str = "e2e-bridge-token-abc";

    const SENSITIVE: &[(&str, &str)] = &[
        ("POST", "/sync_grades"),
        ("POST", "/sync_schedule"),
        ("POST", "/login"),
        ("GET", "/export_cookies"),
        ("POST", "/import_cookies"),
        ("POST", "/module_bundle/prepare"),
        ("POST", "/course_selection/select"),
    ];

    fn stub_router(debug_build: bool) -> Router {
        Router::new()
            .route("/health", get(|| async { "ok" }))
            .route("/sync_grades", post(|| async { "grades" }))
            .route("/sync_schedule", post(|| async { "schedule" }))
            .route("/login", post(|| async { "login" }))
            .route("/export_cookies", get(|| async { "cookies" }))
            .route("/import_cookies", post(|| async { "import" }))
            .route("/module_bundle/prepare", post(|| async { "prepare" }))
            .route("/course_selection/select", post(|| async { "select" }))
            // 与真实路由同形：`/exports/:filename` + `/school-website/*path`
            .route("/exports/:filename", get(|| async { "ics" }))
            .route(
                "/module_bundle/content/main/demo/1/index.html",
                get(|| async { "html" }),
            )
            .route("/school-website/*path", get(|| async { "news" }))
            .route("/reserve-embed/x", any(|| async { "reserve" }))
            .route("/proxy/video", get(|| async { "video" }))
            .route("/cache/get", get(|| async { "cache" }))
            .route("/debug/state", get(|| async { "debug" }))
            .route(
                "/business-denied",
                get(|| async { axum::http::StatusCode::UNAUTHORIZED }),
            )
            .layer(middleware::from_fn_with_state(
                BridgeAuthState::new(Arc::from(TOKEN), debug_build),
                bridge_access_middleware,
            ))
            .layer(bridge_cors_layer())
    }

    /// 在随机 loopback 端口起服务，返回 base url；测试结束由进程回收。
    async fn spawn_bridge(debug_build: bool) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        let app = stub_router(debug_build);
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{addr}")
    }

    /// 本地请求必须绕过系统代理（本机有 TUN/Karing 与 S302 中间人）。
    fn http() -> reqwest::Client {
        reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .expect("client")
    }

    async fn status(
        base: &str,
        method: &str,
        path: &str,
        headers: &[(&str, &str)],
    ) -> (u16, String) {
        let mut request = http().request(method.parse().expect("method"), format!("{base}{path}"));
        for (name, value) in headers {
            request = request.header(
                name.parse::<HeaderName>().expect("header name"),
                HeaderValue::from_str(value).expect("header value"),
            );
        }
        let response = request.send().await.expect("request");
        let code = response.status().as_u16();
        let body = response.text().await.unwrap_or_default();
        (code, body)
    }

    #[tokio::test]
    async fn health_is_public_without_any_context() {
        let base = spawn_bridge(true).await;
        let (code, _) = status(&base, "GET", "/health", &[]).await;
        assert_eq!(code, 200);
    }

    #[tokio::test]
    async fn only_pre_dispatch_session_rejections_are_marked_for_recovery() {
        let base = spawn_bridge(false).await;
        let marker = "x-hbut-bridge-session";
        let rejected = http()
            .post(format!("{base}/sync_grades"))
            .header("origin", "tauri://localhost")
            .send()
            .await
            .unwrap();
        assert_eq!(rejected.status(), 401);
        assert_eq!(rejected.headers().get(marker).unwrap(), "rejected");
        assert!(rejected
            .headers()
            .get("access-control-expose-headers")
            .unwrap()
            .to_str()
            .unwrap()
            .contains(marker));
        let downstream = http()
            .get(format!("{base}/business-denied"))
            .header("origin", "tauri://localhost")
            .bearer_auth(TOKEN)
            .send()
            .await
            .unwrap();
        assert_eq!(downstream.status(), 401);
        assert!(downstream.headers().get(marker).is_none());
    }

    #[tokio::test]
    async fn sensitive_routes_reject_trusted_origin_without_token() {
        let base = spawn_bridge(true).await;
        for (method, path) in SENSITIVE {
            let (code, _) = status(&base, method, path, &[("origin", "tauri://localhost")]).await;
            assert_eq!(code, 401, "{method} {path} 仅凭可信 Origin 必须 401");
        }
    }

    #[tokio::test]
    async fn sensitive_routes_reject_any_loopback_port_without_token() {
        let base = spawn_bridge(true).await;
        for port in [4399_u16, 5173, 12345] {
            let origin = format!("http://127.0.0.1:{port}");
            for (method, path) in SENSITIVE {
                let (code, _) = status(&base, method, path, &[("origin", &origin)]).await;
                assert_eq!(code, 401, "{method} {path} 在 {origin} 下必须 401");
            }
        }
    }

    #[tokio::test]
    async fn sensitive_routes_reject_spoofed_referer_without_token() {
        let base = spawn_bridge(true).await;
        for (method, path) in SENSITIVE {
            let (code, _) = status(
                &base,
                method,
                path,
                &[("referer", "http://127.0.0.1:4399/index.html")],
            )
            .await;
            assert_eq!(code, 401, "{method} {path} 伪造 Referer 必须 401");
        }
    }

    #[tokio::test]
    async fn sensitive_routes_accept_valid_bearer_token() {
        let base = spawn_bridge(true).await;
        let bearer = format!("Bearer {TOKEN}");
        for (method, path) in SENSITIVE {
            let (code, _) = status(&base, method, path, &[("authorization", &bearer)]).await;
            assert_eq!(code, 200, "{method} {path} 带令牌必须放行");
        }
    }

    #[tokio::test]
    async fn x_local_token_header_also_works() {
        let base = spawn_bridge(true).await;
        let (code, _) = status(&base, "GET", "/export_cookies", &[("x-local-token", TOKEN)]).await;
        assert_eq!(code, 200);
    }

    #[tokio::test]
    async fn wrong_token_is_rejected() {
        let base = spawn_bridge(true).await;
        let (code, _) = status(
            &base,
            "POST",
            "/sync_grades",
            &[("authorization", "Bearer not-the-token")],
        )
        .await;
        assert_eq!(code, 401);
    }

    #[tokio::test]
    async fn public_embed_routes_are_open_for_reads_only() {
        let base = spawn_bridge(true).await;
        for path in [
            "/exports/demo.ics",
            "/module_bundle/content/main/demo/1/index.html",
            "/school-website/news/1",
        ] {
            let (code, _) = status(&base, "GET", path, &[]).await;
            assert_eq!(code, 200, "GET {path} 应免令牌");
        }
        let (code, _) = status(
            &base,
            "POST",
            "/module_bundle/content/main/demo/1/index.html",
            &[],
        )
        .await;
        assert_eq!(code, 401, "公开只读路由不接受写方法");
    }

    #[tokio::test]
    async fn reserve_embed_write_keeps_trusted_context_rule() {
        let base = spawn_bridge(true).await;
        let (ok, _) = status(
            &base,
            "POST",
            "/reserve-embed/x",
            &[("origin", "http://127.0.0.1:4399")],
        )
        .await;
        assert_eq!(ok, 200, "官方代理页（同源）写方法应放行");

        let (hostile, _) = status(
            &base,
            "POST",
            "/reserve-embed/x",
            &[("origin", "https://attacker.example")],
        )
        .await;
        assert_eq!(hostile, 403);

        let (anon, _) = status(&base, "POST", "/reserve-embed/x", &[]).await;
        assert_eq!(anon, 401, "无来源的写请求必须拒绝");
    }

    #[tokio::test]
    async fn media_and_cache_transports_are_read_only() {
        let base = spawn_bridge(true).await;
        for path in ["/proxy/video", "/cache/get"] {
            let (read, _) = status(&base, "GET", path, &[]).await;
            assert_eq!(read, 200, "GET {path} 传输层放行（handler 再校验凭据）");
            let (write, _) = status(&base, "POST", path, &[("origin", "tauri://localhost")]).await;
            assert_eq!(write, 401, "POST {path} 必须拒绝");
        }
    }

    #[tokio::test]
    async fn null_and_public_origins_are_forbidden() {
        let base = spawn_bridge(true).await;
        for origin in ["null", "https://evil.example", "http://192.168.1.10:8080"] {
            let (code, _) = status(&base, "POST", "/sync_grades", &[("origin", origin)]).await;
            assert_eq!(code, 403, "origin {origin} 必须 403");
        }
    }

    #[tokio::test]
    async fn unauthorized_response_never_leaks_token() {
        let base = spawn_bridge(true).await;
        let (code, body) = status(
            &base,
            "POST",
            "/sync_grades",
            &[("origin", "tauri://localhost")],
        )
        .await;
        assert_eq!(code, 401);
        assert!(!body.contains(TOKEN), "401 响应体不得包含令牌原文：{body}");
        assert!(
            !body.contains("Bearer"),
            "401 响应体不得回显 Authorization 形状：{body}"
        );
    }

    #[tokio::test]
    async fn cors_allowance_is_not_authorization() {
        // 预检都带合法 Origin（CORS 允许），但鉴权仍必须独立成立。
        let base = spawn_bridge(true).await;
        let (code, _) = status(
            &base,
            "POST",
            "/sync_grades",
            &[
                ("origin", "tauri://localhost"),
                ("access-control-request-method", "POST"),
            ],
        )
        .await;
        assert_eq!(code, 401);
    }

    #[tokio::test]
    async fn path_normalization_tricks_do_not_reach_protected_data() {
        let base = spawn_bridge(true).await;
        // 公开前缀 + 穿越 / 编码 / 大小写 / 尾斜杠：一律不得返回 200
        for path in [
            "/exports/../sync_grades",
            "/exports/..%2Fsync_grades",
            "/exports/%2e%2e/sync_grades",
            "/school-website/../../sync_grades",
            "/%73ync_grades",
            "/SYNC_GRADES",
            "/sync_grades/",
            "/sync_grades.json",
        ] {
            let (code, body) = status(&base, "GET", path, &[("origin", "tauri://localhost")]).await;
            assert_ne!(code, 200, "路径 {path} 不得绕过受保护判定（body={body}）");
            // 双保险：受保护 stub 的响应体绝不允许出现
            for protected_body in ["grades", "schedule", "login", "cookies"] {
                assert_ne!(body, protected_body, "路径 {path} 命中了受保护 handler");
            }
        }
    }

    #[tokio::test]
    async fn token_in_url_query_is_not_accepted() {
        // 契约 R5：主令牌不得进 URL，服务端也不得把 query 里的令牌当凭据。
        let base = spawn_bridge(true).await;
        let path = format!("/sync_grades?token={TOKEN}&access_token={TOKEN}");
        let (code, _) = status(&base, "POST", &path, &[("origin", "tauri://localhost")]).await;
        assert_eq!(code, 401, "query 中的令牌不得构成授权");
    }

    #[tokio::test]
    async fn debug_routes_are_hidden_in_release_build() {
        let bearer = format!("Bearer {TOKEN}");
        let release_base = spawn_bridge(false).await;
        let (release_code, _) = status(
            &release_base,
            "GET",
            "/debug/state",
            &[("authorization", &bearer)],
        )
        .await;
        assert_eq!(release_code, 404);

        let debug_base = spawn_bridge(true).await;
        let (debug_code, _) = status(
            &debug_base,
            "GET",
            "/debug/state",
            &[("authorization", &bearer)],
        )
        .await;
        assert_eq!(debug_code, 200, "Debug 构建 + 令牌应可访问");
    }
}

// #1483 Phase B：完全脱离 `tauri::AppHandle` 驱动真实业务 Router 与独立模块内容 Router。
//
// 通过 `HttpState::new(...)` + `CorePorts::for_testing(...)` 直接装配真实 `build_service_router`
// 与 `build_module_content_service_router`，在随机 loopback 端口验证：
// - 核心业务路由（/health、/sync_grades、/schedule/custom/list、/reserve-embed、/local/*）；
// - 独立 `:4398` 模块内容服务脱离 `AppHandle` 读取文件与动态安全 `MODULE_CONTENT_CSP` 拼接；
// - 额外安全宿主 Origin（如纯血鸿蒙 `minihbut-app://localhost`）在 CORS 与鉴权中间件中的联动；
// - 无头/非 Tauri 宿主 `module_window_host = None` 与 `debug_host = None` 下的安全降级语义。
#[cfg(all(test, feature = "bridge"))]
mod headless_real_router_e2e {
    use std::sync::Arc;
    use tokio::sync::RwLock;

    use crate::domain::auth::UserInfo;
    use crate::http_client::HbutClient;
    use crate::http_server::auth::{
        normalize_extra_trusted_origin, sanitize_extra_trusted_origins,
    };
    use crate::http_server::routes::system::{build_module_content_csp, MODULE_CONTENT_CSP};
    use crate::http_server::state::HttpState;
    use crate::http_server::{build_module_content_service_router, build_service_router};
    use crate::ports::CorePorts;

    const BRIDGE_TOKEN: &str = "headless-bridge-token-1483";
    const LOCAL_AGENT_TOKEN: &str = "headless-local-agent-hex-1483";

    fn build_headless_state(
        root: &std::path::Path,
        local_agent_token: Option<&str>,
        extra_trusted_origins: Vec<String>,
        user_info: Option<UserInfo>,
    ) -> HttpState {
        let mut client = HbutClient::new_unhydrated().expect("unhydrated client");
        client.user_info = user_info;
        let ports = Arc::new(CorePorts::for_testing(root));
        HttpState::new(
            Arc::new(RwLock::new(client)),
            None,
            Arc::from(BRIDGE_TOKEN),
            local_agent_token.map(Arc::from),
            ports,
            extra_trusted_origins,
        )
    }

    async fn spawn_router(app: axum::Router) -> String {
        let listener = tokio::net::TcpListener::bind("127.0.0.1:0")
            .await
            .expect("bind loopback");
        let addr = listener.local_addr().expect("local addr");
        tokio::spawn(async move {
            let _ = axum::serve(listener, app).await;
        });
        format!("http://{addr}")
    }

    fn http() -> reqwest::Client {
        reqwest::Client::builder()
            .no_proxy()
            .timeout(std::time::Duration::from_secs(10))
            .build()
            .expect("reqwest client")
    }

    #[tokio::test]
    async fn real_business_router_serves_health_and_enforces_token_without_app_handle() {
        let temp = tempfile::tempdir().expect("tempdir");
        let state = build_headless_state(temp.path(), Some(LOCAL_AGENT_TOKEN), Vec::new(), None);
        let base = spawn_router(build_service_router(state, true)).await;

        // 1. /health 真实 handler 无需 AppHandle 与令牌即返回 200 JSON
        let health = http()
            .get(format!("{base}/health"))
            .send()
            .await
            .expect("health");
        assert_eq!(health.status(), 200);
        let health_json: serde_json::Value = health.json().await.expect("health json");
        assert_eq!(health_json["success"], serde_json::Value::Bool(true));

        // 2. 受保护业务路由（/sync_grades、/schedule/custom/list）无令牌返回 401 且带恢复标记
        for path in ["/sync_grades", "/schedule/custom/list"] {
            let resp = http()
                .post(format!("{base}{path}"))
                .header("origin", "tauri://localhost")
                .header("content-type", "application/json")
                .body("{}")
                .send()
                .await
                .expect("unauth request");
            assert_eq!(resp.status(), 401, "{path} 缺令牌必须 401");
            assert_eq!(
                resp.headers()
                    .get("x-hbut-bridge-session")
                    .and_then(|v| v.to_str().ok()),
                Some("rejected")
            );
        }

        // 3. 带有效 Bearer 调用真实业务路由 /schedule/custom/list 应穿透中间件抵达领域 handler
        let schedule_resp = http()
            .post(format!("{base}/schedule/custom/list"))
            .header("origin", "tauri://localhost")
            .bearer_auth(BRIDGE_TOKEN)
            .json(&serde_json::json!({ "student_id": "", "semester": "" }))
            .send()
            .await
            .expect("schedule handler");
        assert_eq!(
            schedule_resp.status(),
            400,
            "带令牌应穿过中间件抵达 schedule handler 参数校验"
        );
        let schedule_body = schedule_resp.text().await.unwrap_or_default();
        assert!(
            schedule_body.contains("student_id 不能为空"),
            "应返回真实业务 handler 校验信息，实际: {schedule_body}"
        );

        // 4. 恶意公网 Origin 即使带有效 Bearer 也必须被 403 拦截
        let hostile = http()
            .post(format!("{base}/sync_grades"))
            .header("origin", "https://attacker.example")
            .bearer_auth(BRIDGE_TOKEN)
            .json(&serde_json::json!({}))
            .send()
            .await
            .expect("hostile");
        assert_eq!(hostile.status(), 403);

        // 5. /reserve-embed 写请求：无来源 401、公网 Origin 403
        let reserve_anon = http()
            .post(format!(
                "{base}/reserve-embed/front/apps/seatengine/live/select"
            ))
            .send()
            .await
            .expect("reserve anon");
        assert_eq!(reserve_anon.status(), 401);

        let reserve_hostile = http()
            .post(format!(
                "{base}/reserve-embed/front/apps/seatengine/live/select"
            ))
            .header("origin", "https://attacker.example")
            .send()
            .await
            .expect("reserve hostile");
        assert_eq!(reserve_hostile.status(), 403);

        // 6. 业务主端口不暴露 /module_bundle/content/*（#1165 T04 隔离契约）
        let content_on_main = http()
            .get(format!(
                "{base}/module_bundle/content/main/demo-ohos/1.0.0/index.html"
            ))
            .send()
            .await
            .expect("content on main");
        assert_eq!(content_on_main.status(), 404);
    }

    #[tokio::test]
    async fn local_data_routes_enforce_fail_closed_and_serve_profile_without_app_handle() {
        let temp = tempfile::tempdir().expect("tempdir");

        // A. local_agent_token = None（fail-closed）：三端点一律 401 LOCAL_TOKEN_INVALID
        let closed_state = build_headless_state(temp.path(), None, Vec::new(), None);
        let closed_base = spawn_router(build_service_router(closed_state, false)).await;
        for path in ["/local/profile", "/local/grades", "/local/timetable"] {
            let resp = http()
                .get(format!("{closed_base}{path}"))
                .header("authorization", format!("LocalToken {LOCAL_AGENT_TOKEN}"))
                .send()
                .await
                .expect("closed local route");
            assert_eq!(resp.status(), 401, "{path} 在 fail-closed 时必须 401");
            let json: serde_json::Value = resp.json().await.expect("closed json");
            assert_eq!(json["error"], "LOCAL_TOKEN_INVALID");
        }

        // B. 有令牌但未登录 → NOT_LOGGED_IN；携带内存档案 → 200 精准返回档案；POST 拒绝
        let logged_in_user = UserInfo {
            student_id: "2024001483".to_string(),
            student_name: "无头测试同学".to_string(),
            college: Some("计算机学院".to_string()),
            major: Some("软件工程".to_string()),
            class_name: Some("软工2401".to_string()),
            grade: Some("2024".to_string()),
            ..UserInfo::default()
        };
        let open_state = build_headless_state(
            temp.path(),
            Some(LOCAL_AGENT_TOKEN),
            Vec::new(),
            Some(logged_in_user),
        );
        let open_base = spawn_router(build_service_router(open_state, false)).await;

        let wrong_token = http()
            .get(format!("{open_base}/local/profile"))
            .header("authorization", "LocalToken wrong-secret")
            .send()
            .await
            .expect("wrong local token");
        assert_eq!(wrong_token.status(), 401);
        let wrong_json: serde_json::Value = wrong_token.json().await.expect("wrong json");
        assert_eq!(wrong_json["error"], "LOCAL_TOKEN_INVALID");

        let ok_profile = http()
            .get(format!("{open_base}/local/profile"))
            .header("authorization", format!("LocalToken {LOCAL_AGENT_TOKEN}"))
            .send()
            .await
            .expect("ok profile");
        assert_eq!(ok_profile.status(), 200);
        let profile_json: serde_json::Value = ok_profile.json().await.expect("profile json");
        assert_eq!(profile_json["success"], serde_json::Value::Bool(true));
        assert_eq!(profile_json["data"]["student_id"], "2024001483");
        assert_eq!(profile_json["data"]["name"], "无头测试同学");

        let post_rejected = http()
            .post(format!("{open_base}/local/profile"))
            .header("authorization", format!("LocalToken {LOCAL_AGENT_TOKEN}"))
            .send()
            .await
            .expect("post local rejected");
        assert_eq!(post_rejected.status(), 401);
    }

    #[tokio::test]
    async fn module_content_router_serves_files_and_dynamic_csp_without_app_handle() {
        let temp = tempfile::tempdir().expect("tempdir");
        let bundle_dir = temp
            .path()
            .join("cache")
            .join("more_modules")
            .join("main")
            .join("demo-ohos")
            .join("1.0.0");
        std::fs::create_dir_all(&bundle_dir).expect("mkdir bundle");
        std::fs::write(
            bundle_dir.join("index.html"),
            "<html><body>ohos</body></html>",
        )
        .expect("write html");
        std::fs::write(bundle_dir.join("bundle.zip"), b"not-public").expect("write zip");

        // 1. 默认 extra_trusted_origins 为空 → 返回精确 MODULE_CONTENT_CSP
        let default_state = build_headless_state(temp.path(), None, Vec::new(), None);
        let default_base = spawn_router(build_module_content_service_router(default_state)).await;

        let health = http()
            .get(format!("{default_base}/module_bundle/health"))
            .send()
            .await
            .expect("module health");
        assert_eq!(health.status(), 200);

        let index_resp = http()
            .get(format!(
                "{default_base}/module_bundle/content/main/demo-ohos/1.0.0"
            ))
            .send()
            .await
            .expect("index html");
        assert_eq!(index_resp.status(), 200);
        assert_eq!(
            index_resp
                .headers()
                .get("content-type")
                .and_then(|v| v.to_str().ok()),
            Some("text/html; charset=utf-8")
        );
        assert_eq!(
            index_resp
                .headers()
                .get("cache-control")
                .and_then(|v| v.to_str().ok()),
            Some("no-store")
        );
        assert_eq!(
            index_resp
                .headers()
                .get("content-security-policy")
                .and_then(|v| v.to_str().ok()),
            Some(MODULE_CONTENT_CSP)
        );
        assert_eq!(
            index_resp.text().await.unwrap_or_default(),
            "<html><body>ohos</body></html>"
        );

        // 非公开文件（bundle.zip）即使脱离 AppHandle 也必须继续返回 404
        let secret_zip = http()
            .get(format!(
                "{default_base}/module_bundle/content/main/demo-ohos/1.0.0/bundle.zip"
            ))
            .send()
            .await
            .expect("secret zip");
        assert_eq!(secret_zip.status(), 404);

        // 2. 注入合法额外宿主 Origin（含混入的恶意/非法项）→ 仅拼接安全项，恶意项被净化剔除
        let custom_state = build_headless_state(
            temp.path(),
            None,
            vec![
                "minihbut-app://localhost".to_string(),
                "https://ohos-host.local".to_string(),
                "http://127.0.0.1:4398".to_string(),
                "javascript://alert".to_string(),
                "http://evil.example".to_string(),
                "minihbut-app://localhost; script-src *".to_string(),
            ],
            None,
        );
        let custom_base = spawn_router(build_module_content_service_router(custom_state)).await;
        let custom_resp = http()
            .get(format!(
                "{custom_base}/module_bundle/content/main/demo-ohos/1.0.0/index.html"
            ))
            .send()
            .await
            .expect("custom csp");
        assert_eq!(custom_resp.status(), 200);
        let csp = custom_resp
            .headers()
            .get("content-security-policy")
            .and_then(|v| v.to_str().ok())
            .unwrap_or_default()
            .to_string();
        assert!(csp.starts_with(MODULE_CONTENT_CSP), "应保留默认 CSP 前缀");
        assert!(
            csp.contains("minihbut-app:"),
            "非 HTTP 自定义协议应附带 scheme-source"
        );
        assert!(csp.contains("minihbut-app://localhost"));
        assert!(csp.contains("https://ohos-host.local"));
        for forbidden in ["4398", "javascript:", "evil.example", "script-src *"] {
            assert!(
                !csp.contains(forbidden),
                "危险来源 {forbidden} 绝不得出现在 CSP 中：{csp}"
            );
        }
    }

    #[tokio::test]
    async fn extra_trusted_origins_integrate_with_cors_and_keep_token_requirement() {
        let temp = tempfile::tempdir().expect("tempdir");
        let state = build_headless_state(
            temp.path(),
            None,
            vec![
                "minihbut-app://localhost".to_string(),
                "http://127.0.0.1:4398".to_string(),
                "http://evil.example".to_string(),
                "null".to_string(),
            ],
            None,
        );
        let base = spawn_router(build_service_router(state, true)).await;

        // 1. CORS 预检对合法扩展 Origin 回显 Allow-Origin
        let preflight = http()
            .request(
                reqwest::Method::OPTIONS,
                format!("{base}/schedule/custom/list"),
            )
            .header("origin", "minihbut-app://localhost")
            .header("access-control-request-method", "POST")
            .header(
                "access-control-request-headers",
                "content-type,authorization",
            )
            .send()
            .await
            .expect("preflight");
        assert!(preflight.status().is_success());
        assert_eq!(
            preflight
                .headers()
                .get("access-control-allow-origin")
                .and_then(|v| v.to_str().ok()),
            Some("minihbut-app://localhost")
        );

        // 2. 扩展 Origin 不带 Bearer 仍严格返回 401（绝不因 Origin 白名单绕过令牌）
        let no_token = http()
            .post(format!("{base}/schedule/custom/list"))
            .header("origin", "minihbut-app://localhost")
            .json(&serde_json::json!({ "student_id": "", "semester": "" }))
            .send()
            .await
            .expect("extra origin no token");
        assert_eq!(no_token.status(), 401);

        // 3. 扩展 Origin + 有效 Bearer 正常穿透到业务 handler
        let with_token = http()
            .post(format!("{base}/schedule/custom/list"))
            .header("origin", "minihbut-app://localhost")
            .bearer_auth(BRIDGE_TOKEN)
            .json(&serde_json::json!({ "student_id": "", "semester": "" }))
            .send()
            .await
            .expect("extra origin with token");
        assert_eq!(with_token.status(), 400);

        // 4. 尝试混入白名单的 4398 / http 公网 / null 仍必须被 CORS 与中间件全部拒绝
        for bad_origin in ["http://127.0.0.1:4398", "http://evil.example", "null"] {
            let bad_preflight = http()
                .request(
                    reqwest::Method::OPTIONS,
                    format!("{base}/schedule/custom/list"),
                )
                .header("origin", bad_origin)
                .header("access-control-request-method", "POST")
                .send()
                .await
                .expect("bad preflight");
            assert!(
                bad_preflight
                    .headers()
                    .get("access-control-allow-origin")
                    .is_none(),
                "{bad_origin} 不得获得 CORS allow-origin"
            );

            let bad_post = http()
                .post(format!("{base}/schedule/custom/list"))
                .header("origin", bad_origin)
                .bearer_auth(BRIDGE_TOKEN)
                .json(&serde_json::json!({ "student_id": "", "semester": "" }))
                .send()
                .await
                .expect("bad post");
            assert_eq!(bad_post.status(), 403, "{bad_origin} 必须返回 403");
        }
    }

    #[tokio::test]
    async fn headless_host_none_degrades_safely_for_module_window_and_debug_routes() {
        let temp = tempfile::tempdir().expect("tempdir");

        // Debug 路由模式下：module_window_host = None、debug_host = None
        let debug_state = build_headless_state(temp.path(), None, Vec::new(), None);
        let debug_base = spawn_router(build_service_router(debug_state, true)).await;

        let open_window = http()
            .post(format!("{debug_base}/module_bundle/open"))
            .bearer_auth(BRIDGE_TOKEN)
            .json(&serde_json::json!({
                "channel": "main",
                "module_id": "demo-ohos",
                "version": "1.0.0",
                "package_url": "https://hbut.6661111.xyz/modules/demo-ohos/1.0.0.zip",
                "package_sha256": "a".repeat(64),
                "min_compatible_version": "1.5.0",
                "entry_path": "index.html",
                "module_name": "鸿蒙测试模块"
            }))
            .send()
            .await
            .expect("open window");
        assert_eq!(open_window.status(), 400);
        let open_body = open_window.text().await.unwrap_or_default();
        assert!(
            open_body.contains("当前运行宿主不支持独立模块窗口"),
            "module_window_host=None 应清晰降级，实际: {open_body}"
        );

        #[cfg(debug_assertions)]
        {
            let debug_state_resp = http()
                .get(format!("{debug_base}/debug/state"))
                .bearer_auth(BRIDGE_TOKEN)
                .send()
                .await
                .expect("debug state");
            assert_eq!(debug_state_resp.status(), 403);
            let body = debug_state_resp.text().await.unwrap_or_default();
            assert!(
                body.contains("DebugBridgeHost=None"),
                "debug_host=None 时 /debug/state 应返回清晰 403，实际: {body}"
            );

            let debug_nav_resp = http()
                .post(format!("{debug_base}/debug/navigate"))
                .bearer_auth(BRIDGE_TOKEN)
                .json(&serde_json::json!({ "view": "grades" }))
                .send()
                .await
                .expect("debug navigate");
            assert_eq!(debug_nav_resp.status(), 403);
        }

        // Release 路由模式下（debug_build = false）：/debug/* 始终返回 404
        let release_state = build_headless_state(temp.path(), None, Vec::new(), None);
        let release_base = spawn_router(build_service_router(release_state, false)).await;
        let release_debug = http()
            .get(format!("{release_base}/debug/state"))
            .bearer_auth(BRIDGE_TOKEN)
            .send()
            .await
            .expect("release debug state");
        assert_eq!(release_debug.status(), 404);
    }

    #[test]
    fn normalize_extra_trusted_origin_and_csp_sanitize_edge_cases() {
        assert_eq!(
            normalize_extra_trusted_origin("  MiniHbut-App://LOCALHOST  ").as_deref(),
            Some("minihbut-app://localhost")
        );
        assert_eq!(
            normalize_extra_trusted_origin("harmony://app:8443").as_deref(),
            Some("harmony://app:8443")
        );
        assert_eq!(
            normalize_extra_trusted_origin("https://Host.Example:8443/").as_deref(),
            Some("https://host.example:8443")
        );

        for bad in [
            "",
            "null",
            "NULL",
            "http://example.com",
            "http://127.0.0.1:4398",
            "https://127.0.0.1:4398",
            "file:///etc/passwd",
            "data:text/html,1",
            "javascript://x",
            "ws://localhost:4399",
            "https://user:pass@example.com",
            "https://example.com/path",
            "https://example.com?a=1",
            "https://example.com#frag",
            "minihbut-app://localhost; script-src *",
            "minihbut-app://localhost\r\nX-Inject: 1",
            "https://*.example.com",
        ] {
            assert!(
                normalize_extra_trusted_origin(bad).is_none(),
                "非法来源 {bad:?} 必须被拒绝"
            );
        }

        let sanitized = sanitize_extra_trusted_origins(&[
            "minihbut-app://localhost".to_string(),
            "MINIHBUT-APP://LOCALHOST".to_string(),
            "http://evil.com".to_string(),
        ]);
        assert_eq!(sanitized, vec!["minihbut-app://localhost".to_string()]);

        assert_eq!(build_module_content_csp(&[]), MODULE_CONTENT_CSP);
        let csp = build_module_content_csp(&[
            "minihbut-app://localhost".to_string(),
            "minihbut-app://localhost".to_string(),
        ]);
        assert_eq!(
            csp,
            format!("{MODULE_CONTENT_CSP} minihbut-app: minihbut-app://localhost")
        );
    }
}
