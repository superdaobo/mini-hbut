//! 宿主无关的核心运行时上下文（`CoreContext`）。
//!
//! 显式聚合数据库路径与 4 组平台能力边界（`CorePorts`），消除核心业务对
//! 进程级全局环境变量或 `tauri::AppHandle` 的隐式依赖。

use std::path::{Path, PathBuf};
use std::sync::Arc;

use crate::ports::CorePorts;

/// 核心业务共享上下文。
#[derive(Clone)]
pub struct CoreContext {
    db_path: PathBuf,
    ports: Arc<CorePorts>,
}

impl CoreContext {
    /// 通过显式 `CorePorts` 构造核心上下文（自动解析并校验主数据库路径）。
    pub fn from_ports(ports: Arc<CorePorts>) -> Result<Self, String> {
        let db_path = ports.paths.db_path()?;
        Ok(Self { db_path, ports })
    }

    /// 以显式数据库路径与 `CorePorts` 构造核心上下文。
    pub fn new<P: AsRef<Path>>(db_path: P, ports: Arc<CorePorts>) -> Self {
        Self {
            db_path: db_path.as_ref().to_path_buf(),
            ports,
        }
    }

    /// 返回显式主 SQLite 数据库路径。
    pub fn db_path(&self) -> &Path {
        &self.db_path
    }

    /// 返回 4 组平台能力边界句柄。
    pub fn ports(&self) -> &Arc<CorePorts> {
        &self.ports
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn core_context_initializes_without_tauri() {
        let temp = tempfile::tempdir().expect("创建临时目录失败");
        let ports = Arc::new(CorePorts::for_testing(temp.path()));
        let ctx = CoreContext::from_ports(Arc::clone(&ports)).expect("构建 CoreContext 失败");
        crate::db::init_db(ctx.db_path()).expect("初始化隔离数据库失败");
        assert!(ctx.db_path().is_file());
        assert!(ctx.ports().secrets.is_persistent_backend());
    }
}
