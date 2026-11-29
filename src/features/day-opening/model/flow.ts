/**
 * 하루 열기 흐름의 단계와 오늘 가능한가. 모든 함수는 입력을 바꾸지 않고 새 값을 돌려준다.
 * 시안(docs/projects/day-opening/mockup.html)의 buildSteps·progress·budget·first를 옮겼다.
 */

import type { AnswerSource } from '../api/dayOpeningApi'

export type { AnswerSource }

export type DraftItem = {
  taskId: number
  title: string
  importance: number | null
  deadlineDate: string | null
  defaultMinutes: number
  calibrationFactor: number | null
  impact: string | null
  impactSource: AnswerSource | null
  doneCondition: string | null
  doneConditionSource: AnswerSource | null
  plannedMinutes: number | null
  deferred: boolean
}

export type Draft = { items: DraftItem[]; firstTaskId: number | null }

export type Step =
  | { kind: 'intro' }
  | { kind: 'yesterday' }
  | { kind: 'warmup' }
  | { kind: 'pick' }
  | { kind: 'consent' }
  | { kind: 'why'; taskId: number }
  | { kind: 'done'; taskId: number }
  | { kind: 'time'; taskId: number }
  | { kind: 'budget' }
  | { kind: 'first' }
  | { kind: 'finish' }

export type FlowContext = { hasYesterday: boolean; hasWarmup: boolean; askConsent: boolean; preselectedCount: number }

/** `preselectedCount`는 고르기 전 막대를 어림하는 데만 쓴다. */
export type Flow = { steps: Step[]; at: number; shownProgress: number; picked: boolean; preselectedCount: number }

export type Budget = { total: number; remaining: number; over: number; fits: boolean }

export type BudgetChoice = 'defer' | 'shrink' | 'keep'

export type PickCatalogEntry = Pick<
  DraftItem,
  'taskId' | 'title' | 'importance' | 'deadlineDate' | 'defaultMinutes' | 'calibrationFactor'
>

/** 저장된 기록 항목에서 초안에 필요한 부분. */
export type OpeningItemLike = {
  taskId: number
  position: number
  taskTitle: string
  impact: string | null
  impactSource: string | null
  doneCondition: string | null
  doneConditionSource: string | null
  plannedMinutes: number | null
  deferred: boolean
}

const DEFAULT_MINUTES = 60

const rawProgress = (flow: Flow): number => {
  if (flow.steps[flow.at]?.kind === 'finish') return 100
  const last = flow.steps.length - 1
  const denominator = flow.picked ? last : last + flow.preselectedCount * 3 + 3
  if (denominator <= 0) return 0
  return Math.round((flow.at / denominator) * 100)
}

/** 0~100 정수. 단계를 끼워 넣어도 뒤로 가지 않는다. 마무리는 100. */
export const progressOf = (flow: Flow): number => Math.max(flow.shownProgress, rawProgress(flow))

/** 진행 표시 "N / M". N = 지금 차례 + 1, M = 고른 뒤는 단계 수, 고르기 전은 진행 어림과 같은 값. 마무리는 N = M. */
export const stepCountOf = (flow: Flow): { n: number; m: number } => {
  const m = flow.picked ? flow.steps.length : flow.steps.length + flow.preselectedCount * 3 + 3
  if (flow.steps[flow.at]?.kind === 'finish') return { n: m, m }
  return { n: Math.min(flow.at + 1, m), m }
}

const withProgress = (flow: Flow): Flow => ({ ...flow, shownProgress: progressOf(flow) })

export const startFlow = (ctx: FlowContext): Flow => {
  const steps: Step[] = [{ kind: 'intro' }]
  if (ctx.hasYesterday) steps.push({ kind: 'yesterday' })
  if (ctx.hasWarmup) steps.push({ kind: 'warmup' })
  steps.push({ kind: 'pick' })
  return { steps, at: 0, shownProgress: 0, picked: false, preselectedCount: ctx.preselectedCount }
}

export const current = (flow: Flow): Step => flow.steps[flow.at]

export const advance = (flow: Flow): Flow =>
  withProgress({ ...flow, at: Math.min(flow.at + 1, flow.steps.length - 1) })

