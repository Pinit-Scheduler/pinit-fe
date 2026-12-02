import type { AllowedActions, UnavailableReasons } from '@features/spaces/types'
import type { DateTimeWithZone } from '@shared/types/datetime'
import type { DifficultyValue } from '@constants/difficulty'
import type { RecurrenceRef } from '@features/recurrence/types/recurrence'

export type ScheduleState =
  | 'NOT_STARTED' // 미시작 - 시작 버튼만
  | 'IN_PROGRESS' // 진행 중 - 일시정지, 취소, 완료 버튼
  | 'COMPLETED' // 완료 - 취소 버튼만
  | 'SUSPENDED' // 일시정지 - 시작, 취소 버튼

export type ScheduleTaskType = 'DEEP_WORK' | 'QUICK_TASK' | 'ADMIN_TASK'

export type ScheduleResponse = {
  moveResult?: {
    movedTaskIds: number[]
    movedScheduleIds: number[]
    removedDependencyCount: number
  }
  spaceId?: number
  projectId?: number | null
  assigneeId?: number | null
  assigneeNickname?: string | null
  version?: number
  allowedActions?: AllowedActions
  unavailableReasons?: UnavailableReasons
  id: number
  ownerId: number
  title: string
  description: string
  date: DateTimeWithZone
  scheduleType: ScheduleTaskType
  state: ScheduleState
  taskId?: number
  /** 켜 두면 자동 배치가 이 일정을 옮기지 않는다. 서버는 항상 보내지만 목업 데이터는 빠뜨릴 수 있어 없으면 false로 본다 */
  timePinned?: boolean
  /** 계획 길이(ISO-8601). v2 응답에는 항상 있다 */
  plannedDuration?: string
  /** 반복 회차이면 시리즈와 회차 날짜(ADR-0019). 아니면 null */
  recurrence?: RecurrenceRef | null
  // legacy / v0 fields (optional)
  deadline?: DateTimeWithZone
  importance?: number
  difficulty?: DifficultyValue
  duration?: string
}

export type ScheduleRequest = {
  title: string
  description: string
  date: DateTimeWithZone
  scheduleType: ScheduleTaskType
  taskId?: number
  timePinned?: boolean
}

export type ScheduleFormValues = {
  expectedVersion?: number
  recurrenceVersion?: number
  title: string
  description: string
  date: Date
  scheduleType: ScheduleTaskType
  /** 계획 길이(분) 입력칸 값. 비우면 서버 기본값(새 일정 30분)이나 기존 값 */
  plannedDurationMinutes?: string
  taskId?: number
  /** 시각 고정. 시작 시간을 직접 바꾸면 폼이 켠다 */
  timePinned: boolean
}

export type ScheduleSummary = {
  spaceId?: number
  projectId?: number | null
  assigneeId?: number | null
  assigneeNickname?: string | null
  version?: number
  allowedActions?: AllowedActions
  id: number
  ownerId: number
  title: string
  description: string
  date: DateTimeWithZone
  scheduleType?: ScheduleTaskType // 백엔드에서 제공하지 않을 수 있음
  state: ScheduleState
  duration?: string
  /** 계획 길이(ISO-8601) */
  plannedDuration?: string
  taskId?: number
  timePinned?: boolean
  /** 반복 회차이면 시리즈와 회차 날짜(ADR-0019) */
  recurrence?: RecurrenceRef | null
  // optional legacy fields
  deadline?: DateTimeWithZone
  importance?: number
  difficulty?: DifficultyValue
}

export type DateSchedulePresence = Record<
  string,
  {
    hasSchedule: boolean
    hasOverdue?: boolean
  }
>

export type OverdueSummary = {
  hasOverdue: boolean
  count?: number
  earliestDate?: string
}
