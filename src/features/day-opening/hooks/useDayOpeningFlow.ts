import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getRequestFailureMessage, readFailureMessage } from '@shared/api/errorMessage'
import { useScheduleCache } from '@contexts/ScheduleCacheContext'
import { useToast } from '@contexts/ToastContext'
import { fetchScheduleDetail, startSchedule } from '@features/schedules/api/schedules'
import { fetchTaskDetail } from '@features/tasks/api/tasks'
import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { dispatchScheduleChanged } from '@shared/utils/events'
import { accountStorageKey, readText, STORAGE_KEYS, writeText } from '@shared/utils/safeStorage'
import {
  classifyFinishError,
  classifySaveError,
  finishDayOpening,
  isConsentOutdated,
  reopenDayOpening,
  saveDayOpeningConsent,
  saveOutcome,
  toSaveRequest,
  type DayOpeningToday,
  type FinishFailure,
  type Outcome,
} from '../api/dayOpeningApi'
import { refreshToday } from '../api/dayOpeningQuery'
import { calibrationOffer, optionsFor, timeChips, type Option } from '../model/answers'
import { declinedValue, shouldAskConsent } from '../model/consent'
import {
  activeItems,
  advance,
  afterPick,
  applyDeferrals,
  applyPick,
  applyShrink,
  askClearedWhens,
  budgetOf,
  budgetRows,
  budgetWith,
  catalogFromToday,
  clearOverlapsAfter,
  current,
  deferChanged,
  deferredKeys,
  draftFromOpening,
  firstKeyOf,
  goBack as flowGoBack,
  goTo,
  hasUntimedTask,
  isTaskItem,
  MAX_ITEMS,
  pickedCount,
  taskKey,
  minutesOf,
  previousIndex,
  progressOf,
  reopenFlow,
  resumeFlow,
  showBudgetList,
  startFlow,
  stepCountOf,
  toggleDefer,
  type BudgetView,
  type Draft,
  type DraftItem,
  type Flow,
  type FlowContext,
  type PickCatalogEntry,
  type Step,
} from '../model/flow'
import {
  calibrationLine,
  DAY_OPENING_DISCLOSURE_VERSION,
  deferBand,
  deferCta,
  deferOverBand,
  LABELS,
  pickCta,
  timeBand,
  whenBand,
} from '../model/labels'
import { localDateTimeOf } from '../model/format'
import { pendingAnswer, planPanelView, type PlanPanelView } from '../model/planPanel'
import { streakTransition } from '../model/streak'
import { gradeWarmup, type WarmupResult } from '../model/warmup'
import { activeKeysOf, formatWhen, freeOf, remainingOf, startFits, takenBefore, whenOptions } from '../model/when'
import { currentSaver, startSaver, type DayOpeningSaver, type SaveDraft } from './dayOpeningSaver'
import { useSuggestions } from './useSuggestions'

/**
 * `deferred`는 오늘 가능한가에서 확인한 미루기의 결과. 띠의 계속에서 초안에 넣고 저장한다(돌아가면 버린다).
 */
export type Band = {
  tone: 'good' | 'miss'
  title: string
  body?: string
  chips?: { values: number[]; labels: string[] }
  deferred?: { flow: Flow; draft: Draft }
}

/** 단계마다 화면이 들고 있는 답(아직 초안에 넣지 않은 것). 단계가 바뀌면 처음부터. */
export type Selection = {
  yesterday: Record<number, Exclude<Outcome, 'NONE'>>
  warmup: number | null
  warmupResult: WarmupResult | null
  /** 고른 항목의 키. */
  pick: string[]
  choice: Option | null
  typed: string
  minutes: number | null
  bandMinutes: number | null
  /** "언제"에서 고른 시작(회원 시간대 LocalDateTime). */
  when: string | null
  /** 오늘 가능한가에서 켠 줄의 키. */
  defer: string[]
  /** 첫 순서의 키. */
  first: string | null
}

const EMPTY_SELECTION: Selection = {
  yesterday: {},
  warmup: null,
  warmupResult: null,
  pick: [],
  choice: null,
  typed: '',
  minutes: null,
  bandMinutes: null,
  when: null,
  defer: [],
  first: null,
}

export type Session = {
  today: DayOpeningToday
  flow: Flow
  draft: Draft
  ctx: FlowContext
  catalog: PickCatalogEntry[]
  finished: boolean
  /** 이번 흐름에서 확인한 어제 다짐의 결과. 돌아오면 고른 채로 보이고, 다시 확인하면 바뀐 것만 보낸다. */
  yesterdayAnswers: Record<number, Exclude<Outcome, 'NONE'>>
}

/** 지금 계정의 저장 줄. 보내기 전에 계정을 다시 보아 로그아웃·다른 계정 로그인 뒤에는 쌓인 것을 보내지 않는다. */
const startSaverFor = (date: string, version: number): DayOpeningSaver =>
  startSaver({ account: currentAccountScope(), date, version, accountNow: currentAccountScope })

/**
 * 검색으로 더한 할 일의 값(예상 시간 등). 서버 기록에는 고를 때의 분이 저장되기 전까지 없어서, 충돌 뒤 다시 읽거나 닫았다 이어 할 때
 * 예상 시간을 잃지 않게 날마다·계정마다 기억한다(페이지가 사라져도 남는다).
 */
const searchedEntries = new Map<string, PickCatalogEntry[]>()
const searchedKey = (date: string) => `${currentAccountScope()}|${date}`

