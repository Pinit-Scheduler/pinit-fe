import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import type {
  AnswerSource,
  DayOpeningPlanView,
  DraftKind,
  FocusRequest,
  FocusView,
  PickEntryView,
  PlanItemRequest,
  PlanItemView,
  PlanRequest,
  PlanResponse,
  PlanStep,
  Ref,
  RefView,
  StepRef,
} from '../features/day-opening/api/dayOpeningApi'

dayjs.extend(utc)
dayjs.extend(timezone)

// 개발용 모크. 하루 열기 계산 규칙의 단순한 사본(ADR-0041, BE `server-rules-contract.md` "서버 규칙 요약" 1~7).
// FE에서 규칙이 사는 곳은 여기뿐이고 개발 서버에서만 불린다. 원본은 BE `DayOpeningPlanner`(계산), `DayOpeningPicking`(고르기),
// `SavedDraft`(되살리기), `WhenOptions`(시작 보기), `TimeChips`(칩·보정), `RemainingTime`(남은 시간)이며,
// 시험(`tests/day-opening-plan-examples.test.mjs`)이 BE 계약 예시를 그대로 내는지 본다.
// 글 길이·고를 수 있는지 같은 검사는 `dayOpening.ts`의 `validate`가 먼저 한다. 여기서 내는 오류는 `ALL_DEFERRED` 하나다.

/** Instant 글 구간. */
export type SpanText = { start: string; end: string }
export type OwnSlotInput = { scheduleId: number; taskId: number | null; origin: 'CREATED' | 'MOVED'; start: string; end: string }
export type SavedItemInput = {
  itemId: number
  taskId: number | null
  scheduleId: number | null
  position: number
  title: string
  impact: string | null
  impactSource: AnswerSource | null
  doneCondition: string | null
  doneConditionSource: AnswerSource | null
  plannedMinutes: number | null
  /** Instant */
  plannedStart: string | null
  origin: 'EXISTING' | 'CREATED' | 'MOVED' | null
  scheduleState: 'NOT_STARTED' | 'IN_PROGRESS' | 'SUSPENDED' | 'COMPLETED' | 'GONE' | null
  deferred: boolean
}
export type PlanContextInput = {
  now: string
  zoneId: string
  date: string
  window: SpanText
  blocked: SpanText[]
  ownSlots: OwnSlotInput[]
  catalog: PickEntryView[]
  saved: { version: number; firstTaskId: number | null; firstScheduleId: number | null; items: SavedItemInput[] } | null
}
export type PlanOutcome =
  | { response: PlanResponse; error: null }
  | { response: null; error: { status: 400; field: string; rejectedValue: string } }

const MAX_ITEMS = 8
const MINUTE = 60_000
const STEP = 5 * MINUTE
const HALF_HOUR = 30 * MINUTE
const MAX_OPTIONS = 4
const FALLBACK_MINUTES = 60
const BASE_CHIPS = [30, 45, 60, 90, 120, 150]
const TASK_ASKS: PlanStep[] = ['WHY', 'DONE', 'TIME', 'WHEN']
const SCHEDULE_ASKS: PlanStep[] = ['WHY', 'DONE']

/** 초안 항목 하나(요청 `items[]`의 모양). 참조는 할 일이나 일정 하나만이다. */
type Draft = PlanItemRequest
type Interval = { start: number; end: number }
type Line = {
  key: string
  itemId: number | null
  entry: PickEntryView
  draft: Draft
  minutes: number
  deferrable: boolean
  asks: PlanStep[]
  missing: PlanStep[]
}
type Input = {
  items: Draft[]
  first: Ref
  picked: Ref[] | null
  focus: FocusRequest | null
  shrink: Ref | null
  saved: Draft[]
  itemIds: Map<string, number>
}

// ---- 참조와 시각 ----

/** `t:{taskId}`·`s:{scheduleId}`. 하나만 가리키지 않으면 `null`(`ItemRef.key`). */
const keyOf = (ref: Partial<Ref> | null | undefined): string | null => {
  const taskId = ref?.taskId ?? null
  const scheduleId = ref?.scheduleId ?? null
  if ((taskId === null) === (scheduleId === null)) return null
  return taskId !== null ? `t:${taskId}` : `s:${scheduleId}`
}

