import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import { mockSchedules, mockTasks, nextScheduleId, nextTaskId } from './db'

dayjs.extend(utc)
dayjs.extend(timezone)

// 개발용 모크. 하루 열기 기록의 저장소와 집계(ADR-0038 §3·§7). 실제 규칙은 서버(D1 domain/dayopening)에 있다.

export type MockOutcome = 'NONE' | 'MET' | 'PARTLY' | 'NOT_MET'

export type MockScheduleOrigin = 'EXISTING' | 'CREATED' | 'MOVED'

export type MockItem = {
  id: number
  /** 할 일 없는 일정 항목이면 null. */
  taskId: number | null
  /** 가리키는 일정. 마무리가 일정을 붙이기 전의 할 일 항목은 null. */
  scheduleId: number | null
  /** 정한 시작(epoch ms). 새로 만들거나 옮길 일정에 쓴다. 원래 있던 일정의 항목은 null. */
  plannedStart: number | null
  scheduleOrigin: MockScheduleOrigin | null
  /** 다시 정하기에서 사람이 뺀 항목의 표시. 보이지 않고 다음 마무리가 정리한다. */
  dropped: boolean
  position: number
  taskTitle: string
  impact: string | null
  impactSource: string | null
  doneCondition: string | null
  doneConditionSource: string | null
  plannedMinutes: number | null
  deferred: boolean
  outcome: MockOutcome
  outcomeVia: string | null
  /**
   * 주간 리뷰 `commitments`의 실제 시간 시드. 서버 항목 행에는 없는 값이라 R1·R6은 쓰지 않는다
   * (BE는 그날 완료와 연결 일정으로 계산하지만, mock에는 지난날의 완료·일정 기록이 없어 시드 값으로 단순화한다. R6의 `actualMinutes`는 `dayOpening.ts`가 그날 완료와 연결 일정으로 계산한다).
   */
  weeklyActualMinutes: number | null
}

export type MockOpening = {
  id: number
  memberId: number
  date: string
  zoneId: string
  startedAt: string
  finishedAt: string | null
  firstTaskId: number | null
  firstScheduleId: number | null
  version: number
  items: MockItem[]
}

export type WeeklyCommitmentsLike = {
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
  misses: {
    date: string
    taskId: number | null
    scheduleId: number | null
    plannedStart: string | null
    taskTitle: string
    outcome: 'PARTLY' | 'NOT_MET'
    doneCondition: string | null
  }[]
}

/** 회원 시간대(mock 회원은 모두 서울). */
export const DAY_OPENING_ZONE_ID = 'Asia/Seoul'

export const mockOpenings: MockOpening[] = []

let openingSeq = 0
let itemSeq = 0
export const nextOpeningId = () => ++openingSeq
export const nextItemId = () => ++itemSeq

let nowOverride: number | null = null
let seeded = false

/** 이 mock의 지금. `setDayOpeningNow`가 덮는다. */
export const dayOpeningNow = () => nowOverride ?? Date.now()
export const setDayOpeningNow = (ms: number | null) => {
  nowOverride = ms
}
export const todayIn = (zoneId: string, nowMs = dayOpeningNow()) => dayjs(nowMs).tz(zoneId).format('YYYY-MM-DD')
export const shiftDate = (date: string, days: number) => dayjs(date).add(days, 'day').format('YYYY-MM-DD')

/** 처음 쓸 때 한 번, 그때의 오늘(이 mock의 지금)을 기준으로 fixture를 채운다. */
export const ensureDayOpeningFixture = () => {
  if (seeded) return
  seeded = true
  const today = todayIn(DAY_OPENING_ZONE_ID)
  seedScheduleFixture(today)
  seedDayOpeningFixture(today)
}

/**
 * 일정 기준 후보(ADR-0039)를 확인할 할 일·일정. 하루 열기를 처음 쓸 때 한 번 더한다(다른 화면의 mock 데이터 번호와 배치를 건드리지 않는다).
 * - 할 일 없는 오늘 회의 10:00-10:30
 * - 어제 시작 전 일정이 붙은 할 일(오늘로 옮길 `MOVE` 후보)
 * 오늘 일정이 붙은 할 일과 일정 없는 할 일은 기본 mock 데이터에 이미 있다.
 */
