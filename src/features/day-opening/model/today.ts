/** 오늘 화면 쪽 판단: 카드 상태, 하루 한 번 자동 열기, 완료 확인 대상, 흐름을 닫을 때 갈 곳. */

type ItemLike = {
  id: number
  taskId: number
  position: number
  taskTitle: string
  taskState: string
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
  taskId: number
  title: string
  doneCondition: string | null
  plannedMinutes: number | null
  action: 'share' | 'outcome' | 'unavailable'
  outcome: 'MET' | 'PARTLY' | 'NOT_MET' | null
  taskState: string
}

export type CardState =
  | { kind: 'start'; streak: number }
  | { kind: 'resume'; streak: number }
  | { kind: 'commitments'; streak: number; rows: CommitmentRow[] }

const TODAY_PATH = '/app/today'

const recordedOutcome = (outcome: string): CommitmentRow['outcome'] =>
  outcome === 'MET' || outcome === 'PARTLY' || outcome === 'NOT_MET' ? outcome : null

export const cardState = (today: TodayLike): CardState => {
  const streak = today.streak.current
  if (!today.opening) return { kind: 'start', streak }
  if (!today.opening.finishedAt) return { kind: 'resume', streak }
  const rows = [...today.opening.items]
    .filter((item) => !item.deferred)
    .sort((a, b) => a.position - b.position)
    .map((item): CommitmentRow => ({
      itemId: item.id,
      taskId: item.taskId,
      title: item.taskTitle,
      doneCondition: item.doneCondition,
      plannedMinutes: item.plannedMinutes,
      action: item.taskState !== 'ACTIVE' ? 'unavailable' : item.outcome === 'NONE' ? 'share' : 'outcome',
      outcome: recordedOutcome(item.outcome),
      taskState: item.taskState,
    }))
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

/** 오늘 기록(마쳤든 아니든)에 그 할 일이 있고 결과가 없고 미루지 않았을 때만. */
export const completionTarget = (
  today: TodayLike | undefined,
  taskId: number,
): { itemId: number; title: string; doneCondition: string | null } | null => {
  const item = today?.opening?.items.find((candidate) => candidate.taskId === taskId)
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
