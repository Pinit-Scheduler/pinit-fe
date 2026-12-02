/**
 * 오늘 화면 쪽: 카드·자동 열기·완료 확인 대상은 서버(`GET /today`의 card·autoOpen·outcomeTargets)가 판단하고,
 * 여기는 읽기만 한다. 이 기기의 설정(자동 열기, 네이티브 셸, 오늘 이미 열었는지)과 흐름을 닫을 때 갈 곳만 FE가 정한다.
 */

import type { DayOpeningToday } from '../api/dayOpeningApi'

type Ref = { taskId: number | null; scheduleId: number | null }

export type CommitmentRow = {
  itemId: number
  taskId: number | null
  scheduleId: number | null
  /** 회원 시간대의 'HH:mm'. 시각이 없으면 null. */
  time: string | null
  title: string
  doneCondition: string | null
  plannedMinutes: number | null
  action: 'share' | 'outcome' | 'unavailable'
  outcome: 'MET' | 'PARTLY' | 'NOT_MET' | null
  taskState: string | null
}

export type CardView = { kind: 'start' | 'resume' | 'commitments'; streak: number; rows: CommitmentRow[] }

const TODAY_PATH = '/app/today'

const KINDS = { START: 'start', RESUME: 'resume', DONE: 'commitments' } as const

/** 서버 state를 그대로 그린다. 줄은 서버 차례 그대로, 가능하지 않은 줄은 'unavailable'. */
export const cardFrom = (today: Pick<DayOpeningToday, 'card' | 'streak'>): CardView => ({
  kind: KINDS[today.card.state],
  streak: today.streak.current,
  rows: today.card.rows.map(
    (row): CommitmentRow => ({
      itemId: row.itemId,
      taskId: row.taskId,
      scheduleId: row.scheduleId,
      time: row.time,
      title: row.title,
      doneCondition: row.doneCondition,
      plannedMinutes: row.plannedMinutes,
      action: !row.available ? 'unavailable' : row.outcome === 'NONE' ? 'share' : 'outcome',
      outcome: row.outcome === 'NONE' ? null : row.outcome,
      taskState: row.taskState,
    }),
  ),
})

export const openedOnValue = (account: string, date: string): string => `${account}|${date}`

/** 서버가 열 수 있다고 하고(eligible), 이 기기의 설정·셸·오늘 연 기록이 막지 않을 때만. */
export const autoOpenNow = (input: {
  eligible: boolean
  enabled: boolean
  nativeShell: boolean
  openedOn: string | null
  account: string
  date: string
}): boolean =>
  input.eligible && input.enabled && !input.nativeShell && input.openedOn !== openedOnValue(input.account, input.date)

/** 회고의 놓친 항목 키. 할 일 없는 항목은 일정 id로 구분한다. */
export const missKey = (miss: { date: string; taskId: number | null; scheduleId: number | null }): string =>
  `${miss.date}-${miss.taskId ?? `s${miss.scheduleId}`}`

/** 서버가 준 outcomeTargets에서 일정 id가 맞는 것을 먼저, 없으면 할 일 id로 찾는다. 판단은 서버가 했다. */
export const outcomeTargetFor = (
  today: Pick<DayOpeningToday, 'outcomeTargets'> | undefined,
  ref: Ref,
): { itemId: number; title: string; doneCondition: string | null } | null => {
  const targets = today?.outcomeTargets ?? []
  const target =
    (ref.scheduleId !== null ? targets.find((candidate) => candidate.scheduleId === ref.scheduleId) : undefined) ??
    (ref.taskId !== null ? targets.find((candidate) => candidate.taskId === ref.taskId) : undefined)
  return target ? { itemId: target.itemId, title: target.title, doneCondition: target.doneCondition } : null
}

/** 오늘 화면에서 연 것(앱 안 기록이 있음)이면 뒤로, 아니면 오늘 화면으로 바꾼다. */
export const closeAction = (
  state: unknown,
  historyIdx: number | undefined,
): { back: true } | { back: false; to: '/app/today' } => {
  const fromToday = typeof state === 'object' && state !== null && (state as { from?: unknown }).from === 'today'
  return fromToday && (historyIdx ?? 0) > 0 ? { back: true } : { back: false, to: TODAY_PATH }
}
