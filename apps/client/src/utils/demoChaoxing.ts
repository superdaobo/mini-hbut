/** 演示数据只描述待办，不包含可跳转的外部链接、账号或访问凭据。 */
export const demoChaoxingTasks = (now = Date.now()) => {
  const section = (kind: 'work' | 'exam', hours: number) => {
    const isWork = kind === 'work'
    const deadline = now + hours * 3600_000
    const date = new Date(deadline)
    const pad = (n: number) => String(n).padStart(2, '0')
    const item = {
      id: 'demo-' + kind,
      event_type: kind,
      course: '软件工程导论',
      course_id: 'demo-online-course',
      clazz_id: 'demo-online-class',
      cpi: '',
      semester: '',
      name: isWork ? '需求分析练习' : '期末模拟测验',
      deadline_ms: deadline,
      deadline_text: `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`,
      question_num: isWork ? 5 : null,
      avg_finish_rate: isWork ? 63 : null,
      finished: false
    }
    return {
      success: true,
      items: [item],
      stats: {
        pending_work: isWork ? 1 : 0,
        pending_exam: isWork ? 0 : 1,
        due_within_3d: hours <= 72 ? 1 : 0,
        overdue: 0,
        finished_work: isWork ? 3 : 0
      },
      nearest: { name: item.name, course: item.course, deadline_text: item.deadline_text },
      courses: 1,
      failed_courses: 0,
      cache_age_seconds: 0,
      cache_stale: false,
      cached: false
    }
  }
  return { success: true, works: section('work', 6), exams: section('exam', 48) }
}
