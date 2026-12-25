use hbut_hotfix::{Error, Release, Store, MAX_MANIFEST};
use reqwest::{Client, StatusCode};
use std::time::Duration;

const ORIGINS: [&str; 2] = [
    "https://hbut.6661111.xyz/hotfix",
    "https://superdaobo.github.io/mini-hbut/hotfix",
];

#[cfg(test)]
mod tests;

async fn get(client: &Client, url: &str, limit: usize) -> Result<Option<Vec<u8>>, ()> {
    let mut response = client
        .get(url)
        .header(reqwest::header::CACHE_CONTROL, "no-cache")
        .header(reqwest::header::ACCEPT_ENCODING, "identity")
        .send()
        .await
        .map_err(|_| ())?;
    if response.status() == StatusCode::NOT_FOUND {
        return Ok(None);
    }
    if response.status() != StatusCode::OK
        || response.content_length().is_some_and(|n| n > limit as u64)
    {
        return Err(());
    }
    let mut data = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| ())? {
        if chunk.len() > limit.saturating_sub(data.len()) {
            return Err(());
        }
        data.extend_from_slice(&chunk);
    }
    Ok(Some(data))
}

async fn from_origin(
    store: &Store,
    client: &Client,
    origin: &str,
) -> Result<Option<(Release, Vec<u8>)>, ()> {
    let root = format!("{origin}/{}", store.directory());
    let Some(bytes) = get(client, &format!("{root}/latest.json"), MAX_MANIFEST).await? else {
        return Ok(None);
    };
    let release = match store.candidate(&bytes) {
        Ok(release) => release,
        Err(Error::Stale | Error::Busy) => return Ok(None),
        Err(_) => return Err(()),
    };
    let data = if let Some(name) = release.filename() {
        let data = get(client, &format!("{root}/{name}"), release.size())
            .await?
            .ok_or(())?;
        release.check_download(&data).map_err(|_| ())?;
        data
    } else {
        Vec::new()
    };
    Ok(Some((release, data)))
}

pub(super) async fn fetch(store: &Store) -> Result<Option<(Release, Vec<u8>)>, ()> {
    // 独立无会话客户端，不接触教务 Cookie、HTTP 桥令牌或用户数据，不跟随重定向。
    let client = Client::builder()
        .https_only(true)
        .redirect(reqwest::redirect::Policy::none())
        .connect_timeout(Duration::from_secs(4))
        .timeout(Duration::from_secs(12))
        .build()
        .map_err(|_| ())?;
    fetch_from(store, &client, &ORIGINS).await
}

async fn fetch_from(
    store: &Store,
    client: &Client,
    origins: &[&str],
) -> Result<Option<(Release, Vec<u8>)>, ()> {
    for origin in origins {
        if let Ok(result) = from_origin(store, client, origin).await {
            return Ok(result);
        }
    }
    Err(())
}
