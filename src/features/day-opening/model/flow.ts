/**
 * 하루 열기 흐름의 단계와 오늘 가능한가. 모든 함수는 입력을 바꾸지 않고 새 값을 돌려준다.
 * 시안(docs/projects/day-opening/mockup.html)의 buildSteps·progress·budget·first를 옮겼다.
 *
 * 항목은 키로 가리킨다(ADR-0039): 할 일 `t:<taskId>`, 일정 `s:<scheduleId>`. 할 일이 붙은 오늘 일정도 일정 키다.
 * 할 일 항목(`NEW`·`MOVE`)은 왜·어디까지·얼마나·언제를, 일정 항목(`SCHEDULE`)은 왜·어디까지만 묻는다.
 */

import type {
  AnswerSource,
  DayOpeningToday,
  ScheduleOrigin,
  ScheduleState,
} from '../api/dayOpeningApi'
import { localDateTimeOf } from './format'

export type { AnswerSource }

/** 항목의 종류. 할 일 항목은 `NEW`(새로 만들 일정)·`MOVE`(어제 일정을 옮김), 일정 항목은 `SCHEDULE`이다. */
export type DraftItemKind = 'NEW' | 'MOVE' | 'SCHEDULE'

/**
 * 초안 항목. 가리키는 것은 하나다.
 * - 할 일 항목: `taskId`가 있고 `scheduleId`는 null. 분(`plannedMinutes`)과 시각(`plannedStart`)을 정한다.
 * - 일정 항목: `scheduleId`가 있고 `taskId`는 그 일정의 할 일(없으면 null). 시작은 `scheduleStart`, `plannedStart`는 null.
 */
export type DraftItem = {
  /** 할 일 `t:<taskId>`, 일정 `s:<scheduleId>`(할 일이 붙은 오늘 일정도 일정 키). */
  key: string
  kind: DraftItemKind
  taskId: number | null
  scheduleId: number | null
  /** R1 후보의 할 일 version. 마무리가 `NEW`·`MOVE`에 싣는다. */
  taskVersion: number | null
  /** 일정 항목의 시작(Instant). */
  scheduleStart: string | null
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
  /** 할 일 항목의 시각. 회원 시간대의 'YYYY-MM-DDTHH:mm:ss'. */
  plannedStart: string | null
  origin: ScheduleOrigin | null
  scheduleState: ScheduleState | null
  deferred: boolean
}

export type Draft = { items: DraftItem[]; firstKey: string | null }

export type ItemStepKind = 'why' | 'done' | 'time' | 'when'

export type Step =
  | { kind: 'intro' }
  | { kind: 'yesterday' }
  | { kind: 'warmup' }
  | { kind: 'pick' }
  | { kind: 'consent' }
  | { kind: ItemStepKind; key: string }
  | { kind: 'budget' }
  | { kind: 'first' }
  | { kind: 'finish' }

export type FlowContext = { hasYesterday: boolean; hasWarmup: boolean; askConsent: boolean; preselectedCount: number }

/** `preselectedCount`는 고르기 전 막대를 어림하는 데만 쓴다. */
export type Flow = { steps: Step[]; at: number; shownProgress: number; picked: boolean; preselectedCount: number }

export type Budget = { total: number; remaining: number; over: number; fits: boolean }

/** 오늘 가능한가 화면이 그리는 것. `budget`은 켠 줄을 뺀 값이고 `changed`는 켠 줄이 지금 미룬 일과 다른지다. */
export type BudgetView = {
  budget: Budget
  rows: BudgetRow[]
  list: boolean
  changed: boolean
  /** 줄 아래에 그대로 보일 서버 문구(마무리 409 `NOT_SCHEDULABLE`의 항목별 `message`), 키마다. */
  notes?: Readonly<Record<string, string>>
}

/** 고르기 목록의 한 칸. R1의 할 일 후보와 일정 후보를 한 목록으로 만든 것이다. */
export type PickCatalogEntry = Pick<
  DraftItem,
  | 'key'
  | 'kind'
  | 'taskId'
  | 'scheduleId'
  | 'taskVersion'
  | 'scheduleStart'
  | 'title'
  | 'importance'
  | 'deadlineDate'
  | 'defaultMinutes'
  | 'calibrationFactor'
