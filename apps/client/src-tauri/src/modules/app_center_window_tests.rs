use super::*;

const VALID_REQUEST_ID: &str = "slr_AbCdEfGhIjKlMnOpQrStUv";
const VALID_CODE: &str = "0123456789abcdefABCDEF";

fn simulated_lock_err(_: &Path) -> std::io::Result<()> {
    Err(std::io::Error::new(
        std::io::ErrorKind::PermissionDenied,
        "locked",
    ))
}

/// 镜像 `mini-hbut-student-auth#54` (`oidc/authorize.py::is_controlled_app_container_ua`) 精确判定契约。
fn backend_is_controlled_app_container_ua(user_agent: Option<&str>) -> bool {
    const CONTROLLED_APP_CONTAINER_UA_TOKEN: &str = "MiniHBUT-AppCenter/";
    const MAX_CONTROLLED_UA_LENGTH: usize = 1024;

    let Some(ua) = user_agent else {
        return false;
    };
    if ua.is_empty() || ua.len() > MAX_CONTROLLED_UA_LENGTH {
        return false;
    }
    if ua.chars().any(|ch| (ch as u32) < 32 || (ch as u32) == 127) {
        return false;
    }
    ua.contains(CONTROLLED_APP_CONTAINER_UA_TOKEN)
}

#[test]
fn validates_app_window_id_and_label_never_equals_main() {
    assert_eq!(validate_app_window_id("ab").unwrap(), "ab");
    assert_eq!(validate_app_window_id("0-demo_1").unwrap(), "0-demo_1");
    let max_id = format!("a{}", "b".repeat(63));
    assert_eq!(validate_app_window_id(&max_id).unwrap(), max_id);
    let main_label = build_app_window_label("main").unwrap();
    assert_eq!(main_label, "app-center-main");
    assert!(is_app_center_window_label(&main_label) && !is_app_center_window_label("main"));
    assert!(!is_app_center_window_label("more-module-demo"));

    let too_long = "a".repeat(65);
    for invalid in ["", "a", too_long.as_str(), "App1", "-abc", "_abc"]
        .into_iter()
        .chain(["ab/cd", "ab..cd", "ab cd", " ab", "ab\n", "ab.cd"])
    {
        assert!(
            validate_app_window_id(invalid).is_err() && build_app_window_label(invalid).is_err()
        );
    }
}

#[test]
fn validates_bare_https_origins_strictly() {
    for (raw, expected) in [
        ("https://app.example.com", "https://app.example.com"),
        (
            "https://app.example.com:8443",
            "https://app.example.com:8443",
        ),
        ("https://app.example.com:443", "https://app.example.com"),
    ] {
        assert_eq!(
            validate_bare_https_origin_with_local(raw, false).unwrap(),
            expected
        );
    }
    let bad_origins = "*|https://*|https://*.example.com|http://app.example.com|\
        http://127.0.0.1:5173|https://APP.example.com|https://app.example.com/|\
        https://app.example.com/path|https://app.example.com?a=1|https://app.example.com?|\
        https://app.example.com#frag|https://app.example.com#|https://user:pass@app.example.com|\
        https://user@app.example.com|https://@app.example.com|https://app.example.com:0|\
        https://app.example.com:0443|javascript:alert(1)|file:///etc/passwd|tauri://localhost";
    for invalid in bad_origins
        .split('|')
        .chain(["", " https://app.example.com"])
    {
        assert!(validate_bare_https_origin_with_local(invalid, false).is_err());
    }
    assert_eq!(
        validate_bare_https_origin_with_local("http://127.0.0.1:5173", true).unwrap(),
        "http://127.0.0.1:5173"
    );
    for bad_local in
        "http://127.0.0.1|http://localhost:5173|http://example.com:8080|http://127.0.0.1:5173/app"
            .split('|')
    {
        assert!(validate_bare_https_origin_with_local(bad_local, true).is_err());
    }
}