const rememberSearched = (session: Session) => {
  const known = new Set(catalogFromToday(session.today).map((entry) => entry.key))
  const key = searchedKey(session.today.date)
  // 목록에는 기록에서 되살린 항목(예상 시간을 모르는 기본값)도 있으므로 뒤에 더한 것이 앞의 것을 덮는다.
  const byKey = new Map((searchedEntries.get(key) ?? []).map((entry) => [entry.key, entry]))
  for (const entry of session.catalog) if (!known.has(entry.key)) byKey.set(entry.key, entry)
  if (byKey.size > 0) searchedEntries.set(key, [...byKey.values()])
}

const entryOf = (item: DraftItem): PickCatalogEntry => {
  const { key, kind, taskId, scheduleId, taskVersion, scheduleStart, title, importance, deadlineDate, defaultMinutes, calibrationFactor } = item
  return { key, kind, taskId, scheduleId, taskVersion, scheduleStart, title, importance, deadlineDate, defaultMinutes, calibrationFactor, preselected: false }
}

/** 고르기 목록: R1의 두 후보 묶음, 검색으로 더한 할 일, 그리고 목록에 없는 초안 항목. */
const catalogOf = (today: DayOpeningToday, draft: Draft): PickCatalogEntry[] => {
  const entries = catalogFromToday(today)
  for (const entry of searchedEntries.get(searchedKey(today.date)) ?? []) {
    if (!entries.some((known) => known.key === entry.key)) entries.push(entry)
  }
  for (const item of draft.items) {
    if (!entries.some((entry) => entry.key === item.key)) entries.push(entryOf(item))
  }
  return entries
}

/**
 * 마무리 409 `TASK_CHANGED` 뒤: 바뀐 할 일 가운데 R1 후보가 아닌 것(검색으로 더한 할 일)은 다시 읽어도 검색할 때의 version이
 * 남으므로, 작업 상세의 지금 version을 그 할 일의 기억에 넣는다. 다시 세우는 초안이 이 값을 쓴다.
 */
const refreshSearchedVersions = async (today: DayOpeningToday, itemIds: readonly number[]): Promise<void> => {
  const candidates = new Set(today.candidates.map((candidate) => candidate.taskId))
  const records = (today.opening?.items ?? []).filter(
    (record) => itemIds.includes(record.id) && record.taskId !== null && !candidates.has(record.taskId),
  )
  if (records.length === 0) return
  const key = searchedKey(today.date)
  const remembered = new Map((searchedEntries.get(key) ?? []).map((entry) => [entry.key, entry]))
  const draft = sessionFrom(today).draft
  await Promise.all(
    records.map(async (record) => {
      const taskId = record.taskId as number
      const { version } = await fetchTaskDetail(taskId)
      if (version === undefined) return
      const entryKey = taskKey(taskId)
      const known = remembered.get(entryKey) ?? draft.items.find((item) => item.key === entryKey)
      if (known) remembered.set(entryKey, { ...('preselected' in known ? known : entryOf(known)), taskVersion: version })
    }),
  )
  searchedEntries.set(key, [...remembered.values()])
}

const itemOf = (draft: Draft, step: Step): DraftItem | undefined =>
  'key' in step ? draft.items.find((item) => item.key === step.key) : undefined

const EMPTY_DRAFT: Draft = { items: [], firstKey: null }

/** "언제" 보기 하나: 시작(LocalDateTime)과 이름("지금 10:20", "14:30"). */
export type WhenOption = { value: string; label: string }
/** "언제" 단계가 그리는 것. 보기가 없으면 얼마나를 줄이거나(`time`으로) 미룬다. `canDefer`는 남은 항목이 둘 이상일 때. */
export type WhenView = { options: WhenOption[]; canDefer: boolean }

/** 그 항목의 보기 계산 입력. 빈 칸은 R1 빈 구간에, 다시 정하기로 연 날 내가 만든 칸을 되돌린 것이다. */
const whenInputOf = (session: Session, item: DraftItem, now: number) => ({
  free: freeOf(session.today, session.today.opening, now, activeKeysOf(session.draft)).free,
  taken: takenBefore(session.draft, item.key, session.today.zoneId, now),
  minutes: minutesOf(item),
  now,
  zone: session.today.zoneId,
})

/** 저장된 시각이 아직 그대로 들어가면 그 시각(고른 채로 들어간다), 아니면 null. */
const savedStart = (session: Session, item: DraftItem, now: number): string | null =>
  item.plannedStart !== null && startFits({ ...whenInputOf(session, item, now), start: item.plannedStart }) ? item.plannedStart : null

const whenViewOf = (session: Session, item: DraftItem, now: number): WhenView => {
  const values = whenOptions(whenInputOf(session, item, now))
  const saved = savedStart(session, item, now)
  // 보인 값 그대로: 저장된 시각이 보기에 없으면 끼운다(시간 순서).
  if (saved !== null && !values.includes(saved)) values.push(saved)
  values.sort()
  const nowLocal = localDateTimeOf(now, session.today.zoneId)
  return {
    options: values.map((value) => ({ value, label: formatWhen(value, nowLocal) })),
    canDefer: activeItems(session.draft).length > 1,
  }
}

/** 단계에 들어설 때의 답: 저장된 답을 고른 채로. */
const selectionFor = (session: Session): Selection => {
  const step = current(session.flow)
  const item = itemOf(session.draft, step)
  switch (step.kind) {
    case 'pick':
      return {
        ...EMPTY_SELECTION,
        pick:
          session.draft.items.length > 0
            ? activeItems(session.draft).map((entry) => entry.key)
            : session.catalog.filter((entry) => entry.preselected).map((entry) => entry.key),
      }
    case 'why':
      return {
        ...EMPTY_SELECTION,
        choice: item?.impact ? { text: item.impact, source: item.impactSource ?? 'TYPED' } : null,
      }
    case 'done':
      return {
        ...EMPTY_SELECTION,
        choice: item?.doneCondition ? { text: item.doneCondition, source: item.doneConditionSource ?? 'TYPED' } : null,
      }
    case 'time':
      return { ...EMPTY_SELECTION, minutes: item ? (item.plannedMinutes ?? item.defaultMinutes) : null }
    case 'when':
      return { ...EMPTY_SELECTION, when: item ? savedStart(session, item, Date.now()) : null }
    case 'budget':
      return { ...EMPTY_SELECTION, defer: deferredKeys(session.draft) }
    case 'first':
      return { ...EMPTY_SELECTION, first: session.draft.firstKey }
    case 'yesterday':
      return { ...EMPTY_SELECTION, yesterday: session.yesterdayAnswers }
    default:
      return EMPTY_SELECTION
  }
}

