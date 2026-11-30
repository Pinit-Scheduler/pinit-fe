import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import type { Task } from '../features/tasks/types/task'
import type {
  ScheduleResponse,
  ScheduleTaskType,
} from '../features/schedules/types/schedule'
import type {
  PlanApplyRequest,
  PlanRejection,
} from '../features/planner/types/plan'
import type {
  DayOfWeek,
  Routine,
  RoutinesRequest,
} from '../features/routines/types/routine'
import {
  DAYS_OF_WEEK,
  toRoutineDraft,
  validateRoutineDrafts,
} from '../features/routines/utils/routineRules'
import {
  mockRoutines,
  mockSchedules,
  mockTasks,
  nextScheduleId,
  replaceMockRoutines,
} from './db'
import { blocksPlacement } from '../features/planner/utils/planData'
import { inheritMockTaskScheduleCategory, mockCategoryOwnerId } from './categories'
import { lockOf } from './taskSplit'
import { bumpVersion, canSee, personalSpaceId, placementOf } from './workspaceState'

dayjs.extend(utc)
dayjs.extend(timezone)

// 개발용 모크. 실제 배치 규칙은 서버(ADR-0015 domain/planning)에 있고, 여기서는 화면 확인에 필요한
// 모양과 대표 사례(빈 슬롯 없음, 목표 초과, 선행 미배치, 409 거부)만 흉내 낸다.

const DIFFICULTY_MINUTES: Record<number, number> = {
  1: 15,
  2: 30,
  3: 45,
  5: 60,
  8: 90,
  13: 120,
  21: 180,
}
const WAKE_HOUR = 7
const SLEEP_HOUR = 23
const DAILY_OBJECTIVE_MINUTES = 4 * 60
const BUFFER_MINUTES = 10

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const errorBody = (
  status: number,
  error: string,
  message: string,
  path: string,
  extra: object = {},
) =>
  json(
    {
      timestamp: new Date().toISOString(),
      status,
      error,
      message,
      path: `uri=${path}`,
      errors: [],
      ...extra,
    },
    status,
  )

const isoMinutes = (minutes: number) => {
  if (minutes <= 0) return 'PT0S'
  const h = Math.floor(minutes / 60)
  const m = minutes % 60
  return `PT${h ? `${h}H` : ''}${m ? `${m}M` : ''}`
}

const parseMinutes = (value?: string | null) => {
  const match = value?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?$/)
  return match ? Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0) : null
}

export const effectiveExpectedMinutes = (task: Task) =>
  parseMinutes(task.expectedDuration) ||
  DIFFICULTY_MINUTES[task.difficulty] ||
  30

const isCompleted = (task: Task) => task.completed ?? task.isCompleted ?? false

const scheduleSpan = (schedule: ScheduleResponse) => {
  const start = dayjs.tz(schedule.date.dateTime, schedule.date.zoneId || 'UTC')
  return {
    start: start.valueOf(),
    end: start
      .add(parseMinutes(schedule.plannedDuration) ?? 30, 'minute')
      .valueOf(),
  }
}

const local = (ms: number, zoneId: string) => ({
  dateTime: dayjs(ms).tz(zoneId).format('YYYY-MM-DDTHH:mm:ss'),
  zoneId,
})

const suggestedType = (task: Task): ScheduleTaskType =>
  task.difficulty >= 5 ? 'DEEP_WORK' : 'QUICK_TASK'

const DAY_INDEX: Record<number, DayOfWeek> = {
  1: 'MONDAY',
  2: 'TUESDAY',
  3: 'WEDNESDAY',
  4: 'THURSDAY',
  5: 'FRIDAY',
  6: 'SATURDAY',
  0: 'SUNDAY',
}