#[test]
fn validates_app_launch_url_fail_closed() {
    let allowlist = vec![
        "https://app.example.com".to_string(),
        "https://sub.example.com:8443".to_string(),
    ];
    let ok_url =
        validate_app_launch_url_with_local("https://app.example.com/home?tab=1", &allowlist, false)
            .unwrap();
    assert_eq!(ok_url.as_str(), "https://app.example.com/home?tab=1");
    let ok_port = validate_app_launch_url_with_local(
        "https://sub.example.com:8443/index.html",
        &allowlist,
        false,
    )
    .unwrap();
    assert_eq!(ok_port.port(), Some(8443));

    assert!(validate_app_launch_url_with_local("https://app.example.com/", &[], false).is_err());
    for bad_allow in ["*", "https://*.example.com", "https://app.example.com/path"] {
        assert!(validate_app_launch_url_with_local(
            "https://app.example.com/",
            &[bad_allow.to_string()],
            false
        )
        .is_err());
    }
    let bad_launches = "https://evil.example.com/|https://app.example.com.evil.com/|\
        https://app.example.com:8443/|http://app.example.com/|https://user:pass@app.example.com/|\
        https://app.example.com@evil.example.com/|https://@app.example.com/|javascript:alert(1)|\
        file:///C:/Windows/win.ini|tauri://localhost/index.html|data:text/html,<h1>x</h1>";
    for bad_launch in bad_launches
        .split('|')
        .chain(["https://app.example.com/\nfoo"])
    {
        assert!(validate_app_launch_url_with_local(bad_launch, &allowlist, false).is_err());
    }

    let local_allow = vec!["http://127.0.0.1:5173".to_string()];
    assert!(
        validate_app_launch_url_with_local("http://127.0.0.1:5173/app", &local_allow, true).is_ok()
    );
    assert!(validate_app_launch_url_with_local(
        "http://127.0.0.1:4399/api/grades",
        &local_allow,
        true
    )
    .is_err());
}

#[test]
fn extracts_and_redacts_school_login_deeplink() {
    let valid_url =
        format!("minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}");
    let parsed = extract_school_login_deeplink(&valid_url).expect("应识别合法 school-login");
    assert_eq!(parsed.request_id, VALID_REQUEST_ID);
    assert_eq!(parsed.canonical_url, valid_url);
    assert_eq!(parsed.short_request_id(), "slr_AbCd…");

    // Debug 输出绝对不得包含 code
    let debug_repr = format!("{parsed:?}");
    assert!(!debug_repr.contains(VALID_CODE), "{debug_repr}");
    assert!(debug_repr.contains("<redacted>"), "{debug_repr}");

    // 带末尾斜杠与无关额外参数时归一剥离无关参数
    let noisy = format!(
        "minihbut://school-login/?request_id={VALID_REQUEST_ID}&code={VALID_CODE}&evil=1#hash"
    );
    let cleaned = extract_school_login_deeplink(&noisy).expect("应接受规范化路径");
    assert_eq!(cleaned.canonical_url, valid_url);

    // 恶意或畸形 URL 一律拒绝
    let (rid, cd) = (VALID_REQUEST_ID, VALID_CODE);
    let oversized = format!(
        "minihbut://school-login?request_id={rid}&code={cd}&pad={}",
        "x".repeat(MAX_DEEPLINK_LEN)
    );
    let bad_deeplinks = format!(
        "|https://school-login?request_id={rid}&code={cd}|\
        javascript://school-login?request_id={rid}&code={cd}|\
        minihbut://attacker:pw@school-login?request_id={rid}&code={cd}|\
        minihbut://@school-login?request_id={rid}&code={cd}|\
        minihbut://identity?request_id={rid}&code={cd}|\
        minihbut://school-login/evil?request_id={rid}&code={cd}|\
        minihbut://school-login:80?request_id={rid}&code={cd}|\
        minihbut://school-login?request_id={rid}|minihbut://school-login?code={cd}|\
        minihbut://school-login?request_id=slr_short&code={cd}|\
        minihbut://school-login?request_id={rid}&code=short|\
        minihbut://school-login?request_id={rid}&request_id={rid}&code={cd}|{oversized}"
    );
    for invalid in bad_deeplinks.split('|') {
        assert!(extract_school_login_deeplink(invalid).is_none());
    }
}

