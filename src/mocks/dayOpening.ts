import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import type { Task } from '../features/tasks/types/task'
import type { ScheduleResponse, ScheduleTaskType } from '../features/schedules/types/schedule'
import type { AnswerSource, FocusRequest, PickEntryView, PlanItemRequest, Ref } from '../features/day-opening/api/dayOpeningApi'
import { normalizeText, textLength } from '../features/mind-map/model/text'
import { mockCalibrationFactor } from './calibration'
import { mockCategoryOwnerId } from './categories'
import { mockSchedules, mockTasks, nextScheduleId } from './db'
import { inheritMockTaskScheduleCategory } from './categories'
import {
  DAY_OPENING_ZONE_ID,
  dayOpeningNow,
  ensureDayOpeningFixture,
  mockOpenings,
  nextItemId,
  nextOpeningId,
  openingOn,
  setDayOpeningNow,
  shiftDate,
  streakOf,
  todayIn,
  type MockItem,
  type MockOpening,
  type MockScheduleOrigin,
} from './dayOpeningRecords'
import { planFor, savedPlanFor, type OwnSlotInput, type PlanContextInput, type SavedItemInput } from './dayOpeningPlan'
import { effectiveExpectedMinutes, planningWindow } from './planner'
import { moveScheduleToTrash, trashedTaskOf } from './trash'
import { bumpVersion, canSee, personalSpaceId, placementOf } from './workspaceState'

dayjs.extend(utc)
dayjs.extend(timezone)

// 개발용 모크. 하루 열기 경로(ADR-0038 §3·§4·§6, D1·D2 계획). 규칙의 최종 판정은 서버(D1 DayOpeningPolicy)다.
// 문구는 D1 `DayOpeningErrorMessages`와 `RequestErrorMessages`의 것을 그대로 쓰고, 검사 차례와 400의 field·규칙 이름은
// `DayOpeningControllerV2`·`DayOpeningControllerAdvice`·`DayOpeningService`를 따른다.
// A1(ADR-0041)의 계산(`plan`, 계산·검색 경로, 새 거절)은 `dayOpeningPlan.ts`의 규칙 사본이 하고, 여기서는 그 맥락을 만들어
// (`contextFor`, BE `DayOpeningPlanReader.read`) 검사·저장·응답 모양만 맡는다.

const BASE = '/v2/day-openings'
const MAX_ITEMS = 8
const MIN_ITEMS = 1
const MAX_TEXT_LENGTH = 200
const MIN_MINUTES = 5
const MAX_MINUTES = 720
const MINUTE_STEP = 5
const MAX_RANGE_DAYS = 62
const MAX_CANDIDATES = 8
const PRESELECTED = 3
const FALLBACK_MINUTES = 60
const SEARCH_MAX_QUERY = 50
const SEARCH_DEFAULT_SIZE = 10
const SEARCH_MAX_SIZE = 20
const AI_DAILY_LIMIT = 10
const HISTORY_DAYS = 62
/** ADR-0039 §5: 모델에 일정의 제목·설명·시작·길이도 가므로 안내 버전을 올렸다. */
const DISCLOSURE_VERSION = '2'
const PROVIDER = 'Anthropic'

const MESSAGES = {
  NO_ITEMS: '오늘 할 일을 하나 이상 골라 주세요.',
  TOO_MANY_ITEMS: '오늘 할 일은 8개까지 고를 수 있어요. 몇 개를 빼고 다시 시도해 주세요.',
  DUPLICATE_TASK: '같은 할 일이 두 번 들어 있어요. 하나만 남기고 다시 시도해 주세요.',
  TEXT_EMPTY: '적은 글이 비어 있어요. 글을 적거나 지워 주세요.',
  TEXT_TOO_LONG: '글은 200자까지 적을 수 있어요. 글을 줄여 주세요.',
  SOURCE_WITHOUT_TEXT: '글이 없는 답이 있어요. 화면을 새로고침한 뒤 다시 시도해 주세요.',
  MINUTES_OUT_OF_RANGE: '예상 시간은 5분에서 720분 사이로 정해 주세요.',
  MINUTES_NOT_STEP: '예상 시간은 5분 단위로 정해 주세요.',
  MINUTES_REQUIRED_WITH_START: '시작 시각을 정했으면 예상 시간도 함께 정해 주세요.',
  ITEM_REF_INVALID: '할 일이나 일정 가운데 하나만 담아야 하는 항목이 있어요. 화면을 새로고침한 뒤 다시 시도해 주세요.',
  DUPLICATE_SCHEDULE: '같은 일정이 두 번 들어 있어요. 하나만 남기고 다시 시도해 주세요.',
  SCHEDULE_NOT_PICKABLE: '고를 수 없는 일정이 들어 있어요. 최신 내용을 불러온 뒤 다시 골라 주세요.',
  START_NOT_ALLOWED: '이미 있는 일정의 시작 시각은 여기서 바꿀 수 없어요. 일정 화면에서 바꿔 주세요.',
  START_NOT_TODAY: '시작 시각은 오늘 안으로 정해 주세요.',
  START_NOT_STEP: '시작 시각은 5분 단위로 정해 주세요.',
  FIRST_REF_INVALID: '가장 먼저 할 일은 하나만 정할 수 있어요. 다시 골라 주세요.',
  TASK_NOT_PICKABLE: '고를 수 없는 할 일이 들어 있어요. 최신 내용을 불러온 뒤 다시 골라 주세요.',
  WITHDRAWN: '탈퇴한 회원의 하루 열기는 쓸 수 없어요.',
  ALL_DEFERRED: '모두 미룰 수는 없어요. 오늘 할 일을 하나 이상 남겨 주세요.',
  ANSWER_MISSING: '아직 답하지 않은 질문이 있어요. 표시된 일의 답을 채운 뒤 다시 마쳐 주세요.',
  CONCURRENT_CHANGE: '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.',
  DAY_CHANGED: '날짜가 바뀌었어요. 오늘의 하루 열기를 새로 시작해 주세요.',
  DAY_FINISHED: '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.',
  ITEM_NOT_FOUND: '찾는 항목이 없어요. 화면을 새로고침한 뒤 다시 시도해 주세요.',
  RANGE_TOO_LONG: '한 번에 62일까지만 볼 수 있어요. 기간을 줄여 주세요.',
  RANGE_INVALID: '시작 날짜가 끝 날짜보다 늦어요. 기간을 다시 골라 주세요.',
  OUTCOME_NONE: '결과는 해냈어요, 일부만 했어요, 못 했어요 가운데에서 골라 주세요.',
  CONSENT_OUTDATED: '안내 내용이 바뀌었어요. 새 안내를 확인하고 다시 동의해 주세요.',
  /** 마무리에서 일정 만들기·옮기기(ADR-0039). 409 본문의 message다. */
  SCHEDULE_SLOT_TAKEN: '정한 시각이 더는 비어 있지 않아요. 일정은 하나도 바꾸지 않았으니 표시된 일의 시각을 다시 골라 주세요.',
  SCHEDULE_TASK_CHANGED: '다른 곳에서 할 일이 먼저 바뀌었어요. 일정은 하나도 바꾸지 않았으니 최신 내용을 불러온 뒤 다시 마쳐 주세요.',
  SCHEDULE_NOT_SCHEDULABLE: '일정을 잡을 수 없는 일이 있어요. 일정은 하나도 바꾸지 않았으니 표시된 일을 고치거나 빼고 다시 마쳐 주세요.',
  /** `RequestErrorMessages.INVALID_REQUEST`: 모양이 틀린 본문·주소 값. */
  INVALID_REQUEST: '입력한 내용을 다시 확인해 주세요.',
  /** `RequestErrorMessages.UNREADABLE_BODY`: JSON이 아니거나 본문이 없다. */
  UNREADABLE_BODY: '요청을 처리하지 못했어요. 화면을 새로고침한 뒤 다시 시도해 주세요.',
  /** `RequestErrorMessages.UNEXPECTED` */
  SERVER: '일시적인 문제로 처리하지 못했어요. 잠시 후 다시 시도해 주세요.',
  LOGIN: '로그인이 필요해요.',
} as const

/** 409 `items[].message`: 사유별 문구(`DayOpeningErrorMessages.scheduleRejection`). */
const scheduleRejection = (reason: string) => {
  switch (reason) {
    case 'NO_FREE_SLOT':
      return '정한 시각에 다른 일정이나 생활 시간이 있어요. 시각을 다시 골라 주세요.'
    case 'VERSION_CONFLICT':
      return '다른 곳에서 이 할 일이 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 확인해 주세요.'
    case 'TASK_NOT_FOUND':
      return '할 일을 찾을 수 없어요. 이미 지워졌을 수 있으니 이 일을 빼 주세요.'
    case 'TASK_ALREADY_SCHEDULED':
      return '이 할 일에는 이미 다른 일정이 있어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    default:
      return '이 일의 일정을 잡을 수 없어요. 최신 내용을 불러온 뒤 다시 시도해 주세요.'
  }
}

/** AI 선택지(각 40자 이내, 2~3개). */
const AI_TABLE: Record<number, { impacts: string[]; doneConditions: string[] }> = {
  1: {
    impacts: ['다음 스프린트 화면을 근거 있게 정한다', '같은 조사를 두 번 하지 않는다'],
    doneConditions: ['리서치 메모 5개를 표 하나로 묶는다', '결론 3줄을 팀 문서에 올린다'],
  },
  2: {
    impacts: ['알림이 안 오는 문의를 줄인다', '웹 푸시 출시를 막는 일을 없앤다'],
    doneConditions: ['테스트 기기 2대에서 알림을 받는다', '키와 토큰 설정을 문서 1쪽에 남긴다'],
  },
  4: {
    impacts: ['데모에서 핵심을 막힘 없이 보여 준다', '질문에 답할 그림을 미리 갖춘다'],
    doneConditions: ['슬라이드 10장 초안을 완성한다', '데모 순서를 5단계로 적는다'],
  },
  5: {
    impacts: ['분기 성과를 숫자로 설명한다', '다음 분기 목표를 정할 재료를 만든다'],
    doneConditions: ['지표 표 1개와 초안 2쪽을 쓴다', '빠진 숫자 목록을 정리한다'],
  },
  6: {
    impacts: ['답장 밀린 사람을 기다리게 하지 않는다', '중요한 메일을 놓치지 않는다'],
    doneConditions: ['답장할 메일 10통에 답한다', '받은편지함을 30통 아래로 줄인다'],
  },
}
const AI_FALLBACK = {
  impacts: ['마감 전에 여유를 만든다', '다음 일을 막힘 없이 시작한다'],
  doneConditions: ['오늘 몫을 끝내고 결과를 한 줄로 남긴다', '30분마다 진행을 한 줄씩 적는다'],
}

let suggestionSource: 'AI' | 'HISTORY' | 'NONE' | null = null
let suggestionDelay = 900
let available = true
let remainingOverride: number | null = null
let nextSaveFailure: 'lost' | 'server' | null = null
let slotTakenNext = false
const consents = new Map<number, string>()
/** 탈퇴 표시가 있는 회원(서버 `MemberWithdrawalRepository`). */
const withdrawn = new Set<number>()
const aiUsed = new Map<string, number>()

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } })
const noContent = () => new Response(null, { status: 204 })

type FieldError = { field: string; rejectedValue: unknown; reason: string }
/** 서버의 `ErrorResponse`(`planner.ts`의 `errorBody`와 같은 모양). `message`는 첫 `reason`. */
const errorBody = (status: number, error: string, path: string, errors: FieldError[], message = errors[0]?.reason ?? '') =>
  json({ timestamp: new Date().toISOString(), status, error, message, path: `uri=${path}`, errors }, status)
const badRequest = (path: string, field: string, rejectedValue: unknown, reason: string) =>
  errorBody(400, 'Bad Request', path, [{ field, rejectedValue: rejectedValue ?? null, reason }])
type ShapeField = { field: string; rejectedValue?: unknown; reason?: string }
/**
 * `DayOpeningRequestException.shape`: 빠진 값·틀린 종류. 일반 문구로 답하고 어떻게 틀렸는지는 알리지 않는다. 다만 하나를 가리키지
 * 않는 참조(`picking[j]`·`focus`·`shrink`)는 그 칸에 `ITEM_REF_INVALID` 문구를 싣는다(봉투의 message는 일반 문구).
 */
const shapeError = (path: string, fields: ShapeField[]) =>
  errorBody(
    400,
    'Bad Request',
    path,
    fields.map(({ field, rejectedValue, reason }) => ({ field, rejectedValue: rejectedValue ?? null, reason: reason ?? MESSAGES.INVALID_REQUEST })),
    MESSAGES.INVALID_REQUEST,
  )
