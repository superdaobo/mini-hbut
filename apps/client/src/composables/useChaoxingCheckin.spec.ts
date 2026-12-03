import { beforeEach, describe, expect, it, vi } from 'vitest'
import { invokeNative } from '../platform/native'
import { useChaoxingCheckin } from './useChaoxingCheckin'

vi.mock('../platform/native', () => ({ invokeNative: vi.fn() }))
const invoke = vi.mocked(invokeNative)

beforeEach(() => {
  invoke.mockReset()
  invoke.mockResolvedValue({})
})

describe('学习通签到的 Tauri 命令参数', () => {
  it('五种签到按命令绑定传递活动 ID 和各自的参数', async () => {
    const checkin = useChaoxingCheckin()
    const activeId = 'test-activity'

    await checkin.submitCommon(activeId)
    await checkin.submitLocation(activeId, 0, 0, 'test-address')
    await checkin.submitPhoto(activeId, 'test-object')
    await checkin.submitQrcode(activeId, 'test-code')
    await checkin.submitGesture(activeId, 'test-pattern')

    expect(invoke.mock.calls).toEqual([
      ['chaoxing_checkin_submit_common', { activeId }],
      ['chaoxing_checkin_submit_location', {
        activeId, latitude: 0, longitude: 0, address: 'test-address'
      }],
      ['chaoxing_checkin_submit_photo', { activeId, objectId: 'test-object' }],
      ['chaoxing_checkin_submit_qrcode', { activeId, enc: 'test-code' }],
      ['chaoxing_checkin_submit_gesture', { activeId, pattern: 'test-pattern' }]
    ])
  })

  it('照片上传与二维码解码都传递命令绑定接收的字节和 MIME 类型', async () => {
    const checkin = useChaoxingCheckin()
    const imageBytes = [0, 255]
    const mimeType = 'image/png'
    const bytes = Uint8Array.from(imageBytes)

    await checkin.uploadPhoto(bytes, mimeType, 'test.png')
    await checkin.decodeQrImage(bytes, mimeType)

    expect(invoke.mock.calls).toEqual([
      ['chaoxing_checkin_upload_photo', { imageBytes, mimeType, fileName: 'test.png' }],
      ['chaoxing_checkin_decode_qr_image', { imageBytes, mimeType }]
    ])
  })
})
