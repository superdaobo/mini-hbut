/**
 * Release Notes → App Store / TestFlight 纯文本「新增内容（whatsNew）」提取与清洗器
 *
 * 来源优先级：
 *  1. 手动输入（manual，支持 workflow_dispatch 单行输入中的字面 \n）
 *  2. 仓库专用纯文本文件（如 docs/app-store/RELEASE_v1.5.0.txt 或 RELEASE_v1.5.0.appstore.txt）
 *  3. 仓库正式版说明 RELEASE_v<version>.md（自动去 Markdown/链接、过滤非 iOS 与审核敏感条目、
 *     按整条语义预算裁剪至 <= 4000 字符）
 *
 * 设计约束：
 *  - Apple App Store Connect API 要求 betaBuildLocalizations / appStoreVersionLocalizations
 *    的 whatsNew 不超过 4000 字符，且前端按纯文本展示，不渲染 Markdown。
 *  - App Store 公开更新日志必须遵守 docs/app-store/APP_REVIEW_NOTES.md 的口径，
 *    避免出现 Android/Windows/Linux 等其他平台描述，以及内部合规开关/审核隐藏策略/刷课等敏感词。
 *  - 所有过滤掉的章节与条目都会记录在 filtered 列表中，便于 CI 日志与 Step Summary 审计。
 */

import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

export const WHATS_NEW_MAX_LENGTH = 4000

/** 始终移除的整节（纯仓库元信息或非用户向内容） */
const ALWAYS_DROP_SECTION_PATTERNS = [
  /版本信息/,
]

/** App Store 面向公众时整节过滤（工程/CI/官网、审核视角下受限的开放模块与游乐场） */
const APPSTORE_DROP_SECTION_PATTERNS = [
  /工程|安全底座|官网底座|性能与官网/,
  /游乐场|开放模块|模块平台/,
]

/** App Store 面向公众时小节（###）过滤 */
const APPSTORE_DROP_SUBSECTION_PATTERNS = [
  /\bAndroid\b|\bWindows\b|\bLinux\b|\bmacOS\b|SideStore|桌面小组件|桌面端/i,
  /应用模块|模块平台|身份\s*v2|身份核验|图书馆预约/,
]

/** TestFlight 面向 iOS 测试员时整节过滤 */
const TESTFLIGHT_DROP_SECTION_PATTERNS = [
  /工程|安全底座|官网底座|性能与官网/,
]

/** TestFlight 面向 iOS 测试员时小节（###）过滤 */
const TESTFLIGHT_DROP_SUBSECTION_PATTERNS = [
  /\bAndroid\b|\bWindows\b|\bLinux\b|\bmacOS\b|SideStore|桌面小组件|桌面端/i,
]

/** 仅仓库追踪用的纯噪音整行 */
const NOISE_LINE_PATTERNS = [
  /^关联\s*[:：]/,
  /^完整变更\s*[:：]/,
  /^完整对比\s*[:：]/,
  /^发布日期\s*[:：]/,
  /^---+\s*$/,
]

/** 审核高危 / 内部实现 / 合规开关词（App Store 与 TestFlight 外部审核均需避开） */
const COMPLIANCE_SENSITIVE_PATTERNS = [
  /VITE_APP_STORE_BUILD/i,
  /审核演示|审核模式|审核会话|审核视角/,
  /合规构建|隐藏.{0,12}敏感模块|自动恢复全功能|功能可见范围并不相同/,
  /刷课|自动签到|旁加载|SideStore/i,
  /school_verify/i,
  /GitHub\s*Release/i,
  /TestFlight\s*未登录/,
]

/** App Store 公开说明中需回避的其他模块/平台/工程实现词汇 */
const APPSTORE_EXTRA_FILTER_PATTERNS = [
  /\bAndroid\b|\bWindows\b|\bLinux\b|\bmacOS\b/i,
  /桌面端|桌面窗口|桌面主页面|桌面小组件/,
  /Ctrl\s*\/\s*Cmd\s*\+\s*K/i,
  /游乐场|应用中心|开放模块|应用模块|模块页面|模块安装|模块宿主|模块平台|第三方应用/,
  /一码通|校园码|选课\s*[/、]\s*(?:退课|预约)/,
  /桥接令牌|桥接诊断|Keystore|\bJNI\b|\bR8\b|\bAPK\b|AppImage|\bNSIS\b|\bMSI\b|\bDMG\b/i,
  /hbut-domain|RustSec|CodeQL|CDN\s*25MB|官网演示|CI\s*发布|dev-fast|serde_json/i,
  /AI\s*助手与桥接|校园\s*AI\s*助手/i,
  /图书馆预约|座位预约/,
]

