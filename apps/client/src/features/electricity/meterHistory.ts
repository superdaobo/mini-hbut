import { meterReading } from '../../domain/electricity'
import { recentUsageRate, type UsageRate } from '../../domain/meterUsage'
import { captureAcademicSession } from '../academic/academicSession'

const ageLimit = 15 * 60_000
interface Sample extends UsageRate {
  at: number
  current: () => boolean
}
export interface UsageEstimate extends UsageRate {
  days: number
  until: number
}

// Keep only two short-lived averages in the current login. No extra history,
// account IDs or raw school responses are written to storage.
const samples = new Map<string, Sample>()

interface TrendResponse {
  success?: unknown
  source?: unknown
  room_verify?: unknown
  meter_verified?: unknown
  offline?: unknown
  points?: unknown
}

export function rememberUsage(
  sid: string, key: string, meter: string, stats: TrendResponse | null, now: number
): boolean {
  samples.delete(key)
  const session = captureAcademicSession(sid)
  if (!session.current() || stats?.success !== true || stats?.source !== 'selected'
      || stats.offline === true || stats.room_verify !== meter || stats.meter_verified !== true) return false
  const rate = recentUsageRate(stats.points, new Date(now))
  if (!rate) return false
  for (const [id, entry] of samples) {
    if (!entry.current() || now - entry.at >= ageLimit) samples.delete(id)
  }
  if (samples.size >= 2) samples.delete(samples.keys().next().value!)
  samples.set(key, { ...rate, at: now, current: session.current })
  return true
}

export function usageEstimate(
  key: string, quantity: unknown, updated: number, now: number
): UsageEstimate | null {
  const sample = samples.get(key)
  const energy = meterReading(quantity)
  if (!sample || !sample.current() || energy === null || energy <= 0 ||
      !Number.isFinite(updated) || updated <= 0 || now < sample.at || now < updated) return null
  const at = new Date(sample.at)
  const midnight = new Date(at.getFullYear(), at.getMonth(), at.getDate() + 1).getTime()
  const until = Math.min(midnight, Math.min(updated, sample.at) + ageLimit)
  const days = energy / sample.average
  if (now >= until || !Number.isFinite(days) || days > 365) return null
  return { count: sample.count, average: sample.average, days, until }
}
