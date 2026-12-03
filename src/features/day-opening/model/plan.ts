/**
 * 서버 계획에 회원이 바꾼 한 칸을 넣는다. 다음 요청의 `items`·`first`는 이 계획을 에코한다.
 * 여기에는 규칙이 없다: 첫 순서나 시작을 비우는 판단, 겹침 정리, 합계는 모두 서버가 한다.
 */

import type { AnswerSource, DayOpeningPlanView, PlanItemView, Ref } from '../api/dayOpeningApi'

/** 회원이 바꾼 한 칸. */
export type Edit =
  | { kind: 'answer'; key: string; field: 'impact' | 'doneCondition'; text: string; source: AnswerSource }
  | { kind: 'minutes'; key: string; minutes: number }
  | { kind: 'start'; key: string; start: string }
  /** 미룬 키 전체. 목록에 없는 항목은 미루지 않은 것이 된다. */
  | { kind: 'defer'; keys: readonly string[] }
  | { kind: 'first'; key: string }

/** 항목 키 → 참조. `t:1` → 할 일 1, `s:2` → 일정 2. */
export const refOf = (key: string): Ref => {
  const id = Number(key.slice(2))
  if (key.startsWith('t:') && Number.isInteger(id)) return { taskId: id, scheduleId: null }
  if (key.startsWith('s:') && Number.isInteger(id)) return { taskId: null, scheduleId: id }
  throw new Error(`알 수 없는 항목 키: ${key}`)
}

export const itemOf = (plan: Pick<DayOpeningPlanView, 'items'>, key: string | undefined): PlanItemView | undefined =>
  key === undefined ? undefined : plan.items.find((item) => item.key === key)

const editOne = (item: PlanItemView, edit: Edit): PlanItemView => {
  switch (edit.kind) {
    case 'answer':
      return edit.field === 'impact'
        ? { ...item, impact: edit.text, impactSource: edit.source }
        : { ...item, doneCondition: edit.text, doneConditionSource: edit.source }
    case 'minutes':
      return { ...item, plannedMinutes: edit.minutes }
    case 'start':
      return { ...item, plannedStart: edit.start }
    default:
      return item
  }
}

/** 그 키의 한 칸만 바꾼 계획. 나머지 칸은 그대로 둔다. */
export const withEdit = (
  plan: Pick<DayOpeningPlanView, 'items' | 'first'>,
  edit: Edit | null,
): Pick<DayOpeningPlanView, 'items' | 'first'> => {
  if (edit === null) return plan
  if (edit.kind === 'first') return { items: plan.items, first: { key: edit.key, ...refOf(edit.key) } }
  if (edit.kind === 'defer') {
    const keys = new Set(edit.keys)
    return { items: plan.items.map((item) => ({ ...item, deferred: keys.has(item.key) })), first: plan.first }
  }
  return { items: plan.items.map((item) => (item.key === edit.key ? editOne(item, edit) : item)), first: plan.first }
}
