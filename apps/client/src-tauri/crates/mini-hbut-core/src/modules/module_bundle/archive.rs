//! 在同一文件系统内准备完整包，校验通过后再替换现有版本。
use super::{locate_entry_path, write_cache_metadata, ModuleBundleCacheMetadata, CACHE_META_FILE};
use sha2::{Digest, Sha256};
use std::collections::HashSet;
use std::fs::{self, File};
use std::io::{self, BufReader, Read, Seek, Write};
use std::path::Path;
use std::sync::Mutex;

const MAX_ENTRIES: usize = 512;
const MAX_ENTRY_BYTES: u64 = 16 * 1024 * 1024;
const MAX_TOTAL_BYTES: u64 = 64 * 1024 * 1024;
pub(super) const MAX_DOWNLOAD: u64 = 65 * 1024 * 1024;

pub(super) fn is_public_path(path: &str) -> bool {
    !path.eq_ignore_ascii_case("bundle.zip")
        && !path.eq_ignore_ascii_case(CACHE_META_FILE)
        && path.split('/').all(|part| {
            !part.is_empty()
                && !part.ends_with(['.', ' '])
                && !part.contains(['\\', ':'])
                && !part.chars().any(char::is_control)
        })
}

fn visit_files<R: Read + Seek>(
    input: R,
    mut handle: impl FnMut(&Path, &mut dyn Read, u64) -> Result<(), String>,
) -> Result<(), String> {
    let mut archive =
        zip::ZipArchive::new(input).map_err(|e| format!("解析模块压缩包失败: {e}"))?;
    if archive.len() > MAX_ENTRIES {
        return Err(format!("模块压缩包条目过多（> {MAX_ENTRIES}）"));
    }
    let mut total = 0_u64;
    let mut names = HashSet::new();
    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取模块条目失败: {e}"))?;
        let size = entry.size();
        if size > MAX_ENTRY_BYTES {
            return Err("模块压缩包条目过大".into());
        }
        total += size;
        if total > MAX_TOTAL_BYTES {
            return Err("模块解压总量超限".into());
        }
        let raw = entry
            .name()
            .map_err(|e| format!("解码压缩包条目名称失败: {e}"))?;
        let name = raw.strip_suffix('/').unwrap_or(&raw);
        if !is_public_path(name)
            || !names.insert(name.to_lowercase())
            || entry.enclosed_name().is_none()
        {
            return Err("模块文件路径无效或重复".into());
        }
        if raw.ends_with('/') {
            continue;
        }
        let name = name.to_owned();
        // 实际读取量也要受限，即使归档元数据与内容不一致。
        handle(Path::new(&name), &mut entry.by_ref().take(size + 1), size)?;
    }
    Ok(())
}

fn extract(root: &Path, mut file: File) -> Result<(), String> {
    file.rewind().map_err(|e| e.to_string())?;
    visit_files(BufReader::new(file), |relative, reader, size| {
        let output = root.join(relative);
        if let Some(parent) = output.parent() {
            fs::create_dir_all(parent).map_err(|e| format!("创建模块目录失败: {e}"))?;
        }
        let mut file = File::create_new(output).map_err(|e| format!("创建模块文件失败: {e}"))?;
        let count = io::copy(reader, &mut file).map_err(|e| format!("读取模块文件失败: {e}"))?;
        if count != size {
            return Err("模块实际解包长度不符".into());
        }
        file.flush().map_err(|e| format!("保存模块文件失败: {e}"))
    })?;
    Ok(())
}

fn digest(reader: &mut dyn Read) -> Result<(u64, [u8; 32]), String> {
    let mut hash = Sha256::new();
    let count = io::copy(reader, &mut hash).map_err(|e| e.to_string())?;
    Ok((count, hash.finalize().into()))
}

/// 缓存只允许普通文件和目录。Windows 的联接点也是重解析点。
fn plain_metadata(path: &Path) -> Result<fs::Metadata, String> {
    let meta = fs::symlink_metadata(path).map_err(|e| e.to_string())?;
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        const FILE_ATTRIBUTE_REPARSE_POINT: u32 = 0x400;
        if meta.file_attributes() & FILE_ATTRIBUTE_REPARSE_POINT != 0 {
            return Err("缓存目录不能包含重解析点".into());
        }
    }
    if !meta.is_file() && !meta.is_dir() {
        return Err("缓存目录包含非普通文件".into());
    }
    Ok(meta)
}

pub(super) fn read_metadata(root: &Path) -> Option<ModuleBundleCacheMetadata> {
    if !plain_metadata(root).ok()?.is_dir() {
        return None;
    }
    let path = root.join(CACHE_META_FILE);
    let meta = plain_metadata(&path).ok()?;
    if !meta.is_file() || meta.len() > MAX_ENTRY_BYTES {
        return None;
    }
    let mut bytes = Vec::new();
    File::open(path)
        .ok()?
        .take(MAX_ENTRY_BYTES + 1)
        .read_to_end(&mut bytes)
        .ok()?;
    if bytes.len() as u64 != meta.len() {
        return None;
    }
    serde_json::from_slice(&bytes).ok()
}