const refView = (ref: Ref): RefView => ({ key: keyOf(ref) as string, taskId: ref.taskId ?? null, scheduleId: ref.scheduleId ?? null })

const epochOfInstant = (text: string): number => Date.parse(text)
const epochOfLocal = (local: string, zone: string): number => dayjs.tz(local, zone).valueOf()
const localOf = (ms: number, zone: string): string => dayjs(ms).tz(zone).format('YYYY-MM-DDTHH:mm:ss')
/** 회원 시각끼리 견주고 더할 때 쓰는 값(LocalDateTime 산술, 시간대 없이). */
const naive = (local: string): number => Date.parse(`${local}Z`)
const ceilTo = (value: number, unit: number): number => Math.ceil(value / unit) * unit

const toDraft = (item: Partial<Draft> & Ref): Draft => ({
  taskId: item.taskId ?? null,
  scheduleId: item.scheduleId ?? null,
  impact: item.impact ?? null,
  impactSource: item.impactSource ?? null,
  doneCondition: item.doneCondition ?? null,
  doneConditionSource: item.doneConditionSource ?? null,
  plannedMinutes: item.plannedMinutes ?? null,
  plannedStart: item.plannedStart ?? null,
  deferred: item.deferred === true,
})

// ---- 사실 값과 저장된 초안(SavedDraft) ----

/** 저장 항목을 목록으로 바꾸기 전의 참조: 다시 정하는 칸(만든·옮긴 일정이 시작 전이거나 사라짐)의 할 일이면 할 일, 아니면 일정. */
const savedRefOf = (item: SavedItemInput): Ref | null => {
  const reschedulable =
    (item.origin === 'CREATED' || item.origin === 'MOVED') && (item.scheduleState === 'NOT_STARTED' || item.scheduleState === 'GONE')
  if (item.taskId !== null && (item.scheduleId === null || reschedulable)) return { taskId: item.taskId, scheduleId: null }
  if (item.scheduleId !== null) return { taskId: null, scheduleId: item.scheduleId }
  return null
}

/** 참조별 사실 값: `catalog` 먼저, 없는 되살린 참조는 저장값(`SavedDraft.fallbackEntries`). 기본 분은 저장 분, 없으면 60. */
const entriesOf = (context: PlanContextInput): Map<string, PickEntryView> => {
  const entries = new Map<string, PickEntryView>()
  for (const entry of context.catalog) entries.set(entry.key, entry)
  for (const item of context.saved?.items ?? []) {
    const ref = savedRefOf(item)
    const key = keyOf(ref)
    if (ref === null || key === null || entries.has(key)) continue
    const schedule = ref.scheduleId !== null
    const kind: DraftKind = schedule ? 'SCHEDULE' : item.origin === 'MOVED' ? 'MOVE' : 'NEW'
    entries.set(key, {
      key,
      kind,
      taskId: item.taskId,
      scheduleId: schedule ? item.scheduleId : null,
      taskVersion: null,
      title: item.title,
      importance: null,
      deadlineDate: null,
      defaultMinutes: item.plannedMinutes ?? FALLBACK_MINUTES,
      calibrationFactor: null,
      scheduleStart: schedule ? item.plannedStart : null,
      preselected: false,
    })
  }
  return entries
}

type Rebuilt = { items: Draft[]; itemIds: Map<string, number>; first: Ref }

/**
 * 저장된 기록을 초안으로 되살린다(`SavedDraft.rebuild`). `position` 차례로 보고, 할 일 참조는 목록에 같은 할 일의 다른 일정
 * 항목이 있으면 그 일정 항목(분·시작 비움)이고, 아니면 저장 분과 오늘인 저장 시작을 쓴다. 일정 참조는 저장 분만 둔다.
 * 같은 키의 두 번째 항목은 버리고, 첫 순서는 바뀐 키를 따라간다.
 */
