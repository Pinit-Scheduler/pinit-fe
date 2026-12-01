/**
 * 오늘 일정 자동 배치. 요청은 스페이스·프로젝트를 보내지 않는다(내 하루 전체).
 * Existing Schedule IDs survive both preview and apply. Times are ISO instants.
 * `delayMinutes`는 "시작까지 여유"(지금부터 몇 분 뒤부터 채울까요)다.
 */
export type DayReplanRequest = {
  date: string
  zoneId: string
  delayMinutes: number
}

/** 작업이 연결되지 않은 일정이면 taskId·taskTitle은 null이고 관계 목록은 비어 있다. 관계는 같은 응답에 나오는 작업만 담는다. */
export type ReplanRelations = {
  taskId: number | null
  taskTitle: string | null
  predecessorTaskIds: number[]
  successorTaskIds: number[]
}

export type ReplanChange = ReplanRelations & {
  scheduleId: number
  title: string
  expectedVersion: number
  beforeStart: string
  beforeEnd: string
  afterStart: string
  afterEnd: string
  calibrationApplied: boolean
}

export type ReplanProtected = ReplanRelations & {
  scheduleId: number
  title: string
  start: string
  end: string
  reason: string
}

export type ReplanUnplaced = ReplanRelations & {
  scheduleId: number
  title: string
  reason: string
}

export type DayReplanPreview = DayReplanRequest & {
  /** 응답은 요청 값을 그대로 돌려준다. 이 화면은 보내지 않으므로 늘 null이다. */
  spaceId: null
  projectId: null
  plannedAt: string
  snapshotToken: string
  windowStart: string
  windowEnd: string
  changes: ReplanChange[]
  protectedSchedules: ReplanProtected[]
  unplaced: ReplanUnplaced[]
}

export type DayReplanApplyRequest = DayReplanRequest & {
  plannedAt: string
  snapshotToken: string
  selectedScheduleIds: number[]
}

export type DayReplanApplyResponse = { appliedScheduleIds: number[] }
