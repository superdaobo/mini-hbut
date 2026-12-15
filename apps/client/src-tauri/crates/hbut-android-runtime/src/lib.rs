//! Shared, process-scoped Android access. Never store an Activity or a thread-local JNIEnv.
use jni::objects::{GlobalRef, JClass, JObject, JValue};
use jni::{JNIEnv, JavaVM};
use std::sync::OnceLock;

struct Android {
    vm: JavaVM,
    context: GlobalRef,
}

static ANDROID: OnceLock<Android> = OnceLock::new();

/// The Activity can be recreated while Android keeps the process running.
pub fn initialize(env: &mut JNIEnv<'_>, activity: &JObject<'_>) -> jni::errors::Result<()> {
    if ANDROID.get().is_some() {
        return Ok(());
    }
    let app = env
        .call_method(
            activity,
            "getApplicationContext",
            "()Landroid/content/Context;",
            &[],
        )?
        .l()?;
    if app.is_null() {
        return Err(jni::errors::Error::NullPtr("ApplicationContext"));
    }
    let state = Android {
        vm: env.get_java_vm()?,
        context: env.new_global_ref(app)?,
    };
    let _ = ANDROID.set(state);
    Ok(())
}

/// Attach worker threads only for the duration of a call. Existing JVM threads
/// also need a local frame, otherwise arrays/strings accumulate until detach.
pub fn with_context<T>(
    action: impl FnOnce(&mut JNIEnv<'_>, &JObject<'static>) -> Result<T, String>,
) -> Result<T, String> {
    let state = ANDROID.get().ok_or("Android 应用上下文未初始化")?;
    let mut env = state
        .vm
        .attach_current_thread()
        .map_err(|_| "无法连接 Android 运行时")?;
    let result = env.with_local_frame(64, |env| -> jni::errors::Result<_> {
        Ok(action(env, state.context.as_obj()))
    });
    if env.exception_check().unwrap_or(true) {
        let _ = env.exception_clear();
        return Err("Android 原生调用失败".into());
    }
    result.map_err(|_| "无法建立 Android 本地引用区".to_string())?
}

/// Native worker threads do not inherit the app's class loader.
pub fn load_class<'local>(
    env: &mut JNIEnv<'local>,
    context: &JObject<'_>,
    name: &str,
) -> jni::errors::Result<JClass<'local>> {
    let loader = env
        .call_method(context, "getClassLoader", "()Ljava/lang/ClassLoader;", &[])?
        .l()?;
    let class_name = env.new_string(name)?;
    Ok(JClass::from(
        env.call_method(
            loader,
            "loadClass",
            "(Ljava/lang/String;)Ljava/lang/Class;",
            &[JValue::Object(&class_name)],
        )?
        .l()?,
    ))
}

/// For adapters that directly return JNI errors. Never log arguments or stack traces.
pub fn call<T>(
    action: impl FnOnce(&mut JNIEnv<'_>, &JObject<'static>) -> jni::errors::Result<T>,
) -> Result<T, String> {
    with_context(|env, context| {
        action(env, context).map_err(|_| "Android JNI 调用失败".to_string())
    })
}

#[cfg(test)]
mod tests {
    #[test]
    fn unavailable_before_host_setup() {
        let result = super::call(|_, _| Ok(()));
        assert!(result.is_err());
    }
}
