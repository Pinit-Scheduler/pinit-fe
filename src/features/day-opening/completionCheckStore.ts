/**
 * 완료 확인 시트의 요청 저장소(React 없음). 세 완료 경로와 오늘 카드의 "오늘 몫 끝냈어요"가 요청하고,
 * 앱 셸의 CompletionCheckHost가 그린다. 한 번에 하나: 새 요청이 앞 요청을 대신한다.
 */

export type CompletionCheckRequest = { taskId: number; via: 'COMPLETION' | 'TODAY_SHARE' }

let current: CompletionCheckRequest | null = null
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((listener) => listener())

export const subscribeCompletionCheck = (listener: () => void) => {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}

export const currentCompletionCheck = () => current

export const requestCompletionCheck = (request: CompletionCheckRequest) => {
  current = request
  emit()
}

export const clearCompletionCheck = () => {
  current = null
  emit()
}
