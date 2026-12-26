import type { DebugLogItem } from '../debug_logger'

export interface Filters {level:string; module:string; origin:string; keyword:string; trace:string; warnings:boolean; network:boolean}
export function filterEvents(rows:DebugLogItem[], f:Filters) {
  const needle=f.keyword.trim().toLowerCase(), trace=f.trace.trim().toLowerCase()
  return rows.filter(r => {
    if (!f.network && (r.module==='network.http' || /^\[HTTP\]/i.test(r.message) || r.scope.toLowerCase()==='http')) return false
    if (f.level!=='all' && f.level!==r.level || f.module && f.module!==r.module || f.origin && f.origin!==r.origin) return false
    if (f.warnings && r.level!=='warn' && r.level!=='error' || trace && r.trace_id?.toLowerCase()!==trace) return false
    return !needle || [r.message,r.error_code,r.module,r.trace_id,r.action].some(s=>s?.toLowerCase().includes(needle))
  })
}
export function nearBottom(el:{scrollHeight:number; scrollTop:number; clientHeight:number}|null) {
  return !!el && el.scrollHeight-el.scrollTop-el.clientHeight<60
}
export function formatRows(rows:DebugLogItem[]) {
  return JSON.stringify(rows.map(({id:_id,...rest})=>rest),null,2)
}
