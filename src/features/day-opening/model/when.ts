/**
 * 하루 열기 "언제" 단계의 빈 칸과 시작 보기. React·DOM 없이 epoch ms 구간만 다룬다.
 * 시각 문자열은 회원 시간대의 'YYYY-MM-DDTHH:mm:ss'다(Intl 기반, 전역 시간대를 바꾸지 않는다).
 */

import type { DayOpeningToday, DayOpeningView } from '../api/dayOpeningApi'
import { type Draft, activeItems, isTaskItem, minutesOf, taskKey } from './flow'
import { epochOfLocal, localDateTimeOf } from './format'
import { whenLabel } from './labels'

export type Interval = { start: number; end: number }

const MINUTE = 60_000
const STEP = 5 * MINUTE
const HALF_HOUR = 30 * MINUTE
const DEFAULT_MAX = 4

const merge = (intervals: Interval[]): Interval[] => {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  const out: Interval[] = []
  for (const interval of sorted) {
    const last = out[out.length - 1]
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end)
    else out.push({ ...interval })
  }
  return out
}

/** 지금 초안에서 미루지 않은 항목의 키. `freeOf`·`remainingOf`가 옮긴 칸을 되돌릴지 본다. */
export const activeKeysOf = (draft: Draft): ReadonlySet<string> => new Set(activeItems(draft).map((item) => item.key))

/**
 * 오늘의 빈 칸. 다시 정하기로 연 날(`opening`)이면 그 기록의 내가 만든 칸 — 시작 전(`NOT_STARTED`)이며 시작이 지금 이후인 것 —
 * 을 되돌려 합친다(이번에 다시 정하는 칸이라서). `CREATED`는 늘 되돌린다(빼면 서버가 지운다). `MOVED`는 그 할 일이 지금
 * 초안에서 고른 채 미루지 않았을 때(`active`에 그 할 일 키가 있을 때)만 되돌린다. 빼거나 미루면 서버가 그 자리에 둔다(ADR-0039 §4).
 * `remaining`은 합친 칸의 합을 5분 단위로 내린 분이다.
 */
export const freeOf = (
  today: Pick<DayOpeningToday, 'freeIntervals'>,
  opening: Pick<DayOpeningView, 'items'> | null,
  now: number,
  active: ReadonlySet<string>,
): { free: Interval[]; remaining: number } => {
  const parts: Interval[] = today.freeIntervals.map((i) => ({ start: Date.parse(i.start), end: Date.parse(i.end) }))
  for (const item of opening?.items ?? []) {
    if (item.scheduleOrigin !== 'CREATED' && item.scheduleOrigin !== 'MOVED') continue
    if (item.scheduleOrigin === 'MOVED' && (item.taskId === null || !active.has(taskKey(item.taskId)))) continue
    if (item.scheduleState !== 'NOT_STARTED' || item.plannedStart === null || item.plannedMinutes === null) continue
    const start = Date.parse(item.plannedStart)
    if (!(start >= now)) continue
    parts.push({ start, end: start + item.plannedMinutes * MINUTE })
  }
  const free = merge(parts)
  const total = free.reduce((sum, i) => sum + (i.end - i.start), 0)
  return { free, remaining: Math.floor(total / MINUTE / 5) * 5 }
}

const ceilTo = (value: number, unit: number): number => Math.ceil(value / unit) * unit

/**
 * `key` 항목 앞에 있는, 미루지 않은 할 일 항목이 정한 칸. 일정 항목은 이미 빈 칸 밖이라 넣지 않는다.
 * 시작이 지난 항목은 서버가 마무리에서 지금(5분 올림)으로 당겨 같은 길이로 만들므로 그 당긴 칸을 차지한다.
 */
export const takenBefore = (draft: Draft, key: string, zone: string, now: number): Interval[] => {
  const index = draft.items.findIndex((item) => item.key === key)
  if (index < 0) return []
  const before = new Set(draft.items.slice(0, index).map((item) => item.key))
  const pulled = ceilTo(now, STEP)
  const out: Interval[] = []
  for (const item of activeItems(draft)) {
    if (!before.has(item.key) || !isTaskItem(item) || item.plannedStart === null) continue
    const start = Math.max(epochOfLocal(item.plannedStart, zone), pulled)
    out.push({ start, end: start + minutesOf(item) * MINUTE })
  }
  return out
}