/// 先按预算枚举目录，避免递归、跟随链接或按压缩包提供的路径直接读取未知文件。
fn index_cache(root: &Path) -> Result<HashSet<std::path::PathBuf>, String> {
    if !plain_metadata(root)?.is_dir() {
        return Err("缓存目录异常".into());
    }
    let mut files = HashSet::new();
    let mut pending = vec![root.to_path_buf()];
    let mut budget = MAX_ENTRIES * 4;
    while let Some(dir) = pending.pop() {
        for entry in fs::read_dir(dir).map_err(|e| e.to_string())? {
            if budget == 0 {
                return Err("缓存条目过多".into());
            }
            budget -= 1;
            let path = entry.map_err(|e| e.to_string())?.path();
            let meta = plain_metadata(&path)?;
            if meta.is_dir() {
                pending.push(path);
                continue;
            }
            let relative = path.strip_prefix(root).map_err(|e| e.to_string())?;
            if relative != Path::new(CACHE_META_FILE) && relative != Path::new("bundle.zip") {
                files.insert(relative.to_owned());
            }
        }
    }
    Ok(files)
}

/// 摘要只证明原始 ZIP 未变。复用同一文件句柄逐项核对，不把整个压缩包读入内存。
pub(super) fn verify_cached(root: &Path, expected: &str) -> Result<(), String> {
    let mut files = index_cache(root)?;
    let path = root.join("bundle.zip");
    let meta = plain_metadata(&path)?;
    if !meta.is_file() || meta.len() > MAX_DOWNLOAD {
        return Err("缓存压缩包异常".into());
    }
    let mut archive = BufReader::new(File::open(path).map_err(|e| e.to_string())?);
    let mut hash = Sha256::new();
    let count = io::copy(&mut archive.by_ref().take(MAX_DOWNLOAD + 1), &mut hash)
        .map_err(|e| e.to_string())?;
    if count != meta.len() || !format!("{:x}", hash.finalize()).eq_ignore_ascii_case(expected) {
        return Err("模块包摘要不匹配".into());
    }
    archive.rewind().map_err(|e| e.to_string())?;
    visit_files(archive, |relative, reader, size| {
        if !files.remove(relative) {
            return Err("解包缓存缺少签名文件".into());
        }
        let file = File::open(root.join(relative)).map_err(|e| e.to_string())?;
        let original = digest(reader)?;
        if original.0 != size || original != digest(&mut file.take(size + 1))? {
            return Err("解包缓存与签名内容不符".into());
        }
        Ok(())
    })?;
    if !files.is_empty() {
        return Err("缓存存在未签名文件".into());
    }
    Ok(())
}

pub(super) fn install(
    dest: &Path,
    bundle: tempfile::NamedTempFile,
    requested: &str,
    mut metadata: ModuleBundleCacheMetadata,
    finalize: impl FnOnce() -> Result<(), String>,
) -> Result<String, String> {
    // DrvFS may no longer resolve metadata through an open handle after persist
    // renames the file. Check the size first and extract from that same handle.
    if bundle
        .as_file()
        .metadata()
        .map_err(|e| format!("读取模块包大小失败: {e}"))?
        .len()
        > MAX_DOWNLOAD
    {
        return Err("模块压缩包过大".into());
    }
    let parent = dest.parent().ok_or("模块缓存目录异常")?;
    fs::create_dir_all(parent).map_err(|e| e.to_string())?;
    let workspace = tempfile::Builder::new()
        .prefix(".module-stage-")
        .tempdir_in(parent)
        .map_err(|e| format!("创建临时目录失败: {e}"))?;
    let next = workspace.path().join("next");
    let old = workspace.path().join("previous");
    fs::create_dir(&next).map_err(|e| e.to_string())?;
    let file = bundle
        .persist(next.join("bundle.zip"))
        .map_err(|e| format!("保存模块压缩包失败: {e}"))?;
    extract(&next, file)?;
    let entry = locate_entry_path(&next, requested)?;
    if metadata.manifest.is_some() && entry != requested && entry != format!("site/{requested}") {
        return Err("签名入口不存在".into());
    }
    metadata.entry_path.clone_from(&entry);
    write_cache_metadata(&next, &metadata)?;

    // 只串行化短暂的目录切换，下载、计算摘要和解包互不阻塞。
    static COMMIT: Mutex<()> = Mutex::new(());
    let _guard = COMMIT.lock().unwrap_or_else(|err| err.into_inner());
    let previous = dest.exists();
    if previous {
        fs::rename(dest, &old).map_err(|e| format!("保留旧模块失败: {e}"))?;
    }
    let replaced = fs::rename(&next, dest).map_err(|e| format!("切换模块目录失败: {e}"));
    let switched = replaced.is_ok();
    if let Err(err) = replaced.and_then(|_| finalize()) {
        if (switched && fs::rename(dest, &next).is_err())
            || (previous && fs::rename(&old, dest).is_err())
        {
            // 不清理唯一可恢复的备份。
            let _ = workspace.keep();
            return Err(format!("{err}，旧版本已保留在暂存目录"));
        }
        return Err(err);
    }
    Ok(entry)
}
