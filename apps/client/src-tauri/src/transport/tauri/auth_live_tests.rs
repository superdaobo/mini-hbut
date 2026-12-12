//! 端到端真机冒烟验证（需显式 `--ignored` 与环境变量 `LIVE_CX_USER`/`LIVE_CX_PASS`）。

use super::chaoxing_password_login_with_client;
use crate::http_client::HbutClient;

#[tokio::test]
#[ignore = "requires live Chaoxing credentials via LIVE_CX_USER and LIVE_CX_PASS"]
async fn live_chaoxing_login_and_modules_smoke() {
    let user = std::env::var("LIVE_CX_USER").expect("LIVE_CX_USER required");
    let pass = std::env::var("LIVE_CX_PASS").expect("LIVE_CX_PASS required");

    struct TempDirGuard(std::path::PathBuf);
    impl Drop for TempDirGuard {
        fn drop(&mut self) {
            let _ = std::fs::remove_dir_all(&self.0);
        }
    }

    let tmp_dir =
        std::env::temp_dir().join(format!("mini_hbut_live_cx_test_{}", std::process::id()));
    let _ = std::fs::create_dir_all(&tmp_dir);
    let _tmp_guard = TempDirGuard(tmp_dir.clone());
    let tmp_db = tmp_dir.join("test.db");
    std::env::set_var("HBUT_APP_DATA_DIR", &tmp_dir);
    std::env::set_var("HBUT_DB_PATH", &tmp_db);
    let _ = crate::db::init_db(crate::DB_FILENAME);

    let mut client = HbutClient::for_test();
    client.reset_http_state();

    let t0 = std::time::Instant::now();
    let login_res = chaoxing_password_login_with_client(&mut client, &user, &pass)
        .await
        .expect("学习通密码登录应当成功");
    println!(
        "[LIVE][1/12 Login] OK in {:.2}s | has_sid={} has_name={} has_uid={} bridge_ready={} msg={}",
        t0.elapsed().as_secs_f64(),
        !login_res.student_id.is_empty(),
        !login_res.display_name.is_empty(),
        login_res.uid.is_some(),
        login_res.academic_bridge_ready,
        login_res.message
    );
    assert!(login_res.success);
    assert!(!login_res.student_id.is_empty());

    let sid = login_res.student_id.clone();

    let t = std::time::Instant::now();
    let refresh_res = client.refresh_session().await;
    println!(
        "[LIVE][2/12 RefreshSession] ok={} in {:.2}s",
        refresh_res.is_ok(),
        t.elapsed().as_secs_f64()
    );
    assert!(
        refresh_res.is_ok(),
        "refresh_session 失败: {:?}",
        refresh_res
    );

    let exported_cookies = client.get_cookies();
    let mut restored_client = HbutClient::for_test();
    restored_client.reset_http_state();
    let t = std::time::Instant::now();
    let restore_res = restored_client.restore_session(&exported_cookies).await;
    println!(
        "[LIVE][3/12 RestoreSession] ok={} in {:.2}s (cookie_len={})",
        restore_res.is_ok(),
        t.elapsed().as_secs_f64(),
        exported_cookies.len()
    );
    assert!(
        restore_res.is_ok(),
        "restore_session 失败: {:?}",
        restore_res
    );

    let t = std::time::Instant::now();
    let sched_res = client.fetch_schedule(None).await;
    match &sched_res {
        Ok((courses, week)) => println!(
            "[LIVE][4a/12 Schedule(Jwxt/Fallback)] OK in {:.2}s | courses={} current_week={} sample={:?}",
            t.elapsed().as_secs_f64(),
            courses.len(),
            week,
            courses.first().map(|c| (&c.name, &c.room, &c.weeks_text))
        ),
        Err(e) => println!(
            "[LIVE][4a/12 Schedule(Jwxt/Fallback)] ERR in {:.2}s | {}",
            t.elapsed().as_secs_f64(),
            e
        ),
    }
    assert!(sched_res.is_ok(), "课表（含学习通兜底）应当成功");

    let t = std::time::Instant::now();
    let kb_res = client.fetch_chaoxing_kb_schedule(None).await;
    match &kb_res {
        Ok((courses, week)) => println!(
            "[LIVE][4b/12 Schedule(ChaoxingKB)] OK in {:.2}s | courses={} current_week={} sample={:?}",
            t.elapsed().as_secs_f64(),
            courses.len(),
            week,
            courses.first().map(|c| (&c.name, &c.room, &c.weeks_text))
        ),
        Err(e) => println!(
            "[LIVE][4b/12 Schedule(ChaoxingKB)] ERR in {:.2}s | {}",
            t.elapsed().as_secs_f64(),
            e
        ),
    }
    assert!(kb_res.is_ok(), "学习通原生课表兜底应当成功");

    let t = std::time::Instant::now();
    let courses_res =
        crate::modules::online_learning::chaoxing_fetch_courses(&mut client, Some(&sid), true)
            .await;
    let mut first_course: Option<(String, String, String)> = None;
    match &courses_res {
        Ok(v) => {
            let arr = v
                .get("courses")
                .or_else(|| v.get("data"))
                .and_then(|x| x.as_array());
            let cnt = arr.map(|a| a.len()).unwrap_or(0);
            if let Some(c0) = arr.and_then(|a| a.first()) {
                let cid = c0
                    .get("course_id")
                    .or_else(|| c0.get("courseId"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let clz = c0
                    .get("clazz_id")
                    .or_else(|| c0.get("clazzId"))
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                let cpi = c0
                    .get("cpi")
                    .and_then(|x| x.as_str())
                    .unwrap_or("")
                    .to_string();
                if !cid.is_empty() && !clz.is_empty() {
                    first_course = Some((cid, clz, cpi));
                }
            }
            println!(
                "[LIVE][5/12 OnlineLearningCourses] OK in {:.2}s | count={} first={:?}",
                t.elapsed().as_secs_f64(),
                cnt,
                first_course
            );
        }
        Err(e) => println!(
            "[LIVE][5/12 OnlineLearningCourses] ERR in {:.2}s | {}",
            t.elapsed().as_secs_f64(),
            e
        ),
    }
    assert!(courses_res.is_ok(), "学习通课程列表应当成功");

    if let Some((cid, clz, cpi)) = &first_course {
        let t = std::time::Instant::now();
        let res_list = crate::modules::chaoxing_class::list_resources(
            &mut client,
            cid,
            clz,
            crate::modules::chaoxing_class::ListResourcesOpts {
                cpi: Some(cpi.clone()),
                parent_data_id: None,
                data_name: None,
                parent_chain: None,
                folder_kind: None,
                portal_password: None,
                student_id: Some(sid.clone()),
            },
        )
        .await;
        match &res_list {
            Ok(v) => println!(
                "[LIVE][6/12 ChaoxingClassResources] OK in {:.2}s | keys={:?}",
                t.elapsed().as_secs_f64(),
                v.as_object().map(|m| m.keys().collect::<Vec<_>>())
            ),
            Err(e) => println!(
                "[LIVE][6/12 ChaoxingClassResources] ERR in {:.2}s | {}",
                t.elapsed().as_secs_f64(),
                e
            ),
        }
        assert!(res_list.is_ok(), "学习通班级资料应当成功");
    }

    let t = std::time::Instant::now();
    let checkin_ready =
        crate::modules::online_learning::ensure_chaoxing_session_for_checkin(&mut client, &sid)
            .await;
    println!(
        "[LIVE][7/12 ChaoxingCheckinSession] ready={} in {:.2}s",
        checkin_ready,
        t.elapsed().as_secs_f64()
    );
    assert!(checkin_ready, "学习通签到会话应当就绪");

    let t = std::time::Instant::now();
    let inbox_res =
        crate::modules::school_inbox::fetch_school_inbox_ex(&mut client, "chaoxing_password", true)
            .await;
    match &inbox_res {
        Ok(resp) => println!(
            "[LIVE][8/12 ChaoxingInbox] OK in {:.2}s | items={}",
            t.elapsed().as_secs_f64(),
            resp.items.len()
        ),
        Err(e) => println!(
            "[LIVE][8/12 ChaoxingInbox] ERR in {:.2}s | {}",
            t.elapsed().as_secs_f64(),
            e
        ),
    }
    assert!(inbox_res.is_ok(), "学习通收件箱应当成功");

    for (label, app) in [
        ("Seat", crate::modules::library_reserve::LibraryApp::Seat),
        (
            "QuietRoom",
            crate::modules::library_reserve::LibraryApp::QuietRoom,
        ),
        (
            "SeminarRoom",
            crate::modules::library_reserve::LibraryApp::SeminarRoom,
        ),
    ] {
        let t = std::time::Instant::now();
        let r = crate::modules::library_reserve::resolve_entry(&mut client, app, false).await;
        println!(
            "[LIVE][9/12 LibraryReserve:{label}] {} in {:.2}s",
            match &r {
                Ok(e) => format!(
                    "OK entry_url={}",
                    e.entry_url.split('?').next().unwrap_or("")
                ),
                Err(err) => format!("ERR {}", err),
            },
            t.elapsed().as_secs_f64()
        );
        assert!(r.is_ok(), "图书馆预约 {label} 入口应当成功: {:?}", r);
    }

    for (name, res) in [
        (
            "Grades",
            client
                .fetch_grades()
                .await
                .map(|g| format!("count={}", g.len()))
                .map_err(|e| e.to_string()),
        ),
        (
            "Exams",
            client
                .fetch_exams(None)
                .await
                .map(|x| format!("count={}", x.len()))
                .map_err(|e| e.to_string()),
        ),
        (
            "StudentInfo",
            client
                .fetch_student_info()
                .await
                .map(|_| "ok".to_string())
                .map_err(|e| e.to_string()),
        ),
        (
            "AcademicProgress",
            client
                .fetch_academic_progress(1)
                .await
                .map(|v| v.to_string().chars().take(120).collect::<String>())
                .map_err(|e| e.to_string()),
        ),
        (
            "Ranking",
            client
                .fetch_ranking(Some(&sid), None)
                .await
                .map(|v| v.to_string().chars().take(120).collect::<String>())
                .map_err(|e| e.to_string()),
        ),
        (
            "TrainingPlan",
            client
                .fetch_training_plan_options()
                .await
                .map(|v| v.to_string().chars().take(120).collect::<String>())
                .map_err(|e| e.to_string()),
        ),
    ] {
        println!("[LIVE][10/12 Jwxt:{name}] {:?}", res);
    }

    let t = std::time::Instant::now();
    let lib_res = client
        .search_library_books(serde_json::json!({
            "searchFieldContent": "高等数学",
            "page": 1,
            "rows": 5
        }))
        .await;
    println!(
        "[LIVE][11/12 LibraryOPAC] {} in {:.2}s",
        match &lib_res {
            Ok(v) => format!(
                "OK preview={}",
                v.to_string().chars().take(120).collect::<String>()
            ),
            Err(e) => format!("ERR {}", e),
        },
        t.elapsed().as_secs_f64()
    );

    let t = std::time::Instant::now();
    let weather_res = crate::modules::weather::fetch_weather().await;
    println!(
        "[LIVE][12/12 Weather] {} in {:.2}s",
        match &weather_res {
            Ok(w) => format!("OK temp={} condition={}", w.temp, w.condition),
            Err(e) => format!("ERR {}", e),
        },
        t.elapsed().as_secs_f64()
    );

    assert!(weather_res.is_ok(), "校园天气应当成功");
}