const rebuild = (context: PlanContextInput): Rebuilt => {
  const items: Draft[] = []
  const itemIds = new Map<string, number>()
  const aliases = new Map<string, Ref>()
  const sorted = [...(context.saved?.items ?? [])].sort((a, b) => a.position - b.position)
  for (const item of sorted) {
    const ref = savedRefOf(item)
    if (ref === null) continue
    const answers = {
      impact: item.impact,
      impactSource: item.impactSource,
      doneCondition: item.doneCondition,
      doneConditionSource: item.doneConditionSource,
      deferred: item.deferred,
    }
    let next: Draft
    if (ref.taskId !== null) {
      const other = context.catalog.find(
        (e) => e.kind === 'SCHEDULE' && e.taskId === item.taskId && e.scheduleId !== item.scheduleId,
      )
      next = other
        ? toDraft({ ...answers, taskId: null, scheduleId: other.scheduleId })
        : toDraft({ ...answers, taskId: item.taskId, scheduleId: null, plannedMinutes: item.plannedMinutes, plannedStart: todayStart(item.plannedStart, context) })
    } else {
      next = toDraft({ ...answers, taskId: null, scheduleId: item.scheduleId, plannedMinutes: item.plannedMinutes })
    }
    const key = keyOf(next) as string
    if (itemIds.has(key)) continue
    items.push(next)
    itemIds.set(key, item.itemId)
    aliases.set(key, next)
    if (item.taskId !== null && !aliases.has(`t:${item.taskId}`)) aliases.set(`t:${item.taskId}`, next)
    if (item.scheduleId !== null && !aliases.has(`s:${item.scheduleId}`)) aliases.set(`s:${item.scheduleId}`, next)
  }
  const savedFirst = keyOf({ taskId: context.saved?.firstTaskId ?? null, scheduleId: context.saved?.firstScheduleId ?? null })
  const followed = savedFirst === null ? undefined : aliases.get(savedFirst)
  const first = followed ? { taskId: followed.taskId, scheduleId: followed.scheduleId } : { taskId: null, scheduleId: null }
  return { items, itemIds, first }
}

/** 저장 시작(Instant)이 회원 시간대의 오늘이면 그 회원 시각, 아니면 `null`. */
const todayStart = (start: string | null, context: PlanContextInput): string | null => {
  if (start === null) return null
  const local = localOf(epochOfInstant(start), context.zoneId)
  return local.slice(0, 10) === context.date ? local : null
}

// ---- 고르기(DayOpeningPicking) ----

/**
 * 받은 고르기 차례대로, 고른 것과 남는 미룬 것의 수가 8을 넘지 않을 때만 받는다. 있던 항목은 고르면 자리·답을 지키고 미룸을 풀고,
 * 고르지 않은 미룬 항목은 남고, 나머지는 빠진다. 새로 고른 것은 고른 차례로 뒤에 빈 답으로 붙는다.
 */
const applyPicking = (items: Draft[], picking: Ref[]): { items: Draft[]; accepted: Ref[] } => {
  const deferredKeys = new Set(items.filter((i) => i.deferred).map(keyOf).filter((k): k is string => k !== null))
  const accepted: Ref[] = []
  const acceptedKeys = new Set<string>()
  const seen = new Set<string>()
  for (const pick of picking) {
    const key = keyOf(pick)
    if (key === null || seen.has(key)) continue
    seen.add(key)
    const next = new Set([...acceptedKeys, key])
    const kept = [...deferredKeys].filter((k) => !next.has(k)).length
    if (next.size + kept <= MAX_ITEMS) {
      accepted.push({ taskId: pick.taskId ?? null, scheduleId: pick.scheduleId ?? null })
      acceptedKeys.add(key)
    }
  }
  const result: Draft[] = []
  const present = new Set<string>()
  for (const item of items) {
    const key = keyOf(item)
    if (key === null) result.push(item)
    else if (acceptedKeys.has(key)) {
      result.push({ ...item, deferred: false })
      present.add(key)
    } else if (item.deferred) {
      result.push(item)
      present.add(key)
    }
  }
  for (const ref of accepted) {
    const key = keyOf(ref) as string
    if (present.has(key)) continue
    present.add(key)
    result.push(toDraft(ref))
  }
  return { items: result, accepted }
}

