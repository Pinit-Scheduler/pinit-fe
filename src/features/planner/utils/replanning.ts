import type { DayReplanApplyRequest, DayReplanPreview } from '../types/replan'

const BUFFER_MS = 10 * 60_000

const REASON_LABELS: Record<string, string> = {
  TIME_PINNED: '시각 고정이 켜진 일정은 그대로 둬요.',
  RECURRING_SCHEDULE: '반복 일정은 이번 재배치에서 유지해요.',
  IN_PROGRESS: '진행 중인 일정은 유지해요.',
  SUSPENDED: '일시정지한 일정은 유지해요.',
  COMPLETED: '완료한 일정은 유지해요.',
  TASK_UNAVAILABLE: '연결된 작업을 배치할 수 없어 유지해요.',
  OUTSIDE_TODAY: '오늘 밖에서 시작한 일정은 유지해요.',
  NOT_ASSIGNED_TO_YOU: '나에게 배정되지 않은 작업의 일정은 유지해요.',
  OUTSIDE_PROJECT: '선택한 프로젝트 밖 작업의 일정은 유지해요.',
  OUTSIDE_SPACE: '선택한 스페이스 밖 작업의 일정은 유지해요.',
  DEADLINE_PASSED: '마감 안에 끝낼 수 없어 배치하지 못했어요.',
  PREDECESSOR_NOT_PLACED: '선행 작업을 먼저 끝낼 수 없어 배치하지 못했어요.',
  NO_FITTING_SLOT: '오늘 남은 시간과 마감·생활 시간·다른 일정을 고려하면 충분한 시간이 없어요.',
}

export const replanReasonLabel = (reason: string) =>
  REASON_LABELS[reason] ?? '현재 조건에서 이동할 수 없어요. 기존 일정을 유지해요.'

export const validateReplanDelay = (value: string): string | null => {
  if (!/^\d+$/.test(value)) return '시작까지 여유를 0~240분의 정수로 입력해 주세요.'
  const minutes = Number(value)
  return minutes >= 0 && minutes <= 240
    ? null
    : '시작까지 여유를 0~240분의 정수로 입력해 주세요.'
}

/** Preserve server proposal order, discard IDs outside this snapshot, never send new times. */
export const buildReplanApplyRequest = (
  preview: DayReplanPreview,
  selectedIds: number[],
): DayReplanApplyRequest => {
  const selected = new Set(selectedIds)
  return {
    date: preview.date,
    zoneId: preview.zoneId,
    delayMinutes: preview.delayMinutes,
    plannedAt: preview.plannedAt,
    snapshotToken: preview.snapshotToken,
    selectedScheduleIds: preview.changes
      .filter((change) => selected.has(change.scheduleId))
      .map((change) => change.scheduleId),
  }
}

export const isReplanExpired = (plannedAt: string, now: number) => {
  const generated = Date.parse(plannedAt)
  return !Number.isFinite(generated) || now - generated >= 15 * 60_000
}

/** 응답 안의 `taskId → taskTitle`로 제목을 찾는다. 응답에 없거나 제목을 모르는 id는 뺀다. */
export const relationTitles = (preview: DayReplanPreview, ids: number[] | undefined): string[] => {
  const titles = new Map<number, string>()
  for (const item of [...preview.changes, ...preview.protectedSchedules, ...preview.unplaced])
    if (item.taskId != null && item.taskTitle) titles.set(item.taskId, item.taskTitle)
  return (ids ?? []).flatMap((id) => { const title = titles.get(id); return title ? [title] : [] })
}

/**
 * 서버가 고른 변경이 그대로 두는 일정·생활 시간과 겹쳐 적용을 거절할 때 보내는 문구.
 * pinit-monolith `PlanningErrorMessages.REPLAN_OVERLAP`을 그대로 옮겼다. 이 문구일 때만 함께 골라야 하는 일정을 덧붙인다.
 */
export const REPLAN_OVERLAP_MESSAGE =
  '고른 변경이 그대로 두는 일정이나 생활 시간과 겹쳐요. 관련 변경을 함께 고르거나 변경 미리보기를 다시 받아 주세요.'

/**
 * 고른 바뀜의 새 구간과 10분 여유 안에서 겹치는, 고르지 않은 바뀜의 scheduleId(오름차순).
 * 서버는 고르지 않은 일정을 원래 자리에 둔 채 검사하므로 이 일정을 함께 골라야 적용된다.
 * 함께 고른 일정의 새 구간이 또 다른 일정의 원래 자리와 겹칠 수 있어, 더 늘지 않을 때까지 따라간다.
 */
export const companionsFor = (preview: DayReplanPreview, selected: number[]): number[] => {
  const picked = new Set(selected)
  const added: number[] = []
  let frontier = preview.changes.filter((change) => picked.has(change.scheduleId))
  while (frontier.length > 0) {
    const next = preview.changes
      .filter((change) => !picked.has(change.scheduleId))
      .filter((other) => frontier.some((change) =>
        Date.parse(change.afterEnd) + BUFFER_MS > Date.parse(other.beforeStart) &&
        Date.parse(other.beforeEnd) + BUFFER_MS > Date.parse(change.afterStart)))
    for (const change of next) { picked.add(change.scheduleId); added.push(change.scheduleId) }
    frontier = next
  }
  return added.sort((a, b) => a - b)
}

/**
 * 시각 고정을 바꾼 뒤 포커스를 돌려줄 요소의 id. 저장하는 동안 토글이 꺼져 포커스를 잃고 미리보기도 새로 그려지므로,
 * 새 미리보기에서 같은 일정의 토글로 돌아간다. 토글이 없는 줄이면 그 줄, 줄도 없으면 결과 제목, 미리보기가 없으면 미리보기 버튼이다.
 * 패널은 바뀜·못 놓음·`TIME_PINNED` 줄에만 토글을 그린다.
 */
export const pinFocusTarget = (preview: DayReplanPreview | null, scheduleId: number): string => {
  if (!preview) return 'day-replan-submit'
  const has = (items: { scheduleId: number }[]) => items.some((item) => item.scheduleId === scheduleId)
  const kept = preview.protectedSchedules.find((item) => item.scheduleId === scheduleId)
  if (has(preview.changes) || has(preview.unplaced) || kept?.reason === 'TIME_PINNED') return `day-replan-pin-${scheduleId}`
  return kept ? `day-replan-row-${scheduleId}` : 'day-replan-result'
}