/** 새로 읽은 R1로 흐름을 세운다: 기록이 없으면 처음부터, 진행 중이면 이어 하기, 마친 날이면 마무리. */
export const sessionFrom = (today: DayOpeningToday): Session => {
  const account = currentAccountScope()
  const declined = readText(accountStorageKey(STORAGE_KEYS.dayOpeningAiDeclined, account))
  const ctx: FlowContext = {
    hasYesterday: today.yesterdayPending.length > 0,
    hasWarmup: today.warmup !== null,
    askConsent: shouldAskConsent(today.suggestions, declined, account, DAY_OPENING_DISCLOSURE_VERSION),
    preselectedCount: catalogFromToday(today).filter((entry) => entry.preselected).length,
  }
  const opening = today.opening
  if (!opening) {
    return { today, flow: startFlow(ctx), draft: EMPTY_DRAFT, ctx, catalog: catalogOf(today, EMPTY_DRAFT), finished: false, yesterdayAnswers: {} }
  }
  const base = draftFromOpening(opening.items, firstKeyOf(opening), catalogOf(today, EMPTY_DRAFT), today.date, today.zoneId)
  const flow = resumeFlow(base, ctx)
  const finished = opening.finishedAt !== null
  return {
    today,
    flow: finished ? { ...flow, at: flow.steps.length - 1, shownProgress: 100 } : flow,
    draft: base,
    ctx: { ...ctx, askConsent: false },
    catalog: catalogOf(today, base),
    finished,
    yesterdayAnswers: {},
  }
}

/** 마무리 409의 항목(`itemId`)이 가리키는 초안 키. 새로 읽은 기록의 항목으로 할 일·일정을 찾는다. */
const failedKeys = (today: DayOpeningToday, draft: Draft, failed: { itemId: number; message: string }[]): Map<string, string> => {
  const keys = new Map<string, string>()
  for (const { itemId, message } of failed) {
    const record = today.opening?.items.find((candidate) => candidate.id === itemId)
    if (!record) continue
    const item = draft.items.find(
      (candidate) =>
        (record.scheduleId !== null && candidate.scheduleId === record.scheduleId) ||
        (record.taskId !== null && candidate.taskId === record.taskId),
    )
    if (item && !keys.has(item.key)) keys.set(item.key, message)
  }
  return keys
}

/** 첫 일 시작하기가 갈 곳. 일정을 시작했거나(이미 실행 중이어도) 일정이 없으면 오늘 화면, 일정 없는 할 일은 그 작업 상세. */
export type FirstTarget = { to: 'today' } | { to: 'task'; taskId: number }

const STARTABLE = new Set(['NOT_STARTED', 'SUSPENDED'])

type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' }

/** 마무리(R4). `celebrate`는 이번에 처음 마쳤을 때만(마친 날을 다시 열면 축하 없이). */
export type FinishState =
  | { status: 'idle' }
  | { status: 'finishing' }
  | { status: 'failed'; message: string }
  | { status: 'done'; version: number; celebrate: boolean; from: number; to: number; bumped: boolean }

export type CtaView = {
  label: string
  enabled: boolean
  run: () => void
  secondary?: { label: string; onClick: () => void } | null
}

/**
 * 하루 열기 흐름의 상태: 단계, 초안, 단계의 답, 피드백 띠, 저장 줄, R3. 규칙은 `model/`의 함수에 있다.
 */
