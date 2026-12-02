import { buildApiUrl } from '@shared/api/config'
import { getRequestFailureMessage, readFailureMessage } from '@shared/api/errorMessage'
import { httpClient } from '@shared/api/httpClient'
import { LABELS } from '../model/labels'

/** 하루 열기 API(ADR-0038 §4·§6, D1·D2 계획의 이름 그대로). */

export type Outcome = 'NONE' | 'MET' | 'PARTLY' | 'NOT_MET'
export type OutcomeVia = 'COMPLETION' | 'TODAY_SHARE' | 'NEXT_MORNING'
export type AnswerSource = 'AI' | 'HISTORY' | 'TYPED'
export type SuggestionSource = 'AI' | 'HISTORY' | 'NONE'
export type TaskState = 'ACTIVE' | 'TRASHED' | 'NOT_ASSIGNED' | 'GONE'
export type CandidateKind = 'NEW' | 'MOVE' | 'TODAY_SCHEDULE'
export type ScheduleState = 'NOT_STARTED' | 'IN_PROGRESS' | 'SUSPENDED' | 'COMPLETED' | 'GONE'
export type ScheduleOrigin = 'EXISTING' | 'CREATED' | 'MOVED'

export type Streak = { current: number; todayDone: boolean }

/** 서버 규칙 계약(`server-rules-contract.md`)의 이름 그대로. 화면은 서버가 준 계획 값을 그린다. */
export type DraftKind = 'NEW' | 'MOVE' | 'SCHEDULE'
export type PlanStep = 'WHY' | 'DONE' | 'TIME' | 'WHEN' | 'BUDGET' | 'FIRST'
export type Ref = { taskId: number | null; scheduleId: number | null }
export type RefView = Ref & { key: string }
/** `reask`·`resume`의 원소. `key`는 `BUDGET`일 때만 `null`. */
export type StepRef = { key: string | null; step: PlanStep }

export type PlanItemView = {
  key: string
  itemId: number | null
  kind: DraftKind
  taskId: number | null
  scheduleId: number | null
  taskVersion: number | null
  title: string
  importance: number | null
  deadlineDate: string | null
  impact: string | null
  impactSource: AnswerSource | null
  doneCondition: string | null
  doneConditionSource: AnswerSource | null
  plannedMinutes: number | null
  defaultMinutes: number
  minutes: number
  plannedStart: string | null
  scheduleStart: string | null
  deferred: boolean
  deferrable: boolean
  asks: PlanStep[]
  missing: PlanStep[]
}

export type PanelRowView = {
  key: string
  n: number
  title: string
  time: string | null
  impact: string | null
  doneCondition: string | null
  minutes: number | null
  focused: boolean
}

export type PlanBudget = {
  selectedMinutes: number
  capacityMinutes: number
  overMinutes: number
  fits: boolean
  deferChanged: boolean
  showList: boolean
}

export type FocusView = {
  key: string
  step: 'TIME' | 'WHEN' | null
  chips: number[] | null
  calibration: { factor: number; suggestedMinutes: number; offer: boolean } | null
  options: string[] | null
  selected: string | null
  canDefer: boolean
}

export type DayOpeningPlanView = {
  items: PlanItemView[]
  first: RefView | null
  picked: RefView[] | null
  panel: {
    rows: PanelRowView[]
    firstTime: string | null
    untimedFrom: number | null
    focusIndex: number | null
    deferred: { key: string; title: string }[]
  }
  budget: PlanBudget
  focus: FocusView | null
  finish: { ready: boolean; blocking: { itemId: number | null; key: string; steps: PlanStep[] }[] }
  reask: StepRef[]
  resume: StepRef | null
  limits: { max: number; count: number; full: boolean }
}

export type PlanResponse = { version: number; plan: DayOpeningPlanView }

export type PickEntryView = {
  key: string
  kind: DraftKind
  taskId: number | null
  scheduleId: number | null
  taskVersion: number | null
  title: string
  importance: number | null
  deadlineDate: string | null
  defaultMinutes: number
  calibrationFactor: number | null
  scheduleStart: string | null
  preselected: boolean
}

export type CardRowView = {
  itemId: number
  taskId: number | null
  scheduleId: number | null
  time: string | null
  title: string
  doneCondition: string | null
  plannedMinutes: number | null
  available: boolean
  outcome: Outcome
  taskState: TaskState | null
}

