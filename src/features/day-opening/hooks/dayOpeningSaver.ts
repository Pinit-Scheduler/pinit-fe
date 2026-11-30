import { saveDayOpening, classifySaveError, type SaveItem } from '../api/dayOpeningApi'
import {
  abandoned,
  changed,
  failed,
  idle,
  initialSave,
  retried,
  succeeded,
  type SaveEffect,
  type SaveState,
} from '../model/saveQueue'

/** 저장 줄이 보내는 초안. `expectedVersion`은 저장 줄이 붙인다. 첫 순서는 할 일·일정 가운데 하나만 준다. */
export type SaveDraft = { date: string; items: SaveItem[]; firstTaskId: number | null; firstScheduleId: number | null }

type Listener = () => void

export type DayOpeningSaver = {
  /** 이 줄을 만든 계정(질의 저장소의 계정 범위와 같은 값). */
  readonly account: string
  readonly date: string
  state: () => SaveState<SaveDraft>
  change: (draft: SaveDraft) => void
  retry: () => void
  subscribe: (listener: Listener) => () => void
  /** 기다릴 것이 없을 때 풀린다: 보내는 것이 없고, 쌓인 것이 없거나 실패·멈춘 뒤. */
  whenIdle: () => Promise<void>
  /** 충돌·날짜 바뀜을 들을 곳. 페이지가 사라지면 null로 둔다(응답은 끝까지 받는다). */
  setOnEffect: (handler: ((effect: Exclude<SaveEffect<SaveDraft>, null | { type: 'send' }>) => void) | null) => void
}

/**
 * 진행 중 저장(R2)을 돌리는 모듈 객체. 페이지가 사라져도 보내던 저장은 응답까지 가고, 그사이 바뀐 마지막 것도 보낸다.
 * 규칙은 `model/saveQueue.ts`에 있다.
 */
export type SaverOptions = {
  account: string
  date: string
  version: number
  save?: typeof saveDayOpening
  /** 지금 로그인한 계정. 쌓인 저장을 보내기 전에 보고, 바뀌었으면 줄을 버린다(다른 계정의 로그인으로 보내지 않는다). */
  accountNow?: () => string
}

export const createDayOpeningSaver = ({
  account,
  date,
  version,
  save = saveDayOpening,
  accountNow = () => account,
}: SaverOptions): DayOpeningSaver => {
  let state = initialSave<SaveDraft>(version)
  let onEffect: Parameters<DayOpeningSaver['setOnEffect']>[0] = null
  const listeners = new Set<Listener>()
  const notify = () => listeners.forEach((listener) => listener())

  const apply = ({ state: next, effect }: { state: SaveState<SaveDraft>; effect: SaveEffect<SaveDraft> }) => {
    state = next
    notify()
    if (!effect) return
    if (effect.type === 'send') {
      if (accountNow() !== account) {
        apply(abandoned({ ...state, inFlight: null, status: 'saved' }))
        return
      }
      const { draft, expectedVersion } = effect
      save({ ...draft, expectedVersion }).then(
        (response) => apply(succeeded(state, response.version)),
        (error: unknown) => apply(failed(state, classifySaveError(error))),
      )
      return
    }
    onEffect?.(effect)
  }

  return {
    account,
    date,
    state: () => state,
    change: (draft) => apply(changed(state, draft)),
    retry: () => apply(retried(state)),
    subscribe: (listener) => {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    whenIdle: () =>
      new Promise<void>((resolve) => {
        if (idle(state)) return resolve()
        const listener = () => {
          if (!idle(state)) return
          listeners.delete(listener)
          resolve()
        }
        listeners.add(listener)
      }),
    setOnEffect: (handler) => {
      onEffect = handler
    },
  }
}

let current: DayOpeningSaver | null = null

/** 그 계정의 지금 저장 줄. 페이지를 닫았다 다시 열어도 같은 계정이면 같은 줄이고, 다른 계정이면 없다. */
export const currentSaver = (account: string): DayOpeningSaver | null =>
  current && current.account === account ? current : null

/** 새로 읽은 기록의 version으로 새 저장 줄을 만든다. */
export const startSaver = (options: SaverOptions): DayOpeningSaver => {
  current = createDayOpeningSaver(options)
  return current
}