> & { preselected: boolean }

/** 저장된 기록 항목에서 초안에 필요한 부분. `plannedStart`는 Instant다. */
export type OpeningItemLike = {
  taskId: number | null
  scheduleId: number | null
  position: number
  taskTitle: string
  impact: string | null
  impactSource: string | null
  doneCondition: string | null
  doneConditionSource: string | null
  plannedMinutes: number | null
  plannedStart: string | null
  scheduleOrigin: ScheduleOrigin | null
  scheduleState: ScheduleState | null
  deferred: boolean
}

const DEFAULT_MINUTES = 60
/** 하루 열기 항목의 최대 개수(서버 `DayOpeningPolicy.MAX_ITEMS`). 미룬 항목도 센다. 넘기면 R2가 400 `TOO_MANY_ITEMS`다. */
export const MAX_ITEMS = 8
/** 고르기 전 어림에서 미리 고른 항목 하나가 더할 단계 수(할 일 항목의 왜·어디까지·얼마나·언제). */
const STEPS_PER_ITEM = 4

export const taskKey = (taskId: number): string => `t:${taskId}`
export const scheduleKey = (scheduleId: number): string => `s:${scheduleId}`

/** 기록의 첫 순서를 키로. 일정이 있으면 일정 키다. */
export const firstKeyOf = (opening: { firstTaskId: number | null; firstScheduleId: number | null }): string | null => {
  if (opening.firstScheduleId !== null) return scheduleKey(opening.firstScheduleId)
  if (opening.firstTaskId !== null) return taskKey(opening.firstTaskId)
  return null
}

/** 할 일 항목인가(얼마나·언제를 묻고, 넘침에 분을 더한다). */
export const isTaskItem = (item: Pick<DraftItem, 'kind'>): boolean => item.kind !== 'SCHEDULE'

const hasKey = (step: Step): step is Extract<Step, { key: string }> => 'key' in step

const rawProgress = (flow: Flow): number => {
  if (flow.steps[flow.at]?.kind === 'finish') return 100
  const last = flow.steps.length - 1
  const denominator = flow.picked ? last : last + flow.preselectedCount * STEPS_PER_ITEM + 3
  if (denominator <= 0) return 0
  return Math.round((flow.at / denominator) * 100)
}

/** 0~100 정수. 단계를 끼워 넣어도 뒤로 가지 않는다. 마무리는 100. */
export const progressOf = (flow: Flow): number => Math.max(flow.shownProgress, rawProgress(flow))

