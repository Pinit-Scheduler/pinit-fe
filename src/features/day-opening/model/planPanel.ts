/**
 * 오늘 계획 판의 값. 흐름의 현재 답에서 계산하는 순수 함수이고 서버에 묻지 않는다.
 * 저장 시점은 그대로(계속을 누를 때)이고, 확인해 띠가 뜬 답과 시간 칩의 지금 값만 판에 먼저 보인다.
 */

import { activeItems, type Draft, type DraftItem, type PickCatalogEntry, type Step } from './flow'

export type PendingAnswer =
  | { taskId: number; field: 'impact' | 'doneCondition'; text: string }
  | { taskId: number; field: 'minutes'; minutes: number }

export type PlanPanelInput = {
  draft: Draft
  step: Step | null
  pending: PendingAnswer | null
  picking: readonly PickCatalogEntry[] | null
  /** 오늘 가능한가에서 켜 둔 줄. 그 단계에서만 판이 이 집합을 미룬 것으로 본다. */
  deferPreview: readonly number[] | null
  remainingMinutes: number
  pinned: boolean
}

export type PlanRow = {
  taskId: number
  n: number
  title: string
  impact: string | null
  doneCondition: string | null
  minutes: number | null
  now: boolean
}

export type PlanPanelView = {
  rows: PlanRow[]
  deferred: { taskId: number; title: string }[]
  currentIndex: number | null
  totalMinutes: number
  remainingMinutes: number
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
  if (step.kind === 'why' && now.confirmed && now.text) return { taskId: step.taskId, field: 'impact', text: now.text }
  if (step.kind === 'done' && now.confirmed && now.text) return { taskId: step.taskId, field: 'doneCondition', text: now.text }
  if (step.kind === 'time' && now.minutes !== null) return { taskId: step.taskId, field: 'minutes', minutes: now.minutes }
  return null
}

/** 첫 순서 먼저, 그다음 목록 차례. 미룬 일은 뺀다. */
export const orderedActive = (draft: Draft): DraftItem[] => {
  const items = activeItems(draft)
  return [
    ...items.filter((item) => item.taskId === draft.firstTaskId),
    ...items.filter((item) => item.taskId !== draft.firstTaskId),
  ]
}

export const meterOf = (total: number, remaining: number): { fill: number; cap: number } => {
  const max = Math.max(total, remaining, 1) * 1.08
  return { fill: Math.min(1, total / max), cap: Math.min(1, remaining / max) }
}

const blank = (entry: Pick<PickCatalogEntry, 'taskId' | 'title'>): Pick<DraftItem, 'taskId' | 'title' | 'impact' | 'doneCondition' | 'plannedMinutes'> => ({
  taskId: entry.taskId,
  title: entry.title,
  impact: null,
  doneCondition: null,
  plannedMinutes: null,
})

/** 오늘 가능한가에서 켜 둔 줄을 미룬 것으로 본 초안. 미룬 첫 순서는 비운다. */
const previewed = (draft: Draft, deferIds: readonly number[]): Draft => {
  const on = new Set(deferIds)
  return {
    items: draft.items.map((item) => (item.deferred === on.has(item.taskId) ? item : { ...item, deferred: on.has(item.taskId) })),
    firstTaskId: draft.firstTaskId !== null && on.has(draft.firstTaskId) ? null : draft.firstTaskId,
  }
}

export const planPanelView = (input: PlanPanelInput): PlanPanelView => {
  const { step, pending, picking, remainingMinutes, pinned } = input
  const draft = input.deferPreview !== null && step?.kind === 'budget' ? previewed(input.draft, input.deferPreview) : input.draft
  const base: Pick<DraftItem, 'taskId' | 'title' | 'impact' | 'doneCondition' | 'plannedMinutes'>[] = picking
    ? picking.map((entry) => draft.items.find((item) => item.taskId === entry.taskId) ?? blank(entry))
    : orderedActive(draft)
  const pickedIds = new Set(picking ? picking.map((entry) => entry.taskId) : [])
  const asking = !pinned && step !== null && (step.kind === 'why' || step.kind === 'done' || step.kind === 'time') ? step.taskId : null

  let currentIndex: number | null = null
  const rows: PlanRow[] = base.map((item, index) => {
    const mine = pending && pending.taskId === item.taskId ? pending : null
    const now = asking === item.taskId
    if (now) currentIndex = index
    return {
      taskId: item.taskId,
      n: index + 1,
      title: item.title,
      impact: mine && mine.field === 'impact' ? mine.text : item.impact,
      doneCondition: mine && mine.field === 'doneCondition' ? mine.text : item.doneCondition,
      minutes: mine && mine.field === 'minutes' ? mine.minutes : item.plannedMinutes,
      now,
    }
  })

  const totalMinutes = rows.reduce((sum, row) => sum + (row.minutes ?? 0), 0)
  const overMinutes = Math.max(0, totalMinutes - remainingMinutes)
  return {
    rows,
    deferred: draft.items.filter((item) => item.deferred && !pickedIds.has(item.taskId)).map((item) => ({ taskId: item.taskId, title: item.title })),
    currentIndex,
    totalMinutes,
    remainingMinutes,
    overMinutes,
    over: totalMinutes > remainingMinutes,
    meter: meterOf(totalMinutes, remainingMinutes),
    pinned,
  }
}

/** 값이 없다가 생겼거나 바뀐 칸의 키(`taskId:impact|doneCondition|minutes`). */
export const filledKeys = (before: PlanPanelView | null, after: PlanPanelView): string[] => {
  if (!before) return []
  const keys: string[] = []
  for (const row of after.rows) {
    const old = before.rows.find((candidate) => candidate.taskId === row.taskId)
    for (const field of ['impact', 'doneCondition', 'minutes'] as const) {
      if (row[field] !== null && row[field] !== (old ? old[field] : null)) keys.push(`${row.taskId}:${field}`)
    }
  }
  return keys
}
