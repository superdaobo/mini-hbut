//! 学习通（Chaoxing）课程大纲/进度域：章节目录叶子提取、大纲组装、
//! 任务点完成度统计，以及大纲/进度缓存入口。

use std::collections::{HashMap, HashSet};
use std::time::Duration;

use futures::StreamExt;
use serde_json::{json, Value};

use crate::http_client::HbutClient;

use super::chaoxing_cards::parse_cards_attachments;
use super::chaoxing_session::propagate_chaoxing_key_cookies;
use super::shared::{err_box, DynError, StaticPattern};

/// 统计单个知识节点（knowledge）的任务点完成情况
/// 返回 (任务点总数, 已完成数, 是否完整统计)
/// completed 语义：attachment.isPassed === true 才算完成（缺省视为未完成）
/// —— 视频/文档等任务点由学习通服务端标记 isPassed，比章节页 orangeNew 准确
/// ok=false 表示中途请求失败（分页未取完），调用方不得据此判定节点完成
async fn chaoxing_node_completion(
    client: &HbutClient,
    course_id: &str,
    clazz_id: &str,
    knowledge_id: &str,
    cpi: &str,
) -> (usize, usize, bool) {
    let study_referer = format!(
        "https://mooc1.chaoxing.com/mooc-ans/mycourse/studentstudy?chapterId={knowledge_id}&courseId={course_id}&clazzid={clazz_id}&cpi={cpi}&mooc2=1"
    );
    let mut total = 0usize;
    let mut passed = 0usize;
    let mut ok = true;
    // 页数上限：单节点最多 6 页（附件满 30/页 ≈ 180 任务点），
    // 防止异常超大节点发起十几页请求拖垮会话与触发风控
    for num in 0..6u32 {
        let num_s = num.to_string();
        let url = format!(
            "https://mooc1.chaoxing.com/mooc-ans/knowledge/cards?clazzid={clazz_id}&courseid={course_id}&knowledgeid={knowledge_id}&num={num_s}&ut=s&cpi={cpi}&v=2025-0424-1038-3&mooc2=1&isMicroCourse=false&editorPreview=0"
        );
        let resp = match client
            .client
            .get(&url)
            .header(
                "Accept",
                "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
            )
            .header("Referer", &study_referer)
            .timeout(Duration::from_secs(12))
            .send()
            .await
            .and_then(reqwest::Response::error_for_status)
        {
            Ok(r) => r,
            Err(_) => {
                ok = false;
                break;
            }
        };
        let Ok(html) = resp.text().await else {
            return (total, passed, false);
        };
        let Some(atts) = parse_cards_attachments(&html) else {
            return (total, passed, false);
        };
        total += atts.len();
        passed += atts
            .iter()
            .filter(|a| a.get("isPassed").and_then(|v| v.as_bool()).unwrap_or(false))
            .count();
        // 一页未满说明没有下一页
        if atts.len() < 30 {
            break;
        }
        if num == 5 {
            // 到达页数上限且末页仍满，不能假定剩余任务点已全部完成。
            ok = false;
        }
    }
    (total, passed, ok)
}
/// 用任务点级完成状态（isPassed）升级大纲：
/// 节点 completed = 该节点有任务点且全部通过；并重算课程级统计
/// 修复「二级显示已完成但三级视频未看完」的误判（orangeNew 不统计视频）
async fn enrich_outline_with_task_completion(
    client: &HbutClient,
    course_id: &str,
    clazz_id: &str,
    cpi: &str,
    outline: Value,
) -> Value {
    let knowledge_ids = outline
        .get("nodes")
        .and_then(Value::as_array)
        .into_iter()
        .flatten()
        .filter_map(|node| node.get("knowledge_id")?.as_str())
        .filter(|id| !id.is_empty())
        .map(str::to_owned)
        .collect::<HashSet<_>>();
    if knowledge_ids.is_empty() {
        return outline;
    }
    // 不重复获取同一知识节点。大纲顺序由 sections 决定，网络响应可乱序完成。
    let completion = futures::stream::iter(knowledge_ids)
        .map(|kid| async move {
            let totals = chaoxing_node_completion(client, course_id, clazz_id, &kid, cpi).await;
            (kid, totals)
        })
        .buffer_unordered(6)
        .collect::<HashMap<_, _>>()
        .await;
    apply_completion(outline, &completion)
}