// ---- 빈 시간(RemainingTime)과 시작 보기(WhenOptions) ----

/** 시작 순으로 정렬해 맞닿거나 겹친 구간을 합친다. 길이 0은 버린다. */
const merge = (intervals: Interval[]): Interval[] => {
  const sorted = intervals.filter((i) => i.end > i.start).sort((a, b) => a.start - b.start)
  const out: Interval[] = []
  for (const interval of sorted) {
    const last = out[out.length - 1]
    if (last && interval.start <= last.end) last.end = Math.max(last.end, interval.end)
    else out.push({ ...interval })
  }
  return out
}

/** 지금부터 시간창 끝까지, 바쁜 구간을 뺀 빈 구간. */
const freeIntervals = (context: PlanContextInput, busy: Interval[]): Interval[] => {
  const from = Math.max(epochOfInstant(context.now), epochOfInstant(context.window.start))
  const to = epochOfInstant(context.window.end)
  if (from >= to) return []
  const free: Interval[] = []
  let covered = from
  for (const interval of merge(busy.map((b) => ({ start: Math.max(b.start, from), end: Math.min(b.end, to) })))) {
    if (covered < interval.start) free.push({ start: covered, end: interval.start })
    covered = Math.max(covered, interval.end)
  }
  if (covered < to) free.push({ start: covered, end: to })
  return free
}

/** 빈 구간 합을 5분 단위로 내린 분. */
const remainingMinutes = (free: Interval[]): number => {
  const minutes = Math.floor(free.reduce((sum, i) => sum + (i.end - i.start), 0) / MINUTE)
  return minutes - (minutes % 5)
}

const overlapsAny = (taken: Interval[], start: number, end: number) => taken.some((t) => start < t.end && t.start < end)

/** 시작 보기: 5분 단위로 들어가는 시작 가운데 첫 것과, 회원 시계 30분 경계 시작을 고르게 골라 최대 4개(옛 FE `whenOptions`). */
const whenOptions = (free: Interval[], taken: Interval[], minutes: number, now: number, zone: string): string[] => {
  if (minutes <= 0) return []
  const length = minutes * MINUTE
  const valid: number[] = []
  for (const interval of merge(free)) {
    for (let start = ceilTo(Math.max(interval.start, now), STEP); start + length <= interval.end; start += STEP) {
      if (!overlapsAny(taken, start, start + length)) valid.push(start)
    }
  }
  if (valid.length === 0) return []
  const first = valid[0]
  const last = valid[valid.length - 1]
  const picked = new Set<number>([first])
  const aligned = valid.filter((start) => start !== first && naive(localOf(start, zone)) % HALF_HOUR === 0)
  const lo = first + length < last ? first + length : first
  const more = MAX_OPTIONS - 1
  for (let i = 1; i <= more && aligned.length > 0; i += 1) {
    // 서버처럼 정수로 견준다: |start·(more+1) − (lo·(more+1) + (last−lo)·i)|.
    const point = lo * (more + 1) + (last - lo) * i
    let best: number | null = null
    for (const start of aligned) {
      if (picked.has(start)) continue
      if (best === null || Math.abs(start * (more + 1) - point) < Math.abs(best * (more + 1) - point)) best = start
    }
    if (best !== null) picked.add(best)
  }
  return [...picked].sort((a, b) => a - b).map((start) => localOf(start, zone))
}

/** 저장 시작을 받아들이면 그 시작(지났으면 `ceil(now, 5분)`으로 당김), 아니면 `null`. 5분 단위는 보지 않는다. */
const selectedStart = (start: string, free: Interval[], taken: Interval[], minutes: number, now: number, zone: string): string | null => {
  if (minutes <= 0) return null
  let from = epochOfLocal(start, zone)
  if (from < now) from = ceilTo(now, STEP)
  const to = from + minutes * MINUTE
  if (overlapsAny(taken, from, to)) return null
  return merge(free).some((i) => i.start <= from && to <= i.end) ? localOf(from, zone) : null
}

