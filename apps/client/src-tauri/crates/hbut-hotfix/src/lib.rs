//! 第一方主界面紧急修复。所有差量都以安装包为基准，不依赖之前下发的补丁。
//! 这里不持有联网、执行脚本、安装原生程序或读取用户账号的能力。
mod delta;
mod protocol;
mod store;

pub use delta::Overlay;
pub use protocol::{Build, Release, MAX_DOWNLOAD, MAX_MANIFEST};
pub use store::{Boot, Status, Store};

use sha2::{Digest, Sha256};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum Error {
    Invalid,
    Signature,
    WrongBuild,
    Integrity,
    Size,
    Stale,
    Busy,
    Storage,
}

pub type Result<T> = std::result::Result<T, Error>;

impl From<std::io::Error> for Error {
    fn from(_: std::io::Error) -> Self {
        Self::Storage
    }
}

impl From<serde_json::Error> for Error {
    fn from(_: serde_json::Error) -> Self {
        Self::Invalid
    }
}

fn digest(bytes: &[u8]) -> String {
    hex::encode(Sha256::digest(bytes))
}

/// 只允许读取安装包中的静态文件，输入路径永远不用于文件系统寻址。
pub trait Builtin {
    fn read(&self, path: &str) -> Option<Vec<u8>>;
}

impl<F: Fn(&str) -> Option<Vec<u8>>> Builtin for F {
    fn read(&self, path: &str) -> Option<Vec<u8>> {
        self(path)
    }
}
