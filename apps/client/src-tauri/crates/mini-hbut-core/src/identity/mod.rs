//! Identity 领域核心（#622 / #1482）：设备 Enrollment、Ed25519 签名批准、OIDC 核心与静默建号协议。
//!
//! 本模块完全零 Tauri 依赖，Tauri 命令壳留在 `hbut-helper::identity`。

pub mod approval;
pub mod auth_history_tests;
pub mod canonical;
pub mod client;
pub mod device_key;
pub mod device_token;
pub mod enrollment;
pub mod errors;
pub mod keyring;
pub mod models;
pub mod oidc_core;
pub mod oidc_core_fixture;
pub mod oidc_loopback;
pub mod oidc_session;
pub mod rebind_sign;
pub mod sign_canonical;
pub mod silent_session;
pub mod v2_flow;
pub mod v2_service_client;
pub mod v2_signature;
