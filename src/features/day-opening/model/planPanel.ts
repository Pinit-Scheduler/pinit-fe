/**
 * 오늘 계획 판의 값. 흐름의 현재 답에서 계산하는 순수 함수이고 서버에 묻지 않는다.
 * 저장 시점은 그대로(계속을 누를 때)이고, 확인해 띠가 뜬 답과 시간 칩의 지금 값만 판에 먼저 보인다.
 */

import type { DayOpeningPlanView } from '../api/dayOpeningApi'
import { activeItems, isTaskItem, type Draft, type DraftItem, type PickCatalogEntry, type Step } from './flow'
import { localDateTimeOf } from './format'

export type PendingAnswer =
  | { key: string; field: 'impact' | 'doneCondition'; text: string }
  | { key: string; field: 'minutes'; minutes: number }

export type PlanPanelInput = {
  /** 회원 시간대. 일정 시작(Instant)을 시각으로 바꾼다. */
  zone: string
  draft: Draft
  step: Step | null
  pending: PendingAnswer | null
  picking: readonly PickCatalogEntry[] | null
  /** 오늘 가능한가에서 켜 둔 줄의 키. 그 단계에서만 판이 이 집합을 미룬 것으로 본다. */
  deferPreview: readonly string[] | null
  remainingMinutes: number
  pinned: boolean
}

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

/** 확인해 띠가 뜬 왜·끝, 그리고 시간 단계에서 고르는 칩의 지금 값. */
export const pendingAnswer = (
  step: Step | null,
  now: { confirmed: boolean; text: string; minutes: number | null },
): PendingAnswer | null => {
  if (!step) return null
  if (step.kind === 'why' && now.confirmed && now.text) return { key: step.key, field: 'impact', text: now.text }
  if (step.kind === 'done' && now.confirmed && now.text) return { key: step.key, field: 'doneCondition', text: now.text }
  if (step.kind === 'time' && now.minutes !== null) return { key: step.key, field: 'minutes', minutes: now.minutes }
  return null
}

/** 첫 순서 먼저, 그다음 목록 차례. 미룬 일은 뺀다. */
export const orderedActive = (draft: Draft): DraftItem[] => {
  const items = activeItems(draft)
  return [...items.filter((item) => item.key === draft.firstKey), ...items.filter((item) => item.key !== draft.firstKey)]
}

export const meterOf = (total: number, remaining: number): { fill: number; cap: number } => {
  const max = Math.max(total, remaining, 1) * 1.08
  return { fill: Math.min(1, total / max), cap: Math.min(1, remaining / max) }
}

type RowSource = Pick<
  DraftItem,
  'key' | 'kind' | 'title' | 'impact' | 'doneCondition' | 'plannedMinutes' | 'defaultMinutes' | 'plannedStart' | 'scheduleStart'
>

const blank = (entry: PickCatalogEntry): RowSource => ({
  key: entry.key,
  kind: entry.kind,
  title: entry.title,
  impact: null,
  doneCondition: null,
  plannedMinutes: null,
  defaultMinutes: entry.defaultMinutes,
  plannedStart: null,
  scheduleStart: entry.scheduleStart,
})

/** 줄의 시각(회원 시간대 LocalDateTime). 할 일은 `plannedStart`, 일정은 `scheduleStart`. */
const startOf = (item: RowSource, zone: string): string | null => {
  const at = isTaskItem(item) ? item.plannedStart : item.scheduleStart
  return at ? localDateTimeOf(at, zone) : null
}

/** 시각 있는 줄은 시각 순으로 앞에, 없는 줄은 그대로의 차례로 뒤에. 같은 시각은 들어온 차례를 지킨다. */
const byTime = (items: RowSource[], zone: string): { item: RowSource; start: string | null }[] => {
  const tagged = items.map((item, index) => ({
    item,
    start: startOf(item, zone),
    index,
  }))
  return [
    ...tagged.filter((row) => row.start !== null).sort((a, b) => (a.start! < b.start! ? -1 : a.start! > b.start! ? 1 : a.index - b.index)),
    ...tagged.filter((row) => row.start === null),
  ]
}

/** 오늘 가능한가에서 켜 둔 줄을 미룬 것으로 본 초안. 미룬 첫 순서는 비운다. */
const previewed = (draft: Draft, deferKeys: readonly string[]): Draft => {
  const on = new Set(deferKeys)
  return {
    items: draft.items.map((item) => (item.deferred === on.has(item.key) ? item : { ...item, deferred: on.has(item.key) })),
    firstKey: draft.firstKey !== null && on.has(draft.firstKey) ? null : draft.firstKey,
  }
}

export const planPanelView = (input: PlanPanelInput): PlanPanelView => {
  const { step, pending, picking, remainingMinutes, pinned, zone } = input
  const draft = input.deferPreview !== null && step?.kind === 'budget' ? previewed(input.draft, input.deferPreview) : input.draft
  const base: RowSource[] = picking
    ? picking.map((entry) => draft.items.find((item) => item.key === entry.key) ?? blank(entry))
    : orderedActive(draft)
  const pickedKeys = new Set(picking ? picking.map((entry) => entry.key) : [])
  const asking =
    !pinned && step !== null && (step.kind === 'why' || step.kind === 'done' || step.kind === 'time' || step.kind === 'when')
      ? step.key
      : null

  let currentIndex: number | null = null
  const ordered = byTime(base, zone)
  const rows: PlanRow[] = ordered.map(({ item, start }, index) => {
    const mine = pending && pending.key === item.key ? pending : null
    const now = asking === item.key
    if (now) currentIndex = index
    return {
      key: item.key,
      n: index + 1,
      title: item.title,
      time: start === null ? null : start.slice(11, 16),
      impact: mine && mine.field === 'impact' ? mine.text : item.impact,
      doneCondition: mine && mine.field === 'doneCondition' ? mine.text : item.doneCondition,
      minutes:
        mine && mine.field === 'minutes'
          ? mine.minutes
          : isTaskItem(item)
            ? item.plannedMinutes
            : (item.plannedMinutes ?? item.defaultMinutes),
      now,
    }
  })

  // 합계는 `budgetOf`처럼 NEW·MOVE의 분만 더한다. 일정의 분은 이미 남은 시간에서 빠져 있다.
  const totalMinutes = rows.reduce((sum, row, index) => sum + (isTaskItem(ordered[index].item) ? (row.minutes ?? 0) : 0), 0)
  const firstUntimed = rows.findIndex((row) => row.time === null)
  const overMinutes = Math.max(0, totalMinutes - remainingMinutes)
  return {
    rows,
    untimedFrom: firstUntimed === -1 ? null : firstUntimed,
    firstTime: rows.length > 0 ? rows[0].time : null,
    deferred: draft.items
      .filter((item) => item.deferred && !pickedKeys.has(item.key))
      .map((item) => ({ key: item.key, title: item.title })),
    currentIndex,
    selectedMinutes: totalMinutes,
    capacityMinutes: remainingMinutes,
    overMinutes,
    over: totalMinutes > remainingMinutes,
    meter: meterOf(totalMinutes, remainingMinutes),
    pinned,
  }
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
