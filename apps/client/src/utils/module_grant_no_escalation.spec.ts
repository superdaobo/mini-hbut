import { describe, expect, it } from 'vitest'
import { computeGrantedCapabilities, supportedPermissions } from './more_modules/grants'

const IP = 'school.portal_client_ip'
const PAGE = 'school.portal_page_view'

describe('模块权限不自动扩张', () => {
  it.each([null, undefined, [], ['unavailable']])('未明确同意的能力不会自动授予 (%j)', (selected) => {
    expect(computeGrantedCapabilities(selected, [PAGE, IP, IP])).toEqual({
      granted: [], needsConsent: [IP, PAGE]
    })
  })

  it('新能力保持未授权，已移除的能力从当前授权集消失', () => {
    expect(computeGrantedCapabilities([IP], [PAGE, IP])).toEqual({ granted: [IP], needsConsent: [PAGE] })
    expect(computeGrantedCapabilities([IP, PAGE], [PAGE])).toEqual({ granted: [PAGE], needsConsent: [] })
  })

  it('忽略重复、非法或宿主没有注册的能力', () => {
    expect(supportedPermissions([IP, IP, 'unknown', {}, null])).toEqual([IP])
    expect(supportedPermissions({ [IP]: true })).toEqual([])
    expect(computeGrantedCapabilities(['unknown'], ['unknown'])).toEqual({ granted: [], needsConsent: [] })
  })
})