const seedScheduleFixture = (today: string) => {
  const carryTask = nextTaskId()
  mockTasks.push({
    id: carryTask,
    ownerId: 1,
    title: '디자인 시안 정리',
    description: '어제 못 끝낸 시안 세 장 정리',
    dueDate: { date: shiftDate(today, -1), zoneId: DAY_OPENING_ZONE_ID, offset: '+09:00' },
    importance: 7,
    difficulty: 2,
    expectedDuration: 'PT30M',
    isCompleted: false,
    completed: false,
    inboundDependencyCount: 0,
  })
  const at = (date: string, time: string) => ({ dateTime: `${date}T${time}`, zoneId: DAY_OPENING_ZONE_ID })
  mockSchedules.push(
    {
      id: nextScheduleId(),
      ownerId: 1,
      title: '주간 팀 회의',
      description: '이번 주 우선순위 공유',
      date: at(today, '10:00:00'),
      scheduleType: 'ADMIN_TASK',
      state: 'NOT_STARTED',
      duration: 'PT0S',
      plannedDuration: 'PT30M',
    },
    {
      id: nextScheduleId(),
      ownerId: 1,
      title: '디자인 시안 정리',
      description: '시안 세 장',
      date: at(shiftDate(today, -1), '15:00:00'),
      scheduleType: 'QUICK_TASK',
      state: 'NOT_STARTED',
      taskId: carryTask,
      duration: 'PT0S',
      plannedDuration: 'PT30M',
    },
  )
}

export const openingOn = (memberId: number, date: string) =>
  mockOpenings.find((opening) => opening.memberId === memberId && opening.date === date)

const finishedDates = (memberId: number) =>
  new Set(mockOpenings.filter((o) => o.memberId === memberId && o.finishedAt).map((o) => o.date))

/** 마친 날의 연속. 오늘을 아직 못 마쳤어도 어제까지 이어진 연속은 끊기지 않는다(D1 `Streak.of`). */
export const streakOf = (memberId: number, today: string) => {
  const finished = finishedDates(memberId)
  const todayDone = finished.has(today)
  let day = todayDone ? today : shiftDate(today, -1)
  let current = 0
  while (finished.has(day)) {
    current += 1
    day = shiftDate(day, -1)
  }
  return { current, todayDone }
}

/** [from, to] 안에서 가장 긴 연속(D1 `Streak.longestIn`). */
export const longestStreakIn = (memberId: number, from: string, to: string) => {
  const dates = [...finishedDates(memberId)].filter((d) => d >= from && d <= to).sort()
  let longest = 0
  let run = 0
  let previous: string | null = null
  for (const date of dates) {
    run = previous !== null && shiftDate(previous, 1) === date ? run + 1 : 1
    longest = Math.max(longest, run)
    previous = date
  }
  return longest
}

/**
 * 주(월~일)의 다짐 집계. 집계 규칙은 BE `WeeklyCommitments`와 같다. 마친 날만 센다: `items`와 결과 넷은 미루지 않은 항목,
 * `deferred`는 미룬 항목, 시간은 실제 시간을 아는 항목끼리의 합.
 * 다만 실제 시간은 지난날의 완료·일정 기록이 없는 mock의 단순화로 시드 값을 쓴다.
 */
export const commitmentsFor = (memberId: number, weekStart: string): WeeklyCommitmentsLike => {
  ensureDayOpeningFixture()
  const weekEnd = shiftDate(weekStart, 6)
  const days = mockOpenings
    .filter((o) => o.memberId === memberId && o.finishedAt && o.date >= weekStart && o.date <= weekEnd)
    .sort((a, b) => a.date.localeCompare(b.date))
  const result: WeeklyCommitmentsLike = {
    openedDays: days.length,
    longestStreak: longestStreakIn(memberId, weekStart, weekEnd),
    items: 0,
    met: 0,
    partly: 0,
    notMet: 0,
    unknown: 0,
    deferred: 0,
    plannedMinutes: 0,
    actualMinutes: 0,
    actualUnknown: 0,
    misses: [],
  }
  for (const day of days) {
    for (const item of [...day.items].filter((i) => !i.dropped).sort((a, b) => a.position - b.position)) {
      if (item.deferred) {
        result.deferred += 1
        continue
      }
      result.items += 1
      if (item.outcome === 'MET') result.met += 1
      else if (item.outcome === 'PARTLY') result.partly += 1
      else if (item.outcome === 'NOT_MET') result.notMet += 1
      else result.unknown += 1
      if (item.weeklyActualMinutes !== null && item.plannedMinutes !== null) {
        result.plannedMinutes += item.plannedMinutes
        result.actualMinutes += item.weeklyActualMinutes
      } else {
        result.actualUnknown += 1
      }
      if (item.outcome === 'PARTLY' || item.outcome === 'NOT_MET') {
        result.misses.push({
          date: day.date,
          taskId: item.taskId,
          scheduleId: item.scheduleId,
          plannedStart: item.plannedStart === null ? null : new Date(item.plannedStart).toISOString(),
          taskTitle: item.taskTitle,
          outcome: item.outcome,
          doneCondition: item.doneCondition,
        })
      }
    }
  }
  return result
}

const titleOf = (taskId: number) => mockTasks.find((task) => task.id === taskId)?.title ?? `할 일 ${taskId}`

type Seed = {
  taskId: number
  impact?: string
  doneCondition?: string
  minutes: number
  outcome?: MockOutcome
  actual?: number
  deferred?: boolean
}

