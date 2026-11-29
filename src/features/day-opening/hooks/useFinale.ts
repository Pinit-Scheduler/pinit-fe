import { useEffect, useState, type RefObject } from 'react'
import { prefersReducedMotion } from '@shared/motion/tokens'
import { finaleTimeline, pinOrigin, type FinalePhase } from '../model/finale'

type Origin = { x: number; y: number }
type Run = { timeline: ReturnType<typeof finaleTimeline>; reduced: boolean }

/**
 * 마무리(핀 꽂기)를 지휘한다. `active`가 참이 될 때마다 한 번 `finaleTimeline`을 밟는다(거짓이 되면 `idle`로 돌린다):
 * 0ms 단계는 그 렌더에서 바로(꽂힌 핀이 한 프레임 먼저 보이지 않게), 나머지는 타이머로.
 * `burst`에서 그 순간의 핀 상자로 색종이 시작점을 잰다(루트 기준). 언마운트하면 타이머를 지운다.
 */
export const useFinale = (
  active: boolean,
  refs: { root: RefObject<HTMLElement | null>; pin: RefObject<HTMLElement | null> },
): { phase: FinalePhase; origin: Origin | null; reduced: boolean } => {
  const [run, setRun] = useState<Run | null>(null)
  const [phase, setPhase] = useState<FinalePhase>('idle')
  const [origin, setOrigin] = useState<Origin | null>(null)

  // 마무리를 떠나면 처음으로 돌린다. 같은 화면에서 다시 마치면 처음부터 다시 꽂는다.
  if (!active && run !== null) {
    setRun(null)
    setPhase('idle')
    setOrigin(null)
  }
  if (active && run === null) {
    const reduced = prefersReducedMotion()
    const timeline = finaleTimeline(reduced)
    setRun({ timeline, reduced })
    const first = timeline.filter((entry) => entry.atMs === 0).at(-1)
    if (first) setPhase(first.phase)
  }

  const { root, pin } = refs
  useEffect(() => {
    if (!run) return
    const timers = run.timeline
      .filter((entry) => entry.atMs > 0)
      .map((entry) =>
        setTimeout(() => {
          if (entry.phase === 'burst' && root.current && pin.current) {
            setOrigin(pinOrigin(pin.current.getBoundingClientRect(), root.current.getBoundingClientRect()))
          }
          setPhase(entry.phase)
        }, entry.atMs),
      )
    return () => timers.forEach(clearTimeout)
  }, [run, root, pin])

  return { phase, origin, reduced: run?.reduced ?? prefersReducedMotion() }
}