/** 계획일 전날~다음 날에 시작하는 생활 시간 구간. 오늘 남은 일정 재배치(`replanning.ts`)도 쓴다. */
export const routineOccurrences = (date: string, zoneId: string) => {
  const result: { routine: Routine; start: number; end: number }[] = []
  for (const offset of [-1, 0, 1]) {
    const day = dayjs.tz(`${date}T00:00:00`, zoneId).add(offset, 'day')
    const weekday = DAY_INDEX[day.day()]
    mockRoutines.forEach((routine) => {
      if (!routine.days.includes(weekday)) return
      const start = dayjs.tz(
        `${day.format('YYYY-MM-DD')}T${routine.startTime}:00`,
        zoneId,
      )
      result.push({
        routine,
        start: start.valueOf(),
        end: start.add(parseMinutes(routine.duration) ?? 0, 'minute').valueOf(),
      })
    })
  }
  return result.sort((a, b) => a.start - b.start)
}

/**
 * 계획일의 시간창과 이미 찬 자리. 하루 열기의 남은 시간(`dayOpening.ts`)도 쓴다.
 * ADR-0016: 수면 생활 시간이 있으면 계획일 하루 전체에서 생활 시간을 뺀 시간, 없으면 기상~취침.
 * 오늘이면 지금(`nowMs`)부터, 5분 올림.
 */
export const planningWindow = (
  date: string,
  zoneId: string,
  actor: number,
  nowMs: number,
  ignoreScheduleIds: ReadonlySet<number> = new Set(),
) => {
  const today = dayjs(nowMs).tz(zoneId).format('YYYY-MM-DD')
  const hasSleepRoutine = mockRoutines.some(
    (routine) => routine.kind === 'SLEEP',
  )
  const dayStart = dayjs.tz(`${date}T00:00:00`, zoneId)
  const wake = hasSleepRoutine ? dayStart : dayStart.hour(WAKE_HOUR)
  const sleep = hasSleepRoutine
    ? dayStart.add(1, 'day')
    : dayStart.hour(SLEEP_HOUR)
  const rawStart = Math.max(wake.valueOf(), date === today ? nowMs : 0)
  const windowStart = Math.min(
    Math.ceil(rawStart / 300000) * 300000,
    sleep.valueOf(),
  )
  const windowEnd = sleep.valueOf()
  // 장애물은 스페이스와 상관없이 내 모든 일정이다(ADR-0037 §10). 남의 일정은 자리를 차지하지 않는다.
  const daySchedules = mockSchedules.filter((schedule) => {
    if (schedule.ownerId !== actor || ignoreScheduleIds.has(schedule.id)) return false
    const span = scheduleSpan(schedule)
    return span.end > wake.valueOf() && span.start < windowEnd
  })
  const occurrences = routineOccurrences(date, zoneId)
  // 완료한 일정은 자리를 차지하지 않는다. 하루 목표(existingTaskWork)에는 그대로 센다.
  const occupied = [
    ...daySchedules.filter(blocksPlacement).map(scheduleSpan),
    ...occurrences.map(({ start, end }) => ({ start, end })),
  ]
  const existingTaskWork = daySchedules
    .filter((schedule) => schedule.taskId)
    .reduce(
      (sum, schedule) => sum + (parseMinutes(schedule.plannedDuration) ?? 30),
      0,
    )
  return {
    dayStart,
    hasSleepRoutine,
    windowStart,
    windowEnd,
    daySchedules,
    occurrences,
    occupied,
    existingTaskWork,
  }
}

const handleRoutines = async (
  path: string,
  method: string,
  request: Request,
) => {
  if (method === 'GET') return json({ routines: mockRoutines })
  if (method === 'PUT') {
    const body = (await request
      .json()
      .catch(() => null)) as RoutinesRequest | null
    if (!body || !Array.isArray(body.routines))
      return errorBody(400, 'Bad Request', 'routines가 필요합니다.', path)
    const validation = validateRoutineDrafts(
      body.routines.map((routine, index) =>
        toRoutineDraft(routine, String(index)),
      ),
    )
    const errors = Object.entries(validation.byIndex).flatMap(
      ([index, issues]) =>
        issues.map((issue) => ({
          field: issue.field
            ? `routines[${index}].${issue.field}`
            : `routines[${index}]`,
          rejectedValue: null,
          reason: issue.message,
        })),
    )
    validation.general.forEach((reason) =>
      errors.push({ field: 'routines', rejectedValue: null, reason }),
    )
    if (errors.length > 0) {
      return errorBody(
        400,
        'Bad Request',
        `Validation failed for ${errors.length} field(s)`,
        path,
        { errors },
      )
    }
    const order = (routine: Routine) =>
      [
        DAYS_OF_WEEK.indexOf(routine.days[0]),
        routine.startTime,
        routine.id,
      ] as const
    const saved = replaceMockRoutines(body.routines).sort((a, b) => {
      const [ad, at, ai] = order(a)
      const [bd, bt, bi] = order(b)
      return ad - bd || at.localeCompare(bt) || ai - bi
    })
    return json({ routines: saved })
  }
  return null
}

