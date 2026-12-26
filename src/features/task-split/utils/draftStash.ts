import type { SplitPiece } from '../api/splitProposals'

/** 고치던 그대로: 조각 전체와 만들 프로젝트의 이름(프로젝트를 만들지 않으면 null). */
export type KeptDraft = { pieces: SplitPiece[]; projectName: string | null }

/**
 * 화면을 떠났다 돌아올 때(만들기·버리기 되돌리기) 고치던 조각과 이름을 잇는 메모리 보관소.
 * 새로 고치면 사라진다.
 */
const stash = new Map<number, KeptDraft>()

export const stashDraft = (requestId: number, { pieces, projectName }: KeptDraft): void => {
  stash.set(requestId, { pieces: [...pieces], projectName })
}

/** 맡아 둔 것. 꺼내면 지운다. 없으면 null. */
export const takeDraft = (requestId: number): KeptDraft | null => {
  const kept = stash.get(requestId)
  if (!kept) return null
  stash.delete(requestId)
  return kept
}