export type OutcomeTargetView = {
  itemId: number
  taskId: number | null
  scheduleId: number | null
  title: string
  doneCondition: string | null
}

export type DayOpeningItemView = {
  id: number
  taskId: number | null
  position: number
  taskTitle: string
  taskState: TaskState | null
  impact: string | null
  impactSource: AnswerSource | null
  doneCondition: string | null
  doneConditionSource: AnswerSource | null
  plannedMinutes: number | null
  scheduleId: number | null
  plannedStart: string | null
  scheduleOrigin: ScheduleOrigin | null
  scheduleState: ScheduleState | null
  deferred: boolean
  outcome: Outcome
  outcomeVia: OutcomeVia | null
  actualMinutes: number | null
}

export type DayOpeningView = {
  id: number
  date: string
  startedAt: string
  finishedAt: string | null
  firstTaskId: number | null
  firstScheduleId: number | null
  version: number
  items: DayOpeningItemView[]
}

export type CandidateView = {
  taskId: number
  title: string
  deadlineDate: string | null
  importance: number
  defaultMinutes: number
  preselected: boolean
  calibrationFactor: number | null
  kind: CandidateKind
  scheduleId: number | null
  scheduleStart: string | null
  taskVersion: number
}

/** 할 일 없는 일정 후보. */
export type ScheduleCandidateView = {
  scheduleId: number
  title: string
  start: string
  plannedMinutes: number
  state: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUSPENDED'
  preselected: boolean
}

export type FreeInterval = { start: string; end: string }

export type WarmupQuestion = {
  kind: 'NEAREST_DEADLINE_DDAY' | 'SCHEDULED_TODAY' | 'DUE_THIS_WEEK_COUNT' | string
  prompt: string
  choices: string[]
  answerIndex: number
  explanation: string
}

export type SuggestionAvailability = {
  available: boolean
  consent: { currentVersion: string; consented: boolean; provider: string; ask: boolean }
  dailyLimit: number
  usedToday: number
}

/** R1 `GET /v2/day-openings/today` */
export type DayOpeningToday = {
  date: string
  zoneId: string
  opening: DayOpeningView | null
  candidates: CandidateView[]
  scheduleCandidates: ScheduleCandidateView[]
  freeIntervals: FreeInterval[]
  remainingMinutes: number
  streak: Streak
  warmup: WarmupQuestion | null
  yesterdayPending: DayOpeningItemView[]
  suggestions: SuggestionAvailability
  plan: DayOpeningPlanView
  pickCatalog: PickEntryView[]
  pickInitial: RefView[]
  autoOpen: { eligible: boolean }
  card: { state: 'START' | 'RESUME' | 'DONE'; rows: CardRowView[] }
  outcomeTargets: OutcomeTargetView[]
}

/** 할 일 항목(`taskId`)이거나 일정 항목(`scheduleId`)이다. 둘을 함께 싣지 않는다. */
export type SaveItem = {
  taskId?: number
  scheduleId?: number
  impact: string | null
  impactSource: AnswerSource | null
  doneCondition: string | null
  doneConditionSource: AnswerSource | null
  plannedMinutes?: number | null
  plannedStart?: string | null
  deferred: boolean
}

/** R2 `PUT /v2/day-openings/today`. 처음 저장의 `expectedVersion`은 0이다. */
export type SaveRequest = { date: string; expectedVersion: number; items: SaveItem[]
  firstTaskId: number | null
  firstScheduleId: number | null
}

export type FocusRequest = Ref & { step: 'TIME' | 'WHEN' | null }

export type PlanItemRequest = Ref & {
  impact: string | null
  impactSource: AnswerSource | null
  doneCondition: string | null
  doneConditionSource: AnswerSource | null
  plannedMinutes: number | null
  plannedStart: string | null
  deferred: boolean
}

/** `PUT /today`와 `POST /today/evaluate`의 같은 본문. */
export type PlanRequest = {
  date: string
  expectedVersion: number
  items: PlanItemRequest[]
  firstTaskId: number | null
  firstScheduleId: number | null
  picking?: Ref[]
  focus?: FocusRequest
  shrink?: Ref
}

/** version 없는 본문. 저장 줄·계산 줄이 그때의 version을 붙인다. */
export type PlanDraft = Omit<PlanRequest, 'expectedVersion'>

export type SuggestionsResponse = {
  source: SuggestionSource
  items: { taskId: number | null; scheduleId: number | null; impacts: string[]; doneConditions: string[] }[]
}