#[test]
fn classifies_navigation_targets_safely() {
    let casdoor = Url::parse("https://mini.hbut.site/authorize?client_id=demo").unwrap();
    assert_eq!(
        classify_window_navigation(&casdoor, &[], false),
        NavigationDecision::Allow
    );

    let school_login = Url::parse(&format!(
        "minihbut://school-login?request_id={VALID_REQUEST_ID}&code={VALID_CODE}"
    ))
    .unwrap();
    assert!(matches!(
        classify_window_navigation(&school_login, &[], false),
        NavigationDecision::ForwardSchoolLogin(_)
    ));

    let blocked_urls = "javascript:alert(1)|file:///C:/Windows/win.ini|tauri://localhost/index.html|\
        data:text/html,<script>alert(1)</script>|blob:https://app.example.com/123|about:blank|\
        http://127.0.0.1:4399/api/grades|http://example.com/|https://user:pass@mini.hbut.site/authorize|\
        minihbut://identity?request_id=ar_12345678&handoff=aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa|\
        minihbut://school-login?request_id=bad&code=bad";
    for blocked in blocked_urls.split('|') {
        assert_eq!(
            classify_window_navigation(&Url::parse(blocked).unwrap(), &[], false),
            NavigationDecision::Block
        );
    }

    let local_allow = vec!["http://127.0.0.1:5173".to_string()];
    let ok_local = Url::parse("http://127.0.0.1:5173/callback?code=1").unwrap();
    let bridge_local = Url::parse("http://127.0.0.1:4399/api/grades").unwrap();
    assert_eq!(
        classify_window_navigation(&ok_local, &local_allow, true),
        NavigationDecision::Allow
    );
    assert_eq!(
        classify_window_navigation(&bridge_local, &local_allow, true),
        NavigationDecision::Block
    );
}

#[test]
fn validates_student_id_and_isolates_hashed_profiles_without_plaintext() {
    for empty in [None, Some(""), Some("   ")] {
        assert_eq!(normalize_optional_student_id(empty).unwrap(), None);
    }
    let norm = |s| normalize_optional_student_id(Some(s)).unwrap();
    assert_eq!(norm(" 2024011001 ").as_deref(), Some("2024011001"));
    assert_eq!(norm("ab").as_deref(), Some("ab"));
    let max_sid = "9".repeat(64);
    assert_eq!(norm(&max_sid), Some(max_sid));

    let too_long = "1".repeat(65);
    for bad in ["a", too_long.as_str(), "2024 011001", "2024\n011001"]
        .into_iter()
        .chain(["2024\x00", "\x07", "学号2024"])
    {
        let err = normalize_optional_student_id(Some(bad)).unwrap_err();
        assert!(!err.contains(bad.trim()), "错误消息不得回显原始学号: {err}");
    }

    let (sid_a, sid_b) = ("2024011001", "2024011002");
    let (hash_a, hash_b) = (
        compute_student_profile_hash(sid_a),
        compute_student_profile_hash(sid_b),
    );
    assert_eq!(hash_a, compute_student_profile_hash(sid_a));
    assert!(hash_a != hash_b && is_valid_hash32(&hash_a) && is_valid_hash32(&hash_b));
    assert!(!hash_a.contains(sid_a) && !hash_b.contains(sid_b));

    let temp = tempfile::tempdir().unwrap();
    let dir_a = prepare_persistent_profile_dir(temp.path(), &hash_a, 0).unwrap();
    let dir_b = prepare_persistent_profile_dir(temp.path(), &hash_b, 0).unwrap();
    assert!(
        dir_a != dir_b
            && dir_a != temp.path()
            && dir_a.starts_with(temp.path().join(PROFILES_DIR_NAME))
    );

    // 触发代际写入与延迟删除落盘，校验磁盘路径与全部 JSON 元数据均不含明文学号
    let rotated_a = rotate_profile_generations_for_clear(temp.path(), Some(sid_a)).unwrap();
    assert!(purge_or_defer_folders_with(temp.path(), &rotated_a, simulated_lock_err).unwrap());

    for entry in std::fs::read_dir(temp.path().join(PROFILES_DIR_NAME)).unwrap() {
        let entry = entry.unwrap();
        let file_name = entry.file_name().into_string().unwrap();
        assert!(!file_name.contains(sid_a) && !file_name.contains(sid_b));
        if entry.file_type().unwrap().is_file() {
            let body = std::fs::read_to_string(entry.path()).unwrap();
            assert!(!body.contains(sid_a) && !body.contains(sid_b));
        }
    }
}