export const activeItems = (draft: Draft): DraftItem[] => draft.items.filter((item) => !item.deferred)

export const minutesOf = (item: DraftItem): number => item.plannedMinutes ?? item.defaultMinutes

const keepFirst = (items: DraftItem[], firstTaskId: number | null): number | null =>
  firstTaskId !== null && items.some((item) => item.taskId === firstTaskId && !item.deferred) ? firstTaskId : null

/**
 * 고른 할 일로 초안을 바꾼다. 이미 있던 항목은 답과 자리를 지키고(미룬 것을 다시 고르면 미루지 않음),
 * 고르지 않은 미룬 항목은 그대로 남고, 고르지 않은 나머지는 빠진다. 새 항목은 고른 차례로 뒤에 붙는다.
 */
export const applyPick = (draft: Draft, pickedIds: readonly number[], catalog: readonly PickCatalogEntry[]): Draft => {
  const picked = new Set(pickedIds)
  const items: DraftItem[] = []
  for (const item of draft.items) {
    if (picked.has(item.taskId)) items.push(item.deferred ? { ...item, deferred: false } : item)
    else if (item.deferred) items.push(item)
  }
  const known = new Set(items.map((item) => item.taskId))
  for (const taskId of pickedIds) {
    if (known.has(taskId)) continue
    const entry = catalog.find((candidate) => candidate.taskId === taskId)
    if (!entry) continue
    known.add(taskId)
    items.push({
      ...entry,
      impact: null,
      impactSource: null,
      doneCondition: null,
      doneConditionSource: null,
      plannedMinutes: null,
      deferred: false,
    })
  }
  return { items, firstTaskId: keepFirst(items, draft.firstTaskId) }
}

const tailFor = (draft: Draft, askConsent: boolean): Step[] => {
  const steps: Step[] = askConsent ? [{ kind: 'consent' }] : []
  for (const item of activeItems(draft)) {
    steps.push({ kind: 'why', taskId: item.taskId }, { kind: 'done', taskId: item.taskId }, { kind: 'time', taskId: item.taskId })
  }
  steps.push({ kind: 'budget' }, { kind: 'first' }, { kind: 'finish' })
  return steps
}

/** 고르기 뒤를 [동의] + 항목마다 왜·어디까지·얼마나 + 오늘 가능한가·첫 순서·마무리로 새로 만들고 한 칸 간다. */
export const afterPick = (flow: Flow, draft: Draft, ctx: FlowContext): Flow => {
  const pickAt = flow.steps.findIndex((step) => step.kind === 'pick')
  const head = flow.steps.slice(0, pickAt + 1)
  return withProgress({
    ...flow,
    steps: [...head, ...tailFor(draft, ctx.askConsent)],
    at: pickAt + 1,
    picked: true,
  })
}

export const budgetOf = (draft: Draft, remaining: number): Budget => {
  const total = activeItems(draft).reduce((sum, item) => sum + minutesOf(item), 0)
  return { total, remaining, over: Math.max(0, total - remaining), fits: total <= remaining }
}

/** 중요도를 아는 것 가운데 가장 낮은 것(같으면 뒤). 모두 모르면 마지막. 미루지 않은 것이 하나면 null. */
export const deferTarget = (draft: Draft): number | null => {
  const active = activeItems(draft)
  if (active.length <= 1) return null
  let target: DraftItem | null = null
  for (const item of active) {
    if (item.importance === null) continue
    if (target === null || (target.importance ?? 0) >= item.importance) target = item
  }
  return (target ?? active[active.length - 1]).taskId
}

/** 분이 가장 큰 것(같으면 앞). */
export const shrinkTarget = (draft: Draft): number => {
  const active = activeItems(draft)
  let target = active[0]
  for (const item of active) if (minutesOf(item) > minutesOf(target)) target = item
  return target.taskId
}

const insertAfter = (flow: Flow, steps: Step[]): Step[] => [
  ...flow.steps.slice(0, flow.at + 1),
  ...steps,
  ...flow.steps.slice(flow.at + 1),
]