/** 'HH:mm' 부분. */
const clock = (local: string): string => local.slice(11, 16)

type WhenInput = { free: Interval[]; taken: Interval[]; minutes: number; now: number; zone: string; max?: number }

/** 시작 보기(회원 시간대 LocalDateTime). 규칙은 계약 문서의 "언제" 보기를 본다. */
export const whenOptions = ({ free, taken, minutes, now, zone, max = DEFAULT_MAX }: WhenInput): string[] => {
  if (max <= 0 || minutes <= 0) return []
  const length = minutes * MINUTE
  const valid: number[] = []
  for (const interval of merge(free)) {
    const from = ceilTo(Math.max(interval.start, now), STEP)
    for (let start = from; start + length <= interval.end; start += STEP) {
      if (taken.some((t) => start < t.end && t.start < start + length)) continue
      valid.push(start)
    }
  }
  if (valid.length === 0) return []
  const first = valid[0]
  const last = valid[valid.length - 1]
  const picked = new Set<number>([first])
  const more = max - 1
  // 30분 단위는 회원 시간대의 시계 기준이다.
  const aligned = valid.filter((start) => start !== first && epochOfLocal(localDateTimeOf(start, zone), 'UTC') % HALF_HOUR === 0)
  const lo = first + length < last ? first + length : first
  for (let i = 1; i <= more && aligned.length > 0; i += 1) {
    const point = lo + ((last - lo) * i) / (more + 1)
    let best: number | null = null
    for (const start of aligned) {
      if (picked.has(start)) continue
      if (best === null || Math.abs(start - point) < Math.abs(best - point)) best = start
    }
    if (best !== null) picked.add(best)
  }
  return [...picked].sort((a, b) => a - b).map((start) => localDateTimeOf(start, zone))
}

/**
 * 보기 이름. `nowLocal`(지금, 같은 시간대의 LocalDateTime)을 주면 시작이 [지금, 지금+5분)일 때 "지금 10:20"이다.
 * 보기는 지난 시각을 빼고 5분 단위로 올림하므로, 지금 시작하는 보기는 이 구간에 든다.
 */
export const formatWhen = (start: string, nowLocal?: string): string => {
  let isNow = false
  if (nowLocal) {
    const diff = epochOfLocal(start, 'UTC') - epochOfLocal(nowLocal, 'UTC')
    isNow = diff >= 0 && diff < STEP
  }
  return whenLabel(clock(start), isNow)
}

/**
 * 저장된 시작(회원 시간대 LocalDateTime)에 `minutes`가 그대로 들어가는가: 지나지 않았고, 빈 칸 하나 안이고,
 * 앞 항목의 칸과 겹치지 않는다. 보인 값을 그대로 받으므로 5분 단위는 보지 않는다.
 */
export const startFits = ({ free, taken, minutes, now, zone, start }: Omit<WhenInput, 'max'> & { start: string }): boolean => {
  const from = epochOfLocal(start, zone)
  const to = from + minutes * MINUTE
  if (!(from >= now) || minutes <= 0) return false
  if (taken.some((t) => from < t.end && t.start < to)) return false
  return merge(free).some((interval) => interval.start <= from && to <= interval.end)
}

/**
 * 오늘 가능한가의 남은 시간. 서버의 `remainingMinutes`에, 다시 정하기로 연 날 되돌려 넣는 내가 만든 칸(`freeOf`)만큼을 더한다.
 * `active`는 지금 초안의 미루지 않은 키(`activeKeysOf`)다.
 */
export const remainingOf = (
  today: Pick<DayOpeningToday, 'freeIntervals' | 'remainingMinutes'> & { opening: Pick<DayOpeningView, 'items'> | null },
  now: number,
  active: ReadonlySet<string>,
): number => {
  const withOwn = freeOf(today, today.opening, now, active).remaining
  const without = freeOf(today, null, now, active).remaining
  return today.remainingMinutes + Math.max(0, withOwn - without)
}