/** JSON이 아닌 본문, 읽지 못한 주소 값: 다른 V2 경로와 같은 일반 400(`errors` 비움). */
const unreadable = (path: string) => errorBody(400, 'Bad Request', path, [], MESSAGES.UNREADABLE_BODY)
const invalidParameter = (path: string) => errorBody(400, 'Bad Request', path, [], MESSAGES.INVALID_REQUEST)
const memberWithdrawn = () => json({ code: 'MEMBER_WITHDRAWN', message: MESSAGES.WITHDRAWN, latestVersion: null }, 409)
const CONFLICT_MESSAGES = {
  VERSION_CONFLICT: MESSAGES.CONCURRENT_CHANGE,
  DAY_CHANGED: MESSAGES.DAY_CHANGED,
  DAY_FINISHED: MESSAGES.DAY_FINISHED,
} as const
const conflict = (code: keyof typeof CONFLICT_MESSAGES, latestVersion: number | null) =>
  json({ code, message: CONFLICT_MESSAGES[code], latestVersion }, 409)

/** JSON 객체 본문. 읽지 못하면 null(서버의 `HttpMessageNotReadableException`). */
const readBody = async (request: Request): Promise<Record<string, unknown> | null> => {
  const body: unknown = await request.text().then(JSON.parse).catch(() => null)
  return body && typeof body === 'object' && !Array.isArray(body) ? (body as Record<string, unknown>) : null
}

const DATE = /^\d{4}-\d{2}-\d{2}$/
const isDate = (value: unknown): value is string =>
  typeof value === 'string' && DATE.test(value) && dayjs(value).format('YYYY-MM-DD') === value
const isWhole = (value: unknown): value is number => typeof value === 'number' && Number.isInteger(value)
const ANSWER_SOURCES = ['AI', 'HISTORY', 'TYPED']

const isCompleted = (task: Task) => task.completed ?? task.isCompleted ?? false

/** 내 할 일: 개인 스페이스의 것이거나 담당이 나(D1 `DayOpeningPickableTasks.isMine`). */
const isMine = (actor: number, taskId: number) => {
  const placement = placementOf('task', taskId)
  return placement.spaceId === personalSpaceId(actor) || placement.assigneeId === actor
}
/** 고를 수 있는 할 일: 보이고, 미완료이고, 내 할 일. */
const pickable = (actor: number, task: Task) =>
  canSee(actor, placementOf('task', task.id)) && !isCompleted(task) && isMine(actor, task.id)
const pickableTask = (actor: number, taskId: number) => {
  const task = mockTasks.find((candidate) => candidate.id === taskId)
  return task && pickable(actor, task) ? task : undefined
}

const taskStateOf = (actor: number, taskId: number) => {
  const task = mockTasks.find((candidate) => candidate.id === taskId)
  if (!task) return trashedTaskOf(taskId) ? 'TRASHED' : 'GONE'
  if (!canSee(actor, placementOf('task', taskId))) return 'NOT_ASSIGNED'
  return isMine(actor, taskId) ? 'ACTIVE' : 'NOT_ASSIGNED'
}

// ---- 일정(ADR-0039): 시각·길이·종류 ----

const PLANNED = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?$/
const parseMinutes = (value?: string | null) => {
  const match = value?.match(PLANNED)
  return match ? Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0) : null
}
const isoMinutes = (minutes: number) => {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return minutes <= 0 ? 'PT0S' : `PT${hours ? `${hours}H` : ''}${rest ? `${rest}M` : ''}`
}
const scheduleStartOf = (schedule: ScheduleResponse) =>
  dayjs.tz(schedule.date.dateTime, schedule.date.zoneId || DAY_OPENING_ZONE_ID).valueOf()
/** 보기(R1)의 길이: 지금 길이를 5분 단위로 올려 5~720분으로 맞춘다. */
const roundedMinutesOf = (schedule: ScheduleResponse) =>
  roundUp(Math.max(MIN_MINUTES, parseMinutes(schedule.plannedDuration) ?? 30))
const dayOf = (ms: number, zoneId: string) => dayjs(ms).tz(zoneId).format('YYYY-MM-DD')
const localText = (ms: number, zoneId: string) => dayjs(ms).tz(zoneId).format('YYYY-MM-DDTHH:mm:ss')
const instantText = (ms: number) => new Date(ms).toISOString()

const mineScheduleById = (actor: number, scheduleId: number) =>
  mockSchedules.find((schedule) => schedule.ownerId === actor && schedule.id === scheduleId)
/** 할 일에 붙은 내 일정(`uk_schedule_task`라 하나뿐이다). */
const linkedScheduleOf = (actor: number, taskId: number) =>
  mockSchedules.find((schedule) => schedule.ownerId === actor && schedule.taskId === taskId)

type CandidateKind = 'NEW' | 'MOVE' | 'TODAY_SCHEDULE'

/** 할 일에 붙은 일정으로 정한 후보 종류. null이면 후보가 아니다(D1 `DayOpeningPickableTasks.kindOf`). */
const kindOf = (schedule: ScheduleResponse | undefined, today: string, zoneId: string): CandidateKind | null => {
  if (!schedule) return 'NEW'
  if (schedule.state === 'COMPLETED') return null
  if (schedule.state === 'IN_PROGRESS') return 'TODAY_SCHEDULE'
  const startDay = dayOf(scheduleStartOf(schedule), zoneId)
  if (startDay === today) return 'TODAY_SCHEDULE'
  if (startDay > today) return null
  return schedule.state === 'SUSPENDED' ? 'TODAY_SCHEDULE' : 'MOVE'
}

/** 고를 수 있는 일정: 오늘 시작한 미완료 일정, 실행 중인 일정, 할 일이 붙은 오늘 전의 일시정지 일정(D1 `DayOpeningPickableSchedules`). */
const pickableSchedules = (actor: number, today: string, zoneId: string) =>
  mockSchedules.filter((schedule) => {
    if (schedule.ownerId !== actor || schedule.state === 'COMPLETED') return false
    if (schedule.state === 'IN_PROGRESS') return true
    const startDay = dayOf(scheduleStartOf(schedule), zoneId)
    return startDay === today || (schedule.state === 'SUSPENDED' && schedule.taskId !== undefined && startDay < today)
  })

const taskIdOfSchedule = (schedule: ScheduleResponse) => schedule.taskId ?? null

/**
 * 그날 완료했고 내 일정이 연결된 항목의 그 일정 경과 분(D1 `DayOpeningService.actualMinutes`, R6만).
 * 할 일이 있으면 그 완료 시각이 그날일 때, 할 일 없는 일정이면 일정이 완료이고 시작이 그날일 때. 없으면 null.
 */
const actualMinutesOf = (actor: number, opening: MockOpening, item: MockItem): number | null => {
  const schedule =
    item.scheduleId !== null
      ? mineScheduleById(actor, item.scheduleId)
      : item.taskId !== null
        ? mockSchedules.find((candidate) => candidate.ownerId === actor && candidate.taskId === item.taskId && candidate.duration)
        : undefined
  if (item.taskId === null) {
    if (!schedule || schedule.state !== 'COMPLETED' || dayOf(scheduleStartOf(schedule), opening.zoneId) !== opening.date) return null
  } else {
    const task = mockTasks.find((candidate) => candidate.id === item.taskId)
    if (!task || !canSee(actor, placementOf('task', task.id)) || !isCompleted(task)) return null
    const completedAt = placementOf('task', task.id).completedAt
    // 배치 기록의 완료 시각은 오프셋 없는 서울 시각이다(`workspace.ts` setTaskCompleted).
    if (!completedAt || dayjs.tz(completedAt, DAY_OPENING_ZONE_ID).tz(opening.zoneId).format('YYYY-MM-DD') !== opening.date)
      return null
  }
  const elapsed = schedule?.duration?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:[\d.]+S)?$/)
  return elapsed ? Number(elapsed[1] ?? 0) * 60 + Number(elapsed[2] ?? 0) : null
}

/**
 * 항목 한 줄의 보기. 일정이 아직 있으면 시작은 그 일정의 지금 값이고, 만들거나 옮긴 일정은 분도 지금 값이다(달력에서 고친 값).
 * 원래 있던 일정의 항목은 저장한 분이 있으면 그 값, 없으면 일정의 지금 길이. 일정 id가 있는데 일정이 없으면 `GONE`이고 저장한 값을 보인다.
 * R1은 실제 시간을 싣지 않는다(서버가 빈 표로 만든다). R6만 `withActual`로 계산한다.
 */
const itemView = (actor: number, item: MockItem, actualMinutes: number | null = null) => {
  const schedule = item.scheduleId === null ? undefined : mineScheduleById(actor, item.scheduleId)
  const follows = schedule !== undefined && (item.scheduleOrigin === 'CREATED' || item.scheduleOrigin === 'MOVED')
  const start = schedule ? scheduleStartOf(schedule) : item.plannedStart
  return {
    id: item.id,
    taskId: item.taskId,
    scheduleId: item.scheduleId,
    position: item.position,
    taskTitle: item.taskTitle,
    taskState: item.taskId === null ? null : taskStateOf(actor, item.taskId),
    scheduleState: item.scheduleId === null ? null : (schedule?.state ?? 'GONE'),
    plannedStart: start === null ? null : instantText(start),
    scheduleOrigin: item.scheduleOrigin,
    impact: item.impact,
    impactSource: item.impactSource,
    doneCondition: item.doneCondition,
    doneConditionSource: item.doneConditionSource,
    plannedMinutes: schedule && (follows || item.plannedMinutes === null) ? roundedMinutesOf(schedule) : item.plannedMinutes,
    deferred: item.deferred,
    outcome: item.outcome,
    outcomeVia: item.outcomeVia,
    actualMinutes,
  }
}

const openingView = (actor: number, opening: MockOpening, withActual = false) => ({
  id: opening.id,
  date: opening.date,
  startedAt: opening.startedAt,
  finishedAt: opening.finishedAt,
  firstTaskId: opening.firstTaskId,
  firstScheduleId: opening.firstScheduleId,
  version: opening.version,
  items: [...opening.items]
    .filter((item) => !item.dropped)
    .sort((a, b) => a.position - b.position)
    .map((item) => itemView(actor, item, withActual ? actualMinutesOf(actor, opening, item) : null)),
})

const roundUp = (minutes: number) => Math.min(MAX_MINUTES, Math.ceil(minutes / MINUTE_STEP) * MINUTE_STEP)

/** 같은 할 일의 가장 최근 기록 분, 없으면 작업의 예상 시간(5분 올림, 720 상한). */
const defaultMinutesOf = (actor: number, task: Task) => {
  const recent = mockOpenings
    .filter((opening) => opening.memberId === actor)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((opening) => opening.items.filter((item) => item.taskId === task.id && item.plannedMinutes !== null))[0]
  return recent?.plannedMinutes ?? roundUp(effectiveExpectedMinutes(task))
}

type Fact = {
  task: Task
  scheduledStart: number | null
  deadline: string | null
  kind: CandidateKind
  schedule: ScheduleResponse | undefined
}

/** 오늘 일정이 있는 것(시각 순) → 마감이 오늘 이전·오늘 → 마감이 가까운 순 → 마감 없음 → 중요도 높은 순 → id(D1 `Candidates`). 후보가 아닌 할 일은 뺀다. */
const rankedFacts = (actor: number, today: string, zoneId: string): Fact[] => {
  const facts: Fact[] = []
  for (const task of mockTasks.filter((candidate) => pickable(actor, candidate))) {
    const schedule = linkedScheduleOf(actor, task.id)
    const kind = kindOf(schedule, today, zoneId)
    if (!kind) continue
    facts.push({
      task,
      scheduledStart: kind === 'TODAY_SCHEDULE' && schedule ? scheduleStartOf(schedule) : null,
      deadline: task.dueDate?.date ?? null,
      kind,
      schedule,
    })
  }
  const late = (fact: Fact) => (fact.deadline !== null && fact.deadline <= today ? 0 : 1)
  return facts.sort(
    (a, b) =>
      Number(a.scheduledStart === null) - Number(b.scheduledStart === null) ||
      (a.scheduledStart ?? 0) - (b.scheduledStart ?? 0) ||
      late(a) - late(b) ||
      (a.deadline ?? '9999').localeCompare(b.deadline ?? '9999') ||
      b.task.importance - a.task.importance ||
      a.task.id - b.task.id,
  )
}

