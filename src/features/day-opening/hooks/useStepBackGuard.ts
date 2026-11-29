import { useCallback, useEffect, useRef } from 'react'
import { useLocation, useNavigate, useNavigationType } from 'react-router-dom'
import { guardAction, isGuarded, withGuard } from '../model/backGuard'

type Options = { canGoBack: boolean; hasPrevious: boolean; onBack: () => void; onLeave: () => void }

/**
 * 돌아갈 단계가 있으면 같은 주소에 기록 하나를 쌓아, 뒤로 키가 화면을 떠나지 않고 한 단계 돌아가게 한다.
 * 떠나는 길은 `exit(run)`을 지난다: 기록이 있으면 먼저 걷어 내고 그 POP 뒤에 `run`을 한다.
 */
export const useStepBackGuard = ({ canGoBack, hasPrevious, onBack, onLeave }: Options): { exit: (run: () => void) => void } => {
  const location = useLocation()
  const navigate = useNavigate()
  const navigationType = useNavigationType()
  const guarded = isGuarded(location.state)
  /** 앞 위치. POP으로 기록이 빠졌는지 볼 때 쓴다. */
  const previousRef = useRef<{ key: string; guarded: boolean } | null>(null)
  /** 기록을 쌓은 위치의 열쇠. Strict Mode에서 effect가 두 번 돌아도 기록은 하나다. */
  const pushedRef = useRef<string | null>(null)
  /** 기록을 걷어 낸 뒤 할 일. */
  const pendingRef = useRef<(() => void) | null>(null)
  /** 화면을 떠나는 중이면 더는 쌓지 않는다. */
  const leftRef = useRef(false)
  /** 지금 위치에 기록이 있는지. 기다린 뒤 부르는 exit(첫 일 시작하기)도 지금 값을 본다. */
  const guardedRef = useRef(guarded)

  // 렌더마다 본다(의존 목록 없음). 위치가 바뀌었는지는 앞 위치의 열쇠로 가린다. 돌아간 뒤 아직 돌아갈 단계가 있으면 다음 렌더에서 다시 쌓는다.
  useEffect(() => {
    const previous = previousRef.current
    const changed = previous?.key !== location.key
    previousRef.current = { key: location.key, guarded }
    guardedRef.current = guarded
    if (changed) pushedRef.current = null
    if (leftRef.current && pendingRef.current === null) return
    const popped = changed && previous !== null && navigationType === 'POP' && previous.guarded && !guarded
    const action = guardAction({ guarded, popped, canGoBack, hasPrevious, exiting: pendingRef.current !== null })
    // hold(저장 중의 뒤로 키)는 단계를 바꾸지 않고 빠진 기록만 다시 쌓는다.
    if (action === 'push' || action === 'hold') {
      if (pushedRef.current === location.key) return
      pushedRef.current = location.key
      navigate({ pathname: location.pathname, search: location.search, hash: location.hash }, { state: withGuard(location.state) })
    } else if (action === 'back') {
      onBack()
    } else if (action === 'leave') {
      leftRef.current = true
      onLeave()
    } else if (action === 'exit') {
      const run = pendingRef.current
      pendingRef.current = null
      run?.()
    }
  })

  const exit = useCallback(
    (run: () => void) => {
      if (pendingRef.current !== null) return
      leftRef.current = true
      if (!guardedRef.current) {
        run()
        return
      }
      pendingRef.current = run
      navigate(-1)
    },
    [navigate],
  )

  return { exit }
}
