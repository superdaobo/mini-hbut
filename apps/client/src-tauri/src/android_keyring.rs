//! Android adapter for keyring v3. Entry names never become file names, log
//! messages or JNI parameters. Key unavailability is distinct from a missing entry.
use jni::objects::{JByteArray, JValue};
use keyring::credential::{Credential, CredentialApi, CredentialBuilderApi, CredentialPersistence};
use keyring::{Error, Result};
use sha2::{Digest, Sha256};
use std::any::Any;
use std::sync::Once;

const VAULT: &str = "com.hbut.mini.storage.AndroidVault";
const MAX_BYTES: u32 = 512 * 1024;

struct Builder;
struct Slot(String);

/// Install before the host reads any state. Without the native adapter, fail
/// explicitly instead of silently creating a zero-persistence mock entry.
pub fn install() {
    static REGISTER: Once = Once::new();
    REGISTER.call_once(|| keyring::set_default_credential_builder(Box::new(Builder)));
}

impl CredentialBuilderApi for Builder {
    fn build(&self, target: Option<&str>, service: &str, user: &str) -> Result<Box<Credential>> {
        if service.is_empty() || user.is_empty() {
            return Err(Error::Invalid("account".into(), "empty".into()));
        }
        let mut hash = Sha256::new();
        hash.update(b"mini-hbut/android-keyring/v1");
        for field in [Some(service), Some(user), target] {
            if let Some(field) = field {
                hash.update((field.len() as u64).to_be_bytes());
                hash.update(field.as_bytes());
            } else {
                hash.update(u64::MAX.to_be_bytes());
            }
        }
        Ok(Box::new(Slot(format!("{:x}", hash.finalize()))))
    }

    fn as_any(&self) -> &dyn Any {
        self
    }

    fn persistence(&self) -> CredentialPersistence {
        CredentialPersistence::UntilDelete
    }
}

fn unavailable(_: String) -> Error {
    Error::PlatformFailure("Android secure storage unavailable".into())
}

impl CredentialApi for Slot {
    fn set_secret(&self, secret: &[u8]) -> Result<()> {
        if secret.len() > MAX_BYTES as usize {
            return Err(Error::TooLong("secret".into(), MAX_BYTES));
        }
        hbut_android_runtime::call(|env, context| {
            let class = hbut_android_runtime::load_class(env, context, VAULT)?;
            let name = env.new_string(&self.0)?;
            let bytes = env.byte_array_from_slice(secret)?;
            env.call_static_method(
                class,
                "write",
                "(Landroid/content/Context;Ljava/lang/String;[B)V",
                &[
                    JValue::Object(context),
                    JValue::Object(&name),
                    JValue::Object(&bytes),
                ],
            )?
            .v()
        })
        .map_err(unavailable)
    }

    fn get_secret(&self) -> Result<Vec<u8>> {
        hbut_android_runtime::call(|env, context| {
            let class = hbut_android_runtime::load_class(env, context, VAULT)?;
            let name = env.new_string(&self.0)?;
            let result = env
                .call_static_method(
                    class,
                    "read",
                    "(Landroid/content/Context;Ljava/lang/String;)[B",
                    &[JValue::Object(context), JValue::Object(&name)],
                )?
                .l()?;
            if result.is_null() {
                return Ok(None);
            }
            let array = JByteArray::from(result);
            let value = env.convert_byte_array(&array)?;
            env.set_byte_array_region(&array, 0, &vec![0; value.len()])?;
            Ok(Some(value))
        })
        .map_err(unavailable)?
        .ok_or(Error::NoEntry)
    }

    fn delete_credential(&self) -> Result<()> {
        hbut_android_runtime::call(|env, context| {
            let class = hbut_android_runtime::load_class(env, context, VAULT)?;
            let name = env.new_string(&self.0)?;
            env.call_static_method(
                class,
                "remove",
                "(Landroid/content/Context;Ljava/lang/String;)V",
                &[JValue::Object(context), JValue::Object(&name)],
            )?
            .v()
        })
        .map_err(unavailable)
    }

    fn as_any(&self) -> &dyn Any {
        self
    }
}