const FOCUS_MIN = 1
const FOCUS_MAX = 8
const FOCUS_MIN_MINUTES = 5
const FOCUS_MAX_MINUTES = 720
const FOCUS_STEP = 5
// D1 `PlanningErrorMessages`·`RequestErrorMessages`의 문구 그대로.
const FOCUS_SELECTION = `고른 할 일은 ${FOCUS_MIN}~${FOCUS_MAX}개이고, 할 일마다 시간을 하나씩 정해 주세요. 같은 할 일은 한 번만 고를 수 있어요.`
const PLANNED_MINUTES = `시간은 ${FOCUS_MIN_MINUTES}~${FOCUS_MAX_MINUTES}분 사이에서 ${FOCUS_STEP}분 단위로 정해 주세요.`
const INVALID_REQUEST = '입력한 내용을 다시 확인해 주세요.'

/** D1 `PlanRequestPolicy.requirePlannedMinutes`. */
const validPlannedMinutes = (minutes: unknown) =>
  typeof minutes === 'number' &&
  Number.isInteger(minutes) &&
  minutes >= FOCUS_MIN_MINUTES &&
  minutes <= FOCUS_MAX_MINUTES &&
  minutes % FOCUS_STEP === 0

/**
 * 하루 계획의 선택 `taskIds`·`minutes`(ADR-0038 §5). 둘 다 없으면 null. 숫자로 읽지 못하면 일반 문구(주소 값 변환 실패),
 * 하나만 있거나 개수·겹침이 틀리면 `FOCUS_SELECTION`, 분이 틀리면 `PLANNED_MINUTES`(D1 `PlanRequestPolicy.requireFocus`).
 * 주면 그 할 일만 후보로 두고(마감 범위는 건너뜀), 블록 길이는 그 분이다.
 */
const readPlanFocus = (
  searchParams: URLSearchParams,
): { taskIds: number[]; minutes: number[] } | null | { message: string } => {
  const rawIds = searchParams.get('taskIds')
  const rawMinutes = searchParams.get('minutes')
  if (rawIds === null && rawMinutes === null) return null
  const list = (value: string | null) =>
    value === null ? null : value === '' ? [] : value.split(',').map((part) => (/^-?\d+$/.test(part.trim()) ? Number(part) : NaN))
  const taskIds = list(rawIds)
  const minutes = list(rawMinutes)
  if ([taskIds, minutes].some((values) => values?.some(Number.isNaN))) return { message: INVALID_REQUEST }
  if (
    !taskIds ||
    !minutes ||
    taskIds.length !== minutes.length ||
    taskIds.length < FOCUS_MIN ||
    taskIds.length > FOCUS_MAX ||
    new Set(taskIds).size !== taskIds.length
  )
    return { message: FOCUS_SELECTION }
  if (!minutes.every(validPlannedMinutes)) return { message: PLANNED_MINUTES }
  return { taskIds, minutes }
}

/** 하루 계획 후보의 차례(D1 `DayPlanner.candidatesInPriorityOrder`): 필수 등급, 마감, 중요도↓, 난이도↓, 만든 때, id. */
const byPlannerPriority = (
  a: { task: Task; must: boolean },
  b: { task: Task; must: boolean },
) =>
  Number(b.must) - Number(a.must) ||
  a.task.dueDate.date.localeCompare(b.task.dueDate.date) ||
  b.task.importance - a.task.importance ||
  b.task.difficulty - a.task.difficulty ||
  (a.task.createdAt ?? '').localeCompare(b.task.createdAt ?? '') ||
  a.task.id - b.task.id

