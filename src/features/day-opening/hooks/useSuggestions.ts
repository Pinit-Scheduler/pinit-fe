import { useCallback, useEffect, useRef, useState } from 'react'
import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { requestSuggestions, type SuggestionsResponse } from '../api/dayOpeningApi'
import {
  receiveSuggestions,
  startSuggestions,
  suggestionsKey,
  timeoutSuggestions,
  type Suggestions,
} from '../model/answers'
import { SUGGESTION_TIMEOUT_MS } from '../model/labels'

/**
 * 같은 계정·같은 날·같은 고른 목록의 R3 응답. 이어 하기·다시 정하기에서 다시 부르지 않는다(새로 고치면 사라진다).
 * 지난 답(HISTORY)은 그 계정의 기록이므로 계정마다 따로 둔다. 모델에 실제로 보낸 호출(AI)만 기억한다. HISTORY·NONE은 모델을
 * 부르지 않았으므로(동의 전·한도 초과) 다시 부른다.
 */
const remembered = new Map<string, SuggestionsResponse>()

const NONE: SuggestionsResponse = { source: 'NONE', items: [] }

/**
 * R3. 고른 목록마다 한 번 부르고 8초 뒤 끊어 없음으로 본다. 끊은 뒤에 온 응답과 옛 요청의 응답은 버린다.
 * 실패해도 오류를 보이지 않고 없음으로 본다(직접 쓰기는 늘 된다).
 */
export const useSuggestions = () => {
  const [state, setState] = useState<Suggestions>(() => ({ status: 'ready', requestId: 0, response: NONE }))
  const sequence = useRef(0)
  const controller = useRef<AbortController | null>(null)
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null)

  // 앞 요청은 끊지 않고 답만 버린다(요청 번호로 가린다). 끊는 것은 8초가 지났을 때뿐이다.
  // 이미 보낸 요청은 서버가 횟수로 세므로 끊어도 돌려받을 것이 없고, 끊으면 화면이 오류를 남긴다.
  const stop = useCallback(() => {
    if (timer.current) clearTimeout(timer.current)
    timer.current = null
    controller.current = null
  }, [])

  useEffect(() => stop, [stop])

  /** 할 일이 있는 항목(할 일이 붙은 오늘 일정 포함)은 `taskIds`, 할 일 없는 일정 항목만 `scheduleIds`로 나눠 보낸다. */
  const request = useCallback(
    (date: string, taskIds: number[], scheduleIds: number[] = []) => {
      stop()
      const requestId = ++sequence.current
      const key = `${currentAccountScope()}|${suggestionsKey(date, taskIds, scheduleIds)}`
      const known = remembered.get(key)
      if (known) {
        setState({ status: 'ready', requestId, response: known })
        return
      }
      if (taskIds.length === 0 && scheduleIds.length === 0) {
        setState({ status: 'ready', requestId, response: NONE })
        return
      }
      setState(startSuggestions(requestId))
      const abort = new AbortController()
      controller.current = abort
      timer.current = setTimeout(() => {
        abort.abort()
        setState((previous) => timeoutSuggestions(previous, requestId))
      }, SUGGESTION_TIMEOUT_MS)
      const settle = () => {
        if (controller.current !== abort) return false
        if (timer.current) clearTimeout(timer.current)
        timer.current = null
        return true
      }
      requestSuggestions(taskIds, scheduleIds, abort.signal).then(
        (response) => {
          if (abort.signal.aborted) return
          if (response.source === 'AI') remembered.set(key, response)
          if (settle()) setState((previous) => receiveSuggestions(previous, requestId, response))
        },
        () => {
          if (abort.signal.aborted) return
          if (settle()) setState((previous) => receiveSuggestions(previous, requestId, NONE))
        },
      )
    },
    [stop],
  )

  return { suggestions: state, request }
}