export const useDayOpeningFlow = (dayKey: string) => {
  const { addToast } = useToast()
  const { upsertSchedule, setActiveSchedule } = useScheduleCache()
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [session, setSession] = useState<Session | null>(null)
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION)
  const [band, setBand] = useState<Band | null>(null)
  const [rejection, setRejection] = useState<string | null>(null)
  /** 마무리 409 `NOT_SCHEDULABLE`의 항목별 서버 문구(키마다). 확인 단계의 그 줄 아래에 보인다. */
  const [notes, setNotes] = useState<Record<string, string>>({})
  const [saveFailed, setSaveFailed] = useState(false)
  const [busy, setBusy] = useState(false)
  /** 첫 일 시작하기를 보내는 중. 두 번 눌러 두 번째가 409로 실패를 알리지 않게 막는다. */
  const [starting, setStarting] = useState(false)
  const startingRef = useRef(false)
  const [finish, setFinish] = useState<FinishState>({ status: 'idle' })
  /** 저장 줄을 새로 만들 때마다 올린다. 아래 effect가 새 줄에 충돌·실패 처리기를 다시 붙인다(다시 정하기는 `today`가 그대로라 이것이 필요하다). */
  const [saverEpoch, setSaverEpoch] = useState(0)
  const { suggestions, request } = useSuggestions()
  const saverRef = useRef<DayOpeningSaver | null>(null)
  const savedAtRef = useRef(0)
  const seenFailure = useRef<unknown>(null)
  const sessionRef = useRef<Session | null>(null)
  useEffect(() => {
    sessionRef.current = session
  })

  const enter = useCallback((next: Session) => {
    setSession(next)
    setSelection(selectionFor(next))
    setBand(null)
  }, [])

  /**
   * R3: 할 일이 있는 항목(할 일 항목과 할 일이 붙은 오늘 일정)은 할 일 id로, 할 일 없는 일정 항목만 일정 id로 묻는다.
   * 서버는 `scheduleIds`에서 할 일 없는 일정만 받는다(ADR-0039 §5).
   */
  const askSuggestions = useCallback(
    (next: Session) => {
      const active = activeItems(next.draft)
      const taskIds = active.flatMap((item) => (item.taskId !== null ? [item.taskId] : []))
      const scheduleIds = active.flatMap((item) => (item.taskId === null && item.scheduleId !== null ? [item.scheduleId] : []))
      if (taskIds.length > 0 || scheduleIds.length > 0) request(next.today.date, taskIds, scheduleIds)
    },
    [request],
  )

  /** 새 R1로 흐름을 세운다. `adjust`는 세운 흐름을 바꾼다(마무리 409 뒤 그 단계로 보내기). 마친 날이면 쓰지 않는다. */
  const begin = useCallback(
    (today: DayOpeningToday, adjust?: (next: Session) => Session) => {
      const built = sessionFrom(today)
      const next = adjust && !built.finished ? adjust(built) : built
      saverRef.current?.setOnEffect(null)
      saverRef.current = startSaverFor(today.date, today.opening?.version ?? 0)
      setSaverEpoch((n) => n + 1)
      setSaveFailed(false)
      setRejection(null)
      setNotes({})
      setFinish(
        next.finished && today.opening
          ? {
              status: 'done',
              version: today.opening.version,
              celebrate: false,
              from: today.streak.current,
              to: today.streak.current,
              bumped: false,
            }
          : { status: 'idle' },
      )
      enter(next)
      const step = current(next.flow).kind
      if (!next.finished && (step === 'why' || step === 'done')) askSuggestions(next)
      return next
    },
    [enter, askSuggestions],
  )

  const reload = useCallback(async () => {
    setLoad({ status: 'loading' })
    try {
      // 닫았다 다시 연 것이면 보내던 저장이 끝난 뒤의 기록을 읽는다. 다른 계정이 남긴 줄은 기다리지 않는다.
      await currentSaver(currentAccountScope())?.whenIdle()
      const today = await refreshToday(dayKey)
      begin(today)
      setLoad({ status: 'ready' })
    } catch (error) {
      setLoad({ status: 'error', message: getRequestFailureMessage(error, LABELS.todayCard.failed) })
    }
  }, [dayKey, begin])

  useEffect(() => {
    void reload()
    // 처음 한 번만 읽는다. 흐름 중에는 작업·일정이 바뀌어도 다시 세우지 않는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // 저장 줄: 충돌·날짜 바뀜은 서버 문구를 한 번 알리고 새 기록으로 다시 세운다. 규칙 위반은 그 단계로 돌아간다.
  useEffect(() => {
    const saver = saverRef.current
    if (!saver) return
    saver.setOnEffect((effect) => {
      addToast(effect.message, 'info')
      refreshToday(dayKey).then(
        (today) => begin(today),
        (error: unknown) => addToast(getRequestFailureMessage(error, LABELS.todayCard.failed), 'error'),
      )
    })
    const sync = () => {
      const state = saver.state()
      setSaveFailed(state.status === 'failed' && state.failure?.kind === 'lost')
      const failure = state.failure
      if (failure && failure.kind === 'rejected' && seenFailure.current !== failure) {
        seenFailure.current = failure
        const active = sessionRef.current
        if (active) {
          const back = { ...active, flow: { ...active.flow, at: savedAtRef.current } }
          setSession(back)
          setSelection(selectionFor(back))
          setBand(null)
        }
        // 마무리에서 기다리던 중이었으면 그 결과는 버린다. 고친 뒤 다시 마무리에 오면 새로 마친다.
        setFinish((previous) => (previous.status === 'done' ? previous : { status: 'idle' }))
        setRejection(failure.message)
      }
    }
    const stop = saver.subscribe(sync)
    return () => {
      stop()
    }
  }, [session?.today, saverEpoch, dayKey, addToast, begin])

  useEffect(
    () => () => {
      // 페이지가 사라져도 보내던 저장은 끝까지 간다. 결과를 들을 곳만 떼어 낸다.
      saverRef.current?.setOnEffect(null)
    },
    [],
  )

  const persist = useCallback((active: Session, draft: Draft) => {
    const saver = saverRef.current
    if (!saver) return
    const { date, items, firstTaskId, firstScheduleId } = toSaveRequest(draft, active.today.date, 0)
    savedAtRef.current = active.flow.at
    setRejection(null)
    setNotes({})
    // 옛 흐름은 옛 저장 본문(`SaveItem`)을 그대로 보낸다. 새 흐름(Task 6)이 `PlanDraft`로 바꿀 때까지 모양만 맞춘다.
    saver.change({ date, items: items as unknown as SaveDraft['items'], firstTaskId, firstScheduleId })
  }, [])

  const goNext = useCallback(
    (active: Session, draft: Draft = active.draft, flow: Flow = active.flow) => {
      // 마무리 거절 문구(띠·줄 아래)는 그 단계에만 둔다. 다음 단계로 가져가지 않는다.
      setRejection(null)
      setNotes({})
      enter({ ...active, draft, flow: advance(flow) })
    },
    [enter],
  )

  /** 충돌·날짜 바뀜(R4·R4b): 서버 문구를 한 번 알리고 새 기록으로 다시 세운다. */
  const restartFrom = useCallback(
    (message: string) => {
      addToast(message, 'info')
      refreshToday(dayKey).then(
        (today) => begin(today),
        (error: unknown) => addToast(getRequestFailureMessage(error, LABELS.todayCard.failed), 'error'),
      )
    },
    [addToast, dayKey, begin],
  )

  /**
   * 일정을 만들지 못한 마무리(409). R1을 다시 읽어 세우고 저절로 다시 보내지 않는다.
   * - 칸이 찼다(`SLOT_TAKEN`): 그 항목들의 시각을 비우고 첫 해당 항목의 "언제"로. 서버 문구는 띠로.
   * - 일정을 만들 수 없다(`NOT_SCHEDULABLE`): 확인 단계로, 그 줄 아래에 항목별 문구. 서버 문구는 띠로.
   * - 협업 할 일이 바뀌었다(`TASK_CHANGED`): 토스트 한 번, 최신 후보로 확인 단계로.
   */
  const recoverFinish = useCallback(
    (failure: Extract<FinishFailure, { kind: 'schedule' }>) => {
      const read = async () => {
        const today = await refreshToday(dayKey)
        if (failure.code === 'TASK_CHANGED') {
          await refreshSearchedVersions(
            today,
            failure.items.map((entry) => entry.itemId),
          ).catch(() => {})
        }
        return today
      }
      read().then(
        (today) => {
          let keys = new Map<string, string>()
          begin(today, (next) => {
            keys = failedKeys(today, next.draft, failure.items)
            if (failure.code === 'SLOT_TAKEN') {
              const draft: Draft = {
                ...next.draft,
                items: next.draft.items.map((item) => (keys.has(item.key) ? { ...item, plannedStart: null } : item)),
              }
              return { ...next, draft, flow: resumeFlow(draft, next.ctx) }
            }
            return { ...next, flow: goTo(next.flow, next.flow.steps.findIndex((step) => step.kind === 'budget')) }
          })
          if (failure.code === 'TASK_CHANGED') {
            addToast(failure.message, 'info')
            return
          }
          setRejection(failure.message)
          if (failure.code === 'NOT_SCHEDULABLE') setNotes(Object.fromEntries(keys))
        },
        (error: unknown) => setFinish({ status: 'failed', message: getRequestFailureMessage(error, LABELS.todayCard.failed) }),
      )
    },
    [dayKey, begin, addToast],
  )

  /** 첫 순서 저장이 끝나기를 기다린 뒤 마친다. 성공해야 축하로 간다. */
  const finishDay = useCallback(async () => {
    const active = sessionRef.current
    const saver = saverRef.current
    if (!active || !saver) return
    // 안전망: 시각이나 분이 빠진 할 일이 있으면 마치지 않고 그 항목의 첫 빈 단계로 간다.
    if (hasUntimedTask(active.draft)) {
      enter({ ...active, flow: resumeFlow(active.draft, active.ctx) })
      return
    }
    const before = saver.state().failure
    setFinish({ status: 'finishing' })
    await saver.whenIdle()
    const saved = saver.state()
    if (saved.stopped) return
    // 기다리는 동안 거절된 저장은 저장 줄이 그 단계로 돌려보냈다(마무리 상태는 그때 처음으로 돌린다).
    if (saved.failure?.kind === 'rejected' && saved.failure !== before) return
    if (saved.status === 'failed' && saved.failure) {
      setFinish({ status: 'failed', message: saved.failure.message })
      return
    }
    // 미루지 않은 할 일 항목(NEW·MOVE)만 R1 후보의 version을 싣는다. 일정 항목은 일정을 만들지 않는다.
    const taskVersions = activeItems(active.draft).flatMap((item) =>
      isTaskItem(item) && item.taskId !== null && item.taskVersion !== null
        ? [{ taskId: item.taskId, expectedVersion: item.taskVersion }]
        : [],
    )
    try {
      const response = await finishDayOpening({ date: active.today.date, expectedVersion: saved.version, taskVersions })
      const transition = streakTransition(active.today.streak, response.streak)
      setFinish({ status: 'done', version: response.version, celebrate: true, ...transition })
      setSession((previous) => (previous ? { ...previous, finished: true, today: { ...previous.today, streak: response.streak } } : previous))
      refreshToday(dayKey).then(
        (today) => setSession((previous) => (previous ? { ...previous, today } : previous)),
        () => {},
      )
    } catch (error) {
      const failure = classifyFinishError(error)
      if (failure.kind === 'schedule') {
        recoverFinish(failure)
        return
      }
      if (failure.kind === 'conflict' || failure.kind === 'day-changed') {
        restartFrom(failure.message)
        return
      }
      setFinish({ status: 'failed', message: failure.message })
    }
  }, [dayKey, enter, restartFrom, recoverFinish])

  /** 마친 날의 다시 정하기(R4b): 저장된 답을 모두 고른 채 고르기부터. */
  const reopen = useCallback(async () => {
    const active = sessionRef.current
    if (!active || finish.status !== 'done') return
    setBusy(true)
    try {
      const response = await reopenDayOpening({ date: active.today.date, expectedVersion: finish.version })
      saverRef.current?.setOnEffect(null)
      saverRef.current = startSaverFor(active.today.date, response.version)
      setSaverEpoch((n) => n + 1)
      setFinish({ status: 'idle' })
      const ctx = { ...active.ctx, askConsent: false }
      enter({ ...active, finished: false, ctx, flow: reopenFlow(active.draft, ctx) })
    } catch (error) {
      const failure = classifySaveError(error)
      if (failure.kind === 'conflict' || failure.kind === 'day-changed') restartFrom(failure.message)
      else addToast(failure.message, 'error')
    } finally {
      setBusy(false)
    }
  }, [finish, enter, restartFrom, addToast])

  /**
   * 첫 일 시작하기: 첫 항목의 일정을 기존 일정 시작 경로로 시작한다. 할 일 항목의 일정은 마무리가 만든 것이라
   * 새로 읽은 기록(`opening.items`)에서 찾는다. 실패하면 알리고 null. 보내는 중에 다시 부르면 아무것도 하지 않고 null.
   */
  const startFirst = useCallback(async (): Promise<FirstTarget | null> => {
    const active = sessionRef.current
    if (!active || startingRef.current) return null
    const draft = active.draft
    const first = draft.items.find((entry) => entry.key === draft.firstKey && !entry.deferred) ?? activeItems(draft)[0]
    if (!first) return { to: 'today' }
    startingRef.current = true
    setStarting(true)
    try {
      const today = await refreshToday(dayKey)
      const record = today.opening?.items.find((candidate) =>
        first.scheduleId !== null ? candidate.scheduleId === first.scheduleId : candidate.taskId === first.taskId,
      )
      const scheduleId = first.scheduleId ?? record?.scheduleId ?? null
      if (scheduleId === null) return first.taskId !== null ? { to: 'task', taskId: first.taskId } : { to: 'today' }
      // 마무리가 만들거나 옮긴 일정은 version이 바뀌었으니 새로 읽어 그 version과 상태로 시작한다.
      const detail = await fetchScheduleDetail(scheduleId)
      if (STARTABLE.has(detail.state)) {
        const saved = await startSchedule(scheduleId, undefined, detail.version)
        upsertSchedule(saved)
        setActiveSchedule(saved.id)
        dispatchScheduleChanged({ scheduleId: saved.id, reason: 'state-mutated', payload: { state: saved.state } })
      }
      return { to: 'today' }
    } catch (error) {
      addToast(getRequestFailureMessage(error, LABELS.finish.startFirstFailed), 'error')
      return null
    } finally {
      startingRef.current = false
      setStarting(false)
    }
  }, [dayKey, addToast, upsertSchedule, setActiveSchedule])

  const atFinish = session !== null && current(session.flow).kind === 'finish'
  const shouldFinish = atFinish && !session?.finished && finish.status === 'idle'
  useEffect(() => {
    if (shouldFinish) void finishDay()
  }, [shouldFinish, finishDay])

  const step = session ? current(session.flow) : null
  const item = session && step ? itemOf(session.draft, step) : undefined
  const now = Date.now()
  /** 오늘 가능한가의 남은 시간: 다시 정하기로 연 날은 내가 만든 칸을 되돌려 넣는다. */
  const remainingMinutes = session ? remainingOf(session.today, now, activeKeysOf(session.draft)) : 0

  const optionsView = useMemo(() => {
    if (!step || !item || (step.kind !== 'why' && step.kind !== 'done')) return null
    return optionsFor(suggestions, item, step.kind === 'why' ? 'impact' : 'doneCondition', selection.choice)
  }, [step, item, suggestions, selection.choice])

  const whenView = session && item && step?.kind === 'when' ? whenViewOf(session, item, now) : null

  const answerText = selection.typed.trim() ? selection.typed.trim() : (selection.choice?.text ?? '')

  const cta = ((): CtaView | null => {
    if (!session || !step) return null
    const { today, draft, flow } = session
    const confirm = LABELS.common.confirm
    const next = LABELS.common.next
    if (step.kind === 'finish') {
      if (finish.status === 'failed')
        return { label: LABELS.common.retry, enabled: true, run: () => {
          // 응답을 못 받은 저장은 같은 것을 다시, 거절된 저장은 지금 초안을 새로 보낸다(누를 때만).
          if (saverRef.current?.state().failure?.kind === 'rejected') persist(session, draft)
          else saverRef.current?.retry()
          setFinish({ status: 'idle' })
        } }
      return { label: LABELS.finish.startFirst, enabled: finish.status === 'done' && !starting, run: () => {}, secondary: null }
    }
    if (band) {
      return {
        label: next,
        enabled: true,
        run: () => {
          if (step.kind === 'why' || step.kind === 'done') {
            const field = step.kind === 'why' ? 'impact' : 'doneCondition'
            const source = selection.typed.trim() ? 'TYPED' : (selection.choice?.source ?? 'TYPED')
            const items = draft.items.map((entry) =>
              entry.key === step.key ? { ...entry, [field]: answerText, [`${field}Source`]: source } : entry,
            )
            const nextDraft = { ...draft, items }
            persist(session, nextDraft)
            goNext(session, nextDraft)
            return
          }
          if (step.kind === 'time' || step.kind === 'when') {
            const patch =
              step.kind === 'time' ? { plannedMinutes: selection.bandMinutes ?? selection.minutes } : { plannedStart: selection.when }
            const items = draft.items.map((entry) => (entry.key === step.key ? { ...entry, ...patch } : entry))
            // 칸이 바뀌면 뒤 항목 가운데 겹치는 것의 시각을 비운다(그 항목의 "언제"를 다시 묻는다).
            const nextDraft = clearOverlapsAfter({ ...draft, items }, step.key)
            persist(session, nextDraft)
            goNext(session, nextDraft, askClearedWhens(flow, draft, nextDraft))
            return
          }
          if (step.kind === 'budget' && band.deferred) {
            persist(session, band.deferred.draft)
            goNext(session, band.deferred.draft, band.deferred.flow)
            return
          }
          goNext(session)
        },
      }
    }
    switch (step.kind) {
      case 'intro':
        return { label: LABELS.intro.cta, enabled: true, run: () => goNext(session) }
      case 'yesterday': {
        const chosen = Object.entries(selection.yesterday)
        return {
          label: confirm,
          enabled: chosen.length > 0,
          secondary: { label: LABELS.yesterday.skip, onClick: () => goNext(session) },
          run: () => {
            // 이미 보낸 결과와 같은 항목은 다시 보내지 않는다(돌아와 하나만 바꿨을 때).
            for (const [itemId, outcome] of chosen) {
              if (session.yesterdayAnswers[Number(itemId)] === outcome) continue
              saveOutcome(Number(itemId), { outcome, via: 'NEXT_MORNING' }).catch((error: unknown) => {
                addToast(getRequestFailureMessage(error, LABELS.completionSheet.failed), 'error')
                // 보내지 못한 결과는 확인한 것으로 남기지 않는다. 돌아와 같은 결과로 확인하면 다시 보낸다.
                setSession((previous) => {
                  if (!previous || previous.yesterdayAnswers[Number(itemId)] !== outcome) return previous
                  const rest = { ...previous.yesterdayAnswers }
                  delete rest[Number(itemId)]
                  return { ...previous, yesterdayAnswers: rest }
                })
              })
            }
            setSession({ ...session, yesterdayAnswers: { ...selection.yesterday } })
            setBand({ tone: 'good', title: LABELS.yesterday.bandTitle, body: LABELS.yesterday.bandBody })
          },
        }
      }
      case 'warmup':
        return {
          label: confirm,
          enabled: selection.warmup !== null,
          run: () => {
            if (selection.warmup === null || !today.warmup) return
            const result = gradeWarmup(today.warmup, selection.warmup)
            setSelection((previous) => ({ ...previous, warmupResult: result }))
            setBand({ tone: result.tone, title: result.title, body: result.body })
          },
        }
      case 'pick':
        return {
          label: pickCta(selection.pick.length),
          enabled: selection.pick.length > 0 && pickedCount(draft, selection.pick) <= MAX_ITEMS,
          run: () => {
            const picked = applyPick(draft, selection.pick, session.catalog)
            persist(session, picked)
            const nextFlow = afterPick(flow, picked, session.ctx)
            // 동의는 답했을 때만 끈다. 동의 단계에서 고르기로 돌아와 다시 골라도 동의를 다시 묻는다.
            const nextSession: Session = { ...session, draft: picked, flow: nextFlow }
            enter(nextSession)
            if (current(nextFlow).kind !== 'consent') askSuggestions(nextSession)
          },
        }
      case 'consent': {
        // 답한 동의는 이 흐름에서 다시 묻지 않는다(고르기로 돌아와 다시 골라도).
        const answered: Session = { ...session, ctx: { ...session.ctx, askConsent: false } }
        const proceed = () => {
          askSuggestions(answered)
          goNext(answered)
        }
        return {
          label: LABELS.consent.accept,
          enabled: !busy,
          secondary: {
            label: LABELS.consent.decline,
            onClick: () => {
              const account = currentAccountScope()
              writeText(
                accountStorageKey(STORAGE_KEYS.dayOpeningAiDeclined, account),
                declinedValue(account, today.suggestions.consent.currentVersion),
              )
              askSuggestions(answered)
              setSession(answered)
              setBand({ tone: 'good', title: LABELS.consent.declinedTitle, body: LABELS.consent.declinedBody })
            },
          },
          run: () => {
            setBusy(true)
            saveDayOpeningConsent(DAY_OPENING_DISCLOSURE_VERSION)
              .catch((error: unknown) => {
                if (isConsentOutdated(error)) addToast(readFailureMessage(error) ?? LABELS.consent.declinedTitle, 'info')
              })
              .finally(() => {
                setBusy(false)
                proceed()
              })
          },
        }
      }
      case 'why':
      case 'done':
        return {
          label: confirm,
          enabled: answerText.length > 0,
          run: () => {
            if (!answerText) return
            setBand({
              tone: 'good',
              title: step.kind === 'why' ? LABELS.why.bandTitle : LABELS.done.bandTitle,
              body: answerText,
            })
          },
        }
      case 'time':
        return {
          label: confirm,
          enabled: selection.minutes !== null,
          run: () => {
            const minutes = selection.minutes
            if (minutes === null || !item) return
            const offer = calibrationOffer(minutes, item.calibrationFactor)
            setSelection((previous) => ({ ...previous, bandMinutes: offer ? offer.adjusted : minutes }))
            setBand({
              tone: 'good',
              title: timeBand(minutes),
              body: offer ? calibrationLine(offer.factor) : undefined,
              chips: offer ? { values: [offer.adjusted, minutes], labels: [] } : undefined,
            })
          },
        }
      case 'when':
        return {
          label: confirm,
          enabled: selection.when !== null,
          run: () => {
            const start = selection.when
            if (start === null) return
            const label = whenView?.options.find((option) => option.value === start)?.label ?? formatWhen(start)
            setBand({ tone: 'good', title: whenBand(label) })
          },
        }
      case 'budget': {
        // 켠 줄이 지금 미룬 일과 같으면 바뀐 것이 없다. 넘치면 그대로 해 보기, 시간 안이면 계속.
        if (!deferChanged(draft, selection.defer)) {
          if (budgetOf(draft, remainingMinutes).fits) return { label: next, enabled: true, run: () => goNext(session) }
          return {
            label: LABELS.budget.keep,
            enabled: true,
            run: () => setBand({ tone: 'good', title: LABELS.budget.keepTitle, body: LABELS.budget.keepBody }),
          }
        }
        const on = selection.defer.length
        return {
          label: on > 0 ? deferCta(on) : confirm,
          enabled: true,
          run: () => {
            // 띠에 들고 있다가 계속에서 넣는다. 그동안 줄·막대·판은 켠 줄을 뺀 값으로 보인다.
            const result = applyDeferrals(flow, draft, selection.defer)
            const after = budgetOf(result.draft, remainingMinutes)
            setBand({
              tone: 'good',
              title: on > 0 ? LABELS.budget.deferTitle : LABELS.budget.undeferTitle,
              body: after.fits ? deferBand(after.total) : deferOverBand(after.total, after.over),
              deferred: { flow: result.flow, draft: result.draft },
            })
          },
        }
      }
      case 'first':
        return {
          label: confirm,
          enabled: selection.first !== null,
          run: () => {
            if (selection.first === null) return
            const nextDraft = { ...draft, firstKey: selection.first }
            persist(session, nextDraft)
            goNext(session, nextDraft)
          },
        }
      default:
        return null
    }
  })()

  /** 오늘 가능한가: 켠 줄을 미룬 것으로 보고 센다. 띠가 떠 있는 동안은 줄을 그대로 둔다. 서버 문구가 있으면 줄을 보인다. */
  const budgetView = ((): BudgetView | null => {
    if (!session || step?.kind !== 'budget') return null
    const { draft } = session
    const noted = Object.keys(notes).length > 0
    return {
      budget: budgetWith(draft, selection.defer, remainingMinutes),
      rows: budgetRows(draft, selection.defer),
      list: band !== null || noted || showBudgetList(draft, remainingMinutes),
      changed: deferChanged(draft, selection.defer),
      notes,
    }
  })()

  const toggleDeferRow = (key: string) => {
    const active = sessionRef.current
    if (!active) return
    setSelection((previous) => ({ ...previous, defer: toggleDefer(active.draft, previous.defer, key) }))
  }

  /** 줄이기: 켜 둔 미루기를 저장하고 그 일의 어디까지로 간다(띠 없이). */
  const shrink = (key: string) => {
    if (!session || step?.kind !== 'budget' || band !== null || selection.defer.includes(key)) return
    const result = applyShrink(session.flow, session.draft, selection.defer, key)
    persist(session, result.draft)
    enter({ ...session, ...result })
  }

  /** "언제"에 들어갈 칸이 없을 때: 얼마나를 줄이기(그 항목의 얼마나로). 저장하지 않는다. */
  const whenShrink = () => {
    if (!session || step?.kind !== 'when' || band !== null) return
    for (let index = session.flow.at - 1; index >= 0; index -= 1) {
      const candidate = session.flow.steps[index]
      if (candidate.kind === 'time' && candidate.key === step.key) {
        enter({ ...session, flow: goTo(session.flow, index) })
        return
      }
    }
  }

  /** "언제"에 들어갈 칸이 없을 때: 내일로 미루기(저장하고 다음 단계로). 남은 항목이 하나면 없다. */
  const whenDefer =
    session && step?.kind === 'when' && band === null && whenView?.canDefer
      ? () => {
          const result = applyDeferrals(session.flow, session.draft, [...deferredKeys(session.draft), step.key])
          persist(session, result.draft)
          goNext(session, result.draft, result.flow)
        }
      : null

  /** 앞 단계가 있는지. 저장 중이라 지금 돌아갈 수 없어도 참이다(뒤로 키는 그때 흐름을 떠나지 않는다). */
  const hasPreviousStep = session !== null && previousIndex(session.flow, session.draft) !== null
  /** 저장하지 않고 한 단계 돌아간다. 띠·거절 문구·선택을 비우고 그 단계의 저장된 답을 고른 채 들어간다. */
  const canGoBack = hasPreviousStep && finish.status !== 'finishing' && !busy
  const goBack = () => {
    if (!session || !canGoBack) return
    setRejection(null)
    enter({ ...session, flow: flowGoBack(session.flow, session.draft) })
  }

  // 판은 흐름의 지금 답에서 계산한다. 값이 바뀔 때만 새 판(화면은 판이 바뀐 것을 보고 새로 들어간 칸을 밝힌다).
  const confirmed = band !== null
  // 확인하기 전에는 판에 글을 보이지 않으니, 직접 쓰기의 글자마다 판을 새로 만들지 않는다.
  const panelText = confirmed ? answerText : ''
  const panelMinutes = selection.bandMinutes ?? selection.minutes
  const pinned = step?.kind === 'finish' && finish.status === 'done'
  const panel = useMemo(
    (): PlanPanelView =>
      planPanelView({
        zone: session?.today.zoneId ?? 'Asia/Seoul',
        draft: session?.draft ?? EMPTY_DRAFT,
        step,
        pending: pendingAnswer(step, { confirmed, text: panelText, minutes: panelMinutes }),
        picking:
          session && step?.kind === 'pick'
            ? selection.pick.flatMap((key) => session.catalog.filter((entry) => entry.key === key))
            : null,
        deferPreview: step?.kind === 'budget' ? selection.defer : null,
        remainingMinutes,
        pinned,
      }),
    [session, step, confirmed, panelText, panelMinutes, selection.pick, selection.defer, remainingMinutes, pinned],
  )

  return {
    load,
    reload,
    session,
    setSession: (next: Session) => {
      rememberSearched(next)
      setSession(next)
    },
    step,
    item,
    selection,
    setSelection,
    band,
    setBand,
    rejection,
    saveFailed,
    retrySave: () => saverRef.current?.retry(),
    saver: saverRef,
    progress: session ? progressOf(session.flow) : 0,
    count: session ? stepCountOf(session.flow) : { n: 0, m: 0 },
    panel,
    optionsView,
    timeChips: item ? timeChips(item.plannedMinutes ?? item.defaultMinutes) : [],
    whenView,
    whenShrink,
    whenDefer,
    remainingMinutes,
    budgetView,
    toggleDeferRow,
    shrink,
    canGoBack,
    hasPreviousStep,
    goBack,
    cta,
    begin,
    enter,
    finish,
    reopen,
    startFirst,
    busy,
  }
}
