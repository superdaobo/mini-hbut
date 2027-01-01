// 论坛纯文本格式化工具（无副作用，便于单元测试）
// 描述：空值转文本、头像首字、作者名、时间展示等纯函数。

/** 任意值转字符串（null/undefined 转空串） */
export const toText = (value: unknown): string => (value == null ? '' : String(value))

/** 头像首字：取前两个字符大写，空值回退 HB */
export const initials = (value: unknown): string => {
  const text = toText(value).trim()
  return text ? text.slice(0, 2).toUpperCase() : 'HB'
}

export function publicNickname(value: unknown, owner: unknown, schoolName?: unknown) {
  if (typeof value !== 'string' || Array.from(value).length > 32 ||
      /[\p{Cc}\p{Cf}\p{Cs}\p{Zl}\p{Zp}]/u.test(value)) return ''
  const name = value.trim()
  const normalized = name.normalize('NFKC').replace(/\s/g, '')
  if (!normalized || normalized === toText(owner).trim() || /^\d{8,12}$/.test(normalized) ||
      normalized === toText(schoolName).normalize('NFKC').replace(/\s/g, '')) return ''
  return name
}

// 仅认本次响应中的授权投影。旧字段可能含有校方姓名、学号或管理备注。
export function communityDisplay(row: unknown, author = false) {
  const source = row as Record<string, unknown> | null
  const display = source?.[author ? 'author_display_v1' : 'display_v1'] as Record<string, unknown> | undefined
  const empty = { nickname: '', avatar_url: '', bio: '' }
  if (display?.status !== 'ok') return empty
  const owner = source?.[author ? 'author_student_id' : 'student_id']
  const nickname = publicNickname(display.nickname, owner, source?.student_name)
  const bio = !author && typeof display.bio === 'string' && Array.from(display.bio).length <= 160
    ? display.bio.trim() : ''
  const avatar = display.avatar_url
  // B02 仅返回清洗后的 JPEG。拒绝外链、SVG 和超长数据。
  const avatar_url = typeof avatar === 'string' && avatar.length <= 43715 &&
    /^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/]+={0,2}$/.test(avatar) ? avatar : ''
  return { nickname, avatar_url, bio }
}

export const authorName = (row: unknown, fallback = '同学') => communityDisplay(row, true).nickname || fallback

/** 时间展示：无效输入原样返回，有效时间按中国时区格式化为 zh-CN 短格式 */
export const formatTime = (value: unknown): string => {
  if (!value) return ''
  const date = new Date(toText(value))
  if (Number.isNaN(date.getTime())) return String(value)
  // 产品语义：论坛时间一律按 Asia/Shanghai 展示，与运行环境本地时区无关，
  // 保证 Windows / Linux CI / macOS 渲染结果一致（#596 P0-2）。
  return new Intl.DateTimeFormat('zh-CN', {
    timeZone: 'Asia/Shanghai',
    hour12: false,
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}