/** 진행 표시 "N / M". N = 지금 차례 + 1, M = 고른 뒤는 단계 수, 고르기 전은 진행 어림과 같은 값. 마무리는 N = M. */
export const stepCountOf = (flow: Flow): { n: number; m: number } => {
  const m = flow.picked ? flow.steps.length : flow.steps.length + flow.preselectedCount * STEPS_PER_ITEM + 3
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
 * 마무리에서는 돌아가지 않고, 동의와 미룬 일의 항목 단계는 건너뛴다.
 */
export const previousIndex = (flow: Flow, draft: Draft): number | null => {
  if (flow.steps[flow.at]?.kind === 'finish') return null
  for (let index = flow.at - 1; index >= 0; index -= 1) {
    const step = flow.steps[index]
    if (step.kind === 'consent') continue
    if (hasKey(step) && draft.items.some((item) => item.key === step.key && item.deferred)) continue
    return index
  }
  return null
}

/** 그 자리의 단계로 간다(앞이든 뒤든). 막대와 "N / M"은 그 자리 값이다. 자리가 없으면 그대로. */
export const goTo = (flow: Flow, index: number): Flow => {
  if (index < 0 || index >= flow.steps.length) return flow
  const next = { ...flow, at: index }
  return { ...next, shownProgress: rawProgress(next) }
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

const keepFirst = (items: DraftItem[], firstKey: string | null): string | null =>
  firstKey !== null && items.some((item) => item.key === firstKey && !item.deferred) ? firstKey : null

const blankFrom = (entry: PickCatalogEntry): DraftItem => ({
  key: entry.key,
  kind: entry.kind,
  taskId: entry.taskId,
  scheduleId: entry.scheduleId,
  taskVersion: entry.taskVersion,
  scheduleStart: entry.scheduleStart,
  title: entry.title,
  importance: entry.importance,
  deadlineDate: entry.deadlineDate,
  defaultMinutes: entry.defaultMinutes,
  calibrationFactor: entry.calibrationFactor,
  impact: null,
  impactSource: null,
  doneCondition: null,
  doneConditionSource: null,
  plannedMinutes: null,
  plannedStart: null,
  origin: null,
  scheduleState: null,
  deferred: false,
})

/** 고른 키로 초안을 바꾼 뒤의 항목 수: 고른 것과, 고르지 않아도 남는 미룬 항목(`applyPick`). */
export const pickedCount = (draft: Draft, pickedKeys: readonly string[]): number =>
  pickedKeys.length + draft.items.filter((item) => item.deferred && !pickedKeys.includes(item.key)).length

/** 더 고를 수 없는가(`MAX_ITEMS`에 닿았다). */
export const pickFull = (draft: Draft, pickedKeys: readonly string[]): boolean => pickedCount(draft, pickedKeys) >= MAX_ITEMS

/** 고르기 카드를 누름: 고른 것은 빼고, 아니면 가득 차지 않았을 때만 뒤에 더한다. */
export const togglePick = (draft: Draft, pickedKeys: readonly string[], key: string): string[] => {
  if (pickedKeys.includes(key)) return pickedKeys.filter((known) => known !== key)
  return pickFull(draft, pickedKeys) ? [...pickedKeys] : [...pickedKeys, key]
}

/**
 * 고른 키로 초안을 바꾼다. 이미 있던 항목은 답과 자리를 지키고(미룬 것을 다시 고르면 미루지 않음),
 * 고르지 않은 미룬 항목은 그대로 남고, 고르지 않은 나머지는 빠진다. 새 항목은 고른 차례로 뒤에 붙는다.
 */
export const applyPick = (draft: Draft, pickedKeys: readonly string[], catalog: readonly PickCatalogEntry[]): Draft => {
  const picked = new Set(pickedKeys)
  const items: DraftItem[] = []
  for (const item of draft.items) {
    if (picked.has(item.key)) items.push(item.deferred ? { ...item, deferred: false } : item)
    else if (item.deferred) items.push(item)
  }
  const known = new Set(items.map((item) => item.key))
  for (const key of pickedKeys) {
    if (known.has(key)) continue
    const entry = catalog.find((candidate) => candidate.key === key)
    if (!entry) continue
    known.add(key)
    items.push(blankFrom(entry))
  }
  return { items, firstKey: keepFirst(items, draft.firstKey) }
}

/** 항목의 단계: 할 일은 왜·어디까지·얼마나·언제, 일정은 왜·어디까지. */
const stepsOf = (item: DraftItem): Step[] =>
  isTaskItem(item)
    ? [
        { kind: 'why', key: item.key },
        { kind: 'done', key: item.key },
        { kind: 'time', key: item.key },
        { kind: 'when', key: item.key },
      ]
    : [
        { kind: 'why', key: item.key },
        { kind: 'done', key: item.key },
      ]

const tailFor = (draft: Draft, askConsent: boolean): Step[] => {
  const steps: Step[] = askConsent ? [{ kind: 'consent' }] : []
  for (const item of activeItems(draft)) steps.push(...stepsOf(item))
  steps.push({ kind: 'budget' }, { kind: 'first' }, { kind: 'finish' })
  return steps
}

/** 고르기 뒤를 [동의] + 항목마다의 문제 + 오늘 가능한가·첫 순서·마무리로 새로 만들고 한 칸 간다. */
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

/** 오늘 가능한가. 합계는 미루지 않은 할 일 항목의 분만 더한다(일정 항목은 이미 `remaining`에서 빠져 있다). */
export const budgetOf = (draft: Draft, remaining: number): Budget => {
  const total = activeItems(draft)
    .filter(isTaskItem)
    .reduce((sum, item) => sum + minutesOf(item), 0)
  return { total, remaining, over: Math.max(0, total - remaining), fits: total <= remaining }
}

const insertAfter = (flow: Flow, steps: Step[]): Step[] => [
  ...flow.steps.slice(0, flow.at + 1),
  ...steps,
  ...flow.steps.slice(flow.at + 1),
]

/** 오늘 가능한가의 한 줄. `minutes`는 고른 분, `deferred`는 켜졌는지, `locked`는 마지막 한 줄이라 켤 수 없는지. */
export type BudgetRow = {
  key: string
  kind: DraftItemKind
  title: string
  minutes: number
  /** 일정 줄의 시작(Instant). 할 일 줄은 null. */
  scheduleStart: string | null
  deferred: boolean
  locked: boolean
}

/** 지금 미룬 항목의 키(초안 차례). */
export const deferredKeys = (draft: Draft): string[] => draft.items.filter((item) => item.deferred).map((item) => item.key)

/** 초안 차례의 줄. 켜지지 않은 줄이 이 줄 하나뿐이면 `locked`. */
export const budgetRows = (draft: Draft, deferKeys: readonly string[]): BudgetRow[] => {
  const on = new Set(deferKeys)
  const off = draft.items.filter((item) => !on.has(item.key))
  return draft.items.map((item) => ({
    key: item.key,
    kind: item.kind,
    title: item.title,
    minutes: minutesOf(item),
    scheduleStart: isTaskItem(item) ? null : item.scheduleStart,
    deferred: on.has(item.key),
    locked: !on.has(item.key) && off.length === 1,
  }))
}

/** 줄을 켜거나 끈다. 마지막 한 줄은 켤 수 없다. 초안 차례의 새 배열. */
export const toggleDefer = (draft: Draft, deferKeys: readonly string[], key: string): string[] => {
  const on = new Set(deferKeys)
  const row = budgetRows(draft, deferKeys).find((candidate) => candidate.key === key)
  if (row && !row.locked) {
    if (on.has(key)) on.delete(key)
    else on.add(key)
  }
  return draft.items.filter((item) => on.has(item.key)).map((item) => item.key)
}

/** 켠 줄이 지금 미룬 항목과 다른가(집합 비교). */
export const deferChanged = (draft: Draft, deferKeys: readonly string[]): boolean => {
  const now = deferredKeys(draft)
  const next = new Set(deferKeys)
  return now.length !== next.size || now.some((key) => !next.has(key))
}

/** `deferKeys`를 미룬 것으로 보고 센 오늘 가능한가. */
export const budgetWith = (draft: Draft, deferKeys: readonly string[], remaining: number): Budget => {
  const on = new Set(deferKeys)
  return budgetOf({ ...draft, items: draft.items.map((item) => ({ ...item, deferred: on.has(item.key) })) }, remaining)
}

/** 목록은 넘치거나 오늘 미룬 일이 있을 때 보인다. */
export const showBudgetList = (draft: Draft, remaining: number): boolean =>
  !budgetOf(draft, remaining).fits || deferredKeys(draft).length > 0

/** 다시 넣은 항목의 빈 답 단계. 할 일은 분·시각도 본다. */
const missingSteps = (item: DraftItem): Step[] => {
  const steps: Step[] = []
  if (item.impact === null) steps.push({ kind: 'why', key: item.key })
  if (item.doneCondition === null) steps.push({ kind: 'done', key: item.key })
  if (isTaskItem(item)) {
    if (item.plannedMinutes === null) steps.push({ kind: 'time', key: item.key })
    if (item.plannedStart === null) steps.push({ kind: 'when', key: item.key })
  }
  return steps
}

/**
 * 켠 줄을 미룬 일로 바꾼다. `at`은 그대로 두고(띠의 계속이 넘긴다), 새로 미룬 일의 남은 단계를 지우고,
 * 다시 넣은 일의 빈 답 단계와 오늘 가능한가를 뒤에 끼운다. 다시 넘쳐도 오늘 가능한가를 끼우지 않는다.
 */
export const applyDeferrals = (
  flow: Flow,
  draft: Draft,
  deferKeys: readonly string[],
): { flow: Flow; draft: Draft } => {
  const on = new Set(deferKeys)
  const items = draft.items.map((item) => (item.deferred === on.has(item.key) ? item : { ...item, deferred: on.has(item.key) }))
  const newlyDeferred = new Set(draft.items.filter((item) => !item.deferred && on.has(item.key)).map((item) => item.key))
  const readded = draft.items.filter((item) => item.deferred && !on.has(item.key))
  const firstKey = draft.firstKey !== null && on.has(draft.firstKey) ? null : draft.firstKey
  const next: Draft = { items, firstKey }
  const kept = flow.steps.filter((step, index) => index <= flow.at || !hasKey(step) || !newlyDeferred.has(step.key))
  const inserted = readded.flatMap(missingSteps)
  const pruned: Flow = { ...flow, steps: kept }
  const steps = inserted.length > 0 ? insertAfter(pruned, [...inserted, { kind: 'budget' }]) : kept
  return { flow: withProgress({ ...flow, steps }), draft: next }
}

/**
 * 줄이기: 켜 둔 미루기를 먼저 넣고, 그 할 일의 done·time·when·budget을 지금 단계 뒤에 끼워 바로 done으로 간다.
 * 줄이려는 일이 켜져 있거나 일정 항목이면 미루기만 적용한다.
 */
export const applyShrink = (
  flow: Flow,
  draft: Draft,
  deferKeys: readonly string[],
  key: string,
): { flow: Flow; draft: Draft } => {
  const deferred = applyDeferrals(flow, draft, deferKeys)
  if (deferKeys.includes(key)) return deferred
  const target = draft.items.find((item) => item.key === key)
  if (!target || !isTaskItem(target)) return deferred
  const steps = insertAfter(deferred.flow, [
    { kind: 'done', key },
    { kind: 'time', key },
    { kind: 'when', key },
    { kind: 'budget' },
  ])
  return {
    flow: withProgress({ ...deferred.flow, steps, at: deferred.flow.at + 1 }),
    draft: deferred.draft,
  }
}

/** 'YYYY-MM-DDTHH:mm[:ss]'를 분으로. 같은 시간대의 두 시각을 견주는 데만 쓴다. */
const localMinutes = (local: string): number => {
  const [date, time = '00:00:00'] = local.split('T')
  const [y, m, d] = date.split('-').map(Number)
  const [hh, mm] = time.split(':').map(Number)
  return Date.UTC(y, m - 1, d, hh, mm) / 60_000
}

/**
 * `key` 항목의 시각이나 분이 바뀐 뒤, 그 뒤 할 일 항목 가운데 그 칸과 겹치는 것의 `plannedStart`를 비운다.
 * `key` 항목이 미뤘거나 시각이 없으면 그대로. 일정 항목과 앞 항목은 건드리지 않는다.
 */
export const clearOverlapsAfter = (draft: Draft, key: string): Draft => {
  const index = draft.items.findIndex((item) => item.key === key)
  const target = draft.items[index]
  if (!target || target.deferred || !isTaskItem(target) || target.plannedStart === null) return draft
  const start = localMinutes(target.plannedStart)
  const end = start + minutesOf(target)
  const items = draft.items.map((item, position) => {
    if (position <= index || !isTaskItem(item) || item.plannedStart === null) return item
    const itemStart = localMinutes(item.plannedStart)
    const itemEnd = itemStart + minutesOf(item)
    return itemStart < end && start < itemEnd ? { ...item, plannedStart: null } : item
  })
  return { ...draft, items }
}

/**
 * `clearOverlapsAfter`가 뒤 항목의 시각을 비웠을 때, 그 항목의 "언제"가 이미 지나 있으면(줄이기처럼 앞으로 건너뛴 경우)
 * 지금 단계 바로 뒤에 다시 끼워 묻는다. 아직 앞에 남은 "언제"는 그대로 만난다.
 */
export const askClearedWhens = (flow: Flow, before: Draft, after: Draft): Flow => {
  const wasTimed = new Set(before.items.filter((item) => item.plannedStart !== null).map((item) => item.key))
  const inserted: Step[] = []
  for (const item of activeItems(after)) {
    if (!isTaskItem(item) || item.plannedStart !== null || !wasTimed.has(item.key)) continue
    const whens = flow.steps.flatMap((step, index) => (step.kind === 'when' && hasKey(step) && step.key === item.key ? [index] : []))
    // 이미 지나 있고(첫 언제가 지금 이전) 앞에 다시 물을 언제가 없을 때만 끼운다(되돌아가 다시 겹쳐도 두 번 묻지 않는다).
    if (whens.length > 0 && whens[0] <= flow.at && !whens.some((index) => index > flow.at)) inserted.push({ kind: 'when', key: item.key })
  }
  if (inserted.length === 0) return flow
  return withProgress({ ...flow, steps: insertAfter(flow, inserted) })
}

/** 마무리 전에 시각이나 분이 빠진 미루지 않은 할 일 항목이 있는가(있으면 마치지 않고 그 단계로 간다). */
export const hasUntimedTask = (draft: Draft): boolean =>
  activeItems(draft).some((item) => isTaskItem(item) && (item.plannedStart === null || item.plannedMinutes === null))

const pickedFlow = (draft: Draft, ctx: FlowContext): Flow =>
  afterPick(
    { steps: [{ kind: 'pick' }], at: 0, shownProgress: 0, picked: false, preselectedCount: ctx.preselectedCount },
    draft,
    { ...ctx, askConsent: false },
  )

/** 진행 중 기록에서 이어 간다: 고르기부터 단계를 세우고 첫 미완료 답(시각이 없는 할 일은 그 언제)으로 간다. */
export const resumeFlow = (draft: Draft, ctx: FlowContext): Flow => {
  const flow = pickedFlow(draft, ctx)
  const indexOf = (kind: Step['kind'], key?: string) =>
    flow.steps.findIndex((step) => step.kind === kind && (key === undefined || (hasKey(step) && step.key === key)))
  let at = -1
  for (const item of activeItems(draft)) {
    const missing = missingSteps(item)[0]
    if (missing) at = indexOf(missing.kind, item.key)
    if (at >= 0) break
  }
  if (at < 0) at = indexOf(draft.firstKey !== null ? 'first' : 'budget')
  return withProgress({ ...flow, at, shownProgress: 0 })
}

/** 끝낸 날의 다시 정하기: 고르기부터. */
export const reopenFlow = (draft: Draft, ctx: FlowContext): Flow => ({ ...pickedFlow(draft, ctx), at: 0, shownProgress: 0 })

/**
 * 다시 정하는 칸인가: 하루 열기가 만들거나 옮긴(`CREATED`·`MOVED`) 일정이고, 아직 시작하지 않았거나(`NOT_STARTED`)
 * 지워져(`GONE`) 서버가 다시 만들 수 있다. 시작·일시정지·완료한 일정은 서버가 옮기지 않으므로 일정 항목으로 둔다.
 */
const reschedulable = (item: { scheduleOrigin: ScheduleOrigin | null; scheduleState: ScheduleState | null }): boolean =>
  (item.scheduleOrigin === 'CREATED' || item.scheduleOrigin === 'MOVED') &&
  item.scheduleState !== 'IN_PROGRESS' &&
  item.scheduleState !== 'SUSPENDED' &&
  item.scheduleState !== 'COMPLETED'

const startOrder = (start: string | null): number => {
  const ms = start === null ? Number.NaN : Date.parse(start)
  return Number.isNaN(ms) ? Number.POSITIVE_INFINITY : ms
}

/**
 * R1의 두 후보 묶음을 고르기 목록 하나로. 일정(할 일이 붙은 오늘 일정 `TODAY_SCHEDULE`과 할 일 없는 일정)을 시작 순서로
 * 먼저 두고, 그다음 할 일(`NEW`·`MOVE`)을 서버 순서로 둔다.
 * 다시 정하기로 연 날, 하루 열기가 만들거나 옮긴(`CREATED`·`MOVED`) 시작 전 일정은 R1에서 오늘 일정으로 오지만 그 칸은
 * 다시 정하는 것이라 할 일 후보(`NEW`·`MOVE`)로 둔다. 기록의 그 항목과 같은 키가 된다.
 */
export const catalogFromToday = (today: DayOpeningToday): PickCatalogEntry[] => {
  // 할 일 → 하루 열기가 만들거나 옮긴, 아직 시작 전인 그 일정. 같은 일정일 때만 할 일 후보로 바꾼다
  // (지운 일정 뒤 달력에서 새로 만든 오늘 일정은 일정 후보다).
  const madeByOpening = new Map<number, { origin: ScheduleOrigin; scheduleId: number }>()
  for (const item of today.opening?.items ?? []) {
    if (
      item.taskId !== null &&
      item.scheduleId !== null &&
      (item.scheduleOrigin === 'CREATED' || item.scheduleOrigin === 'MOVED') &&
      item.scheduleState === 'NOT_STARTED'
    ) {
      madeByOpening.set(item.taskId, { origin: item.scheduleOrigin, scheduleId: item.scheduleId })
    }
  }
  const schedules: PickCatalogEntry[] = []
  const tasks: PickCatalogEntry[] = []
  for (const candidate of today.candidates) {
    const base = {
      title: candidate.title,
      importance: candidate.importance,
      deadlineDate: candidate.deadlineDate,
      defaultMinutes: candidate.defaultMinutes,
      calibrationFactor: candidate.calibrationFactor,
      preselected: candidate.preselected,
      taskId: candidate.taskId,
      taskVersion: candidate.taskVersion,
    }
    const made = madeByOpening.get(candidate.taskId)
    const origin = made && (candidate.scheduleId === null || made.scheduleId === candidate.scheduleId) ? made.origin : undefined
    if (candidate.kind === 'TODAY_SCHEDULE' && candidate.scheduleId !== null && origin === undefined) {
      schedules.push({
        ...base,
        key: scheduleKey(candidate.scheduleId),
        kind: 'SCHEDULE',
        scheduleId: candidate.scheduleId,
        scheduleStart: candidate.scheduleStart,
      })
      continue
    }
    const kind: DraftItemKind = origin === 'MOVED' || (origin === undefined && candidate.kind === 'MOVE') ? 'MOVE' : 'NEW'
    tasks.push({ ...base, key: taskKey(candidate.taskId), kind, scheduleId: null, scheduleStart: null })
  }
  for (const schedule of today.scheduleCandidates) {
    schedules.push({
      key: scheduleKey(schedule.scheduleId),
      kind: 'SCHEDULE',
      taskId: null,
      scheduleId: schedule.scheduleId,
      taskVersion: null,
      scheduleStart: schedule.start,
      title: schedule.title,
      importance: null,
      deadlineDate: null,
      defaultMinutes: schedule.plannedMinutes,
      calibrationFactor: null,
      preselected: schedule.preselected,
    })
  }
  const ordered = schedules
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => startOrder(a.entry.scheduleStart) - startOrder(b.entry.scheduleStart) || a.index - b.index)
    .map(({ entry }) => entry)
  return [...ordered, ...tasks]
}

const asSource = (source: string | null): AnswerSource | null =>
  source === 'AI' || source === 'HISTORY' || source === 'TYPED' ? source : null

/** 회원 시간대의 오늘 시각이면 그 로컬 시각, 아니면 null. */
const todayStart = (instant: string | null, today: string, zone: string): string | null => {
  if (instant === null) return null
  const local = localDateTimeOf(instant, zone)
  return local.startsWith(`${today}T`) ? local : null
}

/**
 * 저장된 기록 항목을 `position` 차례의 초안으로. 후보에 있는 것은 후보의 값을 쓴다.
 * - 일정이 붙은 항목은 일정 항목이다. 다만 하루 열기가 만들거나 옮긴(`CREATED`·`MOVED`) 일정이 시작 전이거나 지워졌으면
 *   다시 정하는 할 일 항목이고, 시각·분은 서버가 준 값 그대로다. 시작·일시정지·완료한 것은 일정 항목이다.
 * - 옛 모양 항목(할 일만 있고 일정 없음)의 할 일이 R1에서 오늘 일정이면 그 일정의 일정 항목으로 바꾼다.
 *   그 밖이면 할 일 항목이고, 없는 분·시각은 이어 하기가 묻는다.
 * - 할 일 항목의 시각은 회원 시간대로 바꾸고, 오늘이 아니면 비워 "언제"를 다시 묻는다.
 * - 가리키는 것이 없는 항목과 같은 키의 두 번째 항목은 버린다. `firstKey`는 바뀐 키를 따라간다.
 */
export const draftFromOpening = (
  items: readonly OpeningItemLike[],
  firstKey: string | null,
  catalog: readonly PickCatalogEntry[],
  today: string,
  zone: string,
): Draft => {
  const sorted = [...items].sort((a, b) => a.position - b.position)
  const result: DraftItem[] = []
  const aliases = new Map<string, string>()
  for (const item of sorted) {
    const answers = {
      title: item.taskTitle,
      impact: item.impact,
      impactSource: asSource(item.impactSource),
      doneCondition: item.doneCondition,
      doneConditionSource: asSource(item.doneConditionSource),
      origin: item.scheduleOrigin,
      scheduleState: item.scheduleState,
      deferred: item.deferred,
    }
    let next: DraftItem | null = null
    if (item.taskId !== null && (item.scheduleId === null || reschedulable(item))) {
      const key = taskKey(item.taskId)
      // 그 할 일이 목록에서 다른 일정의 일정 후보면(옛 모양 항목, 지운 일정 뒤 새로 만든 오늘 일정) 그 일정 항목이다.
      const asSchedule = catalog.find(
        (entry) =>
          entry.kind === 'SCHEDULE' && entry.taskId === item.taskId && entry.scheduleId !== null && entry.scheduleId !== item.scheduleId,
      )
      if (asSchedule) {
        next = {
          ...blankFrom(asSchedule),
          ...answers,
          plannedMinutes: null,
          plannedStart: null,
        }
      } else {
        const entry = catalog.find((candidate) => candidate.key === key)
        next = {
          key,
          kind: item.scheduleOrigin === 'MOVED' || entry?.kind === 'MOVE' ? 'MOVE' : 'NEW',
          taskId: item.taskId,
          scheduleId: null,
          taskVersion: entry ? entry.taskVersion : null,
          scheduleStart: null,
          importance: entry ? entry.importance : null,
          deadlineDate: entry ? entry.deadlineDate : null,
          defaultMinutes: entry ? entry.defaultMinutes : (item.plannedMinutes ?? DEFAULT_MINUTES),
          calibrationFactor: entry ? entry.calibrationFactor : null,
          ...answers,
          plannedMinutes: item.plannedMinutes,
          plannedStart: todayStart(item.plannedStart, today, zone),
        }
      }
    } else if (item.scheduleId !== null) {
      const key = scheduleKey(item.scheduleId)
      const entry = catalog.find((candidate) => candidate.key === key)
      next = {
        key,
        kind: 'SCHEDULE',
        taskId: item.taskId,
        scheduleId: item.scheduleId,
        taskVersion: entry ? entry.taskVersion : null,
        scheduleStart: entry?.scheduleStart ?? item.plannedStart,
        importance: entry ? entry.importance : null,
        deadlineDate: entry ? entry.deadlineDate : null,
        defaultMinutes: entry ? entry.defaultMinutes : (item.plannedMinutes ?? DEFAULT_MINUTES),
        calibrationFactor: entry ? entry.calibrationFactor : null,
        ...answers,
        plannedMinutes: item.plannedMinutes,
        plannedStart: null,
      }
    }
    if (next === null) continue
    const { key } = next
    if (result.some((known) => known.key === key)) continue
    result.push(next)
    aliases.set(key, key)
    if (item.taskId !== null && !aliases.has(taskKey(item.taskId))) aliases.set(taskKey(item.taskId), key)
    if (item.scheduleId !== null && !aliases.has(scheduleKey(item.scheduleId))) aliases.set(scheduleKey(item.scheduleId), key)
  }
  return { items: result, firstKey: firstKey === null ? null : (aliases.get(firstKey) ?? null) }
}
