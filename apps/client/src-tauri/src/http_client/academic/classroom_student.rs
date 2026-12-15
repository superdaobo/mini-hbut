//! 学生教务菜单中的「空教室查询」。页面提供楼栋，jqGrid 按时段返回教室。
use super::super::{
    looks_like_academic_login_url, looks_like_academic_maintenance_url, HbutClient,
};
use super::classroom_query::{student_building_key, ClassroomQuery};
use reqwest::{Client, RequestBuilder};
use scraper::{Html, Selector};
use serde_json::{json, Value};
use std::collections::HashSet;
use std::future::Future;

#[cfg(test)]
mod tests;

pub(super) const PAGE_PATH: &str = "/admin/xsd/pkgl/kjscx/kjscx";
pub(super) const QUERY_PATH: &str = "/admin/xsd/pkgl/kjscx/getKxjscx";

#[derive(Debug, thiserror::Error, PartialEq, Eq)]
pub(crate) enum QueryError {
    #[error("会话已过期，请重新登录")]
    Login,
    #[error("当前账号没有空教室查询权限")]
    Denied,
    #[error("教务系统未能处理空教室查询，请稍后重试")]
    Rejected,
    #[error("无法核实教务系统返回的教室信息，请稍后重试")]
    Unexpected,
    #[error("空教室服务暂时不可用，请稍后重试")]
    Unavailable,
}

impl QueryError {
    fn payload(self) -> Value {
        let mut result = json!({"success":false, "error": self.to_string()});
        match self {
            Self::Login => result["need_login"] = json!(true),
            Self::Denied => result["availability"] = json!("unauthorized"),
            Self::Rejected => result["error_code"] = json!("classroom_rejected"),
            Self::Unexpected => result["error_code"] = json!("classroom_response"),
            Self::Unavailable => result["error_code"] = json!("classroom_unavailable"),
        }
        result
    }
}

// 仅向前端发送本地错误分类，避免原样显示学校返回的网页、地址或异常信息。
async fn response_text(request: RequestBuilder, path: &str) -> Result<String, QueryError> {
    let response = request.send().await.map_err(|_| QueryError::Unavailable)?;
    let url = response.url();
    if looks_like_academic_login_url(url.as_str()) {
        return Err(QueryError::Login);
    }
    if looks_like_academic_maintenance_url(url.as_str()) {
        return Err(QueryError::Unavailable);
    }
    match response.status().as_u16() {
        401 | 403 => return Err(QueryError::Denied),
        408 | 429 | 500.. => return Err(QueryError::Unavailable),
        400..=499 => return Err(QueryError::Rejected),
        200 if url.path() == path => {}
        _ => return Err(QueryError::Unexpected),
    }
    let body = response.text().await.map_err(|_| QueryError::Unavailable)?;
    if body.trim_start().starts_with('<') && body.contains("pwdEncryptSalt") {
        return Err(QueryError::Login);
    }
    Ok(body)
}

/// 旧版 Rust 调用方只持有 Client，未指定学期首日时仍按同一份学生校历选择周次。
pub(crate) async fn current_week(
    client: &Client,
    base: &str,
    semester: &str,
) -> Result<i32, QueryError> {
    if !super::calendar::is_valid_semester_label(semester) {
        return Err(QueryError::Rejected);
    }
    let path = super::calendar::STUDENT_CALENDAR_DATA_PATH.replace("{xnxq}", semester);
    let body = response_text(client.get(format!("{base}{path}")), &path).await?;
    let mut data = serde_json::from_str(&body).map_err(|_| QueryError::Unexpected)?;
    HbutClient::normalize_calendar_week_numbers(&mut data);
    let today = chrono::Local::now().date_naive();
    let summary =
        HbutClient::build_calendar_summary(semester, &data, today).ok_or(QueryError::Unexpected)?;
    if !summary.is_in_semester || today < summary.start_date {
        return Err(QueryError::Rejected);
    }
    Ok(summary.current_week)
}

pub(crate) async fn buildings(client: &Client, base: &str) -> Result<Vec<Value>, QueryError> {
    let request = client
        .get(format!("{base}{PAGE_PATH}"))
        .header("Referer", format!("{base}/admin/"))
        .header("Accept", "text/html,application/xhtml+xml");
    let html = response_text(request, PAGE_PATH).await?;
    parse_buildings(&html)
}