/** 데이터가 있는 첫 종류(D1 `WarmupQuestions`). mock은 선택지를 섞지 않는다. */
const warmupFor = (facts: Fact[], today: string) => {
  const dated = facts.filter((fact) => fact.deadline !== null && fact.deadline >= today)
  if (dated.length > 0) {
    const nearest = dated.reduce((a, b) => ((b.deadline as string) < (a.deadline as string) ? b : a))
    const days = dayjs(nearest.deadline).diff(dayjs(today), 'day')
    const start = Math.max(0, days - 1)
    return {
      kind: 'NEAREST_DEADLINE_DDAY',
      prompt: `가장 가까운 마감인 '${nearest.task.title}' 할 일, 마감까지 D-day로 며칠 남았을까요?`,
      choices: [0, 1, 2].map((i) => `D-${start + i}`),
      answerIndex: days - start,
      explanation: `'${nearest.task.title}'의 마감은 ${days === 0 ? '오늘이라 D-0' : `${days}일 뒤라 D-${days}`}예요.`,
    }
  }
  const scheduled = facts.find((fact) => fact.scheduledStart !== null)
  const others = facts.filter((fact) => fact.scheduledStart === null).slice(0, 2)
  if (scheduled && others.length > 0) {
    return {
      kind: 'SCHEDULED_TODAY',
      prompt: '오늘 일정이 잡혀 있는 할 일은 무엇일까요?',
      choices: [scheduled, ...others].map((fact) => fact.task.title),
      answerIndex: 0,
      explanation: `오늘 일정이 잡혀 있는 할 일은 '${scheduled.task.title}' 하나예요.`,
    }
  }
  const weekday = dayjs(today).day()
  const monday = shiftDate(today, -((weekday + 6) % 7))
  const sunday = shiftDate(monday, 6)
  const count = facts.filter((fact) => fact.deadline !== null && fact.deadline >= monday && fact.deadline <= sunday).length
  if (count < 1) return null
  const start = Math.max(0, count - 1)
  return {
    kind: 'DUE_THIS_WEEK_COUNT',
    prompt: '이번 주(월요일부터 일요일까지)에 마감인 할 일은 몇 개일까요?',
    choices: [0, 1, 2].map((i) => `${start + i}개`),
    answerIndex: count - start,
    explanation: `이번 주에 마감인 할 일은 ${count}개예요.`,
  }
}

type Span = { start: number; end: number }

/**
 * 오늘 시간창에서 지금부터의 빈 구간(D1 `RemainingTime.freeIntervals`): 생활 시간과 미완료 일정이 찬 곳을 뺀다.
 * `ignore`의 일정은 차지하지 않은 것으로 본다(마무리가 옮기거나 지울 일정 자신).
 */
const freeSpansOf = (actor: number, today: string, zoneId: string, now: number, ignore: ReadonlySet<number> = new Set()): Span[] => {
  const { windowStart, windowEnd, occupied } = planningWindow(today, zoneId, actor, now, ignore)
  const from = Math.max(now, windowStart)
  if (from >= windowEnd) return []
  const clipped = occupied
    .map(({ start, end }) => ({ start: Math.max(start, from), end: Math.min(end, windowEnd) }))
    .filter((span) => span.start < span.end)
    .sort((a, b) => a.start - b.start)
  const free: Span[] = []
  let covered = from
  for (const span of clipped) {
    if (span.start > covered) free.push({ start: covered, end: span.start })
    covered = Math.max(covered, span.end)
  }
  if (covered < windowEnd) free.push({ start: covered, end: windowEnd })
  return free
}

/** 오늘 남은 분: 빈 구간 길이의 합을 5분 단위로 내린다(D1 `RemainingTime`). */
const remainingMinutesOf = (free: Span[]) => {
  if (remainingOverride !== null) return remainingOverride
  const minutes = Math.floor(free.reduce((sum, span) => sum + (span.end - span.start), 0) / 60000)
  return minutes - (minutes % MINUTE_STEP)
}

const usedKey = (actor: number, date: string) => `${actor}|${date}`

/** 할 일 없는 일정 후보: 시작 순, 8개까지. */
const scheduleCandidatesOf = (actor: number, today: string, zoneId: string) =>
  pickableSchedules(actor, today, zoneId)
    .filter((schedule) => schedule.taskId === undefined)
    .sort((a, b) => scheduleStartOf(a) - scheduleStartOf(b) || a.id - b.id)
    .slice(0, MAX_CANDIDATES)

/** 미리 고르기(D1 `Candidates.preselect`): 일정 후보를 먼저 채우고, 남은 자리에 오늘 일정이 붙은 할 일은 모두, 나머지는 순위대로 셋까지. */
const preselectionOf = (ranked: Fact[], scheduleCount: number) => {
  const schedules = Math.min(scheduleCount, MAX_ITEMS)
  const room = MAX_ITEMS - schedules
  const taskIds = new Set<number>()
  let others = 0
  for (const fact of ranked) {
    if (taskIds.size >= room) break
    if (fact.kind === 'TODAY_SCHEDULE') taskIds.add(fact.task.id)
    else if (others < PRESELECTED) {
      others += 1
      taskIds.add(fact.task.id)
    }
  }
  return { schedules, taskIds }
}

// ---- 계산 맥락(A1 `DayOpeningPlanReader.read`) ----

const scheduleStateOf = (schedule: ScheduleResponse | undefined): SavedItemInput['scheduleState'] => {
  if (schedule === undefined) return 'GONE'
  const { state } = schedule
  return state === 'COMPLETED' || state === 'IN_PROGRESS' || state === 'SUSPENDED' ? state : 'NOT_STARTED'
}

/**
 * 기록 행 한 줄(`DayOpeningPlanReader.savedItem`). 일정이 있으면 그 지금 시작을, 만들거나 옮긴 일정이면 분도 그 지금 길이를 쓴다.
 * 다만 만들거나 옮긴 일정이 시작 전이면(다시 정하는 칸) 행에 저장한 시작·분을 쓰고, 없을 때만 일정의 값을 쓴다.
 */
const savedItemOf = (actor: number, row: MockItem): SavedItemInput => {
  const schedule = row.scheduleId === null ? undefined : mineScheduleById(actor, row.scheduleId)
  const state = row.scheduleId === null ? null : scheduleStateOf(schedule)
  const follows = schedule !== undefined && madeByOpening(row.scheduleOrigin)
  const keepsRow = follows && state === 'NOT_STARTED'
  const start = !schedule ? row.plannedStart : keepsRow && row.plannedStart !== null ? row.plannedStart : scheduleStartOf(schedule)
  const minutes = !follows
    ? row.plannedMinutes
    : keepsRow && row.plannedMinutes !== null
      ? row.plannedMinutes
      : roundedMinutesOf(schedule as ScheduleResponse)
  return {
    itemId: row.id,
    taskId: row.taskId,
    scheduleId: row.scheduleId,
    position: row.position,
    title: row.taskTitle,
    impact: row.impact,
    impactSource: row.impactSource as AnswerSource | null,
    doneCondition: row.doneCondition,
    doneConditionSource: row.doneConditionSource as AnswerSource | null,
    plannedMinutes: minutes,
    plannedStart: start === null ? null : instantText(start),
    origin: row.scheduleOrigin,
    scheduleState: state,
    deferred: row.deferred,
  }
}

/** 다시 정하는 칸(`SavedDraft.SavedItem.reschedulable`): 만들거나 옮긴 일정이 시작 전이거나 사라졌다. */
const reschedulable = (item: SavedItemInput) =>
  madeByOpening(item.origin) && (item.scheduleState === 'NOT_STARTED' || item.scheduleState === 'GONE')

/** 이 기록이 만들거나 옮긴 일정이 아직 있고 시작 전이면 그 칸(`DayOpeningPlanReader.ownSlot`). */
const ownSlotOf = (actor: number, row: MockItem): OwnSlotInput | null => {
  const schedule = row.scheduleId === null ? undefined : mineScheduleById(actor, row.scheduleId)
  if (!schedule || schedule.state !== 'NOT_STARTED' || (row.scheduleOrigin !== 'CREATED' && row.scheduleOrigin !== 'MOVED')) return null
  const start = scheduleStartOf(schedule)
  const end = start + (parseMinutes(schedule.plannedDuration) ?? 30) * 60000
  return { scheduleId: schedule.id, taskId: row.taskId, origin: row.scheduleOrigin, start: instantText(start), end: instantText(end) }
}

/**
 * 할 일 항목의 종류(`DayOpeningPlanReader.draftKindOf`): 후보 종류가 MOVE이면 MOVE, 이 기록이 옮긴 일정을 되돌리는 할 일이면 MOVE
 * (오늘 일정이 붙은 할 일은 그 일정이 바로 옮긴 것일 때), 아니면 NEW.
 */
const draftKindOf = (taskId: number, kind: CandidateKind | null, linked: ScheduleResponse | undefined, saved: SavedItemInput[]) => {
  if (kind === 'MOVE') return 'MOVE'
  const moved = saved.some(
    (item) =>
      item.origin === 'MOVED' &&
      item.taskId === taskId &&
      (kind === 'TODAY_SCHEDULE' ? linked !== undefined && item.scheduleId === linked.id : reschedulable(item)),
  )
  return moved ? 'MOVE' : 'NEW'
}

/** 고를 수 있는 할 일 하나의 할 일 항목. 기본 분은 NEW·후보 아님이면 최근 기록 분이나 예상 시간, 아니면 붙은 일정 길이(§규칙 2). */
const taskEntryOf = (actor: number, task: Task, today: string, zoneId: string, saved: SavedItemInput[]): PickEntryView => {
  const schedule = linkedScheduleOf(actor, task.id)
  const kind = kindOf(schedule, today, zoneId)
  return {
    key: `t:${task.id}`,
    kind: draftKindOf(task.id, kind, schedule, saved),
    taskId: task.id,
    scheduleId: null,
    taskVersion: placementOf('task', task.id).version,
    title: task.title,
    importance: task.importance,
    deadlineDate: task.dueDate?.date ?? null,
    defaultMinutes: kind === null || kind === 'NEW' || !schedule ? defaultMinutesOf(actor, task) : roundedMinutesOf(schedule),
    calibrationFactor: mockCalibrationFactor(task.difficulty),
    scheduleStart: null,
    preselected: false,
  }
}

/** 고를 수 있는 일정 하나의 일정 항목(`DayOpeningPlanReader.scheduleEntry`). 보이는 할 일이 붙었으면 그 제목·version·배수다. */
const scheduleEntryOf = (actor: number, schedule: ScheduleResponse): PickEntryView => {
  const task = schedule.taskId === undefined ? undefined : mockTasks.find((candidate) => candidate.id === schedule.taskId)
  const visible = task && canSee(actor, placementOf('task', task.id)) ? task : undefined
  return {
    key: `s:${schedule.id}`,
    kind: 'SCHEDULE',
    taskId: schedule.taskId ?? null,
    scheduleId: schedule.id,
    taskVersion: visible ? placementOf('task', visible.id).version : null,
    title: visible?.title ?? schedule.title,
    importance: visible?.importance ?? null,
    deadlineDate: visible?.dueDate?.date ?? null,
    defaultMinutes: roundedMinutesOf(schedule),
    calibrationFactor: visible ? mockCalibrationFactor(visible.difficulty) : null,
    scheduleStart: instantText(scheduleStartOf(schedule)),
    preselected: false,
  }
}

/**
 * 기록 행(뺀 항목 포함)이 가리키는 할 일·일정 두 참조의 저장값 항목(`SavedDraft.fallbackEntries`, `otherRefs`). 저장은 그 기록에 있던
 * 할 일·일정을 늘 받으므로 `validate`가 받는 참조는 모두 항목이 있어야 한다.
 */
const fallbackEntriesOf = (rows: SavedItemInput[]): PickEntryView[] =>
  rows.flatMap((row) => {
    const base = { taskVersion: null, title: row.title, importance: null, deadlineDate: null, calibrationFactor: null, preselected: false }
    const minutes = row.plannedMinutes ?? FALLBACK_MINUTES
    const entries: PickEntryView[] = []
    if (row.taskId !== null) {
      const kind = row.origin === 'MOVED' ? 'MOVE' : 'NEW'
      entries.push({ ...base, key: `t:${row.taskId}`, kind, taskId: row.taskId, scheduleId: null, defaultMinutes: minutes, scheduleStart: null })
    }
    if (row.scheduleId !== null) {
      const ref = { taskId: row.taskId, scheduleId: row.scheduleId }
      entries.push({ ...base, ...ref, key: `s:${row.scheduleId}`, kind: 'SCHEDULE', defaultMinutes: minutes, scheduleStart: row.plannedStart })
    }
    return entries
  })

/**
 * 오늘의 계산 맥락. `window`는 오늘 시간창, `ownSlots`는 이 기록이 만들거나 옮긴 시작 전 일정(뺀 만든 일정 포함), `blocked`는 그 밖의
 * 바쁜 일정과 생활 시간, `catalog`는 고를 수 있는 일정·할 일 전부와 기록 행의 저장값 항목, `saved`는 오늘 기록(뺀 항목 제외)이다.
 * `setRemainingMinutes(n)`이 켜져 있으면 시간창은 `[지금, 지금 + n분)`이고 막힌 구간은 없다(판단 24).
 */
