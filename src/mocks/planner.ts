import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import type { Task } from '../features/tasks/types/task'
import type { ScheduleResponse } from '../features/schedules/types/schedule'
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
  replaceMockRoutines,
} from './db'

dayjs.extend(utc)
dayjs.extend(timezone)

// 개발용 모크. 생활 시간(`/v2/routines`)과 예상 시간·시간창 도우미를 둔다. 하루 일정 자동 배치는 `replanning.ts`가 맡는다.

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

const parseMinutes = (value?: string | null) => {
  const match = value?.match(/^PT(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?$/)
  return match ? Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0) : null
}

export const effectiveExpectedMinutes = (task: Task) =>
  parseMinutes(task.expectedDuration) ||
  DIFFICULTY_MINUTES[task.difficulty] ||
  30

/** 끝난 일정(완료)만 자리를 비운다. 그 밖의 상태는 시간을 차지한다. */
const blocksPlacement = (schedule: { state: string }): boolean =>
  schedule.state !== 'COMPLETED'

const scheduleSpan = (schedule: ScheduleResponse) => {
  const start = dayjs.tz(schedule.date.dateTime, schedule.date.zoneId || 'UTC')
  return {
    start: start.valueOf(),
    end: start
      .add(parseMinutes(schedule.plannedDuration) ?? 30, 'minute')
      .valueOf(),
  }
}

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

/** 개인 생활 시간(`/v2/routines`)만 처리한다. 하루 계획 읽기·적용(`/v2/plans`)은 없어졌다(ADR-0037). */
export const handleRoutinesRoute = async (
  path: string,
  method: string,
  request: Request,
) => (path === '/v2/routines' ? handleRoutines(path, method, request) : null)
