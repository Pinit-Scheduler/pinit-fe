/** 오늘 화면 쪽 판단: 카드 상태, 하루 한 번 자동 열기, 완료 확인 대상, 흐름을 닫을 때 갈 곳. */

import { localDateTimeOf } from './format'

type ItemLike = {
  id: number
  taskId: number | null
  position: number
  taskTitle: string
  taskState: string | null
  scheduleId: number | null
  plannedStart: string | null
  scheduleState?: string | null
  doneCondition: string | null
  plannedMinutes: number | null
  deferred: boolean
  outcome: string
}

/** R1에서 필요한 부분만 담은 구조 타입. */
export type TodayLike = {
  date: string
  opening: { finishedAt: string | null; items: readonly ItemLike[] } | null
  candidates: readonly unknown[]
  streak: { current: number }
}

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

export type CardState =
  | { kind: 'start'; streak: number }
  | { kind: 'resume'; streak: number }
  | { kind: 'commitments'; streak: number; rows: CommitmentRow[] }

const TODAY_PATH = '/app/today'

const recordedOutcome = (outcome: string): CommitmentRow['outcome'] =>
  outcome === 'MET' || outcome === 'PARTLY' || outcome === 'NOT_MET' ? outcome : null

export const cardState = (today: TodayLike, zone: string): CardState => {
  const streak = today.streak.current
  if (!today.opening) return { kind: 'start', streak }
  if (!today.opening.finishedAt) return { kind: 'resume', streak }
  // 오늘 고른 일을 시각 순으로. 시각 없는 항목(옛 모양)은 뒤에서 차례대로.
  const rows = [...today.opening.items]
    .filter((item) => !item.deferred)
    .map((item) => ({ item, local: item.plannedStart ? localDateTimeOf(item.plannedStart, zone) : null }))
    .sort((a, b) => {
      if (a.local !== b.local) return a.local === null ? 1 : b.local === null ? -1 : a.local < b.local ? -1 : 1
      return a.item.position - b.item.position
    })
    .map(({ item, local }): CommitmentRow => {
      const gone = item.taskId === null ? item.scheduleState === 'GONE' : item.taskState !== 'ACTIVE'
      return {
        itemId: item.id,
        taskId: item.taskId,
        scheduleId: item.scheduleId,
        time: local ? local.slice(11, 16) : null,
        title: item.taskTitle,
        doneCondition: item.doneCondition,
        plannedMinutes: item.plannedMinutes,
        action: gone ? 'unavailable' : item.outcome === 'NONE' ? 'share' : 'outcome',
        outcome: recordedOutcome(item.outcome),
        taskState: item.taskState,
      }
    })
  return { kind: 'commitments', streak, rows }
}

export const openedOnValue = (account: string, date: string): string => `${account}|${date}`

export const shouldAutoOpen = (input: {
  enabled: boolean
  nativeShell: boolean
  today: TodayLike
  openedOn: string | null
  account: string
}): boolean =>
  input.enabled &&
  !input.nativeShell &&
  input.today.opening === null &&
  input.today.candidates.length > 0 &&
  input.openedOn !== openedOnValue(input.account, input.today.date)

/** 회고의 놓친 항목 키. 할 일 없는 항목은 일정 id로 구분한다. */
export const missKey = (miss: { date: string; taskId: number | null; scheduleId: number | null }): string =>
  `${miss.date}-${miss.taskId ?? `s${miss.scheduleId}`}`

/** 오늘 기록(마쳤든 아니든)에 그 일정(없으면 그 할 일)의 항목이 있고 결과가 없고 미루지 않았을 때만. 일정 id가 먼저다. */
export const completionTarget = (
  today: TodayLike | undefined,
  ref: { taskId: number | null; scheduleId: number | null },
): { itemId: number; title: string; doneCondition: string | null } | null => {
  const items = today?.opening?.items ?? []
  const item =
    (ref.scheduleId !== null ? items.find((candidate) => candidate.scheduleId === ref.scheduleId) : undefined) ??
    (ref.taskId !== null ? items.find((candidate) => candidate.taskId === ref.taskId) : undefined)
  if (!item || item.deferred || item.outcome !== 'NONE') return null
  return { itemId: item.id, title: item.taskTitle, doneCondition: item.doneCondition }
}

/** 오늘 화면에서 연 것(앱 안 기록이 있음)이면 뒤로, 아니면 오늘 화면으로 바꾼다. */
export const closeAction = (
  state: unknown,
  historyIdx: number | undefined,
): { back: true } | { back: false; to: '/app/today' } => {
  const fromToday = typeof state === 'object' && state !== null && (state as { from?: unknown }).from === 'today'
  return fromToday && (historyIdx ?? 0) > 0 ? { back: true } : { back: false, to: TODAY_PATH }
}