/** 오늘 가능한가의 선택. `at`은 그대로 두고(띠의 계속이 넘긴다) 뒤에 필요한 단계를 넣는다. */
export const applyBudgetChoice = (
  flow: Flow,
  draft: Draft,
  choice: BudgetChoice,
  remaining: number,
): { flow: Flow; draft: Draft } => {
  if (choice === 'defer') {
    const target = deferTarget(draft)
    if (target === null) return { flow, draft }
    const items = draft.items.map((item) => (item.taskId === target ? { ...item, deferred: true } : item))
    const next: Draft = { items, firstTaskId: draft.firstTaskId === target ? null : draft.firstTaskId }
    const kept = flow.steps.filter((step, index) => index <= flow.at || !('taskId' in step) || step.taskId !== target)
    const pruned: Flow = { ...flow, steps: kept }
    const steps = budgetOf(next, remaining).fits ? pruned.steps : insertAfter(pruned, [{ kind: 'budget' }])
    return { flow: withProgress({ ...flow, steps }), draft: next }
  }
  if (choice === 'shrink') {
    const taskId = shrinkTarget(draft)
    const steps = insertAfter(flow, [{ kind: 'done', taskId }, { kind: 'time', taskId }, { kind: 'budget' }])
    return { flow: withProgress({ ...flow, steps }), draft }
  }
  return { flow, draft }
}

const pickedFlow = (draft: Draft, ctx: FlowContext): Flow =>
  afterPick(
    { steps: [{ kind: 'pick' }], at: 0, shownProgress: 0, picked: false, preselectedCount: ctx.preselectedCount },
    draft,
    { ...ctx, askConsent: false },
  )

/** 진행 중 기록에서 이어 간다: 고르기부터 단계를 세우고 첫 미완료 답으로 간다. */
export const resumeFlow = (draft: Draft, ctx: FlowContext): Flow => {
  const flow = pickedFlow(draft, ctx)
  const indexOf = (kind: Step['kind'], taskId?: number) =>
    flow.steps.findIndex((step) => step.kind === kind && (taskId === undefined || ('taskId' in step && step.taskId === taskId)))
  let at = -1
  for (const item of activeItems(draft)) {
    if (item.impact === null) at = indexOf('why', item.taskId)
    else if (item.doneCondition === null) at = indexOf('done', item.taskId)
    else if (item.plannedMinutes === null) at = indexOf('time', item.taskId)
    if (at >= 0) break
  }
  if (at < 0) at = indexOf(draft.firstTaskId !== null ? 'first' : 'budget')
  return withProgress({ ...flow, at, shownProgress: 0 })
}

/** 끝낸 날의 다시 정하기: 고르기부터. */
export const reopenFlow = (draft: Draft, ctx: FlowContext): Flow => ({ ...pickedFlow(draft, ctx), at: 0, shownProgress: 0 })

const asSource = (source: string | null): AnswerSource | null =>
  source === 'AI' || source === 'HISTORY' || source === 'TYPED' ? source : null

/** 저장된 기록 항목을 `position` 차례의 초안으로. 후보에 있는 할 일은 후보의 값을 쓴다. */
export const draftFromOpening = (
  items: readonly OpeningItemLike[],
  firstTaskId: number | null,
  catalog: readonly PickCatalogEntry[],
): Draft => {
  const sorted = [...items].sort((a, b) => a.position - b.position)
  return {
    items: sorted.map((item) => {
      const entry = catalog.find((candidate) => candidate.taskId === item.taskId)
      return {
        taskId: item.taskId,
        title: item.taskTitle,
        importance: entry ? entry.importance : null,
        deadlineDate: entry ? entry.deadlineDate : null,
        defaultMinutes: entry ? entry.defaultMinutes : (item.plannedMinutes ?? DEFAULT_MINUTES),
        calibrationFactor: entry ? entry.calibrationFactor : null,
        impact: item.impact,
        impactSource: asSource(item.impactSource),
        doneCondition: item.doneCondition,
        doneConditionSource: asSource(item.doneConditionSource),
        plannedMinutes: item.plannedMinutes,
        deferred: item.deferred,
      }
    }),
    firstTaskId,
  }
}