export type CommitmentMiss = {
  date: string
  taskId: number | null
  scheduleId: number | null
  plannedStart: string | null
  taskTitle: string
  outcome: 'PARTLY' | 'NOT_MET'
  doneCondition: string | null
}

/** 주간 리뷰의 `commitments`(ADR §7). BE WeeklyReviewResponse.Commitments·CommitmentMiss와 같다. */
export type WeeklyCommitments = {
  openedDays: number
  longestStreak: number
  items: number
  met: number
  partly: number
  notMet: number
  unknown: number
  deferred: number
  plannedMinutes: number
  actualMinutes: number
  actualUnknown: number
  misses: CommitmentMiss[]
}

export type SaveFailure =
  | { kind: 'conflict'; latestVersion: number | null; message: string }
  | { kind: 'day-changed'; message: string }
  | { kind: 'rejected'; message: string; violations: { field: string; rule: string; reason: string }[] }
  | { kind: 'lost'; message: string }

export type ScheduleFailureCode = 'SLOT_TAKEN' | 'TASK_CHANGED' | 'NOT_SCHEDULABLE'

/** 마무리 실패. 일정을 만들지 못한 409 세 코드는 `schedule`이고 나머지는 저장 실패와 같다. */
export type FinishFailure =
  | SaveFailure
  | {
      kind: 'answer-missing'
      message: string
      latestVersion: number | null
      items: { itemId: number | null; key: string; steps: PlanStep[] }[]
    }
  | {
      kind: 'schedule'
      code: ScheduleFailureCode
      message: string
      items: { itemId: number; reason: string; message: string }[]
    }

const url = (path: string) => buildApiUrl(`/day-openings${path}`, 'v2')
const SAVE_FAILED = LABELS.common.saveFailedMessage

export const fetchDayOpeningToday = (signal?: AbortSignal) => httpClient<DayOpeningToday>(url('/today'), { signal })

/** 옛 저장 줄(`SaveRequest`)은 Task 10까지 같은 함수로 보낸다. 응답의 `plan`은 옛 줄이 읽지 않는다. */
export const saveDayOpening = (request: PlanRequest | SaveRequest) =>
  httpClient<PlanResponse>(url('/today'), { method: 'PUT', json: request })

/** 계산(읽기 전용). 저장과 같은 본문을 보내고 version을 올리지 않는다. */
export const evaluateDayOpening = (request: PlanRequest, signal?: AbortSignal) =>
  httpClient<PlanResponse>(url('/today/evaluate'), { method: 'POST', json: request, signal })

/** 고르기 검색. `query`는 서버가 앞뒤 공백을 뺀 1~50자, `size`는 1~20이다. */
export const searchPickableTasks = (query: string, size: number, signal?: AbortSignal) =>
  httpClient<{ query: string; entries: PickEntryView[]; empty: boolean }>(
    `${url('/today/pickable-tasks')}?${new URLSearchParams({ query, size: String(size) })}`,
    { signal },
  )

/** R3. `taskIds`는 할 일이 있는 항목(할 일이 붙은 오늘 일정 포함)의 할 일, `scheduleIds`는 할 일 없는 일정만이다. */
export const requestSuggestions = (taskIds: number[], scheduleIds: number[], signal?: AbortSignal) =>
  httpClient<SuggestionsResponse>(url('/today/suggestions'), { method: 'POST', json: { taskIds, scheduleIds }, signal })

export const finishDayOpening = (body: {
  date: string
  expectedVersion: number
  taskVersions: { taskId: number; expectedVersion: number }[]
}) =>
  httpClient<{ version: number; streak: Streak; streakBumped: boolean }>(url('/today/finish'), { method: 'POST', json: body })

export const reopenDayOpening = (body: { date: string; expectedVersion: number }) =>
  httpClient<{ version: number }>(url('/today/reopen'), { method: 'POST', json: body })

export const saveOutcome = (itemId: number, body: { outcome: Exclude<Outcome, 'NONE'>; via: OutcomeVia }) =>
  httpClient<void>(url(`/items/${itemId}/outcome`), { method: 'PUT', json: body })

/** R6. 응답 모양 `{from, to, openings}`은 BE `DayOpeningRangeResponse`와 같음을 확인했다(D4). */
export const fetchDayOpenings = (from: string, to: string, signal?: AbortSignal) =>
  httpClient<{ from: string; to: string; openings: DayOpeningView[] }>(
    `${buildApiUrl('/day-openings', 'v2')}?${new URLSearchParams({ from, to })}`,
    { signal },
  )

