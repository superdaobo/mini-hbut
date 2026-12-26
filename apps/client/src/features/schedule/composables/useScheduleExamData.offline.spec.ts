import { afterEach, expect, it, vi } from 'vitest'
import { ref } from 'vue'
import axios from 'axios'
import { useScheduleExamData } from './useScheduleExamData'
import { setCachedData } from '../../../utils/api'

const emptyResponse = { status: 200, statusText: 'OK', headers: {}, config: {}, data: { success: true, data: [] } }
const term = '2026-2027-1'
const exam = { exam_date: '2026-12-16', exam_time: '09:10-10:50', course_name: '高等数学' }
function setup(sid: string, online: boolean) {
  const disk = new Map<string, string>()
  const target = new EventTarget()
  vi.stubGlobal('window', target)
  vi.stubGlobal('navigator', { onLine: online })
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => disk.get(key) ?? null,
    setItem: (key: string, value: string) => disk.set(key, value),
    removeItem: (key: string) => disk.delete(key),
    get length() { return disk.size }
  })
  const post = vi.spyOn(axios, 'post').mockRejectedValue(new Error('offline'))
  const start = () => {
    const data = useScheduleExamData({
      props: { studentId: sid },
      semester: { semester: ref(''), weekDates: ref([{ iso: exam.exam_date }]) },
      resolveCurrentSemester: () => term
    })
    target.addEventListener('hbu-exam-cache-updated', data.handleExamCache)
    return data
  }
  return { start, post, disk, key: 'exams:' + sid + ':' + term }
}

afterEach(() => {
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('断网冷启动直接读持久化学期数据，重连后取回有效撤销', async () => {
  const { start, post, disk, key } = setup('cold', false)
  disk.set('cache:' + key, JSON.stringify({ timestamp: Date.now(), data: { success: true, data: [exam] } }))
  const view = start()
  expect(view.getExamsForDay(1)[0]?.timeText).toBe('09:10-10:50')
  expect(view.examStatus.value).toBe('offline')
  expect(post).not.toHaveBeenCalled()
  vi.stubGlobal('navigator', { onLine: true })
  post.mockResolvedValueOnce(emptyResponse)
  view.handleConnectivity()
  await vi.waitFor(() => expect(view.hasExamOnDay(1)).toBe(false))
  expect(view.examStatus.value).toBe('ready')
  view.deactivate()
})

it('仅有不明学期快照不误报空，预热写入精确学期立即可见', async () => {
  const { start, key } = setup('later', false)
  setCachedData('exams:later:current', { success: true, data: [exam] })
  const view = start()
  await vi.waitFor(() => expect(view.loadingExams.value).toBe(false))
  expect(view.examStatus.value).toBe('missing')
  setCachedData('exams:other:' + term, { success: true, data: [exam] })
  expect(view.hasExamOnDay(1)).toBe(false)
  setCachedData(key, { success: true, data: [exam, exam] })
  expect(view.getExamsForDay(1)).toHaveLength(1)
  view.deactivate()
})

it('在途请求晚于新缓存时不能覆盖改期或落盘旧结果', async () => {
  const { start, key, post, disk } = setup('late', true)
  let finish!: (value: typeof emptyResponse) => void
  post.mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
  const view = start()
  await vi.waitFor(() => expect(post).toHaveBeenCalledOnce())
  setCachedData(key, { success: true, data: [exam] })
  finish(emptyResponse)
  await new Promise(resolve => setTimeout(resolve, 0))
  expect(view.hasExamOnDay(1)).toBe(true)
  expect(JSON.parse(disk.get('cache:' + key)!).data.data).toEqual([exam])
  view.deactivate()
})