fn apply_completion(
    mut outline: Value,
    completion: &HashMap<String, (usize, usize, bool)>,
) -> Value {
    if !completion.values().any(|(_, _, ok)| *ok) {
        // 无可靠的任务点统计，保留原始章节进度，并标明口径。
        outline["progress_partial"] = json!(true);
        for node in outline
            .get_mut("nodes")
            .and_then(Value::as_array_mut)
            .into_iter()
            .flatten()
        {
            node["progress_partial"] = json!(true);
        }
        sync_section_progress(&mut outline);
        return outline;
    }

    let mut completed_nodes = 0usize;
    let mut task_total = 0usize;
    let mut task_passed = 0usize;
    let mut partial = false;
    let mut total_nodes = 0usize;
    for node in outline
        .get_mut("nodes")
        .and_then(Value::as_array_mut)
        .into_iter()
        .flatten()
    {
        total_nodes += 1;
        let id = node
            .get("knowledge_id")
            .and_then(Value::as_str)
            .unwrap_or_default();
        let (total, passed, ok) = completion.get(id).copied().unwrap_or_default();
        let done = ok && total > 0 && passed == total;
        node["completed"] = json!(done);
        node["task_total"] = json!(total);
        node["task_passed"] = json!(passed);
        node["progress_partial"] = json!(!ok);
        if done {
            completed_nodes += 1;
        }
        if ok {
            task_total += total;
            task_passed += passed;
        } else {
            partial = true;
        }
    }
    let percent = if task_total == 0 {
        0.0
    } else {
        task_passed as f64 * 100.0 / task_total as f64
    };
    outline["completed_count"] = json!(task_passed);
    outline["total_count"] = json!(task_total);
    outline["pending_count"] = json!(task_total.saturating_sub(task_passed));
    outline["task_total"] = json!(task_total);
    outline["task_passed"] = json!(task_passed);
    outline["task_percent"] = json!(percent);
    outline["progress_percent"] = json!(percent);
    outline["progress_partial"] = json!(partial);
    outline["progress_text"] = json!(format!("已完成 {task_passed} / {task_total}"));
    outline["completed_nodes"] = json!(completed_nodes);
    outline["total_nodes"] = json!(total_nodes);
    sync_section_progress(&mut outline);
    outline
}

/// 旧快照只更新了 nodes。把同一知识点的状态同步给 UI 实际使用的 sections[].tasks。
pub(crate) fn sync_section_progress(outline: &mut Value) {
    let Some(data) = outline.as_object_mut() else {
        return;
    };
    let Some(mut sections) = data.remove("sections") else {
        return;
    };
    if let Some(nodes) = data.get("nodes").and_then(Value::as_array) {
        let by_id: HashMap<_, _> = nodes
            .iter()
            .filter_map(|node| Some((node.get("knowledge_id")?.as_str()?, node)))
            .collect();
        for section in sections.as_array_mut().into_iter().flatten() {
            for task in section
                .get_mut("tasks")
                .and_then(Value::as_array_mut)
                .into_iter()
                .flatten()
            {
                let Some(node) = task
                    .get("knowledge_id")
                    .and_then(Value::as_str)
                    .and_then(|id| by_id.get(id))
                else {
                    continue;
                };
                for key in ["completed", "task_total", "task_passed", "progress_partial"] {
                    if let Some(value) = node.get(key) {
                        task[key] = value.clone();
                    }
                }
            }
        }
    }
    data.insert("sections".into(), sections);
}
/// 列表页快速进度估算（仅解析章节页 orangeNew，不发 knowledge/cards 请求）
/// 只用于列表展示，不能写进详情页的准确进度。
pub(crate) async fn fetch_chaoxing_course_progress_fast(
    client: &HbutClient,
    course_id: &str,
    clazz_id: &str,
    cpi: &str,
    course_url: Option<&str>,
) -> Result<Value, DynError> {
    let outline =
        fetch_chaoxing_outline_remote(client, course_id, clazz_id, cpi, course_url).await?;
    Ok(progress_from_outline(&outline, false))
}

