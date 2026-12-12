//! Standalone, offline Android test APK only. No probe symbols are part of the app.
//! Run three separate processes to test creation, recovery/deletion and absence.
#![cfg(target_os = "android")]

use hbut_helper_lib::identity::device_key::DeviceKeyStore;
use hbut_helper_lib::identity::oidc_session::{OidcSession, OidcSessionStore};
use hbut_helper_lib::{android_keyring, credential_store, db, secret_envelope};
use jni::objects::{JClass, JObject, JString};
use jni::JNIEnv;
use std::path::Path;

const ACCOUNTS: [&str; 2] = ["fixture-one", "fixture-two"];

fn exercise(dir: &Path, phase: i32) -> Result<(), i32> {
    let device = DeviceKeyStore::real();
    let oidc = OidcSessionStore::real();
    let path = dir.join("probe.db");
    let fingerprint = dir.join("expected-public-fingerprint");
    let long_value = "offline-sample".repeat(500);

    if phase == 1 {
        db::init_db(&path).map_err(|_| 10)?;
        let key = device.create_if_missing().map_err(|_| 11)?;
        std::fs::write(&fingerprint, key.fingerprint()).map_err(|_| 12)?;
        oidc.save(&OidcSession {
            access_token: long_value.clone(),
            refresh_token: None,
            id_token: String::new(),
            student_id: ACCOUNTS[0].into(),
            student_name: None,
            exp: 2_000_000_000,
            iat: 1_800_000_000,
            issuer: "https://example.invalid".into(),
            client_id: "offline".into(),
        })
        .map_err(|_| 13)?;
        for id in ACCOUNTS {
            let fixture = format!("synthetic-{id}");
            credential_store::save_remembered_credential(&format!("hbut:{id}"), &fixture)
                .map_err(|_| 14)?;
            db::save_user_session(&path, id, &fixture, "", &fixture, Some(&fixture), None)
                .map_err(|_| 15)?;
        }
    }

    if phase == 3 {
        if device.load().map_err(|_| 31)?.is_some() || oidc.load().map_err(|_| 32)?.is_some() {
            return Err(33);
        }
        for id in ACCOUNTS {
            if credential_store::load_secret_key(id).is_some()
                || credential_store::load_remembered_credential(&format!("hbut:{id}")).is_some()
                || db::get_user_session(&path, id).map_err(|_| 34)?.is_some()
            {
                return Err(35);
            }
        }
        return Ok(());
    }

    let key = device.load().map_err(|_| 20)?.ok_or(21)?;
    if std::fs::read_to_string(&fingerprint).map_err(|_| 22)? != key.fingerprint() {
        return Err(23);
    }
    let message = b"offline test vector";
    key.verify(message, &key.sign(message)).map_err(|_| 24)?;
    if !oidc
        .load()
        .map_err(|_| 25)?
        .is_some_and(|s| s.access_token == long_value)
    {
        return Err(26);
    }
    let conn = db::open_db_connection(&path).map_err(|_| 27)?;
    for id in ACCOUNTS {
        let encrypted: (String, String, String) = conn.query_row(
            "SELECT cookies, one_code_token, electricity_refresh_token FROM user_sessions WHERE student_id=?1",
            [id], |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        ).map_err(|_| 28)?;
        let fixture = format!("synthetic-{id}");
        for field in [encrypted.0, encrypted.1, encrypted.2] {
            if !field.starts_with(secret_envelope::SECRET_ENVELOPE_PREFIX)
                || field.contains(&fixture)
            {
                return Err(29);
            }
        }
        let row = db::get_user_session(&path, id).map_err(|_| 40)?.ok_or(41)?;
        if row.cookies != fixture
            || row.one_code_token != fixture
            || row.refresh_token != fixture
            || credential_store::load_remembered_credential(&format!("hbut:{id}")).as_ref()
                != Some(&fixture)
        {
            return Err(42);
        }
    }
    let first = credential_store::load_secret_key(ACCOUNTS[0]).ok_or(43)?;
    let second = credential_store::load_secret_key(ACCOUNTS[1]).ok_or(44)?;
    if first == second {
        return Err(45);
    }
    if phase == 2 {
        oidc.delete().map_err(|_| 50)?;
        device.delete().map_err(|_| 51)?;
        for id in ACCOUNTS {
            credential_store::delete_remembered_credential(&format!("hbut:{id}"));
            if !db::delete_user_session(&path, id).map_err(|_| 52)? {
                return Err(53);
            }
            credential_store::delete_secret_key(id);
        }
        std::fs::remove_file(fingerprint).map_err(|_| 54)?;
    }
    Ok(())
}

fn test_dir(env: &mut JNIEnv<'_>, context: &JObject<'_>) -> jni::errors::Result<Option<String>> {
    let pkg = JString::from(
        env.call_method(context, "getPackageName", "()Ljava/lang/String;", &[])?
            .l()?,
    );
    let package: String = env.get_string(&pkg)?.into();
    if package != "com.hbut.mini.vaulttest" {
        return Ok(None);
    }
    let dir = env
        .call_method(context, "getFilesDir", "()Ljava/io/File;", &[])?
        .l()?;
    let path = JString::from(
        env.call_method(dir, "getAbsolutePath", "()Ljava/lang/String;", &[])?
            .l()?,
    );
    let value: String = env.get_string(&path)?.into();
    Ok(Some(value))
}

#[no_mangle]
pub extern "system" fn Java_com_hbut_mini_vaulttest_VaultProbe_check(
    mut env: JNIEnv<'_>,
    _class: JClass<'_>,
    context: JObject<'_>,
    phase: i32,
) -> i32 {
    let Ok(Some(dir)) = test_dir(&mut env, &context) else {
        return 1;
    };
    for _ in 0..2 {
        if hbut_android_runtime::initialize(&mut env, &context).is_err() {
            return 2;
        }
        android_keyring::install();
    }
    if !(1..=3).contains(&phase) {
        return 3;
    }
    exercise(Path::new(&dir), phase).err().unwrap_or(0)
}
