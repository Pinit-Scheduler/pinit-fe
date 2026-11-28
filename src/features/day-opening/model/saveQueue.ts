/**
 * 진행 중 저장 줄(R2). 한 번에 하나만 보내고, 보내는 동안 바뀐 것은 마지막 것 하나만 응답 뒤에 이어 보낸다.
 * 통째 저장이라 차례가 중요하다. 같은 요청을 저절로 다시 보내지 않는다(응답 없음은 `retried`로만).
 */

export type SaveFailure =
  | { kind: 'conflict'; latestVersion: number | null; message: string }
  | { kind: 'day-changed'; message: string }
  | { kind: 'rejected'; message: string; violations: { field: string; rule: string; reason: string }[] }
  | { kind: 'lost'; message: string }

export type SaveState<D> = {
  version: number
  inFlight: D | null
  queued: D | null
  lastSent: D | null
  status: 'saved' | 'saving' | 'failed'
  failure: SaveFailure | null
  stopped: boolean
}

export type SaveEffect<D> =
  | { type: 'send'; draft: D; expectedVersion: number }
  /** 충돌: R1을 다시 읽어 이어 하기 */
  | { type: 'reload'; message: string }
  /** 날짜 바뀜: R1을 다시 읽어 새 날 */
  | { type: 'restart'; message: string }
  | null

type Step<D> = { state: SaveState<D>; effect: SaveEffect<D> }

export const initialSave = <D>(version: number): SaveState<D> => ({
  version,
  inFlight: null,
  queued: null,
  lastSent: null,
  status: 'saved',
  failure: null,
  stopped: false,
})

const send = <D>(state: SaveState<D>, draft: D): Step<D> => ({
  state: { ...state, inFlight: draft, queued: null, lastSent: draft, status: 'saving', failure: null },
  effect: { type: 'send', draft, expectedVersion: state.version },
})

export const changed = <D>(state: SaveState<D>, draft: D): Step<D> => {
  if (state.stopped) return { state, effect: null }
  if (state.inFlight !== null) return { state: { ...state, queued: draft }, effect: null }
  return send(state, draft)
}

export const succeeded = <D>(state: SaveState<D>, version: number): Step<D> => {
  const next: SaveState<D> = { ...state, version, inFlight: null }
  if (state.stopped) return { state: next, effect: null }
  if (state.queued !== null) return send(next, state.queued)
  return { state: { ...next, status: 'saved', failure: null }, effect: null }
}

export const failed = <D>(state: SaveState<D>, failure: SaveFailure): Step<D> => {
  const next: SaveState<D> = { ...state, inFlight: null, status: 'failed', failure }
  switch (failure.kind) {
    case 'conflict':
      return { state: { ...next, queued: null, stopped: true }, effect: { type: 'reload', message: failure.message } }
    case 'day-changed':
      return { state: { ...next, queued: null, stopped: true }, effect: { type: 'restart', message: failure.message } }
    default:
      return { state: next, effect: null }
  }
}

/** 응답을 받지 못한 저장만 다시 보낸다: 그사이 바뀐 것이 있으면 그것, 없으면 마지막으로 보낸 것을 같은 version에. */
export const retried = <D>(state: SaveState<D>): Step<D> => {
  if (state.stopped || state.inFlight !== null || state.failure?.kind !== 'lost') return { state, effect: null }
  const draft = state.queued ?? state.lastSent
  if (draft === null) return { state, effect: null }
  return send(state, draft)
}

/** 계정이 바뀌어 이 줄을 버린다: 쌓인 것은 보내지 않고 더는 받지 않는다. */
export const abandoned = <D>(state: SaveState<D>): Step<D> => ({
  state: { ...state, queued: null, stopped: true },
  effect: null,
})

/**
 * 기다릴 것이 없음(마무리와 다시 열기 전에 기다린다): 보내는 것이 없고, 쌓인 것도 없거나 실패한 뒤라
 * 저절로 보내지 않는다(실패 뒤에 쌓인 것은 다시 시도나 다음 변경만 보낸다).
 */
export const idle = <D>(state: SaveState<D>): boolean =>
  state.inFlight === null && (state.queued === null || state.status === 'failed' || state.stopped)
