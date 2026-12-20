//! Identity 领域 Tauri 壳聚合入口（#1482）。
//!
//! 纯核心协议/加密/密钥/OIDC/静默建号逻辑已下沉至 `mini_hbut_core::identity`；
//! 此处保留强类型直调的 Tauri 命令壳并重导出全部核心子模块，保持 `crate::identity::*` 路径零变更。

pub use mini_hbut_core::identity::{
    approval, canonical, client, device_key, device_token, enrollment, errors, keyring, models,
    oidc_core, oidc_core_fixture, oidc_loopback, oidc_session, rebind_sign, sign_canonical,
    v2_flow, v2_service_client, v2_signature,
};

pub mod commands;
pub mod oidc_commands;
pub mod silent_session;
pub mod v2_dev_seam;
