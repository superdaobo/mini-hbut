//! 校内 HTTPS 证书探测 Tauri 强类型薄壳（#719 / #1482）。

pub use mini_hbut_core::modules::cert_probe::{CertProbeStatus, DomainCertStatus, PROBE_DOMAINS};

/// Tauri Command：冷启动校内证书探测（强类型直调 `mini-hbut-core`）。
#[tauri::command]
pub async fn probe_school_cert_status(
    force: Option<bool>,
) -> Result<Vec<DomainCertStatus>, String> {
    mini_hbut_core::modules::cert_probe::probe_school_cert_status(force).await
}
