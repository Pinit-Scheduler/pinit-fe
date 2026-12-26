import { buildApiUrl } from '@shared/api/config'
import { httpClient } from '@shared/api/httpClient'
import type { SplitRequestItem } from './splitRequests'

/**
 * 제안·검사·만들기 API(ADR-0035 §8.3). 서버 모양은 pinit-monolith `SplitProposalView`·`SplitCheckResult`·
 * `SplitApplyResult`와 같다. null인 필드는 빠진 채 올 수 있으므로 `== null`로만 가른다.
 */
export type DraftPiece = {
  key: string
  title: string
  description: string
  minutes: number
  difficulty: number
  /** 서버는 마감이 없는 조각을 null(또는 빠짐)로 줄 수 있다. */
  dueDate: string | null
  /** 원래 간선. 뺀 조각의 간선도 남는다. */
  after: string[]
  selected: boolean
}
export type SplitPiece = DraftPiece & {
  dueDateAdjusted?: boolean | null
  exclusion?: {
    reason: 'ALREADY_DONE' | 'DUPLICATES_OPEN'
    evidenceTaskId: number
    evidenceTitle: string
  } | null
}
/** 보고서 여섯 글. 성과용 문장(`outcome`)은 화면 머리에, 나머지는 보고서 보기에 둔다. `milestones`는 비어 있을 수 있다. */
export type SplitReport = {
  outcome: string
  purpose: string
  change: string
  milestones: string
  guidelines: string
  splitReason: string
}
export type SplitProposalView = {
  originalTitle: string
  originalMinutes: number
  originalDueDate: string | null
  expiresAt: string
  violationRemaining: boolean
  factors: Record<string, number>
  pieces: SplitPiece[]
  /** 보고서 없이 만든 제안이거나 서버가 보고서를 끄면 없다. */
  report?: SplitReport | null
}
export type SplitCheck = {
  pieces: {
    key: string
    shownMinutes: number
    over: boolean
    stage?: number | null
    before: string[]
    errors: {
      field: 'title' | 'description' | 'minutes' | 'difficulty' | 'dueDate' | 'after'
      message: string
    }[]
    warnings: {
      kind: 'OVERLAPS_OPEN_TASK'
      evidenceTaskId: number
      evidenceTitle: string
    }[]
    orderChoices: {
      key: string
      title: string
      link: 'DIRECT' | 'VIA_EXCLUDED' | 'NONE'
      blocked: boolean
    }[]
  }[]
  selectedCount: number
  totalMinutes: number
  overCount: number
  problemCount: number
  canApply: boolean
  cannotApplyReason?: 'NOTHING_SELECTED' | 'HAS_PROBLEMS' | 'ADMIN_ONLY' | null
  emptyReason?: 'ALL_EXCLUDED_BY_AI' | 'ALL_REMOVED_BY_MEMBER' | null
  accepted?: boolean | null
  limits: {
    titleMax: number
    descriptionMax: number
    minutesMin: number
    minutesMax: number
    dueMin: string | null
    dueMax: string | null
  }
  /** 만들 프로젝트의 이름 검사. 서버가 프로젝트를 함께 만들 때만 있다. `name`은 보낸 이름에서 앞뒤 공백을 뗀 값이다. */
  project?: { name: string; nameMax: number; error?: string | null } | null
}

export type SplitFieldError = SplitCheck['pieces'][number]['errors'][number]
export type SplitCheckPiece = SplitCheck['pieces'][number]
export type SplitOrderChoice = SplitCheckPiece['orderChoices'][number]
export type SplitDraftAction = { type: 'CONFIRM' | 'EXCLUDE' | 'INCLUDE'; key: string }
export type SplitDraft = {
  pieces: SplitPiece[]
  action?: SplitDraftAction
  /** 만들 프로젝트의 이름. 없으면(null) 보내지 않고 서버가 원본 제목을 쓴다. */
  projectName?: string | null
}
export type SplitDetail = {
  request: SplitRequestItem
  proposal?: SplitProposalView | null
  check?: SplitCheck | null
}
export type SplitApplyResult = {
  request: SplitRequestItem
  created: { key: string; taskId: number }[]
  createdEdges: { fromTaskId: number; toTaskId: number }[]
  notInherited: { taskId: number; direction: 'BEFORE' | 'AFTER'; reason: string }[]
  trashedTaskId: number
  /** 함께 만든 프로젝트. 만들지 않았으면 없다. */
  projectId?: number | null
}

/** 서버가 읽는 여덟 칸만 남긴다. `exclusion`·`dueDateAdjusted`는 저장된 제안의 값을 서버가 쓴다. */
export const toDraftPieces = (pieces: SplitPiece[]): DraftPiece[] =>
  pieces.map((piece) => ({
    key: piece.key,
    title: piece.title,
    description: piece.description,
    minutes: piece.minutes,
    difficulty: piece.difficulty,
    dueDate: piece.dueDate,
    after: piece.after,
    selected: piece.selected,
  }))

export const fetchSplitDetail = (requestId: number, signal?: AbortSignal) =>
  httpClient<SplitDetail>(buildApiUrl(`/task-splits/${requestId}`, 'v2'), { signal })

/** 이름은 모를 때만 뺀다. 빈 이름도 보내야 서버가 이유를 말한다. */
const nameOf = (projectName?: string | null) => (projectName == null ? {} : { projectName })

export const checkSplitDraft = (requestId: number, draft: SplitDraft) =>
  httpClient<SplitCheck>(buildApiUrl(`/task-splits/${requestId}/check`, 'v2'), {
    method: 'POST',
    json: {
      pieces: toDraftPieces(draft.pieces),
      ...(draft.action ? { action: draft.action } : {}),
      ...nameOf(draft.projectName),
    },
  })

export const applySplit = (requestId: number, pieces: SplitPiece[], projectName?: string | null) =>
  httpClient<SplitApplyResult>(buildApiUrl(`/task-splits/${requestId}/apply`, 'v2'), {
    method: 'POST',
    json: { pieces: toDraftPieces(pieces), ...nameOf(projectName) },
  })