const contextFor = (actor: number, zoneId: string, now: number): PlanContextInput => {
  const today = todayIn(zoneId, now)
  const opening = openingOn(actor, today)
  const rows = opening ? [...opening.items].sort((a, b) => a.position - b.position) : []
  const kept = rows.filter((row) => !row.dropped)
  const saved = kept.map((row) => savedItemOf(actor, row))
  const ownSlots = [...kept, ...rows.filter((row) => row.dropped && row.scheduleOrigin === 'CREATED')]
    .map((row) => ownSlotOf(actor, row))
    .filter((slot): slot is OwnSlotInput => slot !== null)
  const { windowStart, windowEnd, occupied } = planningWindow(today, zoneId, actor, now, new Set(ownSlots.map((slot) => slot.scheduleId)))
  const span = ({ start, end }: Span) => ({ start: instantText(start), end: instantText(end) })
  const overridden = remainingOverride !== null
  const catalog = new Map<string, PickEntryView>()
  const add = (entry: PickEntryView) => {
    if (!catalog.has(entry.key)) catalog.set(entry.key, entry)
  }
  pickableSchedules(actor, today, zoneId).forEach((schedule) => add(scheduleEntryOf(actor, schedule)))
  mockTasks.filter((task) => pickable(actor, task)).forEach((task) => add(taskEntryOf(actor, task, today, zoneId, saved)))
  fallbackEntriesOf([...saved, ...rows.filter((row) => row.dropped).map((row) => savedItemOf(actor, row))]).forEach(add)
  return {
    now: instantText(now),
    zoneId,
    date: today,
    window: overridden ? span({ start: now, end: now + (remainingOverride as number) * 60000 }) : span({ start: windowStart, end: windowEnd }),
    blocked: overridden ? [] : occupied.map(span),
    ownSlots,
    catalog: [...catalog.values()],
    saved: opening
      ? { version: opening.version, firstTaskId: opening.firstTaskId, firstScheduleId: opening.firstScheduleId, items: saved }
      : null,
  }
}

const entryIn = (context: PlanContextInput, key: string): PickEntryView => {
  const entry = context.catalog.find((candidate) => candidate.key === key)
  if (!entry) throw new Error(`참조의 항목이 없어요: ${key}`)
  return entry
}

/**
 * 후보 하나의 고르기 참조(`PickCatalog.refOf`): 오늘 일정이 붙은 후보는 그 일정이지만, 다시 연 날 저장된 되돌리는 항목의 바로 그
 * 일정이면 다시 정하는 칸이라 할 일이다. 나머지는 할 일이다.
 */
const pickKeyOf = (fact: Fact, context: PlanContextInput) => {
  if (fact.kind !== 'TODAY_SCHEDULE' || !fact.schedule) return `t:${fact.task.id}`
  const scheduleId = fact.schedule.id
  const back = (context.saved?.items ?? []).some((item) => item.taskId === fact.task.id && item.scheduleId === scheduleId && reschedulable(item))
  return back ? `t:${fact.task.id}` : `s:${scheduleId}`
}

/** Instant 글의 ms. 없으면 맨 뒤로 가게 Infinity. */
const timeOf = (instant: string | null) => (instant === null ? Infinity : Date.parse(instant))

/**
 * 고르기 목록(`PickCatalog.base` → `withDraft`): 일정(할 일이 붙은 오늘 일정 후보와 할 일 없는 일정 후보)을 시작 순으로 먼저, 그다음
 * 할 일 후보 차례, 그 뒤에 되살린 초안의 목록 밖 항목을 초안 차례로.
 */
const pickCatalogOf = (actor: number, zoneId: string, context: PlanContextInput, draftKeys: string[]): PickEntryView[] => {
  const ranked = rankedFacts(actor, context.date, zoneId).slice(0, MAX_CANDIDATES)
  const scheduleCandidates = scheduleCandidatesOf(actor, context.date, zoneId)
  const preselection = preselectionOf(ranked, scheduleCandidates.length)
  const schedules: PickEntryView[] = []
  const tasks: PickEntryView[] = []
  for (const fact of ranked) {
    const entry = { ...entryIn(context, pickKeyOf(fact, context)), preselected: preselection.taskIds.has(fact.task.id) }
    ;(entry.kind === 'SCHEDULE' ? schedules : tasks).push(entry)
  }
  scheduleCandidates.forEach((schedule, index) =>
    schedules.push({ ...entryIn(context, `s:${schedule.id}`), preselected: index < preselection.schedules }),
  )
  // 정렬은 안정적이라 시작이 같으면 들어온 차례다. 시작이 없으면 뒤.
  schedules.sort((a, b) => timeOf(a.scheduleStart) - timeOf(b.scheduleStart))
  const base = [...schedules, ...tasks]
  const known = new Set(base.map((entry) => entry.key))
  return [...base, ...draftKeys.filter((key) => !known.has(key)).map((key) => entryIn(context, key))]
}

const hhmm = (instant: string | null, zoneId: string) => (instant === null ? null : dayjs(Date.parse(instant)).tz(zoneId).format('HH:mm'))

/** 오늘 화면 카드(`TodayCard.of`): 기록 없음 START, 마치지 않음 RESUME, 마침 DONE(미루지 않은 항목을 회원 시각 순, 시각 없는 것은 뒤). */
const cardOf = (view: ReturnType<typeof openingView> | null, zoneId: string) => {
  if (!view) return { state: 'START', rows: [] }
  if (!view.finishedAt) return { state: 'RESUME', rows: [] }
  const rows = view.items
    .filter((item) => !item.deferred)
    .sort((a, b) => timeOf(a.plannedStart) - timeOf(b.plannedStart) || a.position - b.position)
    .map((item) => ({
      itemId: item.id,
      taskId: item.taskId,
      scheduleId: item.scheduleId,
      time: hhmm(item.plannedStart, zoneId),
      title: item.taskTitle,
      doneCondition: item.doneCondition,
      plannedMinutes: item.plannedMinutes,
      available: item.taskId === null ? item.scheduleState !== 'GONE' : item.taskState === 'ACTIVE',
      outcome: item.outcome,
      taskState: item.taskState,
    }))
  return { state: 'DONE', rows }
}

const readToday = (actor: number, zoneId: string) => {
  const now = dayOpeningNow()
  const today = todayIn(zoneId, now)
  const facts = rankedFacts(actor, today, zoneId)
  const ranked = facts.slice(0, MAX_CANDIDATES)
  const opening = openingOn(actor, today)
  const yesterday = openingOn(actor, shiftDate(today, -1))
  const scheduleCandidates = scheduleCandidatesOf(actor, today, zoneId)
  const preselection = preselectionOf(ranked, scheduleCandidates.length)
  const free = freeSpansOf(actor, today, zoneId, now)
  const view = opening ? openingView(actor, opening) : null
  const context = contextFor(actor, zoneId, now)
  const plan = savedPlanFor(context)
  const pickCatalog = pickCatalogOf(actor, zoneId, context, plan.items.map((item) => item.key))
  const refOf = ({ key, taskId, scheduleId }: { key: string; taskId: number | null; scheduleId: number | null }) =>
    key.startsWith('s:') ? { key, taskId: null, scheduleId } : { key, taskId, scheduleId: null }
  const consented = consents.has(actor)
  return json({
    date: today,
    zoneId,
    opening: view,
    candidates: ranked.map(({ task, deadline, kind, schedule }) => ({
      taskId: task.id,
      title: task.title,
      deadlineDate: deadline,
      importance: task.importance,
      defaultMinutes: kind === 'NEW' || !schedule ? defaultMinutesOf(actor, task) : roundedMinutesOf(schedule),
      preselected: preselection.taskIds.has(task.id),
      calibrationFactor: mockCalibrationFactor(task.difficulty),
      kind,
      scheduleId: kind === 'NEW' || !schedule ? null : schedule.id,
      scheduleStart: kind === 'NEW' || !schedule ? null : instantText(scheduleStartOf(schedule)),
      taskVersion: placementOf('task', task.id).version,
    })),
    scheduleCandidates: scheduleCandidates.map((schedule, index) => ({
      scheduleId: schedule.id,
      title: schedule.title,
      start: instantText(scheduleStartOf(schedule)),
      plannedMinutes: roundedMinutesOf(schedule),
      state: schedule.state === 'COMPLETED' ? 'NOT_STARTED' : schedule.state,
      preselected: index < preselection.schedules,
    })),
    freeIntervals: free.map((span) => ({ start: instantText(span.start), end: instantText(span.end) })),
    remainingMinutes: remainingMinutesOf(free),
    streak: streakOf(actor, today),
    warmup: warmupFor(facts, today),
    yesterdayPending: yesterday
      ? [...yesterday.items]
          .sort((a, b) => a.position - b.position)
          .filter((item) => item.outcome === 'NONE' && !item.deferred && !item.dropped)
          .map((item) => itemView(actor, item))
      : [],
    suggestions: {
      available,
      consent: { currentVersion: DISCLOSURE_VERSION, consented, provider: PROVIDER, ask: available && !consented },
      dailyLimit: AI_DAILY_LIMIT,
      usedToday: aiUsed.get(usedKey(actor, today)) ?? 0,
    },
    plan,
    pickCatalog,
    pickInitial:
      plan.items.length > 0
        ? plan.items.filter((item) => !item.deferred).map(refOf)
        : pickCatalog.filter((entry) => entry.preselected).map(refOf),
    autoOpen: { eligible: !opening && (ranked.length > 0 || scheduleCandidates.length > 0) },
    card: cardOf(view, zoneId),
    outcomeTargets: (view?.items ?? [])
      .filter((item) => !item.deferred && item.outcome === 'NONE')
      .map((item) => ({ itemId: item.id, taskId: item.taskId, scheduleId: item.scheduleId, title: item.taskTitle, doneCondition: item.doneCondition })),
  })
}

type Submitted = {
  taskId: number | null
  scheduleId: number | null
  impact: string | null
  impactSource: string | null
  doneCondition: string | null
  doneConditionSource: string | null
  plannedMinutes: number | null
  /** 회원 시간대의 `YYYY-MM-DDTHH:mm:ss`. */
  plannedStart: string | null
  deferred: boolean
}

/** 저장에 넣을 수 있는 일(D1 `DayOpeningPolicy.Allowed`). */
type Allowed = {
  /** 시각과 함께 받는 할 일: 고를 수 있고 NEW·MOVE인 것과 이미 그 기록에 있던 것. */
  taskIds: Set<number>
  /** 시각 없이만 받는 할 일: 고를 수 있지만 NEW·MOVE가 아닌 것. */
  taskIdsWithoutStart: Set<number>
  scheduleIds: Set<number>
  taskOfSchedule: Map<number, number>
  /** 기록의 할 일 항목이 가진 만든·옮긴 일정의 지금 시작(할 일 id → 회원 시간대의 시각). */
  liveStarts: Map<number, string>
}

const allowedFor = (actor: number, today: string, zoneId: string, saved: MockItem[]): Allowed => {
  const allowed: Allowed = {
    taskIds: new Set(),
    taskIdsWithoutStart: new Set(),
    scheduleIds: new Set(pickableSchedules(actor, today, zoneId).map((schedule) => schedule.id)),
    taskOfSchedule: new Map(),
    liveStarts: new Map(),
  }
  for (const task of mockTasks.filter((candidate) => pickable(actor, candidate))) {
    const kind = kindOf(linkedScheduleOf(actor, task.id), today, zoneId)
    ;(kind === 'NEW' || kind === 'MOVE' ? allowed.taskIds : allowed.taskIdsWithoutStart).add(task.id)
  }
  for (const schedule of pickableSchedules(actor, today, zoneId)) {
    if (schedule.taskId !== undefined) allowed.taskOfSchedule.set(schedule.id, schedule.taskId)
  }
  for (const row of saved) {
    if (row.taskId !== null) allowed.taskIds.add(row.taskId)
    if (row.scheduleId === null) continue
    allowed.scheduleIds.add(row.scheduleId)
    if (row.taskId === null) continue
    if (!allowed.taskOfSchedule.has(row.scheduleId)) allowed.taskOfSchedule.set(row.scheduleId, row.taskId)
    const live = row.scheduleOrigin === 'CREATED' || row.scheduleOrigin === 'MOVED' ? mineScheduleById(actor, row.scheduleId) : undefined
    if (live) allowed.liveStarts.set(row.taskId, localText(scheduleStartOf(live), DAY_OPENING_ZONE_ID))
  }
  return allowed
}

type FirstRef = { taskId: number | null; scheduleId: number | null }

const NO_ITEMS: FieldError = { field: 'items', rejectedValue: 'NO_ITEMS', reason: MESSAGES.NO_ITEMS }

/**
 * D1 `DayOpeningPolicy.normalizeAndValidate`: 개수는 하나만, 나머지는 항목 차례로 모두 모은다. 한 항목 안에서는 가리키는 일, 시작 시각,
 * 글(임팩트, 완료 조건), 분 순서다. 가리키는 일이 틀린 항목(`ITEM_REF_INVALID`)은 중복·허용 검사를 하지 않는다.
 * `minItems`는 저장 1, 계산 0이고, 고르기가 있어 고르기를 적용한 뒤에 셀 때는 null(여기서 세지 않는다).
 * 첫 순서는 할 일·일정을 함께 준 것만 막는다. 고른 항목이 아니면 계산이 비운다(A1, `FIRST_TASK_NOT_PICKED`는 더 나지 않는다).
 */