fn parse_buildings(html: &str) -> Result<Vec<Value>, QueryError> {
    let selector = Selector::parse("select[name=jxldm] option, select#jxldm option")
        .map_err(|_| QueryError::Unexpected)?;
    let doc = Html::parse_document(html);
    let mut seen = HashSet::new();
    let mut options = Vec::new();
    for opt in doc.select(&selector) {
        let code = opt.attr("value").unwrap_or_default().trim();
        let text = opt.text().collect::<String>();
        let name = text.trim();
        if code.is_empty()
            || opt.attr("disabled").is_some()
            || matches!(name, "" | "请选择" | "全部" | "全部教学楼")
            || !seen.insert((code, name.to_owned()))
        {
            continue;
        }
        options.push(json!({"name":name, "code":code}));
    }
    if options.is_empty() {
        return Err(QueryError::Unexpected);
    }
    Ok(options)
}

/// 校区间可能存在同名楼，命中多个代码就保留全量查询和本地楼名过滤。
pub(crate) fn building_code(options: &[Value], name: &str) -> Option<String> {
    let key = student_building_key(name);
    let mut hits = options.iter().filter_map(|entry| {
        let label = entry["name"].as_str()?;
        let code = entry["code"].as_str()?.trim();
        (student_building_key(label) == key && !code.is_empty()).then_some(code)
    });
    let code = hits.next()?;
    hits.all(|other| other == code).then(|| code.to_owned())
}

/// 与学生页的表单一致。教学楼代码由页面给出，不能把「三教」当成楼栋代码。
pub(crate) struct Filters<'a> {
    pub semester: &'a str,
    pub week: i32,
    pub weekday: i32,
    pub periods: &'a str,
    pub campus: &'a str,
    pub building: &'a str,
}

impl Filters<'_> {
    fn request(&self, client: &Client, base: &str, page: usize) -> RequestBuilder {
        let week = self.week.to_string();
        let weekday = self.weekday.to_string();
        let page = page.to_string();
        client
            .post(format!("{base}{QUERY_PATH}?gridtype=jqgrid"))
            .header("Origin", base)
            .header("Referer", format!("{base}{PAGE_PATH}"))
            .header("X-Requested-With", "XMLHttpRequest")
            .header("Accept", "application/json, text/javascript, */*; q=0.01")
            .form(&[
                ("xnxq", self.semester),
                ("type", "1"),
                ("xqdm", self.campus),
                ("jxldm", self.building),
                ("zcStr", week.as_str()),
                ("xqStr", weekday.as_str()),
                ("jcStr", self.periods),
                ("jsmc", ""),
                ("jslx", ""),
                ("jsrlMin", ""),
                ("jsrlMax", ""),
                ("begintime", ""),
                ("endtime", ""),
                ("_search", "false"),
                (
                    "queryFields",
                    "id,jsbh,jsmc,kxjc,jslx,zdskrnrs,jxlmc,szlc,xqmc,jyzt,",
                ),
                ("page.pn", page.as_str()),
                ("page.size", "500"),
            ])
    }
}

// 接口可能限制 page.size。必须读完并校验全部页，才能按旧设置中保存的楼名筛选。
// 限制最坏情况下的请求量，拒绝重复页、翻页期间结果变化以及缺页的「零结果」。
const MAX_PAGES: usize = 12;
const MAX_ROOMS: usize = 5000;

fn count(v: &Value) -> Option<usize> {
    if let Some(n) = v.as_u64() {
        return n.try_into().ok();
    }
    let s = v.as_str()?.trim();
    if s.bytes().all(|c| c.is_ascii_digit()) {
        s.parse().ok()
    } else {
        None
    }
}

#[derive(Default)]
struct Grid {
    rows: Vec<Value>,
    seen: HashSet<String>,
    expected: Option<(usize, usize)>,
}