/**
 * 고른 할 일 가운데 후보가 되는 것(D1 `DayPlanningService.focusedCandidates`와 플래너의 거름): 보이고, 미완료이고,
 * 내게 배정됐거나 개인 스페이스의 것이고, 쪼개기 잠금이 없고, 내 일정이 없고, 반복 회차는 그 날짜에만.
 * 고른 차례는 보지 않는다(플래너가 정한다).
 */
const focusCandidates = (actor: number, taskIds: number[], date: string) =>
  mockTasks
    .filter((task) => taskIds.includes(task.id))
    .filter((task) => {
      const placement = placementOf('task', task.id)
      const mine = placement.assigneeId === actor || placement.spaceId === personalSpaceId(actor)
      const scheduled = mockSchedules.some((schedule) => schedule.ownerId === actor && schedule.taskId === task.id)
      const notYet = task.availableFrom != null && task.availableFrom > date
      const missedRepeat = task.recurrence != null && task.dueDate.date < date
      return canSee(actor, placement) && mine && !isCompleted(task) && !lockOf(actor, task.id) && !scheduled && !notYet && !missedRepeat
    })
    .map((task) => ({ task, must: task.dueDate.date <= date }))
    .sort(byPlannerPriority)

/** 적용 블록의 `plannedMinutes`가 있으면 그 길이, 없으면 작업의 예상 시간. */
const plannedMinutesOf = (block: { plannedMinutes?: number }, task: Task) =>
  typeof block.plannedMinutes === 'number' && block.plannedMinutes > 0
    ? block.plannedMinutes
    : effectiveExpectedMinutes(task)