/// 同一大纲同时为旧进度接口和新详情页供数，禁止按章节估算覆盖任务点统计。
pub(crate) fn progress_from_outline(outline: &Value, include_nodes: bool) -> Value {
    let completed = outline
        .get("completed_count")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    let total = outline
        .get("total_count")
        .and_then(Value::as_u64)
        .unwrap_or_default();
    let percent = if total == 0 {
        0.0
    } else {
        completed as f64 * 100.0 / total as f64
    };
    let mut result = json!({
        "success": true,
        "course_id": outline["course_id"],
        "clazz_id": outline["clazz_id"],
        "cpi": outline["cpi"],
        "total_count": total,
        "completed_count": completed,
        "pending_count": total.saturating_sub(completed),
        "progress_percent": percent,
        "progress_text": format!("已完成 {completed} / {total}"),
    });
    for key in [
        "task_total",
        "task_passed",
        "task_percent",
        "total_nodes",
        "completed_nodes",
        "progress_partial",
        "offline",
        "sync_time",
        "cached",
    ] {
        if let Some(value) = outline.get(key) {
            result[key] = value.clone();
        }
    }
    if include_nodes {
        result["nodes"] = outline.get("nodes").cloned().unwrap_or_else(|| json!([]));
    }
    result
}
async fn fetch_chaoxing_outline_remote(
    client: &HbutClient,
    course_id: &str,
    clazz_id: &str,
    cpi: &str,
    course_url: Option<&str>,
) -> Result<Value, DynError> {
    let target = course_url
        .map(|item| item.trim().to_string())
        .filter(|item| !item.is_empty())
        .unwrap_or_else(|| {
            format!(
                "https://mooc1.chaoxing.com/mooc-ans/mycourse/studentstudycourselist?courseId={}&chapterId=0&clazzid={}&cpi={}&mooc2=1&isMicroCourse=false",
                course_id, clazz_id, cpi
            )
        });

    // mooc1.chaoxing.com 章节页需要 _uid/UID/fid 等 cookies，
    // 这些可能仅在 mooc1-api/passport2/i.chaoxing.com 域上存在。
    // 收集所有相关域的关键 cookies 并种到 mooc1 域。
    propagate_chaoxing_key_cookies(client);

    let resp = client
        .client
        .get(&target)
        .header(
            "Accept",
            "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        )
        .header("Referer", "https://mooc1.chaoxing.com/visit/interaction")
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .and_then(reqwest::Response::error_for_status)
        .map_err(|_| err_box("学习通课程大纲暂时不可用，请稍后重试"))?;
    let final_url = resp.url().to_string();
    let html = resp.text().await?;
    if final_url.contains("/login") {
        return Err(err_box("学习通会话已失效，请重新登录"));
    }

    // 生产路径：与单测共用 assemble_chaoxing_outline_from_html / extract_chaoxing_catalog_leaves
    assemble_chaoxing_outline_from_html(&html, course_id, clazz_id, cpi, &target)
}
pub fn assemble_chaoxing_outline_from_html(
    html: &str,
    course_id: &str,
    clazz_id: &str,
    cpi: &str,
    course_url: &str,
) -> Result<Value, DynError> {
    static SECTION: StaticPattern = StaticPattern::new(
        r#"(?i)(?:posCatalog_select\s+firstLayer|firstLayer)[^>]*id="(\d+)"[\s\S]{0,500}?title="([^"]+)""#,
    );
    static ALT_SECTION: StaticPattern =
        StaticPattern::new(r#"(?i)class="[^"]*catalog_name[^"]*"[^>]*>([^<]{1,80})<"#);

    let (Some(section), Some(alt_section)) = (SECTION.get(), ALT_SECTION.get()) else {
        return Err(err_box("无法初始化学习通章节解析器"));
    };
    let mut section_marks: Vec<(usize, String, String)> = Vec::new();
    for cap in section.captures_iter(html) {
        let pos = cap.get(0).map(|m| m.start()).unwrap_or(0);
        let sid = cap[1].to_string();
        let title = cap[2].trim().to_string();
        if !title.is_empty() {
            section_marks.push((pos, sid, title));
        }
    }
    if section_marks.is_empty() {
        for (i, cap) in alt_section.captures_iter(html).enumerate() {
            let title = cap[1].trim().to_string();
            if title.is_empty() {
                continue;
            }
            section_marks.push((
                cap.get(0).map(|m| m.start()).unwrap_or(0),
                format!("sec{i}"),
                title,
            ));
        }
    }

    let raw_leaves = extract_chaoxing_catalog_leaves(html);
    let mut leaves: Vec<(usize, Value)> = Vec::new();
    for (pos, knowledge_id, title, cap_course_id, cap_clazz_id, cur_id, completed) in raw_leaves {
        let chapter_id = if cur_id.is_empty() {
            knowledge_id.clone()
        } else {
            cur_id
        };
        let cid = if cap_course_id.is_empty() {
            course_id.to_string()
        } else {
            cap_course_id
        };
        let clz = if cap_clazz_id.is_empty() {
            clazz_id.to_string()
        } else {
            cap_clazz_id
        };
        leaves.push((
            pos,
            json!({
                "id": knowledge_id.clone(),
                "title": title.clone(),
                "name": title,
                "course_id": cid,
                "clazz_id": clz,
                "cpi": cpi,
                "chapter_id": chapter_id,
                "knowledge_id": knowledge_id,
                "completed": completed,
                "task_type": "knowledge",
                "type": "knowledge",
                "children": [],
                "tasks": []
            }),
        ));
    }

    if leaves.is_empty() {
        return Err(err_box(
            "未解析到可展开的小节。请尝试刷新章节，或重新登录学习通后再打开该课程",
        ));
    }

    let mut sections: Vec<Value> = Vec::new();
    if section_marks.is_empty() {
        let tasks: Vec<Value> = leaves.into_iter().map(|(_, v)| v).collect();
        let total = tasks.len();
        let completed = tasks
            .iter()
            .filter(|t| {
                t.get("completed")
                    .and_then(|v| v.as_bool())
                    .unwrap_or(false)
            })
            .count();
        sections.push(json!({
            "id": "all",
            "title": "全部章节",
            "tasks": tasks,
            "children": []
        }));
        return Ok(json!({
            "success": true,
            "sections": sections,
            "nodes": sections[0]["tasks"].clone(),
            "total_count": total,
            "completed_count": completed,
            "pending_count": total.saturating_sub(completed),
            "course_id": course_id,
            "clazz_id": clazz_id,
            "cpi": cpi,
            "course_url": course_url
        }));
    }

    for (idx, (pos, sid, title)) in section_marks.iter().enumerate() {
        let next_pos = section_marks
            .get(idx + 1)
            .map(|(p, _, _)| *p)
            .unwrap_or(usize::MAX);
        let tasks: Vec<Value> = leaves
            .iter()
            .filter(|(p, _)| *p >= *pos && *p < next_pos)
            .map(|(_, v)| v.clone())
            .collect();
        sections.push(json!({
            "id": sid,
            "title": title,
            "tasks": tasks,
            "children": []
        }));
    }

    let any_tasks = sections.iter().any(|s| {
        s.get("tasks")
            .and_then(|t| t.as_array())
            .map(|a| !a.is_empty())
            .unwrap_or(false)
    });
    if !any_tasks && !leaves.is_empty() {
        let tasks: Vec<Value> = leaves.iter().map(|(_, v)| v.clone()).collect();
        sections = vec![json!({
            "id": "all",
            "title": "全部章节",
            "tasks": tasks,
            "children": []
        })];
    } else if any_tasks {
        let first_pos = section_marks[0].0;
        let orphan: Vec<Value> = leaves
            .iter()
            .filter(|(p, _)| *p < first_pos)
            .map(|(_, v)| v.clone())
            .collect();
        if !orphan.is_empty() {
            sections.insert(
                0,
                json!({
                    "id": "intro",
                    "title": "导学",
                    "tasks": orphan,
                    "children": []
                }),
            );
        }
    }

    let mut total_count = 0usize;
    for sec in &sections {
        if let Some(arr) = sec.get("tasks").and_then(|v| v.as_array()) {
            total_count += arr.len();
        }
    }
    // 完成状态统计：节点 completed 来自章节页 orangeNew 数字（0 = 已完成）
    let nodes: Vec<Value> = sections
        .iter()
        .flat_map(|s| {
            s.get("tasks")
                .and_then(|t| t.as_array())
                .cloned()
                .unwrap_or_default()
        })
        .collect();
    let completed_count = nodes
        .iter()
        .filter(|n| {
            n.get("completed")
                .and_then(|v| v.as_bool())
                .unwrap_or(false)
        })
        .count();

    Ok(json!({
        "success": true,
        "sections": sections,
        "nodes": nodes,
        "total_count": total_count,
        "completed_count": completed_count,
        "pending_count": total_count.saturating_sub(completed_count),
        "course_id": course_id,
        "clazz_id": clazz_id,
        "cpi": cpi,
        "course_url": course_url
    }))
}
/// 传输层共享大纲和进度参数。同一班级不同选课记录不能复用缓存。
#[derive(Debug, Clone, serde::Serialize, serde::Deserialize)]
pub struct OutlineQuery {
    pub student_id: Option<String>,
    pub course_id: String,
    pub clazz_id: String,
    #[serde(default)]
    pub cpi: String,
    pub course_url: Option<String>,
    pub force: Option<bool>,
}

impl OutlineQuery {
    pub(crate) fn matches(&self, outline: &Value) -> bool {
        outline.get("course_id").and_then(Value::as_str) == Some(self.course_id.trim())
            && outline.get("clazz_id").and_then(Value::as_str) == Some(self.clazz_id.trim())
            && outline.get("cpi").and_then(Value::as_str) == Some(self.cpi.trim())
            && outline
                .get("sections")
                .and_then(Value::as_array)
                .is_some_and(|rows| !rows.is_empty())
            && outline
                .get("nodes")
                .and_then(Value::as_array)
                .is_some_and(|rows| !rows.is_empty())
    }

    pub(crate) async fn fetch(&self, client: &HbutClient) -> Result<Value, DynError> {
        let course_id = self.course_id.trim();
        let clazz_id = self.clazz_id.trim();
        let cpi = self.cpi.trim();
        let outline = fetch_chaoxing_outline_remote(
            client,
            course_id,
            clazz_id,
            cpi,
            self.course_url.as_deref(),
        )
        .await?;
        Ok(enrich_outline_with_task_completion(client, course_id, clazz_id, cpi, outline).await)
    }
}
/// 从章节页 HTML 提取 knowledge 叶子（纯函数）
/// 返回 (pos, knowledge_id, title, course_id, clazz_id, chapter_cur_id, completed)
/// completed：节点内 `orangeNew` 数字（服务端渲染的未完成任务点数），0 = 已完成
pub fn extract_chaoxing_catalog_leaves(
    html: &str,
) -> Vec<(usize, String, String, String, String, String, bool)> {
    static LEAF: StaticPattern = StaticPattern::new(r#"id="cur(\d+)""#);
    static TITLE: StaticPattern = StaticPattern::new(r#"title="\s*([^"]*?)\s*""#);
    static ORANGE: StaticPattern = StaticPattern::new(r#"class="orangeNew">(\d+)<"#);
    static ACTION: StaticPattern =
        StaticPattern::new(r#"getTeacherAjax\('(\d+)','(\d+)','(\d+)'\)"#);

    let (Some(leaf), Some(title_pattern), Some(orange), Some(action_pattern)) =
        (LEAF.get(), TITLE.get(), ORANGE.get(), ACTION.get())
    else {
        return Vec::new();
    };
    let mut out = Vec::new();
    let mut seen = HashSet::new();
    let mut push = |pos: usize, chapter: &str, block: &str, action: &regex::Captures<'_>| {
        let knowledge_id = &action[3];
        if !seen.insert(knowledge_id.to_string()) {
            return;
        }
        let title = title_pattern
            .captures(block)
            .and_then(|c| c.get(1).map(|m| m.as_str().trim().to_string()))
            .filter(|t| !t.is_empty())
            .unwrap_or_else(|| format!("小节 {knowledge_id}"));
        let completed = orange
            .captures(block)
            .and_then(|c| c.get(1))
            .and_then(|m| m.as_str().parse::<u32>().ok())
            == Some(0);
        out.push((
            pos,
            knowledge_id.to_string(),
            title,
            action[1].to_string(),
            action[2].to_string(),
            chapter.to_string(),
            completed,
        ));
    };

    // 用下一个节点作为边界。跨节点匹配会把缺少动作的标题借给下一节。
    let mut markers = leaf.captures_iter(html).peekable();
    if markers.peek().is_some() {
        while let Some(marker) = markers.next() {
            let Some(hit) = marker.get(0) else {
                continue;
            };
            let start = hit.start();
            let end = markers
                .peek()
                .and_then(|m| m.get(0))
                .map_or(html.len(), |m| m.start());
            let block = &html[start..end];
            if let Some(action) = action_pattern.captures(block) {
                push(start, &marker[1], block, &action);
            }
        }
    } else {
        // 旧版没有节点标记。按字符截取回看窗口，避免在中文字符中间切片。
        let mut previous_end = 0;
        for action in action_pattern.captures_iter(html) {
            let Some(hit) = action.get(0) else {
                continue;
            };
            let prefix = &html[previous_end..hit.start()];
            let start = prefix.char_indices().rev().nth(399).map_or(0, |(i, _)| i);
            push(hit.start(), "", &prefix[start..], &action);
            previous_end = hit.end();
        }
    }
    out
}
#[cfg(test)]
mod catalog_and_video_tests {
    use super::*;

    #[test]
    fn chapter_task_flags_and_totals_follow_the_same_completion_data() {
        let nodes = json!([
            {"knowledge_id":"a", "completed":true},
            {"knowledge_id":"b", "completed":false},
            {"knowledge_id":"c", "completed":true}
        ]);
        let outline = json!({
            "nodes": nodes, "sections": [{"tasks": nodes}],
            "total_count": 3, "completed_count": 2
        });
        let fallback = apply_completion(outline.clone(), &HashMap::new());
        assert_eq!(fallback["progress_partial"], true);
        assert_eq!(fallback["completed_count"], 2);
        assert!(fallback.get("task_total").is_none());
        let completion = HashMap::from([
            ("a".to_owned(), (3, 2, true)),
            ("b".to_owned(), (1, 1, true)),
            ("c".to_owned(), (3, 3, false)),
        ]);
        let updated = apply_completion(outline, &completion);
        assert_eq!(updated["nodes"], updated["sections"][0]["tasks"]);
        assert_eq!(updated["task_total"], 4);
        assert_eq!(updated["task_passed"], 3);
        assert_eq!(updated["completed_nodes"], 1);
        assert_eq!(updated["progress_partial"], true);
        assert_eq!(updated["nodes"][0]["completed"], false);
        assert_eq!(updated["nodes"][1]["completed"], true);
        assert_eq!(updated["nodes"][2]["completed"], false);
        assert_eq!(updated["nodes"][2]["progress_partial"], true);
    }

    #[test]
    fn extract_leaves_from_realistic_html() {
        let html = r#"
        <div class="posCatalog_select firstLayer" id="1" title="第一章 绪论"></div>
        <div id="cur1001" class="posCatalog_name" title=" 1.1 电路模型" onclick="getTeacherAjax('2288','3399','100239488')"><span class="orangeNew">0</span></div>
        <div id="cur1002" title="1.2 电源" onclick="getTeacherAjax('2288','3399','100239489')"><span class="orangeNew">2</span></div>
        "#;
        let leaves = extract_chaoxing_catalog_leaves(html);
        assert!(leaves.len() >= 2, "expected >=2 leaves, got {:?}", leaves);
        assert!(leaves
            .iter()
            .any(|(_, kid, title, _, _, _, _)| kid == "100239488" && title.contains("电路")));
        assert!(leaves
            .iter()
            .any(|(_, kid, _, _, _, _, _)| kid == "100239489"));
        // 完成状态：orangeNew=0 → 已完成；orangeNew=2 → 未完成
        let leaf1 = leaves
            .iter()
            .find(|(_, kid, _, _, _, _, _)| kid == "100239488")
            .unwrap();
        let leaf2 = leaves
            .iter()
            .find(|(_, kid, _, _, _, _, _)| kid == "100239489")
            .unwrap();
        assert!(leaf1.6, "orangeNew=0 应标记已完成");
        assert!(!leaf2.6, "orangeNew=2 应标记未完成");
    }
    #[test]
    fn empty_html_has_no_leaves() {
        assert!(extract_chaoxing_catalog_leaves("<html></html>").is_empty());
    }

    #[test]
    fn last_leaf_can_end_inside_a_multibyte_character() {
        let start = r#"id="cur17" title="中文课" onclick="getTeacherAjax('5','8','7')""#;
        let html = format!(
            "{start}{}中{}",
            " ".repeat(1199 - start.len()),
            "课".repeat(10)
        );
        let leaves = extract_chaoxing_catalog_leaves(&html);
        assert_eq!(leaves[0].2, "中文课");
    }

    #[test]
    fn legacy_course_without_a_marker_can_follow_chinese_text() {
        let html = format!("{}getTeacherAjax('1','2','3')", "学".repeat(201));
        let leaves = extract_chaoxing_catalog_leaves(&html);
        assert_eq!(leaves[0].1, "3");
    }

    #[test]
    fn an_empty_node_cannot_claim_the_following_nodes_action() {
        let html = r#"<div id="cur1" title="无任务"></div>
        <div id="cur2" title="有任务" onclick="getTeacherAjax('1','2','3')"></div>"#;
        let leaves = extract_chaoxing_catalog_leaves(html);
        assert_eq!(leaves.len(), 1);
        assert_eq!(leaves[0].2, "有任务");
        assert_eq!(leaves[0].5, "2");
    }

    #[test]
    fn parses_an_entire_term_of_synthetic_catalogs() {
        let html = (0..20).map(|idx| format!(
            r#"<div id="cur{idx}" title="节次{idx}" onclick="getTeacherAjax('11','22','{idx}')"><span class="orangeNew">0</span></div>"#
        )).collect::<Vec<_>>().join("\n");
        for _ in 0..34 {
            let outline = assemble_chaoxing_outline_from_html(&html, "11", "22", "1", "").unwrap();
            assert_eq!(outline["completed_count"], 20);
        }
    }

    #[test]
    fn assemble_outline_drives_extract_leaves() {
        let html = r#"
        <div class="posCatalog_select firstLayer" id="1" title="第一章 绪论"></div>
        <div id="cur1001" title=" 1.1 电路模型" onclick="getTeacherAjax('2288','3399','100239488')"><span class="orangeNew">0</span></div>
        <div id="cur1002" title="1.2 电源" onclick="getTeacherAjax('2288','3399','100239489')"><span class="orangeNew">1</span></div>
        "#;
        let out = assemble_chaoxing_outline_from_html(
            html,
            "2288",
            "3399",
            "1",
            "https://example/course",
        )
        .expect("outline");
        assert_eq!(out["success"], true);
        let total = out["total_count"].as_u64().unwrap_or(0);
        assert!(total >= 2, "total={total} out={out}");
        // completed_count 应统计 orangeNew=0 的节点
        let completed = out["completed_count"].as_u64().unwrap_or(0);
        assert_eq!(completed, 1, "completed_count={completed} out={out}");
        let leaves = extract_chaoxing_catalog_leaves(html);
        assert_eq!(leaves.len() as u64, total);
    }
}