// ---- 칩과 보정(TimeChips) ----

/** 초를 5분 단위로 올리고 5~720분으로 자른다(`DayOpeningPolicy.roundUpMinutes`). */
const roundUpMinutes = (seconds: number): number => Math.max(5, Math.min(720, Math.ceil(seconds / 300) * 5))

/** `CalibratedDuration.scale`: 배수가 1이면 그대로, 아니면 5분 올림을 5분~24시간으로 자른 초. 소수 오차는 지운다. */
const scaledSeconds = (minutes: number, factor: number): number => {
  if (factor === 1) return minutes * 60
  const steps = Math.ceil(Number(((minutes * 60 * factor) / 300).toFixed(6)))
  return Math.max(300, Math.min(86_400, steps * 300))
}

const chipsOf = (minutes: number): number[] => [...new Set([...BASE_CHIPS, minutes])].sort((a, b) => a - b)

const calibrationOf = (minutes: number, factor: number | null): FocusView['calibration'] => {
  if (factor === null) return null
  const suggestedMinutes = roundUpMinutes(scaledSeconds(minutes, factor))
  const offer = Math.abs(factor - 1) >= 0.1 - 1e-9 && suggestedMinutes !== minutes
  return { factor, suggestedMinutes, offer }
}

// ---- 계산(DayOpeningPlanner.plan) ----

const isSchedule = (line: Pick<Line, 'entry'>) => line.entry.kind === 'SCHEDULE'

const entryOf = (entries: Map<string, PickEntryView>, draft: Draft): PickEntryView => {
  const key = keyOf(draft)
  const entry = key === null ? undefined : entries.get(key)
  if (!entry) throw new Error(`계산할 항목의 사실 값이 없어요: ${key}`)
  return entry
}

const minutesOf = (draft: Draft, entry: PickEntryView) => draft.plannedMinutes ?? entry.defaultMinutes

const missingOf = (asks: PlanStep[], draft: Draft): PlanStep[] =>
  asks.filter((step) =>
    step === 'WHY'
      ? draft.impact === null
      : step === 'DONE'
        ? draft.doneCondition === null
        : step === 'TIME'
          ? draft.plannedMinutes === null
          : step === 'WHEN' && draft.plannedStart === null,
  )

/** 겹침 정규화: focus 할 일 항목의 칸과 겹치는, 초안 차례가 뒤인 미루지 않은 할 일 항목의 시작을 비운다. */
const clearOverlapsAfter = (entries: Map<string, PickEntryView>, drafts: Draft[], focusAt: number): Draft[] => {
  const timedTask = (d: Draft) => !d.deferred && d.plannedStart !== null && entryOf(entries, d).kind !== 'SCHEDULE'
  const target = drafts[focusAt]
  if (focusAt < 0 || !timedTask(target)) return drafts
  const start = naive(target.plannedStart as string)
  const end = start + minutesOf(target, entryOf(entries, target)) * MINUTE
  return drafts.map((draft, index) => {
    if (index <= focusAt || !timedTask(draft)) return draft
    const itemStart = naive(draft.plannedStart as string)
    const itemEnd = itemStart + minutesOf(draft, entryOf(entries, draft)) * MINUTE
    return itemStart < end && start < itemEnd ? { ...draft, plannedStart: null } : draft
  })
}

const linesOf = (entries: Map<string, PickEntryView>, drafts: Draft[], itemIds: Map<string, number>): Line[] => {
  const activeCount = drafts.filter((d) => !d.deferred).length
  return drafts.map((draft) => {
    const entry = entryOf(entries, draft)
    const key = keyOf(draft) as string
    const asks = entry.kind === 'SCHEDULE' ? SCHEDULE_ASKS : TASK_ASKS
    return {
      key,
      itemId: itemIds.get(key) ?? null,
      entry,
      draft,
      minutes: minutesOf(draft, entry),
      deferrable: draft.deferred || activeCount >= 2,
      asks,
      missing: missingOf(asks, draft),
    }
  })
}

