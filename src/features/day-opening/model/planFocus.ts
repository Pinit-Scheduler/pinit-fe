/** 하루 열기에서 고른 일만 하루 계획으로 넘기는 주소 값(`taskIds`·`minutes`). */

export type PlanFocus = { taskIds: number[]; minutes: number[] }

/**
 * 목록 차례로, 미룬 항목과 분이 없는 항목은 뺀다. 남는 것이 없으면 null.
 * 배치 차례는 하루 계획이 정한다(서버는 이 차례를 보지 않는다). 그래서 첫 순서를 앞에 두지 않는다.
 */
export const focusFromDraft = (
  items: readonly { taskId: number; plannedMinutes: number | null; deferred: boolean }[],
): PlanFocus | null => {
  const usable = items.filter((item) => !item.deferred && item.plannedMinutes !== null)
  if (usable.length === 0) return null
  return { taskIds: usable.map((item) => item.taskId), minutes: usable.map((item) => item.plannedMinutes as number) }
}

/** 'taskIds=4,1&minutes=90,60'(쉼표는 그대로) */
export const focusSearch = (focus: PlanFocus): string =>
  `taskIds=${focus.taskIds.join(',')}&minutes=${focus.minutes.join(',')}`

const positiveIntegers = (value: string | null): number[] | null => {
  if (!value) return null
  const parts = value.split(',')
  if (!parts.every((part) => /^\d+$/.test(part) && Number(part) > 0)) return null
  return parts.map(Number)
}

/** 두 값의 모양(쉼표로 나눈 양의 정수, 같은 개수)이 맞을 때만. */
export const readFocus = (search: URLSearchParams | string): PlanFocus | null => {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search
  const taskIds = positiveIntegers(params.get('taskIds'))
  const minutes = positiveIntegers(params.get('minutes'))
  if (!taskIds || !minutes || taskIds.length !== minutes.length) return null
  return { taskIds, minutes }
}

export const plannedMinutesFor = (focus: PlanFocus | null, taskId: number): number | undefined => {
  if (!focus) return undefined
  const index = focus.taskIds.indexOf(taskId)
  return index < 0 ? undefined : focus.minutes[index]
}
