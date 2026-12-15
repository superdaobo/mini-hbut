import { describe, expect, it } from 'vitest'
import {
  OFFICIAL_EVAL_URL, evaluationLink, evaluationProgress, readEvaluation,
  surveyState, targetState, type Survey
} from './teachingEvaluation'

const item: Survey = {
  id: '9007199254740993', title: '示例评价 & ?x=1', questionnaire_type: 2,
  questionnaire_status: 0, is_stop_send: 0, has_finished: 0, submit_count: 3, total_grant_count: 7,
  evaluate_obj_type: 9, already_type: 12, granter_type: 1
}

describe('学生评教的开放状态、提交进度和官方入口', () => {
  it('仅开放且明确未完成的问卷算待评，未知状态不作猜测', () => {
    expect(surveyState(item)).toBe('pending')
    expect(surveyState({ ...item, is_stop_send: 1 })).toBe('paused')
    expect(surveyState({ ...item, questionnaire_status: 2 })).toBe('upcoming')
    expect(surveyState({ ...item, questionnaire_status: 1 })).toBe('closed')
    expect(surveyState({ ...item, has_finished: 1, questionnaire_status: 1 })).toBe('done')
    expect(surveyState({ ...item, has_finished: null })).toBe('unknown')
    expect(surveyState({ ...item, is_stop_send: 8 })).toBe('unknown')
    expect(surveyState({ ...item, questionnaire_status: -1 })).toBe('unknown')
    expect(evaluationProgress(item)).toEqual({ count: 3, total: 7 })
    expect(evaluationProgress({ ...item, submit_count: 0 })).toEqual({ count: 0, total: 7 })
    expect(evaluationProgress({ ...item, total_grant_count: 0 })).toBeNull()
    expect(evaluationProgress({ ...item, submit_count: 9 })).toBeNull()
  })

  it('暂存、审核中与已提交分开显示', () => {
    expect(targetState({ submit_status: 0 })).toBe('unrated')
    expect(targetState({ submit_status: 1 })).toBe('draft')
    expect(targetState({ submit_status: 2, already_object: { is_audit: 1 } })).toBe('reviewing')
    expect(targetState({ submit_status: 2 })).toBe('submitted')
    expect(targetState({ submit_status: null })).toBe('unknown')
  })

  it('拒绝占位、空壳、不完整、串单及注入的标识', () => {
    const ok = { success: true, protocol_ready: true, items: [item] }
    expect(readEvaluation(ok)).toEqual({ items: [item] })
    expect(readEvaluation({ ...ok, items: [] })).toEqual({ items: [] })
    expect(readEvaluation({ ...ok, detail: { eval_id: item.id, targets: [] } }, item.id)).toMatchObject({ items: [item], targets: [] })
    for (const bad of [
      null, {}, { ...ok, protocol_ready: false }, { ...ok, success: false },
      { ...ok, items: undefined }, { ...ok, items: [null] }, { ...ok, items: [item, item] },
      { ...ok, items: [{ ...item, id: '1&src=2' }] }, { ...ok, items: [{ ...item, title: ' ' }] }
    ]) expect(readEvaluation(bad)).toBeNull()
    expect(readEvaluation(ok, item.id)).toBeNull()
    for (const detail of [{ eval_id: '1', targets: [] }, { eval_id: item.id, targets: [null] }]) {
      expect(readEvaluation({ ...ok, detail }, item.id)).toBeNull()
    }
    expect(readEvaluation({ ...ok, items: [], detail: { eval_id: item.id, targets: [] } }, item.id)).toBeNull()
  })

  it('官方地址仅带问卷编号和必要的数字选项，不转发姓名、标题和服务端 URL', () => {
    expect(OFFICIAL_EVAL_URL).toBe('https://newes.chaoxing.com/pj/frontv2/evaluateList/whatIEvaluated?_CP_=pj')
    expect(evaluationLink()).toBe(OFFICIAL_EVAL_URL)
    expect(evaluationLink({ ...item, id: '1://other.example/' })).toBe(OFFICIAL_EVAL_URL)
    const url = new URL(evaluationLink(item))
    expect(url.origin + url.pathname).toBe('https://newes.chaoxing.com/pj/frontv2/mobile/evaluate/ungrand')
    expect(url.searchParams.get('questionnaireId')).toBe(item.id)
    expect(url.searchParams.get('_CP_')).toBe('pj')
    for (const key of ['title', 'uId', 'fid', 'grantId', 'studentId', 'x']) expect(url.searchParams.has(key)).toBe(false)
    expect(url.searchParams.get('headerType')).toBe('12')
    expect(evaluationLink({ ...item, is_stop_send: 1 })).toBe(OFFICIAL_EVAL_URL)
    expect(evaluationLink({ ...item, questionnaire_status: 1 })).toBe(OFFICIAL_EVAL_URL)
    expect(new URL(evaluationLink({ ...item, has_finished: 1 })).pathname).toBe('/pj/frontv2/mobile/evaluate/grand')
  })
})