export const saveDayOpeningConsent = (disclosureVersion: string) =>
  httpClient<{ disclosureVersion: string; consentedAt: string }>(url('/consent'), {
    method: 'PUT',
    json: { disclosureVersion },
  })

const keyId = (key: string | null, prefix: 't' | 's'): number | null => {
  if (!key?.startsWith(`${prefix}:`)) return null
  const id = Number(key.slice(2))
  return Number.isInteger(id) ? id : null
}

/** 옛 저장 요청의 초안: 항목은 할 일 `taskId` 또는 일정 `scheduleId` 하나를 가리키고, 첫 일은 항목 키(`t:`·`s:`)다. */
type SaveDraftSource = {
  items: (Pick<SaveItem, 'impact' | 'impactSource' | 'doneCondition' | 'doneConditionSource' | 'deferred'> & {
    taskId: number | null
    scheduleId: number | null
    plannedMinutes: number | null
    plannedStart: string | null
  })[]
  firstKey: string | null
}

/**
 * 초안을 저장 요청으로. 항목은 목록 차례로, 서버가 받는 칸만 싣는다(제목·기본값은 싣지 않는다).
 * 일정 항목은 `scheduleId`와 글만, 할 일 항목은 `taskId`와 분·시각을 싣는다. 첫 일은 `firstKey`에서 나눈다.
 */
export const toSaveRequest = (draft: SaveDraftSource, date: string, expectedVersion: number): SaveRequest => ({
  date,
  expectedVersion,
  items: draft.items.map((item): SaveItem => {
    const answers = {
      impact: item.impact,
      impactSource: item.impactSource,
      doneCondition: item.doneCondition,
      doneConditionSource: item.doneConditionSource,
    }
    if (item.scheduleId !== null) return { scheduleId: item.scheduleId, ...answers, deferred: item.deferred }
    return {
      taskId: item.taskId as number,
      ...answers,
      plannedMinutes: item.plannedMinutes,
      plannedStart: item.plannedStart,
      deferred: item.deferred,
    }
  }),
  firstTaskId: keyId(draft.firstKey, 't'),
  firstScheduleId: keyId(draft.firstKey, 's'),
})

/**
 * 에코 규칙: SCHEDULE은 `{scheduleId}`만, 아니면 `{taskId}`만 참조로 싣는다. 답 넷·plannedMinutes·plannedStart·deferred는 그대로,
 * `first`는 firstTaskId/firstScheduleId로. extras는 준 칸만 싣는다(없는 칸은 키째 싣지 않는다).
 */
export const toPlanRequest = (
  plan: Pick<DayOpeningPlanView, 'items' | 'first'>,
  date: string,
  extras: { picking?: Ref[]; focus?: FocusRequest; shrink?: Ref } = {},
): PlanDraft => ({
  date,
  items: plan.items.map((item): PlanItemRequest => ({
    taskId: item.kind === 'SCHEDULE' ? null : item.taskId,
    scheduleId: item.kind === 'SCHEDULE' ? item.scheduleId : null,
    impact: item.impact,
    impactSource: item.impactSource,
    doneCondition: item.doneCondition,
    doneConditionSource: item.doneConditionSource,
    plannedMinutes: item.plannedMinutes,
    plannedStart: item.plannedStart,
    deferred: item.deferred,
  })),
  firstTaskId: plan.first?.taskId ?? null,
  firstScheduleId: plan.first?.scheduleId ?? null,
  ...(extras.picking !== undefined ? { picking: extras.picking } : {}),
  ...(extras.focus !== undefined ? { focus: extras.focus } : {}),
  ...(extras.shrink !== undefined ? { shrink: extras.shrink } : {}),
})

/** 서버가 답한 실패(ApiError)의 상태와 본문. ApiError는 다른 vm 컨텍스트에서 올 수 있어 `name`으로 가린다. */
const answered = (error: unknown): { status: number; body: Record<string, unknown> } | null => {
  if (!error || typeof error !== 'object') return null
  const { name, status, data } = error as { name?: unknown; status?: unknown; data?: unknown }
  if (name !== 'ApiError' || typeof status !== 'number') return null
  const body = data && typeof data === 'object' && !Array.isArray(data) ? (data as Record<string, unknown>) : {}
  return { status, body }
}