/** 바쁜 시간: 막힌 구간과, 이번에 다시 정하지 않는 이 기록의 칸(만든 칸과 고른 할 일의 옮긴 칸은 비운다). */
const busyOf = (context: PlanContextInput, active: Line[]): Interval[] => {
  const activeKeys = new Set(active.map((l) => l.key))
  const busy = context.blocked.map((b) => ({ start: epochOfInstant(b.start), end: epochOfInstant(b.end) }))
  for (const slot of context.ownSlots) {
    const released = slot.origin === 'CREATED' || (slot.origin === 'MOVED' && slot.taskId !== null && activeKeys.has(`t:${slot.taskId}`))
    if (!released) busy.push({ start: epochOfInstant(slot.start), end: epochOfInstant(slot.end) })
  }
  return busy
}

/** 줄의 회원 시각: 할 일 줄은 `plannedStart`, 일정 줄은 일정 시작. */
const startOf = (line: Line, zone: string): string | null => {
  if (!isSchedule(line)) return line.draft.plannedStart
  return line.entry.scheduleStart === null ? null : localOf(epochOfInstant(line.entry.scheduleStart), zone)
}

const panelOf = (lines: Line[], active: Line[], first: Ref, zone: string, focusKey: string | null): DayOpeningPlanView['panel'] => {
  const firstKey = keyOf(first)
  const ordered = [...active.filter((l) => l.key === firstKey), ...active.filter((l) => l.key !== firstKey)]
  const timed = ordered
    .filter((l) => startOf(l, zone) !== null)
    .sort((a, b) => naive(startOf(a, zone) as string) - naive(startOf(b, zone) as string))
  const sorted = [...timed, ...ordered.filter((l) => startOf(l, zone) === null)]
  const rows = sorted.map((line, index) => {
    const start = startOf(line, zone)
    return {
      key: line.key,
      n: index + 1,
      title: line.entry.title,
      time: start === null ? null : start.slice(11, 16),
      impact: line.draft.impact,
      doneCondition: line.draft.doneCondition,
      minutes: isSchedule(line) ? line.minutes : line.draft.plannedMinutes,
      focused: line.key === focusKey,
    }
  })
  const untimed = rows.findIndex((r) => r.time === null)
  const focused = rows.findIndex((r) => r.focused)
  return {
    rows,
    firstTime: rows[0]?.time ?? null,
    untimedFrom: untimed < 0 ? null : untimed,
    focusIndex: focused < 0 ? null : focused,
    deferred: lines.filter((l) => l.draft.deferred).map((l) => ({ key: l.key, title: l.entry.title })),
  }
}

const deferredKeys = (drafts: Draft[]) => new Set(drafts.filter((d) => d.deferred).map((d) => keyOf(d) as string))
const sameSet = (a: Set<string>, b: Set<string>) => a.size === b.size && [...a].every((k) => b.has(k))

/** 막대: 고른 분 = 미루지 않은 항목의 분, 쓸 수 있는 시간 = 남은 시간 + 미루지 않은 일정 항목의 분. */
const budgetOf = (lines: Line[], active: Line[], free: Interval[], saved: Draft[]): DayOpeningPlanView['budget'] => {
  const selectedMinutes = active.reduce((sum, l) => sum + l.minutes, 0)
  const scheduled = active.filter(isSchedule).reduce((sum, l) => sum + l.minutes, 0)
  const capacityMinutes = remainingMinutes(free) + scheduled
  const now = deferredKeys(lines.map((l) => l.draft))
  const deferChanged = !sameSet(now, deferredKeys(saved))
  const fits = selectedMinutes <= capacityMinutes
  return {
    selectedMinutes,
    capacityMinutes,
    overMinutes: Math.max(0, selectedMinutes - capacityMinutes),
    fits,
    deferChanged,
    showList: !fits || now.size > 0 || deferChanged,
  }
}