/** TestFlight 中过滤非 iOS 平台与纯 CI/官网内容 */
const TESTFLIGHT_EXTRA_FILTER_PATTERNS = [
  /\bAndroid\b|\bWindows\b|\bLinux\b|\bmacOS\b/i,
  /桌面端|桌面窗口|桌面主页面|桌面小组件/,
  /Keystore|\bJNI\b|\bR8\b|\bAPK\b|AppImage|\bNSIS\b|\bMSI\b|\bDMG\b/i,
  /hbut-domain|RustSec|CodeQL|CDN\s*25MB|官网演示|CI\s*发布|dev-fast|serde_json/i,
]

/** 去掉标题中的装饰 emoji 与前后空白 */
function cleanHeadingText(raw) {
  return String(raw || '')
    .replace(/^#+\s*/, '')
    .replace(/[\u{1F300}-\u{1FAFF}\u{2600}-\u{27BF}\uFE0F]/gu, '')
    .replace(/\s+/g, ' ')
    .trim()
}

/** 清理 Markdown 行内语法与 GitHub Issue/PR 引用 */
export function stripMarkdownInline(text) {
  let s = String(text || '')
  // 图片与链接：保留人类可读标签
  s = s.replace(/!\[([^\]]*)\]\([^)]+\)/g, '$1')
  s = s.replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1')
  // 行内加粗、斜体、删除线、代码
  s = s.replace(/\*\*([^*]+)\*\*/g, '$1')
  s = s.replace(/__([^_]+)__/g, '$1')
  s = s.replace(/~~([^~]+)~~/g, '$1')
  s = s.replace(/`([^`]+)`/g, '$1')
  // 去掉括号内的纯 Issue/PR/Epic 引用，例如（[#1461] / [PR #1462]）、（PR #1467）、（#1455、#1456）
  s = s.replace(
    /[（(]\s*(?:关联\s*)?(?:(?:PR|Issue|Epic|E\d+)\s*)?#\d+(?:\s*[/、,，]\s*(?:(?:PR|Issue|Epic|E\d+)\s*)?#\d+)*\s*[）)]/gi,
    '',
  )
  // 去掉复合括号里的「关联 #439，」前缀，保留剩余有效中文说明
  s = s.replace(/([（(])\s*关联\s*(?:(?:PR|Issue|Epic)\s*)?#\d+\s*[，,、]\s*/gi, '$1')
  // 清理孤立 URL
  s = s.replace(/https?:\/\/\S+/g, '')
  // 清理多余空括号与空白
  s = s.replace(/[（(]\s*[）)]/g, '')
  s = s.replace(/\s{2,}/g, ' ')
  s = s.replace(/\s+([，。；：、！？）】])/g, '$1')
  return s.trim()
}

function matchesAny(text, patterns) {
  for (const regex of patterns) {
    if (regex.test(text)) return regex.source
  }
  return null
}

/**
 * 清洗单条文本：支持按分号（；）分句剔除跨平台/工程噪音分句，保留其余合法分句；
 * 若整条命中高危合规词或清洗后无剩余，则返回 null 并给出过滤原因。
 */
function sanitizeLineForTarget(rawLine, target) {
  const cleaned = stripMarkdownInline(rawLine)
  if (!cleaned) return { text: null, reason: null }

  // 整条命中合规高危词 → 整条直接移除，绝不保留残句
  const sensitiveHit = matchesAny(cleaned, COMPLIANCE_SENSITIVE_PATTERNS)
  if (sensitiveHit) {
    return { text: null, reason: `合规敏感词(${sensitiveHit})` }
  }

  const extraPatterns =
    target === 'appstore' ? APPSTORE_EXTRA_FILTER_PATTERNS : TESTFLIGHT_EXTRA_FILTER_PATTERNS

  const extraHit = matchesAny(cleaned, extraPatterns)
  if (!extraHit) {
    return { text: cleaned, reason: null }
  }

  // 若包含前缀标题（如「跨平台修复与工程底座：A；B；C」或「应用模块权限与端侧安全：A；B」），
  // 尝试按分号分句，仅保留未命中过滤词的子句。
  const colonIdx = cleaned.search(/[：:]/)
  let prefix = ''
  let body = cleaned
  if (colonIdx > 0 && colonIdx <= 24) {
    prefix = cleaned.slice(0, colonIdx)
    body = cleaned.slice(colonIdx + 1).trim()
    // 前缀本身就指向其他平台或排除模块时整条过滤（例如「Android：…」「桌面与通用：…」「游乐场身份修复：…」）
    if (matchesAny(prefix, extraPatterns)) {
      return { text: null, reason: `平台/模块范围(${extraHit})` }
    }
  }

  const clauses = body
    .split(/[；;]/)
    .map((part) => part.trim())
    .filter(Boolean)

  if (clauses.length <= 1) {
    return { text: null, reason: `平台/模块范围(${extraHit})` }
  }

  const keptClauses = clauses.filter(
    (clause) =>
      !matchesAny(clause, COMPLIANCE_SENSITIVE_PATTERNS) &&
      !matchesAny(clause, extraPatterns),
  )

  if (keptClauses.length === 0) {
    return { text: null, reason: `平台/模块范围(${extraHit})` }
  }

  const rebuilt = prefix ? `${prefix}：${keptClauses.join('；')}` : keptClauses.join('；')
  const normalizedPrefix =
    target === 'appstore' ? rebuilt.replace(/^桌面与通用[：:]/, '界面与交互：') : rebuilt
  const normalized =
    normalizedPrefix.endsWith('。') || normalizedPrefix.endsWith('！')
      ? normalizedPrefix
      : `${normalizedPrefix}。`
  return {
    text: normalized,
    reason: `已精简部分跨平台/工程子句(${extraHit})`,
    partiallyFiltered: true,
  }
}

/** 清理面向 App Store 的章节/小节标题，剥离跨平台与合规构建字眼 */
function normalizeDisplayHeading(heading, target) {
  let out = String(heading || '').trim()
  if (!out) return out
  if (target === 'appstore') {
    out = out
      .replace(/与合规构建/g, '')
      .replace(/合规构建/g, '')
      .replace(/^跨平台修复$/, 'iOS 与体验修复')
      .replace(/[与及和]\s*$/, '')
      .trim()
  }
  return out
}

/** 将 RELEASE_v*.md 解析为按 ## 分组的章节列表 */
export function parseReleaseMarkdown(markdown) {
  const lines = String(markdown || '').replace(/\r\n/g, '\n').split('\n')
  let title = ''
  const sections = []
  let currentSection = null
  let currentSubheading = ''

  for (const rawLine of lines) {
    const trimmed = rawLine.trim()
    if (!trimmed) continue
    if (NOISE_LINE_PATTERNS.some((re) => re.test(trimmed))) continue

    if (/^#\s+/.test(trimmed)) {
      title = cleanHeadingText(trimmed)
      continue
    }

    if (/^##\s+/.test(trimmed)) {
      currentSubheading = ''
      currentSection = {
        rawHeading: trimmed,
        heading: cleanHeadingText(trimmed),
        items: [],
      }
      sections.push(currentSection)
      continue
    }

    if (/^###\s+/.test(trimmed)) {
      currentSubheading = cleanHeadingText(trimmed)
      continue
    }

    // 跳过 blockquote 里的工程提示（如「> 以下以工程治理...」）
    if (/^>\s*/.test(trimmed)) continue

    if (!currentSection) {
      currentSection = { rawHeading: '', heading: '更新概览', items: [] }
      sections.push(currentSection)
    }

    if (/^[-*+]\s+/.test(trimmed)) {
      currentSection.items.push({
        kind: 'bullet',
        subheading: currentSubheading,
        text: trimmed.replace(/^[-*+]\s+/, ''),
      })
    } else if (/^\d+\.\s+/.test(trimmed)) {
      currentSection.items.push({
        kind: 'numbered',
        subheading: currentSubheading,
        text: trimmed.replace(/^\d+\.\s+/, ''),
      })
    } else {
      currentSection.items.push({
        kind: 'paragraph',
        subheading: currentSubheading,
        text: trimmed,
      })
    }
  }

  return { title, sections }
}

/**
 * 句子/行边界友好的长度裁剪：绝不在半句话或半个 emoji 中间生硬截断。
 */
export function clampWhatsNewText(text, maxLength = WHATS_NEW_MAX_LENGTH) {
  const normalized = String(text || '').replace(/\r\n/g, '\n').trim()
  if (normalized.length <= maxLength) return normalized

  const lines = normalized.split('\n')
  const kept = []
  let len = 0
  for (const line of lines) {
    const nextLen = kept.length === 0 ? line.length : len + 1 + line.length
    if (nextLen > maxLength) break
    kept.push(line)
    len = nextLen
  }
  if (kept.length > 0) {
    // 去掉结尾可能悬空的空行或孤立标题【...】
    while (kept.length > 0 && (!kept[kept.length - 1].trim() || /^【[^】]+】$/.test(kept[kept.length - 1].trim()))) {
      kept.pop()
    }
    if (kept.length > 0) return kept.join('\n').trim()
  }

  // 单行超长时的最终兜底
  return `${normalized.slice(0, Math.max(1, maxLength - 1)).trimEnd()}…`
}

/**
 * 将仓库 RELEASE_vX.Y.Z.md 清洗为适合 App Store 或 TestFlight 的纯文本 whatsNew。
 * @param {string} markdown 原始 Markdown 内容
 * @param {{versionName?: string, target?: 'appstore' | 'testflight', maxLength?: number}} options
 * @returns {{text: string, filtered: Array<{scope: string, reason: string, excerpt: string}>, truncated: boolean}}
 */
export function formatReleaseNotesFromMarkdown(
  markdown,
  { versionName = '', target = 'appstore', maxLength = WHATS_NEW_MAX_LENGTH } = {},
) {
  const { sections } = parseReleaseMarkdown(markdown)
  const dropSectionPatterns = [
    ...ALWAYS_DROP_SECTION_PATTERNS,
    ...(target === 'appstore' ? APPSTORE_DROP_SECTION_PATTERNS : TESTFLIGHT_DROP_SECTION_PATTERNS),
  ]
  const dropSubsectionPatterns =
    target === 'appstore' ? APPSTORE_DROP_SUBSECTION_PATTERNS : TESTFLIGHT_DROP_SUBSECTION_PATTERNS

  const filtered = []
  const cleanedSections = []

  for (const section of sections) {
    const secReason = matchesAny(section.heading, dropSectionPatterns)
    if (secReason) {
      filtered.push({
        scope: 'section',
        reason: `整节过滤(${secReason})`,
        excerpt: section.heading,
      })
      continue
    }

    const keptItems = []
    const droppedSubheadings = new Set()

    for (const item of section.items) {
      if (item.subheading) {
        const subReason = matchesAny(item.subheading, dropSubsectionPatterns)
        if (subReason) {
          if (!droppedSubheadings.has(item.subheading)) {
            droppedSubheadings.add(item.subheading)
            filtered.push({
              scope: 'subsection',
              reason: `小节过滤(${subReason})`,
              excerpt: `${section.heading} / ${item.subheading}`,
            })
          }
          continue
        }
      }

      const result = sanitizeLineForTarget(item.text, target)
      if (!result.text) {
        if (result.reason) {
          filtered.push({
            scope: 'item',
            reason: result.reason,
            excerpt: stripMarkdownInline(item.text).slice(0, 80),
          })
        }
        continue
      }

      if (result.partiallyFiltered && result.reason) {
        filtered.push({
          scope: 'clause',
          reason: result.reason,
          excerpt: stripMarkdownInline(item.text).slice(0, 80),
        })
      }

      // 跳过纯引导语（如「本版本主要完成：」后面全被过滤的情况在下面统一处理）
      keptItems.push({ ...item, text: result.text })
    }

    // 清理节内只剩引导语没有实质列表项的空壳
    const meaningful = keptItems.filter((it) => !/^(本版本主要完成|本次更新主要完成)\s*[:：]$/.test(it.text))
    if (meaningful.length === 0) continue

    cleanedSections.push({
      heading: section.heading,
      isOverview: /概览|总览/.test(section.heading),
      isKnownLimits: /已知限制|注意事项/.test(section.heading),
      items: keptItems,
    })
  }

  // 排序优先级：版本概览 → 功能与修复章节 → 已知限制（预算不足时优先裁已知限制与靠后章节）
  const ordered = [
    ...cleanedSections.filter((s) => s.isOverview),
    ...cleanedSections.filter((s) => !s.isOverview && !s.isKnownLimits),
    ...cleanedSections.filter((s) => s.isKnownLimits),
  ]

  const renderSection = (section) => {
    const displayHeading = normalizeDisplayHeading(section.heading, target)
    const out = [`【${displayHeading}】`]
    let lastSub = ''
    let numIdx = 0
    for (const item of section.items) {
      const displaySub = normalizeDisplayHeading(item.subheading, target)
      if (displaySub && displaySub !== lastSub && !section.isOverview) {
        out.push(`${displaySub}：`)
        lastSub = displaySub
      }
      if (item.kind === 'numbered') {
        numIdx += 1
        out.push(`${numIdx}. ${item.text}`)
      } else if (item.kind === 'bullet') {
        out.push(`• ${item.text}`)
      } else {
        out.push(item.text)
      }
    }
    return out.join('\n')
  }

  const header = versionName ? `Mini-HBUT ${versionName} 更新内容` : 'Mini-HBUT 更新内容'
  const blocks = [header]
  let currentLength = header.length
  let truncated = false

  for (const section of ordered) {
    const rendered = renderSection(section)
    const candidateLen = currentLength + 2 + rendered.length
    if (candidateLen <= maxLength) {
      blocks.push(rendered)
      currentLength = candidateLen
      continue
    }

    // 该节整体放不下时，按条目逐条装入剩余预算，绝不半句截断
    truncated = true
    const partialLines = [`【${section.heading}】`]
    let partialLen = currentLength + 2 + partialLines[0].length
    let addedAny = false
    let numIdx = 0

    for (const item of section.items) {
      let line
      if (item.kind === 'numbered') {
        numIdx += 1
        line = `${numIdx}. ${item.text}`
      } else if (item.kind === 'bullet') {
        line = `• ${item.text}`
      } else {
        line = item.text
      }
      if (partialLen + 1 + line.length > maxLength) break
      partialLines.push(line)
      partialLen += 1 + line.length
      addedAny = true
    }

    if (addedAny) {
      blocks.push(partialLines.join('\n'))
      currentLength = partialLen
    }
    break
  }

  const finalText = clampWhatsNewText(blocks.join('\n\n'), maxLength)
  return { text: finalText, filtered, truncated }
}

/**
 * 列出按优先级查找的专用文案候选路径。
 */
export function getDedicatedNotesCandidates(versionName, target = 'appstore') {
  const ver = String(versionName || '').trim().replace(/^v/i, '')
  if (!ver) return []
  if (target === 'testflight') {
    return [
      `docs/app-store/RELEASE_v${ver}.testflight.txt`,
      `RELEASE_v${ver}.testflight.txt`,
      `docs/app-store/RELEASE_v${ver}.txt`,
      `RELEASE_v${ver}.appstore.txt`,
    ]
  }
  return [
    `docs/app-store/RELEASE_v${ver}.txt`,
    `RELEASE_v${ver}.appstore.txt`,
  ]
}

/**
 * 统一解析 whatsNew：手动输入 > 专用纯文本文件 > 根目录 RELEASE_v<version>.md 自动清洗。
 * @param {{
 *   versionName: string,
 *   manual?: string,
 *   target?: 'appstore' | 'testflight',
 *   repoRoot?: string,
 *   maxLength?: number,
 *   requireNotes?: boolean,
 * }} options
 */
export function resolveWhatsNewFromRepo({
  versionName,
  manual = '',
  target = 'appstore',
  repoRoot = process.cwd(),
  maxLength = WHATS_NEW_MAX_LENGTH,
  requireNotes = true,
}) {
  // 1) 手动覆盖始终最高优先级（支持 workflow_dispatch 单行输入里的 \n）
  if (manual && String(manual).trim()) {
    const raw = String(manual).replace(/\\n/g, '\n').trim()
    const clamped = clampWhatsNewText(raw, maxLength)
    return {
      text: clamped,
      source: 'manual',
      sourcePath: null,
      filtered: [],
      truncated: clamped.length < raw.length,
    }
  }

  const ver = String(versionName || '').trim().replace(/^v/i, '')

  // 2) 可选专用纯文本文件（作者针对 App Store / TestFlight 精修的文案）
  for (const relPath of getDedicatedNotesCandidates(ver, target)) {
    const absPath = resolve(repoRoot, relPath)
    if (existsSync(absPath)) {
      const raw = readFileSync(absPath, 'utf8').trim()
      if (raw) {
        const clamped = clampWhatsNewText(raw, maxLength)
        return {
          text: clamped,
          source: 'dedicated-file',
          sourcePath: relPath,
          filtered: [],
          truncated: clamped.length < raw.length,
        }
      }
    }
  }

  // 3) 仓库根目录 RELEASE_v<version>.md 自动清洗
  if (ver) {
    const releaseMdRel = `RELEASE_v${ver}.md`
    const releaseMdAbs = resolve(repoRoot, releaseMdRel)
    if (existsSync(releaseMdAbs)) {
      const markdown = readFileSync(releaseMdAbs, 'utf8')
      const formatted = formatReleaseNotesFromMarkdown(markdown, {
        versionName: ver,
        target,
        maxLength,
      })
      if (formatted.text) {
        return {
          text: formatted.text,
          source: 'release-md',
          sourcePath: releaseMdRel,
          filtered: formatted.filtered,
          truncated: formatted.truncated,
        }
      }
    }
  }

  if (requireNotes) {
    throw new Error(
      `找不到版本 ${ver || '(未指定)'} 的更新说明：请手动传入 whats_new，或提供 docs/app-store/RELEASE_v${ver}.txt / RELEASE_v${ver}.md`,
    )
  }

  return null
}