const validate = (items: Submitted[], first: FirstRef, allowed: Allowed, today: string, zoneId: string, minItems: number | null) => {
  if (minItems !== null && items.length < minItems) return { errors: [NO_ITEMS], items }
  if (minItems !== null && items.length > MAX_ITEMS)
    return { errors: [{ field: 'items', rejectedValue: 'TOO_MANY_ITEMS', reason: MESSAGES.TOO_MANY_ITEMS }], items }
  const errors: FieldError[] = []
  const add = (field: string, rule: keyof typeof MESSAGES) => errors.push({ field, rejectedValue: rule, reason: MESSAGES[rule] })
  const taskItems = new Set<number>()
  const scheduleItems = new Set<number>()
  const tasksOfSchedules = new Set<number>()
  const normalized = items.map((item, index) => {
    const at = `items[${index}]`
    const refField = `${at}.${item.scheduleId !== null ? 'scheduleId' : 'taskId'}`
    if ((item.taskId === null) === (item.scheduleId === null)) {
      add(refField, 'ITEM_REF_INVALID')
    } else if (item.taskId !== null) {
      const id = item.taskId
      if (taskItems.has(id)) add(`${at}.taskId`, 'DUPLICATE_TASK')
      else if (tasksOfSchedules.has(id)) add(`${at}.taskId`, 'DUPLICATE_SCHEDULE')
      taskItems.add(id)
      const timed = item.plannedStart !== null
      if (!(allowed.taskIds.has(id) || (!timed && allowed.taskIdsWithoutStart.has(id)))) add(`${at}.taskId`, 'TASK_NOT_PICKABLE')
      if (item.plannedStart !== null) {
        const start = dayjs.tz(item.plannedStart, zoneId)
        if (start.format('YYYY-MM-DD') !== today) add(`${at}.plannedStart`, 'START_NOT_TODAY')
        else if (allowed.liveStarts.get(id) === item.plannedStart) {
          // 보인 그대로 다시 저장한 만든·옮긴 일정의 시작은 5분 단위를 보지 않는다.
        } else if (start.minute() % MINUTE_STEP !== 0 || start.second() !== 0 || start.millisecond() !== 0)
          add(`${at}.plannedStart`, 'START_NOT_STEP')
      }
    } else {
      const id = item.scheduleId as number
      const taskOf = allowed.taskOfSchedule.get(id)
      const seenSchedule = scheduleItems.has(id)
      scheduleItems.add(id)
      if (seenSchedule || (taskOf !== undefined && (taskItems.has(taskOf) || tasksOfSchedules.has(taskOf)))) {
        add(`${at}.scheduleId`, 'DUPLICATE_SCHEDULE')
      }
      if (taskOf !== undefined) tasksOfSchedules.add(taskOf)
      if (!allowed.scheduleIds.has(id)) add(`${at}.scheduleId`, 'SCHEDULE_NOT_PICKABLE')
      if (item.plannedStart !== null) add(`${at}.plannedStart`, 'START_NOT_ALLOWED')
    }
    const text = (field: 'impact' | 'doneCondition') => {
      const raw = item[field]
      const source = item[field === 'impact' ? 'impactSource' : 'doneConditionSource']
      if (raw === null) {
        if (source !== null) add(`${at}.${field}Source`, 'SOURCE_WITHOUT_TEXT')
        return null
      }
      const clean = normalizeText(raw)
      if (clean.length === 0) add(`${at}.${field}`, 'TEXT_EMPTY')
      else if (textLength(clean) > MAX_TEXT_LENGTH) add(`${at}.${field}`, 'TEXT_TOO_LONG')
      return clean
    }
    const impact = text('impact')
    const doneCondition = text('doneCondition')
    if (item.plannedMinutes !== null) {
      if (item.plannedMinutes < MIN_MINUTES || item.plannedMinutes > MAX_MINUTES) add(`${at}.plannedMinutes`, 'MINUTES_OUT_OF_RANGE')
      else if (item.plannedMinutes % MINUTE_STEP !== 0) add(`${at}.plannedMinutes`, 'MINUTES_NOT_STEP')
    }
    if (item.taskId !== null && item.plannedStart !== null && item.plannedMinutes === null)
      add(`${at}.plannedMinutes`, 'MINUTES_REQUIRED_WITH_START')
    return { ...item, impact, doneCondition }
  })
  // 첫 순서는 할 일과 일정을 함께 줄 수 없다.
  if (first.taskId !== null && first.scheduleId !== null) add('firstScheduleId', 'FIRST_REF_INVALID')
  return { errors, items: normalized }
}

/**
 * 고르기의 규칙(`picking[j]`): 새로 고른 것은 시각 없는 항목이라 할 일은 고를 수 있는 할 일, 일정은 고를 수 있는 일정이어야 한다.
 * 서버는 고르기를 적용한 목록을 검사하고 고르기에서 온 위반을 `picking[j]`로 옮긴다. 규칙 사본(`planFor`)은 고를 수 없는 참조를
 * 조용히 건너뛰므로 여기서 먼저 막는다.
 */
const pickingErrors = (picking: Ref[], allowed: Allowed): FieldError[] =>
  picking.flatMap((ref, index): FieldError[] => {
    const field = `picking[${index}]`
    if (ref.taskId !== null)
      return allowed.taskIds.has(ref.taskId) || allowed.taskIdsWithoutStart.has(ref.taskId)
        ? []
        : [{ field, rejectedValue: 'TASK_NOT_PICKABLE', reason: MESSAGES.TASK_NOT_PICKABLE }]
    return allowed.scheduleIds.has(ref.scheduleId as number)
      ? []
      : [{ field, rejectedValue: 'SCHEDULE_NOT_PICKABLE', reason: MESSAGES.SCHEDULE_NOT_PICKABLE }]
  })

type SaveBody = {
  date: string
  expectedVersion: number
  items: Submitted[]
  firstTaskId: number | null
  firstScheduleId: number | null
  picking: Ref[] | null
  focus: FocusRequest | null
  shrink: Ref | null
}

const DAY_OPENING_STEPS = ['WHY', 'DONE', 'TIME', 'WHEN', 'BUDGET', 'FIRST']

const LOCAL_DATE_TIME = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2})?$/
const isLocalDateTime = (value: unknown): value is string =>
  typeof value === 'string' && LOCAL_DATE_TIME.test(value) && dayjs(value).isValid()
const withSeconds = (value: string) => (value.length === 16 ? `${value}:00` : value)

/**
 * R2·계산 본문을 서버처럼 읽는다. 값의 종류가 틀리면(Jackson) 처음 틀린 곳 하나를, 빠진 값이면(`DayOpeningSaveRequest.toCommand`)
 * `date`·`expectedVersion`·`items`·`items[i]`·`picking[j]`·`focus`·`focus.step`·`shrink`를 모두 모아 답한다. 할 일·일정이 둘 다
 * 없거나 둘 다 있는 항목은 그대로 규칙 검사(`ITEM_REF_INVALID`)로 넘기고, 그런 고르기·focus·줄이기 참조는 여기서 그 칸에 알린다.
 */
const readSaveBody = (body: Record<string, unknown>): SaveBody | ShapeField[] => {
  const { date, expectedVersion, items, firstTaskId, firstScheduleId, picking, focus, shrink } = body
  const optional = (value: unknown, ok: (value: unknown) => boolean) => value === undefined || value === null || ok(value)
  const text = (value: unknown) => optional(value, (v) => typeof v === 'string')
  const source = (value: unknown) => optional(value, (v) => typeof v === 'string' && ANSWER_SOURCES.includes(v))
  // 값의 종류(Jackson이 읽는 차례): 처음 하나만.
  if (!optional(date, isDate)) return [{ field: 'date' }]
  if (!optional(expectedVersion, isWhole)) return [{ field: 'expectedVersion' }]
  if (!optional(items, Array.isArray)) return [{ field: 'items' }]
  if (Array.isArray(items)) {
    for (const [index, raw] of items.entries()) {
      const at = `items[${index}]`
      if (raw === null) continue
      if (typeof raw !== 'object' || Array.isArray(raw)) return [{ field: at }]
      const entry = raw as Record<string, unknown>
      if (!optional(entry.taskId, isWhole)) return [{ field: `${at}.taskId` }]
      if (!optional(entry.scheduleId, isWhole)) return [{ field: `${at}.scheduleId` }]
      if (!text(entry.impact)) return [{ field: `${at}.impact` }]
      if (!source(entry.impactSource)) return [{ field: `${at}.impactSource` }]
      if (!text(entry.doneCondition)) return [{ field: `${at}.doneCondition` }]
      if (!source(entry.doneConditionSource)) return [{ field: `${at}.doneConditionSource` }]
      if (!optional(entry.plannedMinutes, isWhole)) return [{ field: `${at}.plannedMinutes` }]
      if (!optional(entry.plannedStart, isLocalDateTime)) return [{ field: `${at}.plannedStart` }]
      if (!optional(entry.deferred, (v) => typeof v === 'boolean')) return [{ field: `${at}.deferred` }]
    }
  }
  if (!optional(firstTaskId, isWhole)) return [{ field: 'firstTaskId' }]
  if (!optional(firstScheduleId, isWhole)) return [{ field: 'firstScheduleId' }]
  const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
  const refType = (value: unknown, at: string) =>
    !optional(value, isObject)
      ? at
      : !optional((value as Record<string, unknown> | null)?.taskId, isWhole)
        ? `${at}.taskId`
        : !optional((value as Record<string, unknown> | null)?.scheduleId, isWhole)
          ? `${at}.scheduleId`
          : null
  if (!optional(picking, Array.isArray)) return [{ field: 'picking' }]
  for (const [index, raw] of ((picking ?? []) as unknown[]).entries()) {
    const wrong = refType(raw, `picking[${index}]`)
    if (wrong) return [{ field: wrong }]
  }
  const wrongFocus = refType(focus, 'focus')
  if (wrongFocus) return [{ field: wrongFocus }]
  const step = (focus as Record<string, unknown> | null | undefined)?.step
  if (!optional(step, (v) => typeof v === 'string' && DAY_OPENING_STEPS.includes(v))) return [{ field: 'focus.step' }]
  const wrongShrink = refType(shrink, 'shrink')
  if (wrongShrink) return [{ field: wrongShrink }]
  // 빠진 값: 모두 모은다.
  const missing: ShapeField[] = []
  if (date === undefined || date === null) missing.push({ field: 'date' })
  if (expectedVersion === undefined || expectedVersion === null || (expectedVersion as number) < 0)
    missing.push({ field: 'expectedVersion', rejectedValue: expectedVersion })
  const submitted: Submitted[] = []
  if (!Array.isArray(items)) missing.push({ field: 'items' })
  else
    items.forEach((raw, index) => {
      const entry = raw as Record<string, unknown> | null
      if (entry === null) missing.push({ field: `items[${index}]` })
      else
        submitted.push({
          taskId: (entry.taskId as number | undefined) ?? null,
          scheduleId: (entry.scheduleId as number | undefined) ?? null,
          impact: (entry.impact as string | undefined) ?? null,
          impactSource: (entry.impactSource as string | undefined) ?? null,
          doneCondition: (entry.doneCondition as string | undefined) ?? null,
          doneConditionSource: (entry.doneConditionSource as string | undefined) ?? null,
          plannedMinutes: (entry.plannedMinutes as number | undefined) ?? null,
          plannedStart: entry.plannedStart == null ? null : withSeconds(entry.plannedStart as string),
          deferred: entry.deferred === true,
        })
    })
  /** 하나만 가리키면 그 참조, 아니면 그 칸에 `ITEM_REF_INVALID`를 남기고 null. */
  const single = (raw: Record<string, unknown>, field: string): Ref | null => {
    const ref = { taskId: (raw.taskId as number | undefined) ?? null, scheduleId: (raw.scheduleId as number | undefined) ?? null }
    if ((ref.taskId === null) !== (ref.scheduleId === null)) return ref
    missing.push({ field, rejectedValue: 'ITEM_REF_INVALID', reason: MESSAGES.ITEM_REF_INVALID })
    return null
  }
  const picked = Array.isArray(picking)
    ? picking.flatMap((raw, index) => {
        if (raw === null) {
          missing.push({ field: `picking[${index}]` })
          return []
        }
        const ref = single(raw as Record<string, unknown>, `picking[${index}]`)
        return ref ? [ref] : []
      })
    : null
  let focused: FocusRequest | null = null
  if (isObject(focus)) {
    const ref = single(focus, 'focus')
    if (step !== undefined && step !== null && step !== 'TIME' && step !== 'WHEN') missing.push({ field: 'focus.step', rejectedValue: step })
    if (ref) focused = { ...ref, step: (step as FocusRequest['step'] | undefined) ?? null }
  }
  const shrunk = isObject(shrink) ? single(shrink, 'shrink') : null
  if (missing.length > 0) return missing
  return {
    date: date as string,
    expectedVersion: expectedVersion as number,
    items: submitted,
    firstTaskId: (firstTaskId as number | undefined) ?? null,
    firstScheduleId: (firstScheduleId as number | undefined) ?? null,
    picking: picked,
    focus: focused,
    shrink: shrunk,
  }
}