const violationsOf = (errors: unknown) =>
  Array.isArray(errors)
    ? errors.flatMap((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return []
        const { field, rejectedValue, reason } = entry as Record<string, unknown>
        if (typeof field !== 'string') return []
        return [
          {
            field,
            rule: typeof rejectedValue === 'string' ? rejectedValue : '',
            reason: typeof reason === 'string' ? reason : '',
          },
        ]
      })
    : []

/** 최신 기록을 다시 읽어야 하는 409. `DAY_FINISHED`는 다른 화면이 오늘을 마쳐서 다시 정하기 없이는 저장되지 않는 경우다. */
const RELOAD_CODES = new Set(['VERSION_CONFLICT', 'DAY_FINISHED'])

/**
 * 저장 실패를 저장 줄의 네 사건으로 가른다. 409 `VERSION_CONFLICT`·`DAY_FINISHED`는 충돌(한 번 알리고 최신 기록으로),
 * 409 `DAY_CHANGED`는 날짜 바뀜, 400은 규칙 위반, 그 밖(409 `MEMBER_WITHDRAWN`, 응답 없음, 5xx, 취소)은 잃은 저장이다.
 */
export const classifySaveError = (error: unknown): SaveFailure => {
  const response = answered(error)
  if (response?.status === 409 && RELOAD_CODES.has(String(response.body.code))) {
    const { latestVersion } = response.body
    return {
      kind: 'conflict',
      latestVersion: typeof latestVersion === 'number' ? latestVersion : null,
      message: readFailureMessage(error) ?? SAVE_FAILED,
    }
  }
  if (response?.status === 409 && response.body.code === 'DAY_CHANGED') {
    return { kind: 'day-changed', message: readFailureMessage(error) ?? SAVE_FAILED }
  }
  if (response?.status === 400) {
    return { kind: 'rejected', message: readFailureMessage(error) ?? SAVE_FAILED, violations: violationsOf(response.body.errors) }
  }
  return { kind: 'lost', message: getRequestFailureMessage(error, SAVE_FAILED) }
}

const SCHEDULE_CODES = new Set<string>(['SLOT_TAKEN', 'TASK_CHANGED', 'NOT_SCHEDULABLE'])

const failedItemsOf = (items: unknown) =>
  Array.isArray(items)
    ? items.flatMap((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return []
        const { itemId, reason, message } = entry as Record<string, unknown>
        if (typeof itemId !== 'number') return []
        return [{ itemId, reason: typeof reason === 'string' ? reason : '', message: typeof message === 'string' ? message : '' }]
      })
    : []

const blockingOf = (items: unknown) =>
  Array.isArray(items)
    ? items.flatMap((entry: unknown) => {
        if (!entry || typeof entry !== 'object') return []
        const { itemId, key, steps } = entry as Record<string, unknown>
        if (typeof key !== 'string' || !Array.isArray(steps) || (itemId !== null && typeof itemId !== 'number')) return []
        return [{ itemId: itemId as number | null, key, steps: steps.filter((step): step is PlanStep => typeof step === 'string') }]
      })
    : []

/** 마무리 실패를 가른다. 409 `ANSWER_MISSING`은 답 없는 항목(서버 문구와 `finish.blocking` 그대로), 409 `SLOT_TAKEN`·`TASK_CHANGED`·`NOT_SCHEDULABLE`은 일정 실패(서버 문구와 항목별 사유 그대로), 나머지는 `classifySaveError`와 같다. */
export const classifyFinishError = (error: unknown): FinishFailure => {
  const response = answered(error)
  if (response?.status === 409 && response.body.code === 'ANSWER_MISSING') {
    const { latestVersion } = response.body
    return {
      kind: 'answer-missing',
      message: readFailureMessage(error) ?? SAVE_FAILED,
      latestVersion: typeof latestVersion === 'number' ? latestVersion : null,
      items: blockingOf(response.body.items),
    }
  }
  if (response?.status === 409 && SCHEDULE_CODES.has(String(response.body.code))) {
    return {
      kind: 'schedule',
      code: response.body.code as ScheduleFailureCode,
      message: readFailureMessage(error) ?? SAVE_FAILED,
      items: failedItemsOf(response.body.items),
    }
  }
  return classifySaveError(error)
}

/** 동의가 옛 안내 버전이라 거절됐다(409 `CONSENT_OUTDATED`). */
export const isConsentOutdated = (error: unknown): boolean => {
  const response = answered(error)
  return response?.status === 409 && response.body.code === 'CONSENT_OUTDATED'
}
