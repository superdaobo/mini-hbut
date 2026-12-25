use crate::{
    delta::{reconstruct, MAX_CACHE},
    Build, Builtin, Error, Overlay, Release, Result, MAX_MANIFEST,
};
use serde::{Deserialize, Serialize};
use std::{
    fs::{self, File},
    io::{ErrorKind, Read, Write},
    path::{Path, PathBuf},
};
use tempfile::NamedTempFile;

const STATE_FILE: &str = "state.json";

/// seen 永不随回滚降低。good 是最后确认过的槽位，trial 仅存活于一次未确认的启动中。
#[derive(Default, Clone, Copy, Serialize, Deserialize)]
#[serde(deny_unknown_fields)]
struct State {
    seen: u64,
    good: Option<u64>,
    pending: Option<u64>,
    trial: Option<u64>,
    failed: Option<u64>,
}

#[derive(Clone, Copy, Debug, PartialEq, Eq, Serialize)]
pub struct Status {
    pub confirmed: Option<u64>,
    pub pending: Option<u64>,
    pub failed: Option<u64>,
}

impl State {
    fn status(&self) -> Status {
        Status {
            confirmed: self.good,
            pending: self.pending,
            failed: self.failed,
        }
    }

    fn accepts(&self, seq: u64) -> Result<()> {
        if seq <= self.seen {
            return Err(Error::Stale);
        }
        if self.trial.is_some() {
            return Err(Error::Busy);
        }
        Ok(())
    }
}

#[derive(Debug, Default)]
pub struct Boot {
    pub sequence: Option<u64>,
    pub needs_confirmation: bool,
    pub overlay: Option<Overlay>,
}

#[derive(Clone)]
pub struct Store {
    build: Build,
    dir: PathBuf,
}

impl Store {
    pub fn new(build: Build, root: &Path) -> Self {
        let dir = root.join(build.directory());
        Self { build, dir }
    }

    pub fn directory(&self) -> String {
        self.build.directory()
    }

    fn lock(&self) -> Result<File> {
        fs::create_dir_all(&self.dir)?;
        let file = File::options()
            .create(true)
            .truncate(false)
            .read(true)
            .write(true)
            .open(self.dir.join("writer.lock"))?;
        file.try_lock().map_err(|_| Error::Busy)?;
        Ok(file)
    }

    fn state(&self) -> Result<State> {
        let mut file = match File::open(self.dir.join(STATE_FILE)) {
            Ok(file) => file,
            Err(err) if err.kind() == ErrorKind::NotFound => return Ok(State::default()),
            Err(err) => return Err(err.into()),
        };
        let data = bounded(&mut file, 1024)?;
        let state: State = serde_json::from_slice(&data)?;
        if state.pending.is_some() && state.trial.is_some()
            || state
                .pending
                .or(state.trial)
                .is_some_and(|n| n != state.seen)
            || [state.pending, state.trial, state.good, state.failed]
                .into_iter()
                .flatten()
                .any(|n| n == 0 || n > state.seen)
        {
            return Err(Error::Invalid);
        }
        Ok(state)
    }

    fn write(&self, name: &str, chunks: &[&[u8]]) -> Result<()> {
        let mut file = NamedTempFile::new_in(&self.dir)?;
        for chunk in chunks {
            file.write_all(chunk)?;
        }
        file.as_file().sync_all()?;
        file.persist(self.dir.join(name))
            .map_err(|_| Error::Storage)?;
        #[cfg(unix)]
        File::open(&self.dir)?.sync_all()?;
        Ok(())
    }

    fn commit(&self, state: State) -> Result<()> {
        self.write(STATE_FILE, &[&serde_json::to_vec(&state)?])?;
        // 只有指针原子提交后才清理旧槽位。绝不按清单路径解包或递归删除目录。
        if let Ok(entries) = fs::read_dir(&self.dir) {
            let keep = [state.good, state.pending, state.trial];
            for entry in entries.flatten() {
                let name = entry.file_name();
                let Some(seq) = name
                    .to_str()
                    .and_then(|s| s.strip_suffix(".slot"))
                    .and_then(|s| s.parse::<u64>().ok())
                else {
                    continue;
                };
                if !keep.contains(&Some(seq))
                    && name == std::ffi::OsStr::new(&format!("{seq}.slot"))
                {
                    let _ = fs::remove_file(entry.path());
                }
            }
        }
        Ok(())
    }

    pub fn status(&self) -> Result<Status> {
        Ok(self.state()?.status())
    }