/** 마무리·다시 정하기 본문(`DayOpeningFinishRequest`). `taskVersions`는 할 일 id → 읽은 version이다. */
const readFinishBody = (body: Record<string, unknown>) => {
  const { date, expectedVersion, taskVersions } = body
  if (date !== undefined && date !== null && !isDate(date)) return [{ field: 'date' }]
  if (expectedVersion !== undefined && expectedVersion !== null && !isWhole(expectedVersion)) return [{ field: 'expectedVersion' }]
  const versions = new Map<number, number>()
  if (taskVersions !== undefined && taskVersions !== null) {
    if (!Array.isArray(taskVersions)) return [{ field: 'taskVersions' }]
    for (const [index, raw] of taskVersions.entries()) {
      const entry = raw as Record<string, unknown> | null
      if (!entry || typeof entry !== 'object' || !isWhole(entry.taskId) || !isWhole(entry.expectedVersion))
        return [{ field: `taskVersions[${index}]` }]
      versions.set(entry.taskId, entry.expectedVersion)
    }
  }
  const missing: { field: string; rejectedValue?: unknown }[] = []
  if (date === undefined || date === null) missing.push({ field: 'date' })
  if (expectedVersion === undefined || expectedVersion === null || (expectedVersion as number) < 0)
    missing.push({ field: 'expectedVersion', rejectedValue: expectedVersion })
  return missing.length > 0 ? missing : { date: date as string, expectedVersion: expectedVersion as number, taskVersions: versions }
}

const madeByOpening = (origin: MockScheduleOrigin | null) => origin === 'CREATED' || origin === 'MOVED'

/**
 * D1 `DayOpeningService.replaceItems`: 요청 항목마다 기록(뺀 항목 포함)을 일정 id로, 없으면 할 일 id로 맞춘다. 맞은 항목은 id·결과·
 * 고를 때의 제목을 그대로 두고 고칠 수 있는 칸만 바꾼다. 맞지 않은 행은 지우되 마무리가 만든 일정(`CREATED`)을 가진 행은 뺀 항목으로 둔다.
 * 맞은 행이 만들거나 옮긴 일정을 가지면 그 일정과 출처를 지킨다(할 일 항목으로 오면 시각만 바꾸고 다음 마무리가 따라 옮긴다).
 */
const replaceItems = (actor: number, today: string, zoneId: string, drafts: Submitted[], saved: MockItem[]) => {
  const bySchedule = new Map<number, MockItem>()
  const byTask = new Map<number, MockItem>()
  for (const row of saved) {
    if (row.scheduleId !== null) bySchedule.set(row.scheduleId, row)
    if (row.taskId !== null) byTask.set(row.taskId, row)
  }
  const pickableNow = new Map(pickableSchedules(actor, today, zoneId).map((schedule) => [schedule.id, schedule]))
  const used = new Set<number>()
  const matched = drafts.map((draft) => {
    let row: MockItem | undefined
    if (draft.scheduleId !== null) {
      row = bySchedule.get(draft.scheduleId)
      const taskOf = pickableNow.get(draft.scheduleId)?.taskId
      if (!row && taskOf !== undefined) row = byTask.get(taskOf)
    } else if (draft.taskId !== null) {
      row = byTask.get(draft.taskId)
    }
    if (!row || used.has(row.id)) return undefined
    used.add(row.id)
    return row
  })
  const leftover = saved
    .filter((row) => !used.has(row.id) && row.scheduleOrigin === 'CREATED')
    .map((row): MockItem => ({ ...row, dropped: true }))
  const next = drafts.map((draft, position): MockItem => {
    const row = matched[position]
    const start = draft.plannedStart === null ? null : dayjs.tz(draft.plannedStart, zoneId).valueOf()
    const answers = {
      impact: draft.impact,
      impactSource: draft.impactSource,
      doneCondition: draft.doneCondition,
      doneConditionSource: draft.doneConditionSource,
      plannedMinutes: draft.plannedMinutes,
      deferred: draft.deferred,
      position,
      dropped: false,
    }
    if (row) {
      const own = madeByOpening(row.scheduleOrigin)
      if (draft.scheduleId === null)
        return {
          ...row,
          ...answers,
          scheduleId: own ? row.scheduleId : null,
          plannedStart: start,
          scheduleOrigin: own ? row.scheduleOrigin : null,
        }
      if (own && draft.scheduleId === row.scheduleId) return { ...row, ...answers }
      return { ...row, ...answers, scheduleId: draft.scheduleId, plannedStart: null, scheduleOrigin: 'EXISTING' }
    }
    if (draft.scheduleId !== null) {
      const schedule = pickableNow.get(draft.scheduleId) as ScheduleResponse
      return {
        id: nextItemId(),
        taskId: taskIdOfSchedule(schedule),
        scheduleId: schedule.id,
        plannedStart: null,
        scheduleOrigin: 'EXISTING',
        taskTitle: schedule.title,
        ...answers,
        plannedMinutes: draft.plannedMinutes,
        outcome: 'NONE',
        outcomeVia: null,
        weeklyActualMinutes: null,
      }
    }
    return {
      id: nextItemId(),
      taskId: draft.taskId,
      scheduleId: null,
      plannedStart: start,
      scheduleOrigin: null,
      taskTitle: mockTasks.find((task) => task.id === draft.taskId)?.title ?? '',
      ...answers,
      outcome: 'NONE',
      outcomeVia: null,
      weeklyActualMinutes: null,
    }
  })
  return [...next, ...leftover]
}

/** 검사한 항목을 계산 요청의 항목으로(`PlanItemRequest`). */
const toPlanItem = (item: Submitted): PlanItemRequest => ({
  ...item,
  impactSource: item.impactSource as AnswerSource | null,
  doneConditionSource: item.doneConditionSource as AnswerSource | null,
})

/**
 * `PUT /today`(save)와 `POST /today/evaluate`(evaluate)의 한 길(A1 `DayOpeningService.plan`). 차례: 모양 → 요청 날짜 → (저장이고
 * 처음이면) 탈퇴 → 마친 날 → version → 항목·고르기 규칙(`validate`, `pickingErrors`) → 계산(`planFor`: 고르기 적용, 모두 미룸).
 * 저장은 계산이 정규화한 `plan.items`(에코 모양)와 `plan.first`를 저장하고 저장한 항목 id를 채운 계획을 돌려준다. 계산은 아무것도
 * 쓰지 않고 지금 version을 돌려준다.
 */
const planToday = async (actor: number, zoneId: string, path: string, request: Request, mode: 'save' | 'evaluate') => {
  const write = mode === 'save'
  const raw = await readBody(request)
  if (!raw) return unreadable(path)
  const body = readSaveBody(raw)
  if (Array.isArray(body)) return shapeError(path, body)
  const now = dayOpeningNow()
  const today = todayIn(zoneId, now)
  const existing = openingOn(actor, today)
  const version = existing?.version ?? 0
  if (body.date !== today) return conflict('DAY_CHANGED', version)
  if (write && !existing && withdrawn.has(actor)) return memberWithdrawn()
  // 마친 날이면 읽은 version이 맞아도 먼저 DAY_FINISHED(다시 정하기 뒤에만 저장).
  if (existing?.finishedAt) return conflict('DAY_FINISHED', version)
  if (body.expectedVersion !== version) return conflict('VERSION_CONFLICT', version)
  const saved = existing?.items ?? []
  const allowed = allowedFor(actor, today, zoneId, saved)
  const first = { taskId: body.firstTaskId, scheduleId: body.firstScheduleId }
  const checked = validate(body.items, first, allowed, today, zoneId, body.picking !== null ? null : write ? MIN_ITEMS : 0)
  const errors = [...checked.errors, ...(body.picking ? pickingErrors(body.picking, allowed) : [])]
  if (errors.length > 0) return errorBody(400, 'Bad Request', path, errors)
  const outcome = planFor(contextFor(actor, zoneId, now), {
    date: body.date,
    expectedVersion: body.expectedVersion,
    items: checked.items.map(toPlanItem),
    firstTaskId: body.firstTaskId,
    firstScheduleId: body.firstScheduleId,
    ...(body.picking ? { picking: body.picking } : {}),
    ...(body.focus ? { focus: body.focus } : {}),
    ...(body.shrink ? { shrink: body.shrink } : {}),
  })
  if (outcome.error) return badRequest(path, outcome.error.field, outcome.error.rejectedValue, MESSAGES.ALL_DEFERRED)
  const { plan } = outcome.response
  // 고르기가 있으면 항목 수는 고르기를 적용한 뒤의 수로 센다(8개는 고르기 한도가 지킨다).
  if (write && plan.items.length < MIN_ITEMS) return errorBody(400, 'Bad Request', path, [NO_ITEMS])
  if (!write) return json(outcome.response)
  if (nextSaveFailure === 'server') {
    nextSaveFailure = null
    return errorBody(500, 'Internal Server Error', path, [], MESSAGES.SERVER)
  }
  // 에코 규칙: SCHEDULE이면 일정만, 아니면 할 일만 참조로 넣고 답·분·시작·미룸은 그대로.
  const drafts: Submitted[] = plan.items.map((item) => ({
    taskId: item.kind === 'SCHEDULE' ? null : item.taskId,
    scheduleId: item.kind === 'SCHEDULE' ? item.scheduleId : null,
    impact: item.impact,
    impactSource: item.impactSource,
    doneCondition: item.doneCondition,
    doneConditionSource: item.doneConditionSource,
    plannedMinutes: item.plannedMinutes,
    plannedStart: item.plannedStart,
    deferred: item.deferred,
  }))
  const nextItems = replaceItems(actor, today, zoneId, drafts, saved)
  const firstTaskId = plan.first?.taskId ?? null
  const firstScheduleId = plan.first?.scheduleId ?? null
  let result: MockOpening
  if (existing) {
    existing.items = nextItems
    existing.firstTaskId = firstTaskId
    existing.firstScheduleId = firstScheduleId
    existing.version += 1
    result = existing
  } else {
    result = {
      id: nextOpeningId(),
      memberId: actor,
      date: today,
      zoneId,
      startedAt: new Date(now).toISOString(),
      finishedAt: null,
      firstTaskId,
      firstScheduleId,
      version: 1,
      items: nextItems,
    }
    mockOpenings.push(result)
  }
  if (nextSaveFailure === 'lost') {
    nextSaveFailure = null
    return errorBody(503, 'Service Unavailable', path, [], MESSAGES.SERVER)
  }
  // `replaceItems`는 초안 차례의 행 뒤에 뺀 행을 붙이므로 앞 행이 그 자리의 초안이다.
  const itemIds = new Map(plan.items.map((item, position) => [item.key, nextItems[position].id]))
  const idOf = (key: string) => itemIds.get(key) ?? null
  return json({
    version: result.version,
    plan: {
      ...plan,
      items: plan.items.map((item) => ({ ...item, itemId: idOf(item.key) })),
      finish: { ...plan.finish, blocking: plan.finish.blocking.map((blocked) => ({ ...blocked, itemId: idOf(blocked.key) })) },
    },
  })
}

// ---- 마무리: 일정 만들기·옮기기(ADR-0039 §4, D1 `DayOpeningService.scheduleItems`) ----

type Rejected = { itemId: number; reason: string }
const scheduleConflict = (code: 'SLOT_TAKEN' | 'TASK_CHANGED' | 'NOT_SCHEDULABLE', latestVersion: number, items: Rejected[]) =>
  json(
    {
      code,
      message:
        code === 'SLOT_TAKEN'
          ? MESSAGES.SCHEDULE_SLOT_TAKEN
          : code === 'TASK_CHANGED'
            ? MESSAGES.SCHEDULE_TASK_CHANGED
            : MESSAGES.SCHEDULE_NOT_SCHEDULABLE,
      latestVersion,
      items: items.map(({ itemId, reason }) => ({ itemId, reason, message: scheduleRejection(reason) })),
    },
    409,
  )

type Step = { item: MockItem; action: 'CREATE' | 'MOVE' | 'KEEP' | 'FOLLOW'; schedule: ScheduleResponse | undefined }

/** 오늘 전(회원 시간대)에 시작한 시작 전·일시정지 일정. */
const movable = (schedule: ScheduleResponse, today: string, zoneId: string) =>
  (schedule.state === 'NOT_STARTED' || schedule.state === 'SUSPENDED') && dayOf(scheduleStartOf(schedule), zoneId) < today

/** 하루 계획 적용과 같은 규칙: 협업 스페이스의 할 일이거나 읽은 version을 보냈으면 대조한다. */
const versionDiffers = (task: Task, expected: number | undefined) => {
  const placement = placementOf('task', task.id)
  const shared = placement.spaceId > 0
  return (shared || expected !== undefined) && expected !== placement.version
}

