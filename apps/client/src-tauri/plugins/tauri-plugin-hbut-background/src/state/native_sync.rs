//! 仅串行化改变系统调度/账号的命令。调用 JNI/Swift 时不持有状态锁，
//! 使前台读取诊断和事件不必等待系统调度返回。
use super::{
    BackgroundConfig, BackgroundContext, BackgroundPlatform, ClearContextResult, NativeRunner,
    PluginState,
};

impl PluginState {
    fn changes(&self) -> std::sync::MutexGuard<'_, Option<String>> {
        self.native_changes
            .lock()
            .unwrap_or_else(|error| error.into_inner())
    }

    fn stop(&self, keep: bool, runner: &dyn NativeRunner) -> Result<(), String> {
        // 即便本地写入失败也尽量取消系统任务，反之亦然。
        let local = self.disable(keep);
        let native = runner.disable_native(keep).unwrap_or(Ok(()));
        local.and(native.map_err(|e| format!("取消系统调度失败: {e}")))
    }

    pub fn disable_with_native(&self, keep: bool, runner: &dyn NativeRunner) -> Result<(), String> {
        let _guard = self.changes();
        self.stop(keep, runner)
    }

    pub fn configure_with_native(
        &self,
        config: &BackgroundConfig,
        runner: &dyn NativeRunner,
    ) -> Result<(), String> {
        let pending = self.changes();
        if config.enabled {
            if pending.is_some() {
                return Err("上次账号清理尚未完成".into());
            }
            let inner = self.lock();
            if matches!(
                inner.platform,
                BackgroundPlatform::Android | BackgroundPlatform::Ios
            ) {
                let ctx = inner.context.as_ref().ok_or("后台检查需要已同步的账号")?;
                if config
                    .scope
                    .as_ref()
                    .is_some_and(|scope| scope != &ctx.scope)
                {
                    return Err("后台配置与已同步账号不一致".into());
                }
            }
        }
        let json = serde_json::to_string(config).map_err(|e| format!("序列化配置失败: {e}"))?;
        self.configure(config)?;
        if let Some(Err(error)) = runner.configure_native(&json) {
            let _ = self.stop(true, runner);
            return Err(format!("更新系统调度失败: {error}"));
        }
        Ok(())
    }

    fn clear_target(
        &self,
        target: &str,
        pending: &mut Option<String>,
        runner: &dyn NativeRunner,
    ) -> Result<ClearContextResult, String> {
        let current = self.current_scope();
        let retry = pending.as_deref() == Some(target) && current.is_none();
        let stopped = if retry || (current.as_deref() == Some(target) && self.get_state().enabled) {
            self.stop(false, runner)
        } else {
            Ok(())
        };
        let local = self.clear_context(&Some(target.to_owned()));
        // 先前即使已经清理了 Rust 数据，也需按原 scope 重试原生台账/凭据清理。
        let native = runner.clear_context_native(target).unwrap_or(Ok(()));
        if stopped.is_err() || local.is_err() || native.is_err() {
            *pending = Some(target.to_owned());
        } else {
            *pending = None;
        }
        stopped?;
        native.map_err(|e| format!("native 清理失败: {e}"))?;
        local
    }

    pub fn clear_with_native(
        &self,
        scope: &Option<String>,
        runner: &dyn NativeRunner,
    ) -> Result<ClearContextResult, String> {
        let mut pending = self.changes();
        // 在删除上下文之前固定目标；前端登出默认只传 null。
        let target = scope.clone().or_else(|| self.current_scope());
        if let Some(old) = pending.clone() {
            let result = self.clear_target(&old, &mut pending, runner)?;
            if target.is_none() || target.as_ref() == Some(&old) {
                return Ok(result);
            }
        }
        match target {
            Some(target) => self.clear_target(&target, &mut pending, runner),
            None => self.clear_context(&None),
        }
    }

    pub fn sync_with_native(
        &self,
        ctx: &BackgroundContext,
        runner: &dyn NativeRunner,
    ) -> Result<(), String> {
        Self::validate_context(ctx)?;
        let json = serde_json::to_string(ctx).map_err(|e| format!("序列化 context 失败: {e}"))?;
        let mut pending = self.changes();
        if let Some(old) = pending.clone() {
            self.clear_target(&old, &mut pending, runner)?;
        }
        if let Some(old) = self.current_scope().filter(|scope| scope != &ctx.scope) {
            self.clear_target(&old, &mut pending, runner)?;
        }
        self.sync_context(ctx)?;
        if let Some(Err(error)) = runner.sync_context_native(&json) {
            let _ = self.clear_target(&ctx.scope, &mut pending, runner);
            return Err(format!("native 同步 context 失败: {error}"));
        }
        Ok(())
    }
}

#[cfg(test)]
mod tests;
