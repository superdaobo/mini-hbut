//! 模块压缩包按块写入同一文件系统的临时文件。校验通过前不触碰已安装版本。
use super::{archive::MAX_DOWNLOAD, resolve_local_dev_module_file_from_url};
use sha2::{Digest, Sha256};
use std::path::Path;
use std::time::Duration;
use tempfile::{NamedTempFile, TempPath};
use tokio::io::{AsyncReadExt, AsyncWriteExt, BufWriter};

const BUFFER_BYTES: usize = 64 * 1024;

struct Transfer {
    sink: BufWriter<tokio::fs::File>,
    path: TempPath,
    hash: Sha256,
    count: u64,
}

impl Transfer {
    async fn start(parent: &Path) -> Result<Self, String> {
        let parent = parent.to_path_buf();
        let temp = tokio::task::spawn_blocking(move || {
            std::fs::create_dir_all(&parent)?;
            NamedTempFile::new_in(parent)
        })
        .await
        .map_err(|e| e.to_string())?
        .map_err(|e| format!("创建模块暂存文件失败: {e}"))?;
        let (file, path) = temp.into_parts();
        Ok(Self {
            sink: BufWriter::with_capacity(BUFFER_BYTES, tokio::fs::File::from_std(file)),
            path,
            hash: Sha256::new(),
            count: 0,
        })
    }

    async fn append(&mut self, chunk: &[u8]) -> Result<(), String> {
        if chunk.len() as u64 > MAX_DOWNLOAD - self.count {
            return Err("模块压缩包过大".into());
        }
        self.sink
            .write_all(chunk)
            .await
            .map_err(|e| format!("暂存模块失败: {e}"))?;
        self.hash.update(chunk);
        self.count += chunk.len() as u64;
        Ok(())
    }

    async fn finish(
        mut self,
        expected_sha: &str,
        expected_size: u64,
    ) -> Result<(NamedTempFile, String), String> {
        if self.count == 0 || (expected_size != 0 && self.count != expected_size) {
            return Err("模块压缩包长度与清单不符".into());
        }
        let actual = format!("{:x}", self.hash.finalize());
        if !expected_sha.is_empty() && !actual.eq_ignore_ascii_case(expected_sha) {
            return Err("模块压缩包校验失败".into());
        }
        self.sink
            .flush()
            .await
            .map_err(|e| format!("保存模块失败: {e}"))?;
        let file = self.sink.into_inner().into_std().await;
        Ok((NamedTempFile::from_parts(file, self.path), actual))
    }

    async fn copy_local(&mut self, path: &Path) -> Result<(), String> {
        let mut file = tokio::fs::File::open(path)
            .await
            .map_err(|e| e.to_string())?;
        let mut buffer = vec![0; BUFFER_BYTES];
        loop {
            let count = file.read(&mut buffer).await.map_err(|e| e.to_string())?;
            if count == 0 {
                return Ok(());
            }
            self.append(&buffer[..count]).await?;
        }
    }

    async fn copy_remote(&mut self, client: &reqwest::Client, url: &str) -> Result<(), String> {
        let mut response = client
            .get(url)
            .send()
            .await
            .map_err(|e| format!("下载模块压缩包失败: {}", e.without_url()))?;
        if !response.status().is_success() {
            return Err(format!(
                "下载模块压缩包失败 HTTP {}",
                response.status().as_u16()
            ));
        }
        if response.content_length().is_some_and(|n| n > MAX_DOWNLOAD) {
            return Err("模块压缩包过大".into());
        }
        while let Some(chunk) = response.chunk().await.map_err(|_| "读取模块压缩包失败")? {
            self.append(&chunk).await?;
        }
        Ok(())
    }
}

pub(super) async fn fetch(
    parent: &Path,
    urls: &[String],
    expected_sha: &str,
    expected_size: u64,
) -> Result<(NamedTempFile, String), String> {
    if expected_size > MAX_DOWNLOAD {
        return Err("模块压缩包过大".into());
    }
    let client = reqwest::Client::builder()
        .timeout(Duration::from_secs(30))
        .build()
        .map_err(|e| format!("创建模块下载客户端失败: {e}"))?;
    let mut last_error = "模块 package_url 为空，无法准备本地包".to_string();
    for url in urls {
        let mut transfer = Transfer::start(parent).await?;
        let copied = match resolve_local_dev_module_file_from_url(url) {
            Some(path) => transfer.copy_local(&path).await,
            None => transfer.copy_remote(&client, url).await,
        };
        if let Err(error) = copied {
            last_error = error;
            continue;
        }
        match transfer.finish(expected_sha, expected_size).await {
            Ok(bundle) => return Ok(bundle),
            Err(error) => last_error = error,
        }
    }
    Err(last_error)
}

#[cfg(test)]
mod tests {
    use super::*;

    #[tokio::test]
    async fn stages_binary_chunks_and_cleans_up_on_failure() {
        let dir = tempfile::tempdir().unwrap();
        let payload = vec![123_u8; BUFFER_BYTES * 2 + 13];
        let sha = super::super::sha256_hex(&payload);
        let mut transfer = Transfer::start(dir.path()).await.unwrap();
        for chunk in payload.chunks(787) {
            transfer.append(chunk).await.unwrap();
        }
        let (temp, actual) = transfer.finish(&sha, payload.len() as u64).await.unwrap();
        assert_eq!(sha, actual);
        assert_eq!(std::fs::read(temp.path()).unwrap(), payload);
        drop(temp);
        for (hash, size) in [("wrong", 7), ("", 8)] {
            let mut transfer = Transfer::start(dir.path()).await.unwrap();
            transfer.append(b"fixture").await.unwrap();
            assert!(transfer.finish(hash, size).await.is_err());
        }
        assert_eq!(dir.path().read_dir().unwrap().count(), 0);
    }

    #[tokio::test]
    async fn bounds_incoming_data_without_trusting_the_length_header() {
        let dir = tempfile::tempdir().unwrap();
        let mut transfer = Transfer::start(dir.path()).await.unwrap();
        transfer.count = MAX_DOWNLOAD - 1;
        transfer.append(b"a").await.unwrap();
        assert!(transfer.append(b"b").await.is_err());
        assert!(fetch(dir.path(), &[], "", MAX_DOWNLOAD + 1).await.is_err());
    }
}
