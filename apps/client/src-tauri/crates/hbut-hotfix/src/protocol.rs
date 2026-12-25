use crate::{delta::asset_path, digest, Error, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use ed25519_dalek::{Signature, VerifyingKey};
use serde::Deserialize;

pub const MAX_MANIFEST: usize = 4096;
pub const MAX_DOWNLOAD: usize = 2 * 1024 * 1024;
const DOMAIN: &[u8] = b"mini-hbut-shell-v1\n";
const MAX_SEQ: u64 = (1 << 53) - 1;

#[derive(Clone)]
pub struct Build {
    platform: String,
    version: String,
    base: String,
    key: VerifyingKey,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Envelope {
    payload: String,
    signature: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "lowercase")]
enum Action {
    Apply,
    Revoke,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Manifest {
    platform: String,
    version: String,
    base: String,
    seq: u64,
    action: Action,
    size: usize,
    sha256: String,
    output_sha256: String,
}

/// 只能通过 Build::verify 创建，网络层不能自行拼出已验证的发布记录。
pub struct Release {
    pub(crate) bytes: Vec<u8>,
    manifest: Manifest,
}

fn decode(value: &str) -> Result<Vec<u8>> {
    URL_SAFE_NO_PAD.decode(value).map_err(|_| Error::Invalid)
}

fn is_digest(value: &str) -> bool {
    value.len() == 64
        && value
            .bytes()
            .all(|b| b.is_ascii_digit() || matches!(b, b'a'..=b'f'))
}

impl Build {
    /// 基准取自编译进程序的 Vite 内容散列文件名，启动时无需解压全部内置资源。
    pub fn new<'a>(
        platform: &str,
        version: &str,
        paths: impl IntoIterator<Item = &'a str>,
        public_key: &str,
    ) -> Result<Self> {
        if !matches!(platform, "windows-x86_64" | "android-aarch64")
            || version.is_empty()
            || version.len() > 48
            || !version
                .bytes()
                .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'.' | b'-'))
            || !version.as_bytes()[0].is_ascii_digit()
        {
            return Err(Error::WrongBuild);
        }
        let mut names: Vec<_> = paths.into_iter().filter(|s| asset_path(s)).collect();
        if names.is_empty() {
            return Err(Error::WrongBuild);
        }
        names.sort_unstable();
        let raw: [u8; 32] = decode(public_key)?
            .try_into()
            .map_err(|_| Error::Signature)?;
        let key = VerifyingKey::from_bytes(&raw).map_err(|_| Error::Signature)?;
        if key.is_weak() {
            return Err(Error::Signature);
        }
        Ok(Self {
            platform: platform.to_owned(),
            version: version.to_owned(),
            base: digest(names.join("\n").as_bytes()),
            key,
        })
    }

    pub fn directory(&self) -> String {
        format!("v1/{}/{}/{}", self.platform, self.version, self.base)
    }

    pub fn verify(&self, bytes: &[u8]) -> Result<Release> {
        if bytes.len() > MAX_MANIFEST {
            return Err(Error::Size);
        }
        let envelope: Envelope = serde_json::from_slice(bytes)?;
        let payload = decode(&envelope.payload)?;
        let signature =
            Signature::from_slice(&decode(&envelope.signature)?).map_err(|_| Error::Signature)?;
        self.key
            .verify_strict(&[DOMAIN, &payload].concat(), &signature)
            .map_err(|_| Error::Signature)?;
        let manifest: Manifest = serde_json::from_slice(&payload)?;
        if manifest.platform != self.platform
            || manifest.version != self.version
            || manifest.base != self.base
        {
            return Err(Error::WrongBuild);
        }
        if !(1..=MAX_SEQ).contains(&manifest.seq) {
            return Err(Error::Invalid);
        }
        match manifest.action {
            Action::Apply => {
                if !(1..=MAX_DOWNLOAD).contains(&manifest.size)
                    || !is_digest(&manifest.sha256)
                    || !is_digest(&manifest.output_sha256)
                {
                    return Err(Error::Invalid);
                }
            }
            Action::Revoke => {
                if manifest.size != 0
                    || !manifest.sha256.is_empty()
                    || !manifest.output_sha256.is_empty()
                {
                    return Err(Error::Invalid);
                }
            }
        }
        Ok(Release {
            bytes: bytes.to_vec(),
            manifest,
        })
    }
}

impl Release {
    pub fn sequence(&self) -> u64 {
        self.manifest.seq
    }

    pub fn size(&self) -> usize {
        self.manifest.size
    }

    /// 地址由宿主固定，清单只能决定内容散列，不能指定主机、端口或路径。
    pub fn filename(&self) -> Option<String> {
        matches!(self.manifest.action, Action::Apply)
            .then(|| format!("{}.bin", self.manifest.sha256))
    }

    /// 校验应用补丁的下载内容，供客户端在选定镜像前调用。入库重建时仍会独立复核。
    pub fn check_download(&self, data: &[u8]) -> Result<()> {
        if data.len() != self.size() || digest(data) != self.manifest.sha256 {
            return Err(Error::Integrity);
        }
        Ok(())
    }

    pub(crate) fn check_output(&self, data: &[u8]) -> Result<()> {
        if digest(data) != self.manifest.output_sha256 {
            return Err(Error::Integrity);
        }
        Ok(())
    }
}