impl Grid {
    fn append(
        &mut self,
        page: usize,
        filters: &Filters<'_>,
        body: &str,
    ) -> Result<bool, QueryError> {
        let mut data: Value = serde_json::from_str(body).map_err(|_| QueryError::Unexpected)?;
        let ret = &data["ret"];
        if ret.is_null() {
            return Err(QueryError::Unexpected);
        }
        if count(ret) != Some(0) || data.get("success").is_some_and(|v| v != true) {
            return Err(QueryError::Rejected);
        }
        let total = count(&data["total"]).ok_or(QueryError::Unexpected)?;
        let pages = match count(&data["totalPages"]) {
            Some(0) if total == 0 => 1,
            Some(n) if n > 0 => n,
            _ => return Err(QueryError::Unexpected),
        };
        let current = count(&data["page"]).ok_or(QueryError::Unexpected)?;
        let Value::Array(rows) = data["results"].take() else {
            return Err(QueryError::Unexpected);
        };
        if total > MAX_ROOMS
            || pages > MAX_PAGES
            || page > pages
            || (page != current && !(page == 1 && total == 0 && current == 0))
            || self.expected.is_some_and(|pair| pair != (total, pages))
            || self.rows.len() + rows.len() > total
            || (rows.is_empty() && total != 0)
        {
            return Err(QueryError::Unexpected);
        }
        self.expected = Some((total, pages));
        for row in rows {
            let field = |key: &str| {
                row.get(key)
                    .and_then(Value::as_str)
                    .unwrap_or_default()
                    .trim()
            };
            let id = field("id");
            if id.is_empty()
                || !self.seen.insert(id.to_owned())
                || (field("jsmc").is_empty() && field("jsbh").is_empty())
                || (!filters.campus.is_empty() && field("xqdm") != filters.campus)
                || (!filters.building.is_empty() && field("jxldm") != filters.building)
            {
                return Err(QueryError::Unexpected);
            }
            self.rows.push(row);
        }
        if (self.rows.len() == total) != (page == pages) {
            return Err(QueryError::Unexpected);
        }
        Ok(page == pages)
    }
}

pub(crate) async fn rooms(
    client: &Client,
    base: &str,
    filters: &Filters<'_>,
) -> Result<Vec<Value>, QueryError> {
    if !super::calendar::is_valid_semester_label(filters.semester)
        || filters.week < 1
        || !super::classroom_teacher::validate_weekday(filters.weekday)
        || filters.periods.is_empty()
    {
        return Err(QueryError::Rejected);
    }
    let fetch = |page| response_text(filters.request(client, base, page), QUERY_PATH);
    let mut grid = Grid::default();
    if grid.append(1, filters, &fetch(1).await?)? {
        return Ok(grid.rows);
    }
    // 首屏验证页数后才继续。剩余页最多两个在途，请求可以乱序完成，校验和合并仍按页码。
    let (_, pages) = grid.expected.ok_or(QueryError::Unexpected)?;
    for page in (2..=pages).step_by(2) {
        if page == pages {
            grid.append(page, filters, &fetch(page).await?)?;
        } else {
            let (first, second) = tokio::try_join!(fetch(page), fetch(page + 1))?;
            grid.append(page, filters, &first)?;
            grid.append(page + 1, filters, &second)?;
        }
    }
    Ok(grid.rows)
}

impl HbutClient {
    // 普通查询只发一次。仅在明确跳回登录页且学习通会话补票成功时重试。
    async fn student_classroom_read<T, Fut>(
        &self,
        request: impl Fn() -> Fut,
    ) -> Result<T, QueryError>
    where
        Fut: Future<Output = Result<T, QueryError>>,
    {
        match request().await {
            Err(QueryError::Login)
                if self.prefer_chaoxing_jwxt && self.ensure_chaoxing_academic_session().await =>
            {
                request().await
            }
            result => result,
        }
    }

    pub(super) async fn fetch_student_classroom_buildings(&self) -> Value {
        match self
            .student_classroom_read(|| buildings(&self.client, self.academic_base_url()))
            .await
        {
            Ok(items) => json!({"success":true, "data": items}),
            Err(error) => error.payload(),
        }
    }

    pub(super) async fn student_classrooms(&self, query: &ClassroomQuery, periods: &str) -> Value {
        let filters = Filters {
            semester: &query.semester,
            week: query.week,
            weekday: query.weekday,
            periods,
            campus: "1",
            building: query.building_code.as_deref().unwrap_or_default(),
        };
        match self
            .student_classroom_read(|| rooms(&self.client, self.academic_base_url(), &filters))
            .await
        {
            Ok(rows) => query.student_response(&rows, periods),
            Err(error) => error.payload(),
        }
    }
}