/** 정한 칸이 비었는지 요청 순서대로 본다. 지난 시작은 지금(5분 올림)으로 당긴다(D1 `SlotCheck`). */
const checkSlots = (wanted: { itemId: number; start: number; minutes: number }[], free: Span[], now: number) => {
  const earliest = Math.ceil(now / 300000) * 300000
  const placed: { itemId: number; start: number; end: number }[] = []
  const taken: number[] = []
  for (const want of wanted) {
    const start = want.start < now ? earliest : want.start
    const end = start + want.minutes * 60000
    const fits = free.some((span) => start >= span.start && end <= span.end)
    if (fits && placed.every((other) => !(other.start < end && start < other.end))) placed.push({ itemId: want.itemId, start, end })
    else taken.push(want.itemId)
  }
  return { placed, taken }
}

/**
 * 마무리가 할 일을 정한다. 일정이 붙지 않은 시각 있는 할 일 항목은 할 일에 붙은 내 일정으로 나눈다: 없으면 만들고, 그 전 날의
 * 시작 전이면 옮기고, 그 전 날의 일시정지면 그대로 둔다. 그 밖(오늘·앞날·실행 중·완료)이면 `TASK_ALREADY_SCHEDULED`다. 만든·옮긴
 * 일정이 붙은 항목은 그 일정이 시작 전이고 시각이나 길이가 바뀌었을 때만 따라 옮긴다. 저장 뒤 완료한 할 일의 항목은 건너뛴다.
 * 아무것도 바꾸지 않고, 거부면 Response, 아니면 적용할 일을 돌려준다.
 */
const planFinish = (actor: number, zoneId: string, today: string, now: number, opening: MockOpening, taskVersions: Map<number, number>) => {
  const items = opening.items
  const droppedCreated = items.filter((item) => item.dropped && item.scheduleOrigin === 'CREATED' && item.scheduleId !== null)
  const deferredCreated = items.filter(
    (item) => !item.dropped && item.deferred && item.scheduleOrigin === 'CREATED' && item.scheduleId !== null,
  )
  const timed = items.filter(
    (item) => !item.dropped && !item.deferred && item.taskId !== null && item.plannedStart !== null && item.plannedMinutes !== null,
  )
  const unlinked = (item: MockItem) =>
    item.scheduleId === null || (madeByOpening(item.scheduleOrigin) && !mineScheduleById(actor, item.scheduleId))
  const steps: Step[] = []
  const changed: Rejected[] = []
  const refused: Rejected[] = []
  for (const item of timed.sort((a, b) => a.position - b.position)) {
    const task = mockTasks.find((candidate) => candidate.id === item.taskId)
    if (task && isCompleted(task)) continue // 저장 뒤 완료한 할 일: 일정 없이 마친다.
    let step: Step
    if (!unlinked(item)) {
      const schedule = mineScheduleById(actor, item.scheduleId as number)
      if (!madeByOpening(item.scheduleOrigin) || !schedule || schedule.state !== 'NOT_STARTED') continue
      const same = scheduleStartOf(schedule) === item.plannedStart && roundedMinutesOf(schedule) === item.plannedMinutes
      if (same) continue
      step = { item, action: 'FOLLOW', schedule }
    } else {
      const current = linkedScheduleOf(actor, item.taskId as number)
      if (!current) step = { item, action: 'CREATE', schedule: undefined }
      else if (!movable(current, today, zoneId)) {
        refused.push({ itemId: item.id, reason: 'TASK_ALREADY_SCHEDULED' })
        continue
      } else if (!task) {
        refused.push({ itemId: item.id, reason: 'TASK_NOT_FOUND' })
        continue
      } else step = { item, action: current.state === 'SUSPENDED' ? 'KEEP' : 'MOVE', schedule: current }
    }
    // 그대로 두거나 따라 옮기는 것은 내 일정만 바꾸고 할 일은 바꾸지 않으므로 대조하지 않는다.
    if ((step.action === 'CREATE' || step.action === 'MOVE') && task && versionDiffers(task, taskVersions.get(task.id)))
      changed.push({ itemId: item.id, reason: 'VERSION_CONFLICT' })
    steps.push(step)
  }
  if (changed.length > 0) return scheduleConflict('TASK_CHANGED', opening.version, changed)
  if (refused.length > 0) return scheduleConflict('NOT_SCHEDULABLE', opening.version, refused)

  const toTrash = new Set<number>()
  for (const item of [...droppedCreated, ...deferredCreated]) {
    const schedule = mineScheduleById(actor, item.scheduleId as number)
    if (schedule?.state === 'NOT_STARTED') toTrash.add(schedule.id)
  }
  const placing = steps.filter((step) => step.action !== 'KEEP')
  let startOf = new Map<number, number>()
  if (placing.length > 0) {
    const ignore = new Set(toTrash)
    for (const step of placing) if ((step.action === 'MOVE' || step.action === 'FOLLOW') && step.schedule) ignore.add(step.schedule.id)
    const slots = checkSlots(
      placing.map((step) => ({ itemId: step.item.id, start: step.item.plannedStart as number, minutes: step.item.plannedMinutes as number })),
      freeSpansOf(actor, today, zoneId, now, ignore),
      now,
    )
    const forced = slotTakenNext ? placing[0]?.item.id : undefined
    if (forced !== undefined) {
      slotTakenNext = false
      return scheduleConflict('SLOT_TAKEN', opening.version, [{ itemId: forced, reason: 'NO_FREE_SLOT' }])
    }
    if (slots.taken.length > 0)
      return scheduleConflict('SLOT_TAKEN', opening.version, slots.taken.map((itemId) => ({ itemId, reason: 'NO_FREE_SLOT' })))
    startOf = new Map(slots.placed.map((placed) => [placed.itemId, placed.start]))
  }
  return { steps, toTrash, startOf, droppedCreated, deferredCreated }
}

const suggestedType = (task: Task): ScheduleTaskType => (task.difficulty >= 5 ? 'DEEP_WORK' : 'QUICK_TASK')

/** `planFinish`가 받아들인 일을 적용한다. 지울 일정을 휴지통으로, 옮길 일정을 옮기고, 만들 일정을 만들어 항목에 붙인다. */
const applyFinish = (actor: number, zoneId: string, plan: Exclude<ReturnType<typeof planFinish>, Response>) => {
  for (const scheduleId of plan.toTrash) moveScheduleToTrash(scheduleId)
  for (const step of plan.steps) {
    const { item } = step
    const start = plan.startOf.get(item.id)
    if (step.action === 'KEEP') {
      item.scheduleId = (step.schedule as ScheduleResponse).id
      item.scheduleOrigin = 'EXISTING'
      item.plannedStart = null
      continue
    }
    const minutes = item.plannedMinutes as number
    if (step.action === 'MOVE' || step.action === 'FOLLOW') {
      const schedule = step.schedule as ScheduleResponse
      schedule.date = { dateTime: localText(start as number, zoneId), zoneId }
      schedule.plannedDuration = isoMinutes(minutes)
      bumpVersion('schedule', schedule.id)
      item.scheduleId = schedule.id
      item.scheduleOrigin = step.action === 'MOVE' ? 'MOVED' : item.scheduleOrigin
      item.plannedStart = start as number
      continue
    }
    // 다른 회원 일정이 이 할 일에 붙어 있으면 그 연결을 끊고 할 일의 담당자를 나로 바꾼다. 새 일정은 내 것이다.
    const task = mockTasks.find((candidate) => candidate.id === item.taskId) as Task
    const taken = mockSchedules.find((schedule) => schedule.taskId === task.id)
    if (taken) {
      taken.taskId = undefined
      bumpVersion('schedule', taken.id)
    }
    placementOf('task', task.id).assigneeId = actor
    bumpVersion('task', task.id)
    const created: ScheduleResponse = {
      id: nextScheduleId(),
      ownerId: actor,
      title: task.title,
      description: task.description,
      date: { dateTime: localText(start as number, zoneId), zoneId },
      scheduleType: suggestedType(task),
      state: 'NOT_STARTED',
      taskId: task.id,
      duration: 'PT0S',
      plannedDuration: isoMinutes(minutes),
    }
    mockSchedules.push(created)
    inheritMockTaskScheduleCategory(task.id, created.id)
    item.scheduleId = created.id
    item.scheduleOrigin = 'CREATED'
    item.plannedStart = start as number
  }
  const dropIds = new Set(plan.droppedCreated.map((item) => item.id))
  const unlink = new Set(plan.deferredCreated.map((item) => item.id))
  return { dropIds, unlink }
}

/**
 * R4·R4b(D1 `DayOpeningService.finish`·`reopen`). 마친 날의 마무리는 마친 뒤 version이나 그 직전 version으로 와도
 * 같은 값이다(응답을 못 받은 마무리의 재시도). 마치지 않은 날의 다시 정하기는 아무것도 바꾸지 않는다.
 * 처음 마칠 때는 version 다음에 답을 보고(저장된 기록을 되살린 계획의 `finish`, 아니면 409 `ANSWER_MISSING`), 그다음 항목의 일정을
 * 정리하며, 하나라도 거부되면 아무것도 바꾸지 않고 409다. `streakBumped`는 이 요청(이나 그 재시도)이 오늘을 마친 상태로 바꿨는가다.
 */
const finishOrReopen = async (actor: number, zoneId: string, path: string, request: Request, action: 'finish' | 'reopen') => {
  const raw = await readBody(request)
  if (!raw) return unreadable(path)
  const body = readFinishBody(raw)
  if (Array.isArray(body)) return shapeError(path, body)
  const now = dayOpeningNow()
  const today = todayIn(zoneId, now)
  const opening = openingOn(actor, today)
  if (body.date !== today) return conflict('DAY_CHANGED', opening?.version ?? 0)
  if (!opening) return conflict('VERSION_CONFLICT', 0)
  const { version } = opening
  if (action === 'finish') {
    if (opening.finishedAt && (body.expectedVersion === version || body.expectedVersion === version - 1))
      return json({ version, streak: streakOf(actor, today), streakBumped: body.expectedVersion === version - 1 })
    if (body.expectedVersion !== version) return conflict('VERSION_CONFLICT', version)
    const answered = savedPlanFor(contextFor(actor, zoneId, now)).finish
    if (!answered.ready)
      return json(
        {
          code: 'ANSWER_MISSING',
          message: MESSAGES.ANSWER_MISSING,
          latestVersion: version,
          items: answered.blocking.map(({ itemId, key, steps }) => ({ itemId, key, steps })),
        },
        409,
      )
    const plan = planFinish(actor, zoneId, today, now, opening, body.taskVersions)
    if (plan instanceof Response) return plan
    const { dropIds, unlink } = applyFinish(actor, zoneId, plan)
    opening.items = opening.items
      .filter((item) => !dropIds.has(item.id))
      .map((item) => (unlink.has(item.id) ? { ...item, scheduleId: null, scheduleOrigin: null } : item))
    opening.version += 1
    opening.finishedAt = new Date(now).toISOString()
    return json({ version: opening.version, streak: streakOf(actor, today), streakBumped: true })
  }
  if (body.expectedVersion !== version) return conflict('VERSION_CONFLICT', version)
  if (!opening.finishedAt) return json({ version })
  opening.version += 1
  opening.finishedAt = null
  return json({ version: opening.version })
}

const OUTCOMES = ['NONE', 'MET', 'PARTLY', 'NOT_MET']
const VIAS = ['COMPLETION', 'TODAY_SHARE', 'NEXT_MORNING']

/** R5의 차례(D1): 값의 종류 400 → 빠진 값 400 → NONE 400(`OUTCOME_NONE`) → 없는 항목 404. version을 올리지 않는다. */
const saveOutcome = async (actor: number, itemId: number, path: string, request: Request) => {
  const body = await readBody(request)
  if (!body) return unreadable(path)
  const known = (value: unknown, values: string[]) => value === undefined || value === null || (typeof value === 'string' && values.includes(value))
  if (!known(body.outcome, OUTCOMES)) return shapeError(path, [{ field: 'outcome' }])
  if (!known(body.via, VIAS)) return shapeError(path, [{ field: 'via' }])
  const missing = (['outcome', 'via'] as const).filter((field) => body[field] === undefined || body[field] === null)
  if (missing.length > 0) return shapeError(path, missing.map((field) => ({ field })))
  if (body.outcome === 'NONE') return badRequest(path, 'outcome', 'OUTCOME_NONE', MESSAGES.OUTCOME_NONE)
  const owner = mockOpenings.find((opening) => opening.memberId === actor && opening.items.some((item) => item.id === itemId))
  const item = owner?.items.find((candidate) => candidate.id === itemId)
  if (!item) return errorBody(404, 'Not Found', path, [], MESSAGES.ITEM_NOT_FOUND)
  item.outcome = body.outcome as MockItem['outcome']
  item.outcomeVia = body.via as string
  return noContent()
}

