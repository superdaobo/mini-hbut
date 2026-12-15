export interface CheckResult extends Record<string, unknown> {
  success: boolean
}

export interface NoticeItem {
  title?: unknown
  body?: unknown
  targetView?: unknown
  /** #614：业务去重 eventKey（发送成功后写入 Notification Event Ledger） */
  eventKey?: unknown
  /** #614：业务域（grades/exams/...） */
  domain?: unknown
}