const ANSWERS: Record<number, { impact: string; doneCondition: string }[]> = {
  1: [
    { impact: '다음 스프린트 화면을 근거 있게 정한다', doneCondition: '리서치 메모 5개를 표 하나로 묶는다' },
    { impact: '같은 조사를 두 번 하지 않는다', doneCondition: '결론 3줄을 팀 문서에 올린다' },
  ],
  4: [
    { impact: '데모에서 핵심을 막힘 없이 보여 준다', doneCondition: '슬라이드 10장 초안을 완성한다' },
    { impact: '질문에 답할 그림을 미리 갖춘다', doneCondition: '데모 순서를 5단계로 적는다' },
  ],
  5: [
    { impact: '분기 성과를 숫자로 설명한다', doneCondition: '지표 표 1개와 초안 2쪽을 쓴다' },
    { impact: '다음 분기 목표를 정할 재료를 만든다', doneCondition: '빠진 숫자 목록을 정리한다' },
  ],
  6: [{ impact: '답장 밀린 사람을 기다리게 하지 않는다', doneCondition: '답장할 메일 10통에 답한다' }],
}

/** 어제(1일 전)부터 12일 전까지. 결과는 이번 주와 지난주 모두 `PARTLY`·`NOT_MET`가 섞이게 돌린다. */
const DAYS: Seed[][] = [
  [
    { taskId: 1, impact: ANSWERS[1][0].impact, doneCondition: ANSWERS[1][0].doneCondition, minutes: 60 },
    { taskId: 4, minutes: 90, outcome: 'MET', actual: 105 },
    { taskId: 6, minutes: 20, deferred: true },
  ],
  [
    { taskId: 5, minutes: 120, outcome: 'PARTLY' },
    { taskId: 1, minutes: 45, outcome: 'MET', actual: 50 },
  ],
  [
    { taskId: 4, minutes: 60, outcome: 'NOT_MET' },
    { taskId: 6, minutes: 20, outcome: 'MET', actual: 15 },
  ],
  [{ taskId: 1, minutes: 60, outcome: 'PARTLY', actual: 70 }],
  [
    { taskId: 5, minutes: 90, outcome: 'MET', actual: 95 },
    { taskId: 6, minutes: 30 },
  ],
  [{ taskId: 4, minutes: 60, outcome: 'NOT_MET' }],
  [
    { taskId: 1, minutes: 30, outcome: 'MET' },
    { taskId: 5, minutes: 60, outcome: 'PARTLY', actual: 80 },
  ],
  [{ taskId: 6, minutes: 20, outcome: 'NOT_MET' }],
  [{ taskId: 4, minutes: 90, outcome: 'MET', actual: 100 }],
  [{ taskId: 5, minutes: 60, outcome: 'PARTLY' }],
  [{ taskId: 1, minutes: 45, outcome: 'NOT_MET' }],
  [{ taskId: 6, minutes: 30, outcome: 'MET', actual: 30 }],
]

/** 회원 1만: 어제부터 12일 전까지 날마다 마친 기록(연속 12, 오늘은 아직). 회원 2는 기록이 없다. */
export const seedDayOpeningFixture = (today: string) => {
  mockOpenings.splice(0, mockOpenings.length)
  DAYS.forEach((seeds, index) => {
    const date = shiftDate(today, -(index + 1))
    const startedAt = dayjs.tz(`${date}T08:30:00`, DAY_OPENING_ZONE_ID)
    const items = seeds.map((seed, position): MockItem => {
      const answer = ANSWERS[seed.taskId]?.[index % (ANSWERS[seed.taskId]?.length ?? 1)]
      const impact = seed.impact ?? answer?.impact ?? null
      const doneCondition = seed.doneCondition ?? answer?.doneCondition ?? null
      return {
        id: nextItemId(),
        taskId: seed.taskId,
        scheduleId: null,
        plannedStart: null,
        scheduleOrigin: null,
        dropped: false,
        position,
        taskTitle: titleOf(seed.taskId),
        impact,
        impactSource: impact ? 'TYPED' : null,
        doneCondition,
        doneConditionSource: doneCondition ? 'TYPED' : null,
        plannedMinutes: seed.minutes,
        deferred: seed.deferred ?? false,
        outcome: seed.outcome ?? 'NONE',
        outcomeVia: seed.outcome ? 'COMPLETION' : null,
        weeklyActualMinutes: seed.actual ?? null,
      }
    })
    mockOpenings.push({
      id: nextOpeningId(),
      memberId: 1,
      date,
      zoneId: DAY_OPENING_ZONE_ID,
      startedAt: startedAt.toISOString(),
      finishedAt: startedAt.add(4, 'minute').toISOString(),
      firstTaskId: items.find((item) => !item.deferred)?.taskId ?? null,
      firstScheduleId: null,
      version: 3,
      items,
    })
  })
}
