use crate::{protocol::Release, Builtin, Error, Result};
use base64::{engine::general_purpose::URL_SAFE_NO_PAD, Engine};
use flate2::read::GzDecoder;
use serde::{Deserialize, Serialize};
use std::{collections::HashMap, io::Read};

const MAX_RECIPE: usize = 12 * 1024 * 1024;
pub(crate) const MAX_CACHE: usize = 12 * 1024 * 1024;
const MAX_CONTENT: usize = 8 * 1024 * 1024;
const MAX_FILES: usize = 384;
const MAX_PARTS: usize = 65_536;

/// 只认 Vite 根资源目录下一层带散列的脚本和样式，不允许 HTML、原生文件或子目录。
pub(crate) fn asset_path(path: &str) -> bool {
    let Some(name) = path.strip_prefix("/assets/") else {
        return false;
    };
    let Some(stem) = name
        .strip_suffix(".js")
        .or_else(|| name.strip_suffix(".css"))
    else {
        return false;
    };
    if !(10..=160).contains(&stem.len())
        || stem.starts_with('.')
        || stem.contains("..")
        || !stem
            .bytes()
            .all(|b| b.is_ascii_alphanumeric() || matches!(b, b'_' | b'.' | b'-'))
    {
        return false;
    }
    let split = stem.len() - 9;
    stem.as_bytes()[split] == b'-' && !stem[split + 1..].contains('.')
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Recipe {
    links: Vec<(String, String)>,
    changes: Vec<Change>,
}

#[derive(Deserialize)]
#[serde(deny_unknown_fields)]
struct Change {
    to: String,
    from: Option<String>,
    parts: Vec<Part>,
}

#[derive(Deserialize)]
#[serde(untagged)]
enum Part {
    Copy(usize, usize),
    Literal(String),
}

#[derive(Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct Cache {
    links: Vec<(String, String)>,
    files: Vec<(String, String)>,
}

#[derive(Debug)]
pub struct Overlay(HashMap<String, Vec<u8>>);

impl Overlay {
    pub fn get(&self, name: &str) -> Option<&[u8]> {
        self.0.get(name).map(Vec::as_slice)
    }

    /// 每次冷启动重新验签并核对整份缓存，之后只从不可变内存提供资源。
    pub(crate) fn load(release: &Release, data: &[u8], builtin: &impl Builtin) -> Result<Self> {
        if data.len() > MAX_CACHE {
            return Err(Error::Size);
        }
        release.check_output(data)?;
        let cache: Cache = serde_json::from_slice(data)?;
        if !(1..=MAX_FILES).contains(&cache.files.len()) || !(1..=32).contains(&cache.links.len()) {
            return Err(Error::Invalid);
        }
        let mut files = HashMap::new();
        for (name, contents) in cache.files {
            if !asset_path(&name)
                || builtin.read(&name).is_some()
                || files.insert(name, contents.into_bytes()).is_some()
            {
                return Err(Error::Invalid);
            }
        }
        let bytes = builtin.read("/index.html").ok_or(Error::WrongBuild)?;
        let mut html = String::from_utf8(bytes).map_err(|_| Error::WrongBuild)?;
        // 只替换内置入口中的资源引用。保留 Tauri 注入的 CSP 标记和所有内联脚本。
        for (old, new) in cache.links {
            if !asset_path(&old)
                || !files.contains_key(&new)
                || old.ends_with(".js") != new.ends_with(".js")
                || builtin.read(&old).is_none()
            {
                return Err(Error::Invalid);
            }
            let quoted = format!("\"{old}\"");
            if !html.contains(&format!("src={quoted}")) && !html.contains(&format!("href={quoted}"))
            {
                return Err(Error::WrongBuild);
            }
            for attr in ["src", "href"] {
                html = html.replace(&format!("{attr}={quoted}"), &format!("{attr}=\"{new}\""));
            }
        }
        files.insert("/index.html".to_owned(), html.into_bytes());
        Ok(Self(files))
    }
}

/// 补丁只描述“复制安装包中的区段”和“插入新字节”。先验证压缩数据，重建后再校验目标摘要。
pub(crate) fn reconstruct(
    release: &Release,
    data: &[u8],
    builtin: &impl Builtin,
) -> Result<Vec<u8>> {
    release.check_download(data)?;
    let mut raw = Vec::new();
    GzDecoder::new(data)
        .take(MAX_RECIPE as u64 + 1)
        .read_to_end(&mut raw)
        .map_err(|_| Error::Invalid)?;
    if raw.len() > MAX_RECIPE {
        return Err(Error::Size);
    }
    let recipe: Recipe = serde_json::from_slice(&raw)?;
    drop(raw);
    if !(1..=MAX_FILES).contains(&recipe.changes.len()) {
        return Err(Error::Size);
    }
    let mut cache = Cache {
        links: recipe.links,
        files: Vec::with_capacity(recipe.changes.len()),
    };
    let mut bytes_left = MAX_CONTENT;
    let mut parts_left = MAX_PARTS;
    for change in recipe.changes {
        if !asset_path(&change.to) {
            return Err(Error::Invalid);
        }
        let source = match change.from {
            Some(name) if asset_path(&name) => builtin.read(&name).ok_or(Error::WrongBuild)?,
            Some(_) => return Err(Error::Invalid),
            None => Vec::new(),
        };
        parts_left = parts_left
            .checked_sub(change.parts.len())
            .ok_or(Error::Size)?;
        let mut file = Vec::new();
        for part in change.parts {
            let literal;
            let chunk = match part {
                Part::Copy(start, length) => {
                    let end = start.checked_add(length).ok_or(Error::Invalid)?;
                    source.get(start..end).ok_or(Error::Invalid)?
                }
                Part::Literal(value) => {
                    literal = URL_SAFE_NO_PAD.decode(value).map_err(|_| Error::Invalid)?;
                    &literal[..]
                }
            };
            bytes_left = bytes_left.checked_sub(chunk.len()).ok_or(Error::Size)?;
            file.extend_from_slice(chunk);
        }
        cache.files.push((
            change.to,
            String::from_utf8(file).map_err(|_| Error::Invalid)?,
        ));
    }
    let encoded = serde_json::to_vec(&cache)?;
    Overlay::load(release, &encoded, builtin)?;
    Ok(encoded)
}
