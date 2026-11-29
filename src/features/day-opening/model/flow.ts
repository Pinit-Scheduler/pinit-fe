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

/** 오늘 가능한가 화면이 그리는 것. `budget`은 켠 줄을 뺀 값이고 `changed`는 켠 줄이 지금 미룬 일과 다른지다. */
export type BudgetView = { budget: Budget; rows: BudgetRow[]; list: boolean; changed: boolean }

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

/**
 * 지금 차례보다 앞에서 가장 가까운 돌아갈 단계의 자리. 없으면 null.
 * 마무리에서는 돌아가지 않고, 동의와 미룬 일의 할 일 단계는 건너뛴다.
 */
export const previousIndex = (flow: Flow, draft: Draft): number | null => {
  if (flow.steps[flow.at]?.kind === 'finish') return null
  for (let index = flow.at - 1; index >= 0; index -= 1) {
    const step = flow.steps[index]
    if (step.kind === 'consent') continue
    if ('taskId' in step && draft.items.some((item) => item.taskId === step.taskId && item.deferred)) continue
    return index
  }
  return null
}

/** 한 단계 돌아간다. 돌아갈 곳이 없으면 그대로. 막대와 "N / M"은 그 자리 값으로 줄어든다. */
export const goBack = (flow: Flow, draft: Draft): Flow => {
  const index = previousIndex(flow, draft)
  if (index === null) return flow
  const back = { ...flow, at: index }
  return { ...back, shownProgress: rawProgress(back) }
}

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

const insertAfter = (flow: Flow, steps: Step[]): Step[] => [
  ...flow.steps.slice(0, flow.at + 1),
  ...steps,
  ...flow.steps.slice(flow.at + 1),
]

/** 오늘 가능한가의 한 줄. `minutes`는 고른 분, `deferred`는 켜졌는지, `locked`는 마지막 한 줄이라 켤 수 없는지. */
export type BudgetRow = { taskId: number; title: string; minutes: number; deferred: boolean; locked: boolean }

/** 지금 미룬 항목의 taskId(초안 차례). */
export const deferredIds = (draft: Draft): number[] => draft.items.filter((item) => item.deferred).map((item) => item.taskId)

/** 초안 차례의 줄. 켜지지 않은 줄이 이 줄 하나뿐이면 `locked`. */
export const budgetRows = (draft: Draft, deferIds: readonly number[]): BudgetRow[] => {
  const on = new Set(deferIds)
  const off = draft.items.filter((item) => !on.has(item.taskId))
  return draft.items.map((item) => ({
    taskId: item.taskId,
    title: item.title,
    minutes: minutesOf(item),
    deferred: on.has(item.taskId),
    locked: !on.has(item.taskId) && off.length === 1,
  }))
}

/** 줄을 켜거나 끈다. 마지막 한 줄은 켤 수 없다. 초안 차례의 새 배열. */
export const toggleDefer = (draft: Draft, deferIds: readonly number[], taskId: number): number[] => {
  const on = new Set(deferIds)
  const row = budgetRows(draft, deferIds).find((candidate) => candidate.taskId === taskId)
  if (row && !row.locked) {
    if (on.has(taskId)) on.delete(taskId)
    else on.add(taskId)
  }
  return draft.items.filter((item) => on.has(item.taskId)).map((item) => item.taskId)
}

/** 켠 줄이 지금 미룬 항목과 다른가(집합 비교). */
export const deferChanged = (draft: Draft, deferIds: readonly number[]): boolean => {
  const now = deferredIds(draft)
  const next = new Set(deferIds)
  return now.length !== next.size || now.some((taskId) => !next.has(taskId))
}

/** `deferIds`를 미룬 것으로 보고 센 오늘 가능한가. */
export const budgetWith = (draft: Draft, deferIds: readonly number[], remaining: number): Budget => {
  const on = new Set(deferIds)
  return budgetOf({ ...draft, items: draft.items.map((item) => ({ ...item, deferred: on.has(item.taskId) })) }, remaining)
}

/** 목록은 넘치거나 오늘 미룬 일이 있을 때 보인다. */
export const showBudgetList = (draft: Draft, remaining: number): boolean =>
  !budgetOf(draft, remaining).fits || deferredIds(draft).length > 0

/**
 * 켠 줄을 미룬 일로 바꾼다. `at`은 그대로 두고(띠의 계속이 넘긴다), 새로 미룬 일의 남은 단계를 지우고,
 * 다시 넣은 일의 빈 답 단계와 오늘 가능한가를 뒤에 끼운다. 다시 넘쳐도 오늘 가능한가를 끼우지 않는다.
 */
export const applyDeferrals = (
  flow: Flow,
  draft: Draft,
  deferIds: readonly number[],
): { flow: Flow; draft: Draft } => {
  const on = new Set(deferIds)
  const items = draft.items.map((item) => (item.deferred === on.has(item.taskId) ? item : { ...item, deferred: on.has(item.taskId) }))
  const newlyDeferred = new Set(draft.items.filter((item) => !item.deferred && on.has(item.taskId)).map((item) => item.taskId))
  const readded = draft.items.filter((item) => item.deferred && !on.has(item.taskId))
  const firstTaskId = draft.firstTaskId !== null && on.has(draft.firstTaskId) ? null : draft.firstTaskId
  const next: Draft = { items, firstTaskId }
  const kept = flow.steps.filter(
    (step, index) => index <= flow.at || !('taskId' in step) || !newlyDeferred.has(step.taskId),
  )
  const inserted: Step[] = []
  for (const item of readded) {
    if (item.impact === null) inserted.push({ kind: 'why', taskId: item.taskId })
    if (item.doneCondition === null) inserted.push({ kind: 'done', taskId: item.taskId })
    if (item.plannedMinutes === null) inserted.push({ kind: 'time', taskId: item.taskId })
  }
  const pruned: Flow = { ...flow, steps: kept }
  const steps = inserted.length > 0 ? insertAfter(pruned, [...inserted, { kind: 'budget' }]) : kept
  return { flow: withProgress({ ...flow, steps }), draft: next }
}

/**
 * 줄이기: 켜 둔 미루기를 먼저 넣고, 그 일의 done·time·budget을 지금 단계 뒤에 끼워 바로 done으로 간다.
 * 줄이려는 일이 켜져 있으면 미루기만 적용한다.
 */
export const applyShrink = (
  flow: Flow,
  draft: Draft,
  deferIds: readonly number[],
  taskId: number,
): { flow: Flow; draft: Draft } => {
  const deferred = applyDeferrals(flow, draft, deferIds)
  if (deferIds.includes(taskId)) return deferred
  const steps = insertAfter(deferred.flow, [{ kind: 'done', taskId }, { kind: 'time', taskId }, { kind: 'budget' }])
  return {
    flow: withProgress({ ...deferred.flow, steps, at: deferred.flow.at + 1 }),
    draft: deferred.draft,
  }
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