export const handlePlans = async (
  path: string,
  method: string,
  searchParams: URLSearchParams,
  request: Request,
) => {
  if (path === '/v2/routines') return handleRoutines(path, method, request)

  if (method === 'GET' && path === '/v2/plans') {
    const date = searchParams.get('date') ?? ''
    const zoneId = searchParams.get('zoneId')
    const horizonDays = Number(searchParams.get('horizonDays') ?? 7)
    if (!zoneId)
      return errorBody(
        400,
        'Bad Request',
        "Required request parameter 'zoneId' is not present",
        path,
      )
    // ADR-0038 §5: 하루 열기에서 고른 할 일만 그 분으로. 주지 않으면 지금과 같다. 서버처럼 날짜 검사보다 먼저 본다.
    const focus = readPlanFocus(searchParams)
    if (focus && 'message' in focus)
      return errorBody(400, 'Bad Request', focus.message, path)
    const today = dayjs().tz(zoneId).format('YYYY-MM-DD')
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date) || date < today) {
      return errorBody(
        400,
        'Bad Request',
        '지난 날짜는 계획할 수 없습니다.',
        path,
      )
    }
    if (!Number.isInteger(horizonDays) || horizonDays < 0 || horizonDays > 30) {
      return errorBody(
        400,
        'Bad Request',
        'horizonDays는 0 이상 30 이하여야 합니다.',
        path,
      )
    }

    const actor = mockCategoryOwnerId(request) ?? 1
    const {
      dayStart,
      hasSleepRoutine,
      windowStart,
      windowEnd,
      occurrences,
      occupied,
      existingTaskWork,
    } = planningWindow(date, zoneId, actor, Date.now())
    const scheduledTaskIds = new Set(
      mockSchedules.map((schedule) => schedule.taskId).filter(Boolean),
    )
    const lastDue = dayjs(date).add(horizonDays, 'day').format('YYYY-MM-DD')
    const focusedTasks = focus ? focusCandidates(actor, focus.taskIds, date) : null
    const candidates = focusedTasks ?? mockTasks
      .filter(
        (task) =>
          !isCompleted(task) &&
          !scheduledTaskIds.has(task.id) &&
          task.dueDate.date <= lastDue,
      )
      .map((task) => ({ task, must: task.dueDate.date <= date }))
      .sort(byPlannerPriority)

    const blocks: unknown[] = []
    const unplaced: unknown[] = []
    let plannedWork = 0
    candidates.forEach(({ task, must }) => {
      const minutes = focus
        ? focus.minutes[focus.taskIds.indexOf(task.id)]
        : effectiveExpectedMinutes(task)
      if ((task.inboundDependencyCount ?? 0) > 0) {
        unplaced.push({
          taskId: task.id,
          title: task.title,
          reason: 'PREDECESSOR_NOT_PLACED',
          mustTier: must,
        })
        return
      }
      if (
        !focus &&
        !must &&
        existingTaskWork + plannedWork + minutes > DAILY_OBJECTIVE_MINUTES
      ) {
        unplaced.push({
          taskId: task.id,
          title: task.title,
          reason: 'DAILY_OBJECTIVE_EXCEEDED',
          mustTier: must,
        })
        return
      }
      let start = windowStart
      const fits = () => {
        const end = start + minutes * 60000
        if (end > windowEnd) return false
        const clash = occupied.find(
          (span) =>
            start < span.end + BUFFER_MINUTES * 60000 &&
            span.start - BUFFER_MINUTES * 60000 < end,
        )
        if (!clash) return true
        start =
          Math.ceil((clash.end + BUFFER_MINUTES * 60000) / 300000) * 300000
        return null
      }
      let result = fits()
      while (result === null) result = fits()
      if (!result) {
        unplaced.push({
          taskId: task.id,
          title: task.title,
          reason: 'NO_FITTING_SLOT',
          mustTier: must,
        })
        return
      }
      const end = start + minutes * 60000
      occupied.push({ start, end })
      plannedWork += minutes
      blocks.push({
        taskId: task.id,
        title: task.title,
        start: local(start, zoneId),
        end: local(end, zoneId),
        duration: isoMinutes(minutes),
        scheduleType: suggestedType(task),
        mustTier: must,
      })
    })
    blocks.sort((a, b) =>
      (a as { start: { dateTime: string } }).start.dateTime.localeCompare(
        (b as { start: { dateTime: string } }).start.dateTime,
      ),
    )

    const routinesEnd = Math.max(dayStart.add(1, 'day').valueOf(), windowEnd)
    return json({
      date,
      zoneId,
      window: {
        start: local(windowStart, zoneId),
        end: local(windowEnd, zoneId),
      },
      windowSource: hasSleepRoutine ? 'SLEEP_ROUTINE' : 'PROFILE',
      routines: occurrences
        .filter(
          ({ start, end }) => start < routinesEnd && end > dayStart.valueOf(),
        )
        .map(({ routine, start, end }) => ({
          routineId: routine.id,
          kind: routine.kind,
          label: routine.label,
          start: local(start, zoneId),
          end: local(end, zoneId),
        })),
      blocks,
      unplaced,
      objective: {
        // 고른 할 일이면 그날 기존 작업 일정 시간 + 고른 분의 합(D1 `DayPlanner`, ADR-0038 §5).
        dailyObjectiveWork: isoMinutes(
          focus
            ? existingTaskWork +
                focus.minutes.reduce((sum, minutes) => sum + minutes, 0)
            : DAILY_OBJECTIVE_MINUTES,
        ),
        existingTaskWork: isoMinutes(existingTaskWork),
        plannedWork: isoMinutes(plannedWork),
        used: isoMinutes(existingTaskWork + plannedWork),
      },
    })
  }

  if (method === 'POST' && path === '/v2/plans/apply') {
    const body = (await request
      .json()
      .catch(() => null)) as PlanApplyRequest | null
    if (
      !body?.date ||
      !body.zoneId ||
      !Array.isArray(body.blocks) ||
      body.blocks.length === 0
    ) {
      return errorBody(
        400,
        'Bad Request',
        'Validation failed for 1 field(s)',
        path,
      )
    }
    if (body.blocks.length > 100)
      return errorBody(
        400,
        'Bad Request',
        'Validation failed for 1 field(s)',
        path,
      )
    // 그날 몫 분은 블록 재검사보다 먼저 400으로 끝낸다(D1 `DayPlanningService.apply`).
    if (
      body.blocks.some(
        (block) => block.plannedMinutes != null && !validPlannedMinutes(block.plannedMinutes),
      )
    )
      return errorBody(400, 'Bad Request', PLANNED_MINUTES, path)

    const actor = mockCategoryOwnerId(request) ?? 1
    const rejections: PlanRejection[] = []
    const seen = new Set<number>()
    const spans: {
      index: number
      taskId: number
      start: number
      end: number
    }[] = []
    body.blocks.forEach((block, index) => {
      const reject = (reason: string, detail: string) =>
        rejections.push({
          blockIndex: index,
          taskId: block.taskId,
          reason,
          detail,
        })
      const task = mockTasks.find((candidate) => candidate.id === block.taskId)
      if (!task)
        return reject('TASK_NOT_FOUND', `task ${block.taskId} not found`)
      if (seen.has(task.id))
        return reject(
          'DUPLICATE_TASK',
          `task ${task.id} appears more than once`,
        )
      seen.add(task.id)
      if (isCompleted(task))
        reject('TASK_COMPLETED', `task ${task.id} is completed`)
      // 내 일정이 연결돼 있을 때만 거부한다. 남의 일정이면 승인할 때 가져간다(ADR-0037 §3, §10).
      const linked = mockSchedules.find(
        (schedule) => schedule.taskId === task.id && schedule.ownerId === actor,
      )
      if (linked)
        reject(
          'TASK_ALREADY_SCHEDULED',
          `task ${task.id} already has schedule ${linked.id}`,
        )
      const start = dayjs.tz(block.startTime, body.zoneId).valueOf()
      const end = start + plannedMinutesOf(block, task) * 60000
      if (start < Date.now())
        reject('STARTS_IN_PAST', `starts at ${block.startTime}, before now`)
      mockSchedules
        .filter((schedule) => schedule.ownerId === actor)
        .filter(blocksPlacement)
        .forEach((schedule) => {
          const span = scheduleSpan(schedule)
          if (start < span.end && span.start < end) {
            reject(
              'OVERLAPS_SCHEDULE',
              `overlaps schedule ${schedule.id} "${schedule.title}"`,
            )
          }
        })
      spans.push({ index, taskId: task.id, start, end })
    })
    spans.forEach((a) =>
      spans.forEach((b) => {
        if (a !== b && a.start < b.end && b.start < a.end) {
          rejections.push({
            blockIndex: a.index,
            taskId: a.taskId,
            reason: 'OVERLAPS_BLOCK',
            detail: `overlaps block ${b.index} (task ${b.taskId})`,
          })
        }
      }),
    )
    if (rejections.length > 0) {
      rejections.sort((a, b) => a.blockIndex - b.blockIndex)
      const summary = rejections
        .map((r) => `block ${r.blockIndex} (task ${r.taskId}) ${r.reason}`)
        .join('; ')
      return errorBody(
        409,
        'Conflict',
        `Plan rejected, no schedule was created: ${summary}`,
        path,
        { rejections },
      )
    }

    const created = body.blocks.map((block) => {
      const task = mockTasks.find(
        (candidate) => candidate.id === block.taskId,
      ) as Task
      // 손으로 올리는 것과 같다: 남의 연결을 끊고 작업의 담당자를 나로 바꾼다. 일정은 내 것이다.
      const taken = mockSchedules.find((schedule) => schedule.taskId === task.id)
      if (taken) {
        taken.taskId = undefined
        bumpVersion('schedule', taken.id)
      }
      placementOf('task', task.id).assigneeId = actor
      bumpVersion('task', task.id)
      const schedule: ScheduleResponse = {
        id: nextScheduleId(),
        ownerId: actor,
        title: task.title,
        description: task.description,
        date: { dateTime: block.startTime, zoneId: body.zoneId },
        scheduleType: block.scheduleType ?? suggestedType(task),
        state: 'NOT_STARTED',
        taskId: task.id,
        duration: 'PT0S',
        plannedDuration: isoMinutes(plannedMinutesOf(block, task)),
      }
      mockSchedules.push(schedule)
      inheritMockTaskScheduleCategory(task.id, schedule.id)
      return schedule
    })
    return json({ schedules: created }, 201)
  }

  return null
}
