/**
 * 오늘 계획 판의 보기. 줄·차례·시각·합계는 서버 판(`plan.panel`)과 막대(`plan.budget`) 그대로이고,
 * 여기서는 지금 묻는 줄 밝히기, 막대 비율, 새로 채워진 칸 찾기만 한다.
 */

import type { DayOpeningPlanView } from '../api/dayOpeningApi'

export type PlanRow = {
  /** 항목 키(`t:`·`s:`). */
  key: string
  n: number
  title: string
  /** 회원 시간대의 'HH:mm'. 시각이 없으면 null("시간 정하기 전" 묶음). */
  time: string | null
  impact: string | null
  doneCondition: string | null
  minutes: number | null
  now: boolean
}

export type PlanPanelView = {
  rows: PlanRow[]
  /** 시각 없는 줄이 시작하는 자리. 없으면 null. */
  untimedFrom: number | null
  /** 맨 위 줄의 시각(폰 요약의 "첫 일"). 시각 없는 줄이 맨 위면 null. */
  firstTime: string | null
  deferred: { key: string; title: string }[]
  currentIndex: number | null
  /** 고른 일의 합(분). */
  selectedMinutes: number
  /** 쓸 수 있는 시간(분). */
  capacityMinutes: number
  overMinutes: number
  over: boolean
  meter: { fill: number; cap: number }
  pinned: boolean
}

export const PANEL_FILL_MS = 450

export const meterOf = (total: number, remaining: number): { fill: number; cap: number } => {
  const max = Math.max(total, remaining, 1) * 1.08
  return { fill: Math.min(1, total / max), cap: Math.min(1, remaining / max) }
}

/** 서버 판(`plan.panel`)과 `budget`을 그대로 판 보기로 옮긴다. 지금 묻는 줄(`askingKey`)만 `now`다(판단 19). */
export const panelFrom = (
  plan: DayOpeningPlanView,
  options: { askingKey: string | null; pinned: boolean },
): PlanPanelView => {
  const { askingKey, pinned } = options
  const rows: PlanRow[] = plan.panel.rows.map((row) => ({
    key: row.key,
    n: row.n,
    title: row.title,
    time: row.time,
    impact: row.impact,
    doneCondition: row.doneCondition,
    minutes: row.minutes,
    now: !pinned && askingKey !== null && row.key === askingKey,
  }))
  const at = rows.findIndex((row) => row.now)
  const { budget } = plan
  return {
    rows,
    untimedFrom: plan.panel.untimedFrom,
    firstTime: plan.panel.firstTime,
    deferred: plan.panel.deferred,
    currentIndex: at === -1 ? null : at,
    selectedMinutes: budget.selectedMinutes,
    capacityMinutes: budget.capacityMinutes,
    overMinutes: budget.overMinutes,
    over: !budget.fits,
    meter: meterOf(budget.selectedMinutes, budget.capacityMinutes),
    pinned,
  }
}

/** 값이 없다가 생겼거나 바뀐 칸의 키(`<항목 키>:impact|doneCondition|minutes`). */
export const filledKeys = (before: PlanPanelView | null, after: PlanPanelView): string[] => {
  if (!before) return []
  const keys: string[] = []
  for (const row of after.rows) {
    const old = before.rows.find((candidate) => candidate.key === row.key)
    for (const field of ['impact', 'doneCondition', 'minutes'] as const) {
      if (row[field] !== null && row[field] !== (old ? old[field] : null)) keys.push(`${row.key}:${field}`)
    }
  }
  return keys
}