#[test]
fn rotates_generation_defers_locked_dir_and_purges_safely_on_startup() {
    let temp = tempfile::tempdir().unwrap();
    let (sid_a, sid_b) = ("2024011001", "2024011002");
    let (hash_a, hash_b) = (
        compute_student_profile_hash(sid_a),
        compute_student_profile_hash(sid_b),
    );
    assert_eq!(current_student_generation(temp.path(), &hash_a), 0);
    let gen0_dir = prepare_persistent_profile_dir(temp.path(), &hash_a, 0).unwrap();
    std::fs::write(gen0_dir.join("Cookies"), b"sso=token_a").unwrap();
    let dir_b_gen0 = prepare_persistent_profile_dir(temp.path(), &hash_b, 0).unwrap();
    std::fs::write(dir_b_gen0.join("Cookies"), b"sso=token_b").unwrap();

    let targets = rotate_profile_generations_for_clear(temp.path(), Some(sid_a)).unwrap();
    assert!(targets.contains(&hash_a) && current_student_generation(temp.path(), &hash_a) == 1);
    assert!(purge_or_defer_folders_with(temp.path(), &targets, simulated_lock_err).unwrap());
    assert!(gen0_dir.exists());

    let gen1_dir = prepare_persistent_profile_dir(temp.path(), &hash_a, 1).unwrap();
    assert!(gen1_dir.ends_with(format!("{hash_a}-g1")) && gen1_dir.exists() && dir_b_gen0.exists());

    let outside_sentinel = temp.path().join("outside_sentinel");
    std::fs::create_dir_all(&outside_sentinel).unwrap();
    let profiles_root = temp.path().join(PROFILES_DIR_NAME);
    let tampered = serde_json::json!([
        hash_a,
        "../outside_sentinel",
        "..\\outside_sentinel",
        "nested/evil",
        "nested\\evil",
        ".generations.json",
        "UPPERCASE0123456789abcdef01234567"
    ]);
    std::fs::write(
        profiles_root.join(PENDING_DELETE_FILE_NAME),
        tampered.to_string(),
    )
    .unwrap();

    let report = cleanup_pending_profiles_in_dir(temp.path());
    assert_eq!((report.purged, report.remaining), (1, 0));
    assert!(!gen0_dir.exists() && gen1_dir.exists() && outside_sentinel.exists());
    assert!(!profiles_root.join(PENDING_DELETE_FILE_NAME).exists());

    let all_targets = rotate_profile_generations_for_clear(temp.path(), None).unwrap();
    assert!(all_targets.contains(&format!("{hash_a}-g1")) && all_targets.contains(&hash_b));
    assert_eq!(
        (
            current_student_generation(temp.path(), &hash_a),
            current_student_generation(temp.path(), &hash_b)
        ),
        (2, 1)
    );
    let all_deferred =
        purge_or_defer_folders_with(temp.path(), &all_targets, |p| std::fs::remove_dir_all(p))
            .unwrap();
    assert!(!all_deferred && !gen1_dir.exists() && !dir_b_gen0.exists());

    let mut active_scope = None;
    let (scope_a, scope_b) = (format!("{hash_a}:g0"), format!("{hash_b}:g0"));
    assert!(update_active_scope_slot(&mut active_scope, &scope_a));
    assert!(!update_active_scope_slot(&mut active_scope, &scope_a));
    assert!(update_active_scope_slot(&mut active_scope, &scope_b));
    assert!(update_active_scope_slot(&mut active_scope, "incognito"));
}

#[test]
fn parses_macos_version_and_derives_rfc4122_store_identifier() {
    for supported in ["14.0", "14.6.1", "15.1", "15.0\n", "16.2.0"] {
        assert!(parse_macos_supports_persistent_data_store(supported));
    }
    for fallback in "13.6.9|13.0|12.7|11.7.10||  |14.x|14..1|v14.0|darwin".split('|') {
        assert!(!parse_macos_supports_persistent_data_store(fallback));
    }

    let id_a_g0 = compute_macos_data_store_identifier("2024011001", 0);
    let id_a_g1 = compute_macos_data_store_identifier("2024011001", 1);
    let id_b_g0 = compute_macos_data_store_identifier("2024011002", 0);
    assert_eq!(
        id_a_g0,
        compute_macos_data_store_identifier("2024011001", 0)
    );
    assert!(id_a_g0 != id_a_g1 && id_a_g0 != id_b_g0);
    assert_eq!((id_a_g0[6] >> 4, id_a_g0[8] >> 6), (0x5, 0b10));
}

