/**
 * 하루 열기 단계 이동. 단계 목록은 서버 값(`items[].asks`, `reask`, `resume`)으로 세우고,
 * 여기서는 이동·건너뜀·보낼 `focus` 고르기만 한다. 무엇을 물을지는 서버가 정한다.
 */

import type { DayOpeningPlanView, FocusRequest, PlanItemView, PlanStep, StepRef } from '../api/dayOpeningApi'
import { itemOf, refOf } from './plan'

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

type PlanItems = Pick<DayOpeningPlanView, 'items'>

/** 고르기 전 어림에서 미리 고른 항목 하나가 더할 단계 수(할 일 항목의 왜·어디까지·얼마나·언제). */
const STEPS_PER_ITEM = 4

export const taskKey = (taskId: number): string => `t:${taskId}`
export const scheduleKey = (scheduleId: number): string => `s:${scheduleId}`

export const hasKey = (step: Step): step is Extract<Step, { key: string }> => 'key' in step

export const rawProgress = (flow: Flow): number => {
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

export const withProgress = (flow: Flow): Flow => ({ ...flow, shownProgress: progressOf(flow) })

export const startFlow = (ctx: FlowContext): Flow => {
  const steps: Step[] = [{ kind: 'intro' }]
  if (ctx.hasYesterday) steps.push({ kind: 'yesterday' })
  if (ctx.hasWarmup) steps.push({ kind: 'warmup' })
  steps.push({ kind: 'pick' })
  return { steps, at: 0, shownProgress: 0, picked: false, preselectedCount: ctx.preselectedCount }
}

export const current = (flow: Flow): Step => flow.steps[flow.at]

/** 그 자리의 단계로 간다(앞이든 뒤든). 막대와 "N / M"은 그 자리 값이다. 자리가 없으면 그대로. */
export const goTo = (flow: Flow, index: number): Flow => {
  if (index < 0 || index >= flow.steps.length) return flow
  const next = { ...flow, at: index }
  return { ...next, shownProgress: rawProgress(next) }
}

/** 서버 단계 이름 → 흐름 단계. `BUDGET`은 오늘 가능한가, `FIRST`는 첫 순서다(항목 키 없음). */
export const stepOf = (key: string | null, step: PlanStep): Step => {
  if (step === 'BUDGET') return { kind: 'budget' }
  if (step === 'FIRST') return { kind: 'first' }
  if (key === null) throw new Error(`항목 단계에 키가 없어요: ${step}`)
  const kind: ItemStepKind = step === 'WHY' ? 'why' : step === 'DONE' ? 'done' : step === 'TIME' ? 'time' : 'when'
  return { kind, key }
}

const sameStep = (a: Step, b: Step): boolean => a.kind === b.kind && (!hasKey(a) || (hasKey(b) && a.key === b.key))

/** 고르기 뒤 꼬리: [동의] + 미루지 않은 항목의 `asks` + 오늘 가능한가·첫 순서·마무리. */
const tailFor = (plan: PlanItems, askConsent: boolean): Step[] => {
  const steps: Step[] = askConsent ? [{ kind: 'consent' }] : []
  for (const item of plan.items) {
    if (!item.deferred) steps.push(...item.asks.map((ask) => stepOf(item.key, ask)))
  }
  steps.push({ kind: 'budget' }, { kind: 'first' }, { kind: 'finish' })
  return steps
}

/** 고르기 뒤를 서버 `asks`로 새로 만들고 한 칸 간다. */
export const afterPick = (flow: Flow, plan: PlanItems, ctx: FlowContext): Flow => {
  const pickAt = flow.steps.findIndex((step) => step.kind === 'pick')
  const head = flow.steps.slice(0, pickAt + 1)
  return withProgress({
    ...flow,
    steps: [...head, ...tailFor(plan, ctx.askConsent)],
    at: pickAt + 1,
    picked: true,
  })
}

const pickedFlow = (plan: PlanItems, ctx: FlowContext): Flow =>
  afterPick(
    { steps: [{ kind: 'pick' }], at: 0, shownProgress: 0, picked: false, preselectedCount: ctx.preselectedCount },
    plan,
    { ...ctx, askConsent: false },
  )

/** 진행 중 기록에서 이어 간다: 고르기부터 세우고 서버 `resume`의 단계로 간다. 없으면 고르기. */
export const resumeFlow = (plan: Pick<DayOpeningPlanView, 'items' | 'resume'>, ctx: FlowContext): Flow => {
  const flow = pickedFlow(plan, ctx)
  const target = plan.resume ? stepOf(plan.resume.key, plan.resume.step) : { kind: 'pick' as const }
  const at = flow.steps.findIndex((step) => sameStep(step, target))
  return withProgress({ ...flow, at: Math.max(at, 0), shownProgress: 0 })
}

/** 끝낸 날의 다시 정하기: 고르기부터. */
export const reopenFlow = (plan: PlanItems, ctx: FlowContext): Flow => ({
  ...pickedFlow(plan, ctx),
  at: 0,
  shownProgress: 0,
})

/** 판단 12: `reask`를 지금 단계 바로 뒤에 차례로 끼운다. 같은 단계가 지금보다 뒤에 이미 있으면 그 하나는 건너뛴다. */
export const insertReask = (flow: Flow, reask: readonly StepRef[]): Flow => {
  const later = flow.steps.slice(flow.at + 1)
  const inserted = reask.map((ref) => stepOf(ref.key, ref.step)).filter((step) => !later.some((have) => sameStep(have, step)))
  if (inserted.length === 0) return flow
  return withProgress({
    ...flow,
    steps: [...flow.steps.slice(0, flow.at + 1), ...inserted, ...later],
  })
}

/** 판단 11: 미뤘거나 없는 항목의 단계인가. */
const skipped = (step: Step, plan: PlanItems): boolean => {
  if (!hasKey(step)) return false
  const item = itemOf(plan, step.key)
  return item === undefined || item.deferred
}

/** 한 단계 앞으로. 미뤘거나 없는 항목의 단계는 건너뛴다(판단 11). */
export const advance = (flow: Flow, plan: PlanItems): Flow => {
  for (let index = flow.at + 1; index < flow.steps.length; index += 1) {
    if (!skipped(flow.steps[index], plan)) return withProgress({ ...flow, at: index })
  }
  return flow
}

/**
 * 지금 차례보다 앞에서 가장 가까운 돌아갈 단계의 자리. 없으면 null.
 * 마무리에서는 돌아가지 않고, 동의와 미뤘거나 없는 항목의 단계는 건너뛴다.
 */
export const previousIndex = (flow: Flow, plan: PlanItems): number | null => {
  if (flow.steps[flow.at]?.kind === 'finish') return null
  for (let index = flow.at - 1; index >= 0; index -= 1) {
    const step = flow.steps[index]
    if (step.kind === 'consent' || skipped(step, plan)) continue
    return index
  }
  return null
}

/** 한 단계 돌아간다. 돌아갈 곳이 없으면 그대로. 막대와 "N / M"은 그 자리 값으로 줄어든다. */
export const goBack = (flow: Flow, plan: PlanItems): Flow => {
  const index = previousIndex(flow, plan)
  if (index === null) return flow
  const back = { ...flow, at: index }
  return { ...back, shownProgress: rawProgress(back) }
}

export const indexOf = (flow: Flow, kind: Step['kind'], key?: string): number =>
  flow.steps.findIndex((step) => step.kind === kind && (key === undefined || (hasKey(step) && step.key === key)))

/** 계산에 보낼 `focus`: 지금 단계의 항목과 단계. 얼마나·언제만 단계를 싣는다. 항목 없는 단계는 없다. */
export const focusNow = (step: Step, item: PlanItemView | undefined): FocusRequest | undefined => {
  if (item === undefined || !hasKey(step)) return undefined
  return { ...refOf(item.key), step: step.kind === 'time' ? 'TIME' : step.kind === 'when' ? 'WHEN' : null }
}

/** 판단 4: 저장에 보낼 `focus`. 다음 단계가 같은 항목의 얼마나·언제일 때만 그 단계를 싣고 아니면 `null`이다. */
export const focusAfter = (flow: Flow, item: PlanItemView | undefined): FocusRequest | undefined => {
  const step = current(flow)
  if (item === undefined || !step || !hasKey(step)) return undefined
  const next = flow.steps[flow.at + 1]
  const nextStep = next && hasKey(next) && next.key === item.key && (next.kind === 'time' || next.kind === 'when') ? next.kind : null
  return { ...refOf(item.key), step: nextStep === null ? null : nextStep === 'time' ? 'TIME' : 'WHEN' }
}
