//! 只对本次诊断签发固定用途的设备持有证明；私钥不经过 IPC。
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine as _};
use mini_hbut_core::identity::device_key::DeviceKey;
use mini_hbut_core::school_verify::flow::device_id_for_key;
use sha2::{Digest, Sha256};

pub(super) fn sha(bytes: &[u8]) -> String {
    format!("{:x}", Sha256::digest(bytes))
}
fn jwk(x: &str) -> String {
    format!(r#"{{"kty":"OKP","crv":"Ed25519","x":"{}"}}"#, x)
}
fn canonical(
    device: &str,
    student: &str,
    key_hash: &str,
    nonce: &str,
    ts: i64,
    bundle_hash: &str,
) -> String {
    format!("diag-upload-v1|{device}|{student}|{key_hash}|{nonce}|{ts}|{bundle_hash}")
}
pub(super) struct Proof {
    pub device: String,
    pub jwk: String,
    pub key_hash: String,
    pub signature: String,
}
pub(super) fn proof(
    key: &DeviceKey,
    student: &str,
    nonce: &str,
    ts: i64,
    bundle_hash: &str,
) -> Proof {
    let device = device_id_for_key(key);
    let jwk = jwk(&key.public_jwk().x);
    let key_hash = sha(jwk.as_bytes());
    let msg = canonical(&device, student, &key_hash, nonce, ts, bundle_hash);
    let signature = URL_SAFE_NO_PAD.encode(key.sign(msg.as_bytes()));
    Proof {
        device,
        jwk,
        key_hash,
        signature,
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn fixed_jwk_hash_and_canonical_bytes() {
        let x = "AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA";
        assert_eq!(
            sha(jwk(x).as_bytes()),
            "eb9f5d0f8e7523053f76d9381f41a58ba00f851c6148668f1caa9c98a3b8169d"
        );
        assert_eq!(
            canonical("dev", "2510999999", "a", "b", 12, "d").as_bytes(),
            b"diag-upload-v1|dev|2510999999|a|b|12|d"
        );
    }
    #[test]
    fn ephemeral_key_proof_verifies() {
        let key = DeviceKey::generate();
        let hash = sha(b"example");
        let nonce = "0".repeat(32);
        let p = proof(&key, "2510999999", &nonce, 12, &hash);
        let raw: [u8; 64] = URL_SAFE_NO_PAD
            .decode(&p.signature)
            .unwrap()
            .try_into()
            .unwrap();
        assert_eq!(p.signature.len(), 86);
        key.verify(
            canonical(&p.device, "2510999999", &p.key_hash, &nonce, 12, &hash).as_bytes(),
            &raw,
        )
        .unwrap();
    }
}