/** R6: 날짜를 읽지 못하면 일반 400, 거꾸로면 `from`의 RANGE_INVALID, 62일을 넘으면 `to`의 RANGE_TOO_LONG. */
const readRange = (actor: number, path: string, url: URL) => {
  const from = url.searchParams.get('from')
  const to = url.searchParams.get('to')
  if (!isDate(from) || !isDate(to)) return invalidParameter(path)
  if (to < from) return badRequest(path, 'from', 'RANGE_INVALID', MESSAGES.RANGE_INVALID)
  if (dayjs(to).diff(dayjs(from), 'day') + 1 > MAX_RANGE_DAYS) return badRequest(path, 'to', 'RANGE_TOO_LONG', MESSAGES.RANGE_TOO_LONG)
  const openings = mockOpenings
    .filter((opening) => opening.memberId === actor && opening.date >= from && opening.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((opening) => openingView(actor, opening, true))
  return json({ from, to, openings })
}

type SuggestRef = { taskId: number | null; scheduleId: number | null }

/** 그 할 일(또는 일정)의 오늘 이전 기록에서 최근부터 겹치지 않는 답 셋. */
const historyOf = (actor: number, ref: SuggestRef, today: string) => {
  const since = shiftDate(today, -HISTORY_DAYS)
  const items = mockOpenings
    .filter((opening) => opening.memberId === actor && opening.date < today && opening.date >= since)
    .sort((a, b) => b.date.localeCompare(a.date))
    .flatMap((opening) =>
      opening.items.filter((item) => (ref.taskId !== null ? item.taskId === ref.taskId : item.scheduleId === ref.scheduleId)),
    )
  const distinct = (values: (string | null)[]) => [...new Set(values.filter((value): value is string => !!value))].slice(0, 3)
  return { ...ref, impacts: distinct(items.map((item) => item.impact)), doneConditions: distinct(items.map((item) => item.doneCondition)) }
}

const suggest = async (actor: number, zoneId: string, path: string, request: Request) => {
  const body = await readBody(request)
  if (!body) return unreadable(path)
  if (!Array.isArray(body.taskIds)) return shapeError(path, [{ field: 'taskIds' }])
  const wrong = body.taskIds.findIndex((id) => id !== null && !isWhole(id))
  if (wrong >= 0) return shapeError(path, [{ field: `taskIds[${wrong}]` }])
  if (body.scheduleIds !== undefined && body.scheduleIds !== null) {
    if (!Array.isArray(body.scheduleIds)) return shapeError(path, [{ field: 'scheduleIds' }])
    const wrongSchedule = body.scheduleIds.findIndex((id) => id !== null && !isWhole(id))
    if (wrongSchedule >= 0) return shapeError(path, [{ field: `scheduleIds[${wrongSchedule}]` }])
  }
  const today = todayIn(zoneId)
  // 서버처럼 할 일 없는 일정만(DayOpeningPickableSchedules.tasklessToday). 할 일이 붙은 일정은 그 할 일을 taskIds로 받는다.
  const ownSchedules = new Set(
    pickableSchedules(actor, today, zoneId)
      .filter((schedule) => taskIdOfSchedule(schedule) === null)
      .map((schedule) => schedule.id),
  )
  const taskIds = [...new Set(body.taskIds.filter((id): id is number => typeof id === 'number'))].filter((id) => pickableTask(actor, id))
  const scheduleIds = [...new Set(((body.scheduleIds ?? []) as unknown[]).filter((id): id is number => typeof id === 'number'))].filter((id) =>
    ownSchedules.has(id),
  )
  const refs: SuggestRef[] = [
    ...taskIds.map((taskId) => ({ taskId, scheduleId: null })),
    ...scheduleIds.map((scheduleId) => ({ taskId: null, scheduleId })),
  ].slice(0, MAX_ITEMS)
  if (suggestionDelay > 0) await new Promise((resolve) => setTimeout(resolve, suggestionDelay))
  if (refs.length === 0) return json({ source: 'NONE', items: [] })
  const key = usedKey(actor, today)
  const used = aiUsed.get(key) ?? 0
  const histories = refs.map((ref) => historyOf(actor, ref, today))
  const hasHistory = histories.some((entry) => entry.impacts.length > 0 || entry.doneConditions.length > 0)
  const source =
    suggestionSource ??
    (available && consents.has(actor) && used < AI_DAILY_LIMIT ? 'AI' : hasHistory ? 'HISTORY' : 'NONE')
  if (source === 'AI') {
    aiUsed.set(key, used + 1)
    return json({ source, items: refs.map((ref) => ({ ...ref, ...((ref.taskId !== null && AI_TABLE[ref.taskId]) || AI_FALLBACK) })) })
  }
  if (source === 'HISTORY') return json({ source, items: histories })
  return json({ source, items: refs.map((ref) => ({ ...ref, impacts: [], doneConditions: [] })) })
}

/** D1 `DayOpeningConsentService.consent`: 지금 안내 버전이 아니면(빠진 값 포함) CONSENT_OUTDATED, 그다음 탈퇴. */
const saveConsent = async (actor: number, path: string, request: Request) => {
  const body = await readBody(request)
  if (!body) return unreadable(path)
  const { disclosureVersion } = body
  if (disclosureVersion !== undefined && disclosureVersion !== null && typeof disclosureVersion === 'object')
    return shapeError(path, [{ field: 'disclosureVersion' }])
  const version = disclosureVersion === undefined || disclosureVersion === null ? null : String(disclosureVersion)
  if (version !== DISCLOSURE_VERSION)
    return json({ code: 'CONSENT_OUTDATED', message: MESSAGES.CONSENT_OUTDATED, currentVersion: DISCLOSURE_VERSION }, 409)
  if (withdrawn.has(actor)) return memberWithdrawn()
  if (!consents.has(actor)) consents.set(actor, new Date(dayOpeningNow()).toISOString())
  return json({ disclosureVersion: DISCLOSURE_VERSION, consentedAt: consents.get(actor) })
}

/**
 * A1 검색(`DayOpeningControllerV2.pickableTasks`, `DayOpeningService.searchPickable`): 고를 수 있는 할 일 후보 가운데 제목이나 설명에
 * `query`(앞뒤 공백을 뺀 1~50자)가 대소문자 없이 든 것을 후보 순위 차례로, 고르기 목록에 있는 키는 뺀 뒤 앞 `size`개(1~20, 기본 10).
 * 오늘 일정이 붙은 할 일은 그 일정 항목이다(다시 연 날 되돌리는 것은 할 일). `empty`는 빼기 전에 맞은 것이 없을 때만 참이다.
 */
const searchPickable = (actor: number, zoneId: string, path: string, url: URL) => {
  const query = url.searchParams.get('query')
  const sizeText = url.searchParams.get('size')
  if (query === null || (sizeText !== null && sizeText !== '' && !/^-?\d+$/.test(sizeText))) return invalidParameter(path)
  const needle = query.trim()
  const length = [...needle].length
  if (length < 1 || length > SEARCH_MAX_QUERY) return shapeError(path, [{ field: 'query', rejectedValue: query }])
  const size = sizeText === null || sizeText === '' ? SEARCH_DEFAULT_SIZE : Number(sizeText)
  if (size < 1 || size > SEARCH_MAX_SIZE) return shapeError(path, [{ field: 'size', rejectedValue: size }])
  const now = dayOpeningNow()
  const context = contextFor(actor, zoneId, now)
  const folded = needle.toLowerCase()
  const matched = rankedFacts(actor, context.date, zoneId).filter((fact) =>
    `${fact.task.title} ${fact.task.description ?? ''}`.toLowerCase().includes(folded),
  )
  const draftKeys = savedPlanFor(context).items.map((item) => item.key)
  const inCatalog = new Set(pickCatalogOf(actor, zoneId, context, draftKeys).map((entry) => entry.key))
  const entries = matched
    .map((fact) => ({ ...entryIn(context, pickKeyOf(fact, context)), preselected: false }))
    .filter((entry) => !inCatalog.has(entry.key))
    .slice(0, size)
  return json({ query: needle, entries, empty: matched.length === 0 })
}

const OUTCOME_PATH = /^\/v2\/day-openings\/items\/(\d+)\/outcome$/

export const handleDayOpening = async (
  path: string,
  method: string,
  request: Request,
  zoneId: string,
): Promise<Response | null> => {
  if (path !== BASE && !path.startsWith(`${BASE}/`)) return null
  const outcome = OUTCOME_PATH.exec(path)
  const route =
    path === `${BASE}/today` && method === 'GET' ? 'read'
    : path === `${BASE}/today` && method === 'PUT' ? 'save'
    : path === `${BASE}/today/evaluate` && method === 'POST' ? 'evaluate'
    : path === `${BASE}/today/pickable-tasks` && method === 'GET' ? 'search'
    : path === `${BASE}/today/suggestions` && method === 'POST' ? 'suggest'
    : path === `${BASE}/today/finish` && method === 'POST' ? 'finish'
    : path === `${BASE}/today/reopen` && method === 'POST' ? 'reopen'
    : path === `${BASE}/consent` && method === 'PUT' ? 'consent'
    : path === BASE && method === 'GET' ? 'range'
    : outcome && method === 'PUT' ? 'outcome'
    : null
  if (!route) return null
  const actor = mockCategoryOwnerId(request)
  if (!actor) return json({ message: MESSAGES.LOGIN }, 401)
  ensureDayOpeningFixture()
  switch (route) {
    case 'read':
      return readToday(actor, zoneId)
    case 'save':
    case 'evaluate':
      return planToday(actor, zoneId, path, request, route)
    case 'search':
      return searchPickable(actor, zoneId, path, new URL(request.url))
    case 'suggest':
      return suggest(actor, zoneId, path, request)
    case 'finish':
    case 'reopen':
      return finishOrReopen(actor, zoneId, path, request, route)
    case 'consent':
      return saveConsent(actor, path, request)
    case 'range':
      return readRange(actor, path, new URL(request.url))
    case 'outcome':
      return saveOutcome(actor, Number(outcome?.[1]), path, request)
  }
}

/** 개발자 도구의 `__pinitMock.dayOpening`. */
export const mockDayOpeningControls = {
  /** 이 mock과 남은 시간 계산의 지금. null이면 Date.now(). */
  setNow(ms: number | null) {
    setDayOpeningNow(ms)
  },
  /** R3의 출처를 정한다. null이면 규칙대로. */
  setSuggestionSource(source: 'AI' | 'HISTORY' | 'NONE' | null) {
    suggestionSource = source
  },
  /** R3를 늦게 답한다(ms, 기본 900). */
  setSuggestionDelay(ms: number) {
    suggestionDelay = Math.max(0, Number(ms) || 0)
  },
  /** AI 스위치(기본 켜짐). */
  setAvailable(on: boolean) {
    available = on
  },
  /** 회원의 AI 동의(기본 없음). */
  setConsented(on: boolean, memberId = 1) {
    if (on) consents.set(memberId, new Date(dayOpeningNow()).toISOString())
    else consents.delete(memberId)
  },
  /** R1의 남은 시간. null이면 계산한다. 켜면 계산 맥락의 시간창도 `[지금, 지금 + n분)`이고 막힌 구간이 없다(판단 24). */
  setRemainingMinutes(minutes: number | null) {
    remainingOverride = minutes
  },
  /** 회원의 탈퇴 표시. 켜면 처음 저장과 AI 동의가 409 MEMBER_WITHDRAWN이다(기본 꺼짐). */
  setWithdrawn(on: boolean, memberId = 1) {
    if (on) withdrawn.add(memberId)
    else withdrawn.delete(memberId)
  },
  /**
   * 다음 마무리(R4) 한 번을 409 SLOT_TAKEN으로 답한다(첫 시각 있는 항목의 칸이 찼다고). 일정은 하나도 바꾸지 않는다.
   * 시각 있는 항목이 없는 마무리는 쓰지 않고 남겨 둔다. QA가 마무리 실패에서 "언제"로 돌아가는 흐름을 본다.
   */
  slotTakenOnce(on = true) {
    slotTakenNext = on
  },
  /** 다음 R2 한 번을 실패시킨다. lost: 반영한 뒤 503, server: 반영하지 않고 500. */
  failNextSave(kind: 'lost' | 'server' | null) {
    nextSaveFailure = kind
  },
  /** 다른 화면이 저장한 것처럼 오늘 기록의 version을 올린다. 새 version(기록이 없으면 0). */
  remoteSave(memberId = 1) {
    ensureDayOpeningFixture()
    const opening = openingOn(memberId, todayIn(DAY_OPENING_ZONE_ID))
    if (!opening) return 0
    opening.version += 1
    return opening.version
  },
  /** 오늘 기록을 지운다. */
  resetToday(memberId = 1) {
    ensureDayOpeningFixture()
    const today = todayIn(DAY_OPENING_ZONE_ID)
    const index = mockOpenings.findIndex((opening) => opening.memberId === memberId && opening.date === today)
    if (index >= 0) mockOpenings.splice(index, 1)
    slotTakenNext = false
  },
}
