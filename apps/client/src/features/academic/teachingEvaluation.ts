export const OFFICIAL_EVAL_URL = 'https://newes.chaoxing.com/pj/frontv2/evaluateList/whatIEvaluated?_CP_=pj'

export interface Survey {
  id: string
  title: string
  questionnaire_type?: number | null
  evaluate_obj_type?: number | null
  already_type?: number | null
  granter_type?: number | null
  questionnaire_status?: number | null
  is_stop_send?: number | null
  has_finished?: number | null
  submit_count?: number | null
  total_grant_count?: number | null
  start_time?: string | null
  end_time?: string | null
}

export interface EvaluationTarget {
  submit_status: number | null
  already_object?: {
    course_name?: string | null
    already_name?: string | null
    teacher_name?: string | null
    is_audit?: number | null
  } | null
}

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value)
const optionalInteger = (v: unknown) => v == null || Number.isSafeInteger(v)
const optionalText = (v: unknown) => v == null || typeof v === 'string'
const surveyId = (value: unknown): value is string =>
  typeof value === 'string' && /^[1-9]\d{0,19}$/.test(value)

function validSurvey(row: unknown): row is Survey {
  return record(row) && surveyId(row.id) && typeof row.title === 'string' && !!row.title.trim() &&
    optionalText(row.start_time) && optionalText(row.end_time) &&
    [row.questionnaire_type, row.questionnaire_status, row.is_stop_send, row.has_finished,
      row.total_grant_count, row.submit_count, row.evaluate_obj_type,
      row.already_type, row.granter_type].every(optionalInteger)
}

function validTarget(row: unknown): row is EvaluationTarget {
  if (!record(row) || !('submit_status' in row) || !optionalInteger(row.submit_status)) return false
  const subject = row.already_object
  return subject == null || (record(subject) && optionalInteger(subject.is_audit) &&
    [subject.course_name, subject.already_name, subject.teacher_name].every(optionalText))
}

export function readEvaluation(value: unknown, id?: string): { items: Survey[], targets?: EvaluationTarget[] } | null {
  if (!record(value) || value.success !== true || value.protocol_ready !== true) return null
  const { items, detail } = value
  if (!Array.isArray(items) || !items.every(validSurvey)) return null
  const ids = new Set(items.map(item => item.id))
  if (ids.size !== items.length) return null
  if (id === undefined) return { items }
  if (!ids.has(id) || !record(detail) || detail.eval_id !== id ||
    !Array.isArray(detail.targets) || !detail.targets.every(validTarget)) return null
  return { items, targets: detail.targets }
}

export function surveyState(item: Survey) {
  if (item.has_finished === 1) return 'done'
  if (item.is_stop_send === 1) return 'paused'
  if (item.questionnaire_status === 1) return 'closed'
  if (item.questionnaire_status === 2) return 'upcoming'
  if (item.questionnaire_status === 0 && item.is_stop_send === 0 && item.has_finished === 0) return 'pending'
  return 'unknown'
}

export function targetState(target: EvaluationTarget) {
  switch (target.submit_status) {
    case 0: return 'unrated'
    case 1: return 'draft'
    case 2: return target.already_object?.is_audit === 1 ? 'reviewing' : 'submitted'
    default: return 'unknown'
  }
}

export function evaluationProgress({ submit_count: count, total_grant_count: total }: Survey) {
  return count != null && total != null && total > 0 && count >= 0 && count <= total ? { count, total } : null
}

// 桌面详情依赖从列表跳转时写入的列设置，直达会丢失课程列。
// 官网移动版可自行加载评价对象，两端均使用它，具体题型和作答权限由官网处理。
export function evaluationLink(item?: Survey) {
  if (!item || !validSurvey(item)) return OFFICIAL_EVAL_URL
  const state = surveyState(item)
  if (state !== 'pending' && state !== 'done') return OFFICIAL_EVAL_URL
  const url = new URL(OFFICIAL_EVAL_URL)
  url.pathname = '/pj/frontv2/mobile/evaluate/' + (state === 'done' ? 'grand' : 'ungrand')
  url.searchParams.set('questionnaireId', item.id)
  const params = {
    questionnaireType: item.questionnaire_type,
    questionnaireStatus: item.questionnaire_status,
    hasFinished: item.has_finished,
    evaluateObjType: item.evaluate_obj_type,
    headerType: item.already_type || 15,
    granterType: item.granter_type ?? 0
  }
  for (const [key, value] of Object.entries(params)) {
    if (value != null) url.searchParams.set(key, String(value))
  }
  return url.href
}
