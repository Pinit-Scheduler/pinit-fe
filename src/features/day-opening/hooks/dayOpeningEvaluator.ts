import { classifySaveError, evaluateDayOpening, type DayOpeningPlanView, type SaveFailure } from '../api/dayOpeningApi'
import type { DayOpeningSaver, SaveDraft } from './dayOpeningSaver'

export type DayOpeningEvaluator = {
  /** 앞 요청을 취소하고 이 본문을 계산한다. 저장 줄이 비면 그 version을 붙여 보낸다. */
  request: (body: SaveDraft) => void
  /** 기다리는 것과 보내는 것을 버린다(단계가 바뀔 때). 그 뒤 온 응답은 알리지 않는다. */
  reset: () => void
  /** 마지막 요청이 응답·실패·취소로 끝나면 풀린다. 요청이 없으면 바로. */
  whenSettled: () => Promise<void>
  pending: () => boolean
}

export type EvaluatorOptions = {
  saver: () => DayOpeningSaver | null
  evaluate?: typeof evaluateDayOpening
  onPlan: (plan: DayOpeningPlanView) => void
  onFailure: (failure: SaveFailure) => void
}

/**
 * 저장하지 않은 변경의 계획을 서버에 묻는 줄. 디바운스 없이 누를 때마다 부르고, 새 요청이 앞 요청을 취소해
 * 마지막 응답만 알린다. 저장이 보내는 중이면 끝난 뒤 그 저장의 version으로 보내 자기 저장과 부딪치지 않는다.
 * 화면은 실패해도 앞의 값을 그대로 둔다(실패는 알리기만 한다).
 */
export const createEvaluator = ({
  saver,
  evaluate = evaluateDayOpening,
  onPlan,
  onFailure,
}: EvaluatorOptions): DayOpeningEvaluator => {
  /** 마지막 요청의 번호. 이것과 다른 요청의 결과는 알리지 않는다. */
  let latest = 0
  let active = false
  let controller: AbortController | null = null
  let waiters: (() => void)[] = []

  const settle = () => {
    active = false
    const release = waiters
    waiters = []
    release.forEach((resolve) => resolve())
  }

  const cancel = () => {
    controller?.abort()
    controller = null
  }

  const waitForSaver = async (id: number) => {
    // 기다리는 사이 저장이 다시 보내기 시작할 수 있어 빌 때까지 되풀이한다.
    for (let line = saver(); line && id === latest; line = saver()) {
      await line.whenIdle()
      if (line.state().inFlight === null) return
    }
  }

  const run = async (id: number, body: SaveDraft) => {
    await waitForSaver(id)
    if (id !== latest) return
    const ownController = new AbortController()
    controller = ownController
    try {
      const response = await evaluate({ ...body, expectedVersion: saver()?.state().version ?? 0 }, ownController.signal)
      if (id !== latest) return
      onPlan(response.plan)
    } catch (error) {
      if (id !== latest || ownController.signal.aborted) return
      onFailure(classifySaveError(error))
    } finally {
      if (id === latest) {
        controller = null
        settle()
      }
    }
  }

  return {
    request: (body) => {
      cancel()
      latest += 1
      active = true
      void run(latest, body)
    },
    reset: () => {
      cancel()
      latest += 1
      settle()
    },
    whenSettled: () =>
      active
        ? new Promise<void>((resolve) => {
            waiters.push(resolve)
          })
        : Promise.resolve(),
    pending: () => active,
  }
}
