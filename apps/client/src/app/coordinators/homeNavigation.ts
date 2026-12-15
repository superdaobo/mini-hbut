import type { AppRuntime } from '../contracts/runtime'
import { studyPlanFrom } from '../../domain/studyPlan'
import { classroomSlotFrom } from '../../domain/classroomSlot'
import { scheduleTargetFrom } from '../../domain/scheduleTarget'
import { courseBuildingFrom } from '../../features/campus-map/data/courseBuilding'
import { recordHomeService } from '../../features/home/homeRoutine'

type HomeTargetState = Pick<AppRuntime['state'], 'isLoggedIn' | 'currentView' | 'role' | 'studentId' |
  'initialBuildingId' | 'initialClassroomSlot' | 'initialTaskList' | 'aiStudyPlan' |
  'widgetDeeplinkDate' | 'widgetDeeplinkPeriod'>

// 只在准入检查通过且实际落到目标页后写入。路由历史不携带课程、搜索词或临时票据。
export function applyHomeTarget(state: HomeTargetState, target: string, payload: unknown) {
  if (!state.isLoggedIn.value || state.currentView.value !== target) return
  // 只统计主动打开的服务，不统计学习计划、课间预填等系统推荐。
  if (!payload) recordHomeService(state.studentId.value, state.role.value, target)
  const data = (payload && typeof payload === 'object' && !Array.isArray(payload) ? payload : {}) as Record<string, unknown>
  switch (target) {
    case 'schedule': {
      const slot = scheduleTargetFrom(data)
      state.widgetDeeplinkDate.value = slot?.date || ''
      state.widgetDeeplinkPeriod.value = slot?.period || 0
      break
    }
    case 'campus_map':
      state.initialBuildingId.value = courseBuildingFrom(data)
      break
    case 'classroom':
      if (state.role.value === 'student') state.initialClassroomSlot.value = classroomSlotFrom(data)
      break
    case 'chaoxing_hub':
      state.initialTaskList.value = data.taskList === 'work' || data.taskList === 'exam' ? data.taskList : null
      break
    case 'ai':
      state.aiStudyPlan.value = studyPlanFrom(data.studyPlan)
  }
}
