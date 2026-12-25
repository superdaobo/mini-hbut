use base64::{engine::general_purpose::URL_SAFE_NO_PAD as B64, Engine};
use ed25519_dalek::{Signer, SigningKey};
use flate2::{write::GzEncoder, Compression};
use hbut_hotfix::{Build, Error, Store, MAX_DOWNLOAD, MAX_MANIFEST};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use std::{fs, io::Write, path::PathBuf};
use tempfile::TempDir;

const OLD: &str = "/assets/index-AAAAAAAA.js";
const NEW: &str = "/assets/index-9z_K0-bA.js";
const PLATFORM: &str = "windows-x86_64";
const VERSION: &str = "1.5.0";

fn builtin(name: &str) -> Option<Vec<u8>> {
    match name {
        "/index.html" => Some(format!(r#"<script nonce="CSP" src="{OLD}"></script>"#).into_bytes()),
        OLD => Some(b"console.log(1)".to_vec()),
        _ => None,
    }
}

fn hash(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

struct Fixture {
    _root: TempDir,
    dir: PathBuf,
    key: SigningKey,
    store: Store,
}

impl Fixture {
    fn new() -> Self {
        let root = tempfile::tempdir().unwrap();
        let key = SigningKey::from_bytes(&rand::random());
        let public = B64.encode(key.verifying_key().as_bytes());
        let build = Build::new(PLATFORM, VERSION, [OLD, "/index.html"], &public).unwrap();
        let dir = root.path().join(build.directory());
        let store = Store::new(build, root.path());
        Self {
            _root: root,
            key,
            store,
            dir,
        }
    }

    fn sign(&self, manifest: Value) -> Vec<u8> {
        let raw = serde_json::to_vec(&manifest).unwrap();
        let sig = self
            .key
            .sign(&[b"mini-hbut-shell-v1\n".as_slice(), &raw].concat());
        serde_json::to_vec(&json!({
            "payload":B64.encode(raw), "signature":B64.encode(sig.to_bytes())
        }))
        .unwrap()
    }

    fn release(&self, seq: u64, recipe: Value, output: Value) -> (Value, Vec<u8>) {
        let mut gzip = GzEncoder::new(Vec::new(), Compression::fast());
        gzip.write_all(&serde_json::to_vec(&recipe).unwrap())
            .unwrap();
        let data = gzip.finish().unwrap();
        // 按发布端的固定字段顺序编码，不依赖 serde_json::Map 的排序特性。
        let canonical = format!(
            r#"{{"links":{},"files":{}}}"#,
            output["links"], output["files"]
        );
        let manifest = json!({
            "platform":PLATFORM,"version":VERSION,"base":hash(OLD.as_bytes()),"seq":seq,
            "action":"apply","size":data.len(),"sha256":hash(&data),
            "output_sha256":hash(canonical.as_bytes())
        });
        (manifest, data)
    }

    fn patch(&self, seq: u64) -> (Value, Vec<u8>) {
        let links = json!([[OLD, NEW]]);
        self.release(
            seq,
            json!({"links":links, "changes":[{
                "from":OLD,"to":NEW,"parts":[[0,12],B64.encode(format!("{seq})"))]
            }]}),
            json!({"links":links, "files":[[NEW,format!("console.log({seq})")]]}),
        )
    }

    fn stage(&self, seq: u64) {
        let (manifest, blob) = self.patch(seq);
        let release = self.store.candidate(&self.sign(manifest)).unwrap();
        let result = self.store.stage(&release, &blob, &builtin).unwrap();
        assert_eq!(result.pending, Some(seq));
    }

    fn accept(&self, seq: u64) {
        self.stage(seq);
        assert!(self.store.boot(&builtin).unwrap().needs_confirmation);
        self.store.confirm(seq).unwrap();
    }
}

#[test]
fn applies_only_on_restart_and_keeps_builtin_csp() {
    let f = Fixture::new();
    assert!(f.store.boot(&builtin).unwrap().overlay.is_none());
    f.stage(21);
    assert_eq!(f.store.status().unwrap().confirmed, None);
    let trial = f.store.boot(&builtin).unwrap();
    let overlay = trial.overlay.unwrap();
    assert!(trial.needs_confirmation);
    assert_eq!(overlay.get(NEW).unwrap(), b"console.log(21)");
    assert_eq!(
        overlay.get("/index.html").unwrap(),
        format!(r#"<script nonce="CSP" src="{NEW}"></script>"#).as_bytes()
    );
    assert!(overlay.get(OLD).is_none());
    assert_eq!(f.store.confirm(20), Err(Error::Stale));
    f.store.confirm(21).unwrap();
    assert!(matches!(f.store.timeout(21, &builtin), Err(Error::Stale)));
    let next = f.store.boot(&builtin).unwrap();
    assert!(!next.needs_confirmation);
    assert_eq!(next.sequence, Some(21));
}

#[test]
fn crash_falls_back_once_and_preserves_high_water_mark() {
    let f = Fixture::new();
    f.accept(2);
    f.stage(8);
    assert_eq!(f.store.boot(&builtin).unwrap().sequence, Some(8));
    assert_eq!(f.store.boot(&builtin).unwrap().sequence, Some(2));
    assert_eq!(f.store.status().unwrap().failed, Some(8));
    assert!(!f.dir.join("8.slot").exists());
    for seq in [2, 7, 8] {
        assert!(matches!(
            f.store.candidate(&f.sign(f.patch(seq).0)),
            Err(Error::Stale)
        ));
    }
    f.accept(9);
    assert_eq!(f.store.status().unwrap().failed, None);
    assert!(!f.dir.join("2.slot").exists());
}

#[test]
fn timeout_restores_previous_or_builtin_and_late_ack_cannot_promote() {
    let f = Fixture::new();
    f.stage(1);
    f.store.boot(&builtin).unwrap();
    assert_eq!(f.store.timeout(1, &builtin).unwrap().sequence, None);
    assert_eq!(f.store.confirm(1), Err(Error::Stale));
    f.accept(2);
    f.stage(3);
    f.store.boot(&builtin).unwrap();
    assert!(matches!(
        f.store.candidate(&f.sign(f.patch(4).0)),
        Err(Error::Busy)
    ));
    assert_eq!(f.store.timeout(3, &builtin).unwrap().sequence, Some(2));
    assert_eq!(f.store.confirm(3), Err(Error::Stale));
}

#[test]
fn signed_revoke_cancels_pending_and_confirmed_without_allowing_replay() {
    let f = Fixture::new();
    f.accept(10);
    f.stage(11);
    let revoke = f.sign(json!({
        "platform":PLATFORM,"version":VERSION,"base":hash(OLD.as_bytes()),"seq":12,
        "action":"revoke","size":0,"sha256":"","output_sha256":""
    }));
    let release = f.store.candidate(&revoke).unwrap();
    assert_eq!(release.filename(), None);
    f.store.stage(&release, &[], &builtin).unwrap();
    assert!(f.store.boot(&builtin).unwrap().sequence.is_none());
    assert!(matches!(
        f.store.candidate(&f.sign(f.patch(11).0)),
        Err(Error::Stale)
    ));
    f.accept(13);
}

#[test]
fn damaged_slots_cannot_mix_releases_or_inject_resources() {
    let f = Fixture::new();
    f.accept(1);
    f.stage(2);
    fs::copy(f.dir.join("1.slot"), f.dir.join("2.slot")).unwrap();
    assert_eq!(f.store.boot(&builtin).unwrap().sequence, Some(1));
    let file = f.dir.join("1.slot");
    let mut raw = fs::read(&file).unwrap();
    *raw.last_mut().unwrap() ^= 1;
    fs::write(file, raw).unwrap();
    assert!(f.store.boot(&builtin).unwrap().overlay.is_none());
    assert_eq!(f.store.status().unwrap().confirmed, None);
    fs::write(f.dir.join("state.json"), b"{").unwrap();
    assert!(f.store.boot(&builtin).is_err());
    assert!(f.store.candidate(&f.sign(f.patch(1).0)).is_err());
}

#[test]
fn rejected_manifest_never_selects_a_download() {
    let f = Fixture::new();
    let (good, _) = f.patch(1);
    let other = Fixture::new();
    assert!(matches!(
        f.store.candidate(&other.sign(good.clone())),
        Err(Error::Signature)
    ));
    assert!(matches!(
        f.store.candidate(&vec![0; MAX_MANIFEST + 1]),
        Err(Error::Size)
    ));
    assert!(f.store.candidate(b"{}").is_err());
    for (field, value) in [
        ("platform", json!("android-aarch64")),
        ("version", json!("1.5.1")),
        ("base", json!(hash(b"other build"))),
        ("seq", json!(0)),
        ("size", json!(MAX_DOWNLOAD + 1)),
        ("sha256", json!("../../file")),
        ("url", json!("https://example.invalid/update")),
        ("action", json!("revoke")),
    ] {
        let mut bad = good.clone();
        bad[field] = value;
        assert!(f.store.candidate(&f.sign(bad)).is_err(), "{field}");
    }
}

#[test]
fn bad_download_bad_recipe_or_wrong_output_keeps_the_pending_slot() {
    let f = Fixture::new();
    f.stage(1);
    let (mut manifest, blob) = f.patch(2);
    let release = f.store.candidate(&f.sign(manifest.clone())).unwrap();
    assert_eq!(
        f.store.stage(&release, &blob[..blob.len() - 1], &builtin),
        Err(Error::Integrity)
    );
    manifest["output_sha256"] = json!(hash(b"other"));
    let release = f.store.candidate(&f.sign(manifest)).unwrap();
    assert_eq!(
        f.store.stage(&release, &blob, &builtin),
        Err(Error::Integrity)
    );
    for (from, to, parts) in [
        (OLD, "/index.html", json!(["eA"])),
        (OLD, "/assets/../new-AAAAAAAA.js", json!(["eA"])),
        (OLD, "/assets/code-AAAAAAAA.dll", json!(["eA"])),
        (OLD, "/assets/sub/t-00000000.js", json!(["eA"])),
        (OLD, OLD, json!(["eA"])),
        ("/index.html", NEW, json!(["eA"])),
        (OLD, NEW, json!([[usize::MAX, 4]])),
        (OLD, NEW, json!([[0, 65536]])),
    ] {
        let links = json!([[OLD, to]]);
        let (manifest, blob) = f.release(
            3,
            json!({"links":links,"changes":[{"to":to,"from":from,"parts":parts}]}),
            json!({"links":links,"files":[[to,"x"]]}),
        );
        let release = f.store.candidate(&f.sign(manifest)).unwrap();
        assert!(
            f.store.stage(&release, &blob, &builtin).is_err(),
            "{from} -> {to}"
        );
    }
    assert_eq!(f.store.status().unwrap().pending, Some(1));
}

#[test]
fn slow_stage_cannot_replace_a_newer_candidate() {
    let f = Fixture::new();
    let (old, blob) = f.patch(12);
    let old = f.store.candidate(&f.sign(old)).unwrap();
    f.stage(13);
    assert_eq!(f.store.stage(&old, &blob, &builtin), Err(Error::Stale));
    assert_eq!(f.store.status().unwrap().pending, Some(13));
}
