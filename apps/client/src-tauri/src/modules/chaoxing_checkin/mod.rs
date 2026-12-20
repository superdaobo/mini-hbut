// SPDX-License-Identifier: GPL-3.0-or-later
// Portions of this module are ported from AneryCoft/course_helper (GPL-3.0-or-later).
// Upstream: https://github.com/AneryCoft/course_helper

//! 超星学习通签到模块 — 对外聚合入口（#1482：核心协议与解码已下沉 `mini_hbut_core`）。

pub use mini_hbut_core::modules::chaoxing_checkin::{
    errors, inflight, interceptor, log_repo, protocol, qr_decode, qr_url, session, types,
};

pub mod commands;
pub mod screen_capture;