    /// 清单验签、版本和单调序号检查全部通过后，才允许下载补丁。
    pub fn candidate(&self, bytes: &[u8]) -> Result<Release> {
        let release = self.build.verify(bytes)?;
        self.state()?.accepts(release.sequence())?;
        Ok(release)
    }

    pub fn stage(&self, release: &Release, data: &[u8], builtin: &impl Builtin) -> Result<Status> {
        // 不信任调用方传来的其他构建或密钥验证过的对象。
        let release = self.candidate(&release.bytes)?;
        let seq = release.sequence();
        let cache = if release.filename().is_some() {
            Some(reconstruct(&release, data, builtin)?)
        } else if data.is_empty() {
            None
        } else {
            return Err(Error::Invalid);
        };
        // 网络、解压与差量重建均不占写锁，提交前再确认没有更新的发布抢先到达。
        let _lock = self.lock()?;
        let mut state = self.state()?;
        state.accepts(seq)?;
        state.seen = seq;
        state.failed = None;
        if let Some(cache) = cache {
            let prefix = (release.bytes.len() as u32).to_be_bytes();
            self.write(&format!("{seq}.slot"), &[&prefix, &release.bytes, &cache])?;
            state.pending = Some(seq);
        } else {
            // 签名撤回也是一次向前发布。正在使用的资源保留在内存中直到重启。
            state.good = None;
            state.pending = None;
        }
        self.commit(state)?;
        Ok(state.status())
    }

    fn load(&self, seq: u64, builtin: &impl Builtin) -> Result<Overlay> {
        let mut file = File::open(self.dir.join(format!("{seq}.slot")))?;
        let mut length = [0; 4];
        file.read_exact(&mut length)?;
        let length = u32::from_be_bytes(length) as usize;
        if length > MAX_MANIFEST {
            return Err(Error::Size);
        }
        let mut manifest = vec![0; length];
        file.read_exact(&mut manifest)?;
        let release = self.build.verify(&manifest)?;
        if release.sequence() != seq || release.filename().is_none() {
            return Err(Error::Stale);
        }
        Overlay::load(&release, &bounded(&mut file, MAX_CACHE)?, builtin)
    }

    fn confirmed(&self, mut state: State, builtin: &impl Builtin) -> Result<Boot> {
        if let Some(seq) = state.good {
            if let Ok(overlay) = self.load(seq, builtin) {
                return Ok(Boot {
                    sequence: Some(seq),
                    needs_confirmation: false,
                    overlay: Some(overlay),
                });
            }
            state.good = None;
            state.failed = Some(seq);
            self.commit(state)?;
        }
        Ok(Boot::default())
    }

    /// 先写试运行标记再提供资源。进程崩溃、断电或未收到首屏确认时，下次直接回退。
    pub fn boot(&self, builtin: &impl Builtin) -> Result<Boot> {
        if !self.dir.join(STATE_FILE).try_exists()? {
            return Ok(Boot::default());
        }
        let _lock = self.lock()?;
        let mut state = self.state()?;
        if let Some(seq) = state.trial.take() {
            state.failed = Some(seq);
            self.commit(state)?;
        }
        if let Some(seq) = state.pending.take() {
            state.trial = Some(seq);
            self.commit(state)?;
            if let Ok(overlay) = self.load(seq, builtin) {
                return Ok(Boot {
                    sequence: Some(seq),
                    needs_confirmation: true,
                    overlay: Some(overlay),
                });
            }
            state.trial = None;
            state.failed = Some(seq);
            self.commit(state)?;
        }
        self.confirmed(state, builtin)
    }

    pub fn confirm(&self, seq: u64) -> Result<()> {
        let _lock = self.lock()?;
        let mut state = self.state()?;
        if state.trial != Some(seq) {
            return Err(Error::Stale);
        }
        state.trial = None;
        state.good = Some(seq);
        self.commit(state)
    }

    /// 迟到的看门狗不得撤掉已确认或已更换的版本。
    pub fn timeout(&self, seq: u64, builtin: &impl Builtin) -> Result<Boot> {
        let _lock = self.lock()?;
        let mut state = self.state()?;
        if state.trial != Some(seq) {
            return Err(Error::Stale);
        }
        state.trial = None;
        state.failed = Some(seq);
        self.commit(state)?;
        self.confirmed(state, builtin)
    }
}

fn bounded(file: &mut File, limit: usize) -> Result<Vec<u8>> {
    let mut data = Vec::new();
    file.take(limit as u64 + 1).read_to_end(&mut data)?;
    if data.len() > limit {
        return Err(Error::Size);
    }
    Ok(data)
}
