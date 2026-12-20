//! 超星「我评价的」只读接口。由 Rust 管理会话，不接收前端提供的目标 URL。

use std::{collections::HashSet, time::Duration};

use reqwest::{redirect::Policy, Client, RequestBuilder};
use serde::de::DeserializeOwned;
use serde::Deserialize;

use super::{EvalError, HbutClient};

const ORIGIN: &str = "https://newes.chaoxing.com";
const REFERER: &str = "https://newes.chaoxing.com/pj/frontv2/evaluateList/whatIEvaluated?_CP_=pj";
const LIST: &str = "/pj/newesReceptionV2/GetMyEvaluationList";
const TARGETS: &str = "/pj/newesReceptionV2/GetMyEvaluationQuestionnaireById";
const PAGE_SIZE: usize = 50;
const MAX_PAGES: usize = 20;
const MAX_BYTES: usize = 2 * 1024 * 1024;

#[derive(Deserialize)]
struct Reply<T> {
    status: bool,
    data: Option<Page<T>>,
}

#[derive(Deserialize)]
struct Page<T> {
    count: usize,
    list: Vec<T>,
}

fn parse_page<T: DeserializeOwned>(body: &[u8]) -> Result<Page<T>, EvalError> {
    let error = || {
        // 匿名访问时可能收到 HTTP 200 和一段登录提示，不能按空列表处理。
        let text = std::str::from_utf8(body).unwrap_or_default();
        if ["登录", "登陆", "passport2.chaoxing.com", "未授权"]
            .iter()
            .any(|word| text.contains(word))
        {
            EvalError::NeedLogin
        } else if text.contains("无权限") || text.contains("没有权限") {
            EvalError::Denied
        } else {
            EvalError::InvalidResponse
        }
    };
    let reply: Reply<T> = serde_json::from_slice(body).map_err(|_| error())?;
    if !reply.status {
        return Err(error());
    }
    reply.data.ok_or(EvalError::InvalidResponse)
}

async fn read_page<T: DeserializeOwned>(request: RequestBuilder) -> Result<Page<T>, EvalError> {
    let mut response = request.send().await.map_err(|_| EvalError::Unavailable)?;
    match response.status().as_u16() {
        200 => {}
        301..=303 | 307 | 308 | 401 => return Err(EvalError::NeedLogin),
        403 => return Err(EvalError::Denied),
        _ => return Err(EvalError::Unavailable),
    }
    let mut body = Vec::new();
    while let Some(chunk) = response.chunk().await.map_err(|_| EvalError::Unavailable)? {
        if body.len() + chunk.len() > MAX_BYTES {
            return Err(EvalError::InvalidResponse);
        }
        body.extend_from_slice(&chunk);
    }
    parse_page(&body)
}

pub(super) struct Api<'a> {
    http: Client,
    origin: &'a str,
}

impl Api<'static> {
    pub(super) fn new(client: &HbutClient) -> Result<Self, EvalError> {
        let http = Client::builder()
            .cookie_provider(client.cookie_jar.clone())
            .redirect(Policy::none())
            .https_only(true)
            .timeout(Duration::from_secs(10))
            .build()
            .map_err(|_| EvalError::Unavailable)?;
        Ok(Self {
            http,
            origin: ORIGIN,
        })
    }
}

impl Api<'_> {
    // 使用官网的“全部学期”选项，避免新学期切换时遗漏仍开放的评教。
    fn request(&self, survey: Option<u64>, page: usize) -> RequestBuilder {
        let path = if survey.is_some() { TARGETS } else { LIST };
        let req = self
            .http
            .get(format!("{}{path}", self.origin))
            .header("Referer", REFERER)
            .header("Accept", "application/json, text/plain, */*")
            .query(&[("pageIndex", page), ("pageSize", PAGE_SIZE)]);
        match survey {
            Some(id) => req.query(&[
                ("questionnaireId", id.to_string()),
                ("kw", String::new()),
                ("time", chrono::Utc::now().timestamp_millis().to_string()),
            ]),
            None => req.query(&[
                ("evaluateObjType", ""),
                ("semesterId", "-1"),
                ("title", ""),
                ("sort", "2"),
            ]),
        }
    }

    // 服务端可能限制实际页长。重复、缺页或总数变化时，拒绝把局部数据当作完整结果。
    pub(super) async fn read_all<T: DeserializeOwned>(
        &self,
        survey: Option<u64>,
        key: impl Fn(&T) -> u64,
    ) -> Result<Vec<T>, EvalError> {
        let mut items = Vec::new();
        let mut seen = HashSet::new();
        let mut total = None;
        for index in 1..=MAX_PAGES {
            let page: Page<T> = read_page(self.request(survey, index)).await?;
            if page.count > MAX_PAGES * PAGE_SIZE
                || total
                    .replace(page.count)
                    .is_some_and(|old| old != page.count)
                || page.list.len() > PAGE_SIZE
                || items.len() + page.list.len() > page.count
                || (page.list.is_empty() && page.count != 0)
            {
                return Err(EvalError::InvalidResponse);
            }
            for item in page.list {
                let id = key(&item);
                if id == 0 || !seen.insert(id) {
                    return Err(EvalError::InvalidResponse);
                }
                items.push(item);
            }
            if items.len() == page.count {
                return Ok(items);
            }
        }
        Err(EvalError::InvalidResponse)
    }
}

#[cfg(test)]
mod tests;
