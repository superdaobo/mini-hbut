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
  it('五种签到传递原生命令参数并兼容原有参数名', async () => {
    const checkin = useChaoxingCheckin()
    const activeId = 'test-activity'

    await checkin.submitCommon(activeId)
    await checkin.submitLocation(activeId, 0, 0, 'test-address')
    await checkin.submitPhoto(activeId, 'test-object')
    await checkin.submitQrcode(activeId, 'test-code')
    await checkin.submitGesture(activeId, 'test-pattern')

    expect(invoke.mock.calls).toEqual([
      ['chaoxing_checkin_submit_common', { activeId, active_id: activeId }],
      ['chaoxing_checkin_submit_location', {
        activeId, active_id: activeId, latitude: 0, longitude: 0, address: 'test-address'
      }],
      ['chaoxing_checkin_submit_photo', {
        activeId, objectId: 'test-object', active_id: activeId, object_id: 'test-object'
      }],
      ['chaoxing_checkin_submit_qrcode', { activeId, active_id: activeId, enc: 'test-code' }],
      ['chaoxing_checkin_submit_gesture', { activeId, active_id: activeId, pattern: 'test-pattern' }]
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

describe('签到历史', () => {
  it('用当前原生会话读取历史，并区分空记录和查询失败', async () => {
    const checkin = useChaoxingCheckin()
    invoke.mockResolvedValueOnce([]).mockRejectedValueOnce(new Error('read failed'))

    await checkin.fetchHistory(20)
    expect(invoke).toHaveBeenLastCalledWith('chaoxing_checkin_history', { limit: 20 })
    expect(checkin.history.value).toEqual([])
    expect(checkin.historyError.value).toBe(false)

    await checkin.fetchHistory()
    expect(invoke).toHaveBeenLastCalledWith('chaoxing_checkin_history', { limit: 50 })
    expect(checkin.historyError.value).toBe(true)
    expect(checkin.historyLoading.value).toBe(false)
  })

  it('清除旧账号的历史后忽略上一查询的迟到响应', async () => {
    const checkin = useChaoxingCheckin()
    let resolvePrevious: (records: unknown) => void = () => {}
    const current = [{ student_id: 'student-current', active_id: 'activity-current' }]
    invoke.mockImplementationOnce(() => new Promise((resolve) => {
      resolvePrevious = resolve
    })).mockResolvedValueOnce(current)

    const previous = checkin.fetchHistory()
    expect(checkin.historyLoading.value).toBe(true)
    checkin.clearHistory()
    await checkin.fetchHistory()
    resolvePrevious([{ student_id: 'student-previous', active_id: 'activity-previous' }])
    await previous

    expect(checkin.history.value).toEqual(current)
    expect(checkin.historyLoading.value).toBe(false)
    expect(checkin.historyError.value).toBe(false)
  })

  it('页面和原生会话暂不同步时不展示另一个账号的记录', async () => {
    const checkin = useChaoxingCheckin()
    invoke.mockResolvedValueOnce([{ student_id: 'student-native', active_id: 'activity' }])
    await checkin.fetchHistory(20, 'student-view')
    expect(invoke).toHaveBeenLastCalledWith('chaoxing_checkin_history', { limit: 20 })
    expect(checkin.history.value).toEqual([])
    expect(checkin.historyError.value).toBe(true)
  })
})