/** focus보다 초안 차례가 앞인 미루지 않은 할 일 항목의 칸. 지난 시작은 지금(5분 올림)으로 당긴다. */
const takenBefore = (lines: Line[], focusAt: number, now: number, zone: string): Interval[] =>
  lines
    .slice(0, focusAt)
    .filter((l) => !l.draft.deferred && !isSchedule(l) && l.draft.plannedStart !== null)
    .map((l) => {
      const start = Math.max(epochOfLocal(l.draft.plannedStart as string, zone), ceilTo(now, STEP))
      return { start, end: start + l.minutes * MINUTE }
    })

const focusOf = (context: PlanContextInput, lines: Line[], focusAt: number, step: FocusView['step'], free: Interval[]): FocusView => {
  const line = lines[focusAt]
  const view: FocusView = {
    key: line.key,
    step,
    chips: null,
    calibration: null,
    options: null,
    selected: null,
    canDefer: line.deferrable && !line.draft.deferred,
  }
  if (isSchedule(line)) return view
  if (step === 'TIME') return { ...view, chips: chipsOf(line.minutes), calibration: calibrationOf(line.minutes, line.entry.calibrationFactor) }
  if (step !== 'WHEN') return view
  const now = epochOfInstant(context.now)
  const taken = takenBefore(lines, focusAt, now, context.zoneId)
  const options = whenOptions(free, taken, line.minutes, now, context.zoneId)
  const start = line.draft.plannedStart
  const selected = start === null ? null : selectedStart(start, free, taken, line.minutes, now, context.zoneId)
  if (selected !== null && !options.includes(selected)) options.push(selected)
  return { ...view, options: options.sort(), selected }
}

/**
 * 다시 묻기(고르기 중이면 없다): [줄이기 DONE·TIME·WHEN] [미룸을 푼 항목의 missing…] [BUDGET 한 번] [겹침으로 비운 WHEN…],
 * 같은 `(key, step)`은 한 번만.
 */
const reaskOf = (input: Input, lines: Line[], savedDeferred: Set<string>, cleared: string[]): StepRef[] => {
  if (input.picked !== null) return []
  const out: StepRef[] = []
  const add = (key: string | null, step: PlanStep) => {
    if (!out.some((r) => r.key === key && r.step === step)) out.push({ key, step })
  }
  const shrinkKey = keyOf(input.shrink)
  let budget = false
  for (const line of lines) {
    if (line.key !== shrinkKey || line.draft.deferred || isSchedule(line)) continue
    ;(['DONE', 'TIME', 'WHEN'] as const).forEach((step) => add(line.key, step))
    budget = true
  }
  for (const line of lines) {
    if (line.draft.deferred || !savedDeferred.has(line.key)) continue
    line.missing.forEach((step) => add(line.key, step))
    budget = true
  }
  if (budget) add(null, 'BUDGET')
  cleared.forEach((key) => add(key, 'WHEN'))
  return out
}

/** 미루지 않은 항목의 첫 빠진 답, 없으면 첫 순서가 있을 때 `FIRST`, 아니면 `BUDGET`. 항목이 없으면 `null`. */
const resumeOf = (lines: Line[], active: Line[], first: Ref): StepRef | null => {
  if (lines.length === 0) return null
  const blocked = active.find((l) => l.missing.length > 0)
  if (blocked) return { key: blocked.key, step: blocked.missing[0] }
  return { key: null, step: keyOf(first) !== null ? 'FIRST' : 'BUDGET' }
}

/** 첫 순서가 미루지 않은 항목을 가리키면 그대로, 아니면 빈 참조. */
const effectiveFirst = (drafts: Draft[], first: Ref): Ref => {
  if (keyOf(first) === null) return { taskId: null, scheduleId: null }
  const picked = drafts.some(
    (d) => !d.deferred && (first.taskId !== null ? d.taskId === first.taskId : d.scheduleId === first.scheduleId),
  )
  return picked ? first : { taskId: null, scheduleId: null }
}