#[test]
fn wakeup_script_dispatches_poll_now_and_visibilitychange() {
    assert!(SCHOOL_LOGIN_POLL_WAKEUP_SCRIPT.contains("minihbut:poll-now"));
    assert!(SCHOOL_LOGIN_POLL_WAKEUP_SCRIPT.contains("visibilitychange"));
}

#[test]
fn builds_controlled_container_user_agent_without_sensitive_identifiers() {
    assert_eq!(APP_CENTER_CONTAINER_UA_TOKEN, "MiniHBUT-AppCenter/1.0");
    assert!(APP_CENTER_CONTAINER_UA_TOKEN.starts_with("MiniHBUT-AppCenter/"));

    let host_ua = build_app_center_user_agent();
    let win_ua = build_app_center_user_agent_for_os("windows");
    let mac_ua = build_app_center_user_agent_for_os("macos");
    let linux_ua = build_app_center_user_agent_for_os("linux");
    let other_ua = build_app_center_user_agent_for_os("freebsd");

    assert!(win_ua.contains("Windows NT 10.0") && win_ua.contains("Edg/131.0.0.0"));
    assert!(mac_ua.contains("Macintosh; Intel Mac OS X") && mac_ua.contains("Safari/605.1.15"));
    assert!(linux_ua.contains("X11; Linux x86_64") && linux_ua.contains("Chrome/131.0.0.0"));
    assert_eq!(other_ua, linux_ua);

    for ua in [&host_ua, &win_ua, &mac_ua, &linux_ua] {
        assert!(
            !ua.is_empty() && ua.len() <= 512,
            "UA 长度异常: {}",
            ua.len()
        );
        assert!(
            ua.starts_with("Mozilla/5.0 ("),
            "UA 缺少标准浏览器前缀: {ua}"
        );
        assert!(
            ua.ends_with(&format!(" {APP_CENTER_CONTAINER_UA_TOKEN}")),
            "UA 末尾必须携带受控容器标记: {ua}"
        );
        assert!(
            ua.bytes().all(|b| (0x20..=0x7e).contains(&b)) && !ua.chars().any(char::is_control),
            "UA 不得包含控制字符或非可打印 ASCII: {ua}"
        );
        for forbidden in ["student", "device", "hbut_", "fdl-users", "app-center-"] {
            assert!(
                !ua.to_ascii_lowercase().contains(forbidden),
                "UA 严禁泄露用户/设备/应用标识 ({forbidden}): {ua}"
            );
        }
    }
}

#[test]
fn matches_student_auth_controlled_container_ua_contract_parity() {
    // 正例：本模块生成的当前平台与三大桌面端 UA 全部满足 student-auth#54 受控容器判定
    assert!(backend_is_controlled_app_container_ua(Some(
        &build_app_center_user_agent()
    )));
    for os in ["windows", "macos", "linux"] {
        let ua = build_app_center_user_agent_for_os(os);
        assert!(
            backend_is_controlled_app_container_ua(Some(&ua)),
            "OS={os} 生成的 UA 必须命中后端受控容器契约: {ua}"
        );
    }

    // 反例：空值、外部普通浏览器、含控制字符或超长伪造 UA 一律不得触发自动深链
    assert!(!backend_is_controlled_app_container_ua(None));
    assert!(!backend_is_controlled_app_container_ua(Some("")));

    let external_browsers = [
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0",
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.6 Safari/605.1.15",
        "Mozilla/5.0 (X11; Linux x86_64; rv:132.0) Gecko/20100101 Firefox/132.0",
        "Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1",
        "Mozilla/5.0 (Linux; Android 15; Pixel 9) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36",
        "MiniHBUT-AppCenter", // 缺少斜杠与版本号
    ];
    for ua in external_browsers {
        assert!(
            !backend_is_controlled_app_container_ua(Some(ua)),
            "外部浏览器 UA 不得误判为受控容器: {ua}"
        );
    }

    for ctrl in ["\n", "\r", "\0", "\x1b", "\x7f"] {
        let injected = format!("Mozilla/5.0 {APP_CENTER_CONTAINER_UA_TOKEN}{ctrl}");
        assert!(!backend_is_controlled_app_container_ua(Some(&injected)));
    }

    let oversized = format!(
        "Mozilla/5.0 {} {APP_CENTER_CONTAINER_UA_TOKEN}",
        "x".repeat(1024)
    );
    assert!(!backend_is_controlled_app_container_ua(Some(&oversized)));
}
