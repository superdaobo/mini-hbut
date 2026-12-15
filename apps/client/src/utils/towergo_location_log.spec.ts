import { beforeEach, describe, expect, it, vi } from 'vitest'
import { pushDebugLog } from './debug_logger'
import { resolveTowerGoLocation } from './towergo_map'

vi.mock('./debug_logger', () => ({ pushDebugLog: vi.fn() }))

describe('shared location diagnostics', () => {
  beforeEach(() => { vi.clearAllMocks() })
  it.each(['campus', 'distant', 'invalid', 'denied', 'throws', 'unavailable'])(
    'does not put raw points or platform messages in exportable logs (%s)', async mode => {
      const latitude = mode === 'invalid' ? 912.12345 : mode === 'distant' ? 31.12345 : 30.48198
      const longitude = 114.31876
      const message = 'device location ' + latitude + ',' + longitude
      const geolocation = (mode === 'unavailable' ? {} : {
        getCurrentPosition(ok: PositionCallback, fail: PositionErrorCallback) {
          if (mode === 'throws') throw new Error(message)
          if (mode === 'denied') return fail({ code: 1, message } as GeolocationPositionError)
          ok({ coords: { latitude, longitude, accuracy: 8 } } as GeolocationPosition)
        }
      }) as Geolocation
      const point = await resolveTowerGoLocation({ geolocation })
      expect(point.source).toBe(['campus', 'distant'].includes(mode) ? 'system' : 'fallback')
      const log = JSON.stringify(vi.mocked(pushDebugLog).mock.calls)
      expect(pushDebugLog).toHaveBeenCalled()
      expect(log).not.toMatch(/lat=|lng=|latitude|longitude|rawLat|rawLng|drift|device location/)
      for (const n of [latitude, longitude, point.latitude, point.longitude]) {
        expect(log).not.toContain(String(n).slice(0, 6))
      }
    })
})