const itemView = (line: Line): PlanItemView => {
  const schedule = isSchedule(line)
  return {
    key: line.key,
    itemId: line.itemId,
    kind: line.entry.kind,
    taskId: line.entry.taskId,
    scheduleId: schedule ? line.entry.scheduleId : null,
    taskVersion: line.entry.taskVersion,
    title: line.entry.title,
    importance: line.entry.importance,
    deadlineDate: line.entry.deadlineDate,
    impact: line.draft.impact,
    doneCondition: line.draft.doneCondition,
    impactSource: line.draft.impactSource,
    doneConditionSource: line.draft.doneConditionSource,
    plannedMinutes: line.draft.plannedMinutes,
    defaultMinutes: line.entry.defaultMinutes,
    minutes: line.minutes,
    plannedStart: schedule ? null : line.draft.plannedStart,
    scheduleStart: schedule ? line.entry.scheduleStart : null,
    deferred: line.draft.deferred,
    deferrable: line.deferrable,
    asks: line.asks,
    missing: line.missing,
  }
}

/** 초안 하나의 계산. 차례는 겹침 정규화 → 첫 순서 → 항목·판·막대·마무리 → focus → 다시 묻기다. */
const plan = (context: PlanContextInput, input: Input): DayOpeningPlanView => {
  const entries = entriesOf(context)
  const focusKey = keyOf(input.focus)
  const focusAt = focusKey === null ? -1 : input.items.findIndex((d) => keyOf(d) === focusKey)
  const drafts = clearOverlapsAfter(entries, input.items, focusAt)
  const first = effectiveFirst(drafts, input.first)
  const lines = linesOf(entries, drafts, input.itemIds)
  const active = lines.filter((l) => !l.draft.deferred)
  const free = freeIntervals(context, busyOf(context, active))
  const savedDeferred = deferredKeys(input.saved)
  const cleared = drafts
    .filter((d, index) => input.items[index].plannedStart !== null && d.plannedStart === null)
    .map((d) => keyOf(d) as string)
  return {
    items: lines.map(itemView),
    first: keyOf(first) === null ? null : refView(first),
    picked: input.picked === null ? null : input.picked.map(refView),
    panel: panelOf(lines, active, first, context.zoneId, focusAt < 0 ? null : focusKey),
    budget: budgetOf(lines, active, free, input.saved),
    focus: focusAt < 0 ? null : focusOf(context, lines, focusAt, input.focus?.step ?? null, free),
    finish: {
      ready: active.length > 0 && active.every((l) => l.missing.length === 0),
      blocking: active.filter((l) => l.missing.length > 0).map((l) => ({ itemId: l.itemId, key: l.key, steps: l.missing })),
    },
    reask: reaskOf(input, lines, savedDeferred, cleared),
    resume: resumeOf(lines, active, first),
    limits: { max: MAX_ITEMS, count: lines.length, full: lines.length >= MAX_ITEMS },
  }
}

/** 예시 파일의 context·request를 그대로 받는다. 흐름: saved 되살리기 → picking → ALL_DEFERRED → 계산. version은 saved?.version ?? 0. */
export const planFor = (context: PlanContextInput, request: PlanRequest): PlanOutcome => {
  const saved = rebuild(context)
  const requested = request.items.map(toDraft)
  const picking = request.picking ?? null
  const { items, accepted } = picking === null ? { items: requested, accepted: null } : applyPicking(requested, picking)
  if (items.length > 0 && items.every((i) => i.deferred)) {
    return { response: null, error: { status: 400, field: 'items', rejectedValue: 'ALL_DEFERRED' } }
  }
  const view = plan(context, {
    items,
    first: { taskId: request.firstTaskId ?? null, scheduleId: request.firstScheduleId ?? null },
    picked: accepted,
    focus: request.focus ?? null,
    shrink: request.shrink ?? null,
    saved: saved.items,
    itemIds: saved.itemIds,
  })
  return { response: { version: context.saved?.version ?? 0, plan: view }, error: null }
}

/** GET /today의 plan: 저장된 초안의 계산(focus·picked 없음, reask []). saved가 없으면 빈 초안. */
export const savedPlanFor = (context: PlanContextInput): DayOpeningPlanView => {
  const saved = rebuild(context)
  return plan(context, {
    items: saved.items,
    first: saved.first,
    picked: null,
    focus: null,
    shrink: null,
    saved: saved.items,
    itemIds: saved.itemIds,
  })
}
