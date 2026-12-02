import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ClientGuardError, getRequestFailureMessage, readFailureMessage } from '@shared/api/errorMessage'
import { useScheduleCache } from '@contexts/ScheduleCacheContext'
import { useToast } from '@contexts/ToastContext'
import { fetchScheduleDetail, startSchedule } from '@features/schedules/api/schedules'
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
  toPlanRequest,
  type DayOpeningPlanView,
  type DayOpeningToday,
  type DraftKind,
  type FinishFailure,
  type FocusRequest,
  type FocusView,
  type Outcome,
  type PickEntryView,
  type PlanBudget,
  type PlanItemView,
  type Ref,
  type SaveFailure,
  type StepRef,
} from '../api/dayOpeningApi'
import { refreshToday } from '../api/dayOpeningQuery'
import { optionsFor, type Option } from '../model/answers'
import { askConsentHere, declinedValue } from '../model/consent'
import { localDateTimeOf } from '../model/format'
import {
  calibrationChips,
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
import { itemOf, refOf, withEdit, type Edit } from '../model/plan'
import { panelFrom, type PlanPanelView } from '../model/planPanel'
import {
  advance,
  afterPick,
  current,
  focusAfter,
  focusNow,
  goBack as stepBack,
  goTo,
  indexOf,
  insertReask,
  previousIndex,
  progressOf,
  reopenFlow,
  resumeFlow,
  startFlow,
  stepCountOf,
  type Flow,
  type FlowContext,
  type Step,
} from '../model/steps'
import { gradeWarmup, type WarmupResult } from '../model/warmup'
import { formatWhen } from '../model/when'
import { createEvaluator } from './dayOpeningEvaluator'
import { currentSaver, startSaver, type DayOpeningSaver } from './dayOpeningSaver'
import { useSuggestions } from './useSuggestions'

/** 단계가 확인한 답을 보이는 띠. 계속에서 그 답을 저장한다(돌아가면 버린다). */
export type Band = {
  tone: 'good' | 'miss'
  title: string
  body?: string
  /** 얼마나의 보정 칩: 서버가 권한 분과 고른 분, 그 이름. */
  chips?: { values: number[]; labels: string[] }
}

/** 단계마다 화면이 들고 있는 답(아직 저장하지 않은 것). 단계가 바뀌면 저장된 계획에서 다시. */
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

/**
 * 흐름이 든 두 계획. `saved`는 마지막 저장 응답(또는 R1)의 계획이고 모든 요청이 이것을 에코한다.
 * `view`는 화면이 그리는 계획이며 저장 전 변경마다 계산 응답으로 바뀐다(`saved`·흐름은 바꾸지 않는다).
 */
export type Session = {
  today: DayOpeningToday
  saved: DayOpeningPlanView
  view: DayOpeningPlanView
  /** 얼마나·언제에 들어설 때의 focus. 단계 동안 칩·보기를 고정한다(판단 5). */
  entry: FocusView | null
  entryState: 'ready' | 'loading' | 'failed'
  flow: Flow
  ctx: FlowContext
  catalog: PickEntryView[]
  finished: boolean
  /** 이번 흐름에서 확인한 어제 다짐의 결과. 돌아오면 고른 채로 보이고, 다시 확인하면 바뀐 것만 보낸다. */
  yesterdayAnswers: Record<number, Exclude<Outcome, 'NONE'>>
}

/** 오늘 가능한가의 한 줄. 값은 모두 서버 계획에서 읽는다. */
export type BudgetRow = {
  key: string
  kind: DraftKind
  title: string
  minutes: number
  scheduleStart: string | null
  /** 켠 줄(내일로 미룰 것). */
  deferred: boolean
  /** 서버가 미룰 수 없다고 한 켜지 않은 줄(마지막 한 줄). */
  locked: boolean
  /** 얼마나를 묻는 켜지 않은 줄(판단 21). */
  shrinkable: boolean
}

export type BudgetStepView = {
  budget: PlanBudget
  rows: BudgetRow[]
  list: boolean
  changed: boolean
  notes?: Readonly<Record<string, string>>
}

/** "언제" 단계가 그리는 것. 보기가 없으면 얼마나를 줄이거나 미룬다(`canDefer`는 서버 값). */
export type WhenView = { options: { value: string; label: string }[]; canDefer: boolean }

/** 첫 일 시작하기가 갈 곳. 일정을 시작했거나(이미 실행 중이어도) 일정이 없으면 오늘 화면, 일정 없는 할 일은 그 작업 상세. */
export type FirstTarget = { to: 'today' } | { to: 'task'; taskId: number }

/** 마무리(R4). `celebrate`는 이번에 마쳤을 때만(마친 날을 다시 열면 축하 없이). */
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

type LoadState = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready' }

/** 저장 응답 뒤 흐름을 세운다(저장된 계획은 이미 응답으로 바뀌어 있다). */
type AfterSave = (saved: Session, plan: DayOpeningPlanView) => Session

/** 응답을 잃은 저장 지점. 다시 시도가 되면 이어서 다음 단계로 간다. */
type PendingSave = {
  saver: DayOpeningSaver
  body: object
  /** 보낼 때의 흐름. 응답이 왔을 때 흐름이 다르면(잃은 뒤 돌아가 다시 시도) 저장된 계획만 바꾸고 그 자리에 머문다. */
  flow: Flow
  after: AfterSave
  then?: (next: Session) => void
}

const STARTABLE = new Set(['NOT_STARTED', 'SUSPENDED'])

/** 지금 계정의 저장 줄. 보내기 전에 계정을 다시 보아 로그아웃·다른 계정 로그인 뒤에는 쌓인 것을 보내지 않는다. */
const startSaverFor = (date: string, version: number): DayOpeningSaver =>
  startSaver({ account: currentAccountScope(), date, version, accountNow: currentAccountScope })

/** 세션이 없을 때 판이 그리는 빈 계획. */
const EMPTY_PLAN: DayOpeningPlanView = {
  items: [],
  first: null,
  picked: null,
  panel: { rows: [], firstTime: null, untimedFrom: null, focusIndex: null, deferred: [] },
  budget: { selectedMinutes: 0, capacityMinutes: 0, overMinutes: 0, fits: true, deferChanged: false, showList: false },
  focus: null,
  finish: { ready: false, blocking: [] },
  reask: [],
  resume: null,
  limits: { max: 8, count: 0, full: false },
}

const ITEM_KEY = /^[ts]:[1-9]\d*$/

const soundRef = (ref: StepRef | null): boolean =>
  ref === null || ref.step === 'BUDGET' || ref.step === 'FIRST' || (ref.key !== null && ITEM_KEY.test(ref.key))

/**
 * 흐름이 세울 수 있는 계획인가: 항목·첫 순서의 키 모양과 다시 묻기·이어 하기의 항목 단계에 키가 있는지만 본다.
 * 아니면 단계를 세우다 화면이 깨지므로, 서버 값이 들어오는 곳(R1·저장·계산 응답)에서 먼저 거른다.
 */
const soundPlan = (plan: DayOpeningPlanView): boolean =>
  plan.items.every((item) => ITEM_KEY.test(item.key)) &&
  (plan.first === null || ITEM_KEY.test(plan.first.key)) &&
  plan.reask.every(soundRef) &&
  soundRef(plan.resume)

const keyOf = (step: Step | null): string | undefined => (step && 'key' in step ? step.key : undefined)

const focusStepOf = (step: Step): 'TIME' | 'WHEN' | null =>
  step.kind === 'time' ? 'TIME' : step.kind === 'when' ? 'WHEN' : null

/** 그 단계에 맞는 focus(같은 키와 단계)가 계획에 있으면 그것. */
const entryFrom = (plan: DayOpeningPlanView, step: Step): FocusView | null => {
  const wanted = focusStepOf(step)
  const key = keyOf(step)
  const focus = plan.focus
  return wanted !== null && focus !== null && focus.key === key && focus.step === wanted ? focus : null
}

const deferredKeysOf = (plan: DayOpeningPlanView): string[] => plan.items.filter((item) => item.deferred).map((item) => item.key)

/** 회원이 켠 줄이 저장된 미룸과 같은 집합인가(화면 상태: 저장할 편집이 있는지). */
const sameKeys = (a: readonly string[], b: readonly string[]): boolean =>
  a.length === b.length && a.every((key) => b.includes(key))

const activeOf = (plan: DayOpeningPlanView): PlanItemView[] => plan.items.filter((item) => !item.deferred)

/** 판단 9: 고르기에 들어설 때의 눌림. 저장된 항목이 있으면 그 가운데 미루지 않은 것, 없으면 서버의 `pickInitial`. */
const pickedKeysFor = (session: Session): string[] =>
  session.saved.items.length > 0
    ? activeOf(session.saved).map((item) => item.key)
    : session.today.pickInitial.map((ref) => ref.key).filter((key) => ITEM_KEY.test(key))

/** 단계에 들어설 때의 답: 저장된 계획의 답을 고른 채로. */
const selectionFor = (session: Session): Selection => {
  const step = current(session.flow)
  const item = itemOf(session.saved, keyOf(step))
  switch (step.kind) {
    case 'pick':
      return { ...EMPTY_SELECTION, pick: pickedKeysFor(session) }
    case 'why':
      return { ...EMPTY_SELECTION, choice: item?.impact ? { text: item.impact, source: item.impactSource ?? 'TYPED' } : null }
    case 'done':
      return {
        ...EMPTY_SELECTION,
        choice: item?.doneCondition ? { text: item.doneCondition, source: item.doneConditionSource ?? 'TYPED' } : null,
      }
    case 'time':
      return { ...EMPTY_SELECTION, minutes: item ? item.minutes : null }
    case 'when':
      return { ...EMPTY_SELECTION, when: session.entry?.selected ?? null }
    case 'budget':
      return { ...EMPTY_SELECTION, defer: deferredKeysOf(session.saved) }
    case 'first':
      return { ...EMPTY_SELECTION, first: session.saved.first?.key ?? null }
    case 'yesterday':
      return { ...EMPTY_SELECTION, yesterday: session.yesterdayAnswers }
    default:
      return EMPTY_SELECTION
  }
}

/** 확인한 왜·끝의 글과 출처. 직접 쓴 글이 고른 선택지보다 앞선다. */
const answerOf = (selection: Selection): { text: string; source: Option['source'] } => {
  const typed = selection.typed.trim()
  return typed ? { text: typed, source: 'TYPED' } : { text: selection.choice?.text ?? '', source: selection.choice?.source ?? 'TYPED' }
}

/** "언제"의 보기: 들어설 때 받은 서버 보기에 이름만 붙인다. */
const whenChoicesOf = (entry: FocusView | null, zone: string, now: number): WhenView | null => {
  if (!entry || entry.options === null) return null
  const nowLocal = localDateTimeOf(now, zone)
  return {
    options: entry.options.map((value) => ({ value, label: formatWhen(value, nowLocal) })),
    canDefer: entry.canDefer,
  }
}

/** 오늘 가능한가의 줄: 화면이 켠 줄과 서버 계획의 값. */
const budgetRowsOf = (view: DayOpeningPlanView, on: readonly string[]): BudgetRow[] =>
  view.items.map((item) => {
    const deferred = on.includes(item.key)
    return {
      key: item.key,
      kind: item.kind,
      title: item.title,
      minutes: item.minutes,
      scheduleStart: item.scheduleStart,
      deferred,
      locked: !item.deferrable && !deferred,
      shrinkable: item.asks.includes('TIME') && !deferred,
    }
  })

/** 판단 15: 마무리에 싣는 할 일 version. 미루지 않은 NEW·MOVE 가운데 서버가 version을 준 것. */
const taskVersionsOf = (plan: DayOpeningPlanView): { taskId: number; expectedVersion: number }[] =>
  activeOf(plan).flatMap((item) =>
    (item.kind === 'NEW' || item.kind === 'MOVE') && item.taskId !== null && item.taskVersion !== null
      ? [{ taskId: item.taskId, expectedVersion: item.taskVersion }]
      : [],
  )

/**
 * R3의 id: 할 일이 있는 항목(할 일 항목과 할 일이 붙은 오늘 일정)은 할 일 id로, 할 일 없는 일정 항목만 일정 id로 묻는다.
 * 서버는 `scheduleIds`에서 할 일 없는 일정만 받는다(ADR-0039 §5).
 */
const suggestionIdsOf = (plan: DayOpeningPlanView): { taskIds: number[]; scheduleIds: number[] } => {
  const active = activeOf(plan)
  return {
    taskIds: active.flatMap((item) => (item.taskId !== null ? [item.taskId] : [])),
    scheduleIds: active.flatMap((item) => (item.taskId === null && item.scheduleId !== null ? [item.scheduleId] : [])),
  }
}

/** 판단 14: 마무리 409의 항목(`itemId`)이 가리키는 키. 다시 읽은 계획의 `itemId`로 찾고, 초안 차례로 둔다. */
const failedKeysOf = (plan: DayOpeningPlanView, failed: { itemId: number; message: string }[]): Map<string, string> => {
  const keys = new Map<string, string>()
  for (const item of plan.items) {
    const hit = failed.find((entry) => item.itemId !== null && entry.itemId === item.itemId)
    if (hit) keys.set(item.key, hit.message)
  }
  return keys
}

/** 새로 읽은 R1로 흐름을 세운다: 기록이 없으면 처음부터, 진행 중이면 서버 `resume`에서, 마친 날이면 마무리. */
export const sessionFrom = (today: DayOpeningToday): Session => {
  if (!soundPlan(today.plan)) throw new ClientGuardError(LABELS.todayCard.failed)
  const account = currentAccountScope()
  const declined = readText(accountStorageKey(STORAGE_KEYS.dayOpeningAiDeclined, account))
  const catalog = today.pickCatalog.filter((entry) => ITEM_KEY.test(entry.key))
  const { consent } = today.suggestions
  const ctx: FlowContext = {
    hasYesterday: today.yesterdayPending.length > 0,
    hasWarmup: today.warmup !== null,
    askConsent: askConsentHere(consent.ask, consent.currentVersion, declined, account, DAY_OPENING_DISCLOSURE_VERSION),
    preselectedCount: catalog.filter((entry) => entry.preselected).length,
  }
  const base = {
    today,
    saved: today.plan,
    view: today.plan,
    entry: null,
    entryState: 'ready' as const,
    catalog,
    yesterdayAnswers: {},
  }
  const opening = today.opening
  if (!opening) return { ...base, flow: startFlow(ctx), ctx, finished: false }
  const resumed = { ...ctx, askConsent: false }
  const flow = resumeFlow(today.plan, resumed)
  const finished = opening.finishedAt !== null
  return {
    ...base,
    ctx: resumed,
    finished,
    flow: finished ? { ...flow, at: flow.steps.length - 1, shownProgress: 100 } : flow,
  }
}

/** 저장 응답의 다시 묻기를 지금 뒤에 끼우고 한 단계 간다(판단 11·12). */
const advanceAfterSave: AfterSave = (saved, plan) => ({ ...saved, flow: advance(insertReask(saved.flow, plan.reask), plan) })

/**
 * 하루 열기 흐름의 상태: 단계, 두 계획(`saved`·`view`), 단계의 답, 띠, 저장 줄, 계산 줄, R3.
 * 규칙은 서버에 있다. 여기서는 서버 값을 그리고, 회원이 바꾼 값을 에코하고, 단계를 옮긴다.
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
  /** 저장 지점의 응답을 기다리는 중. 단추와 뒤로 가기를 막는다. */
  const [saving, setSaving] = useState(false)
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
  // 응답·누름은 렌더를 기다리지 않고 지금 값을 읽어야 해서, 세션·선택·띠는 바꿀 때 ref에도 넣는다.
  const sessionRef = useRef<Session | null>(null)
  const selectionRef = useRef<Selection>(EMPTY_SELECTION)
  const bandRef = useRef<Band | null>(null)
  const savingRef = useRef(false)
  /** 마지막 계산이 실패했는가. 그때 얼마나의 띠는 보정 칩 없이 뜬다(판단 7). */
  const evaluateFailedRef = useRef(false)
  /** 계산이 거절한 문구(판단 10). 다음 계산이 되면 걷는다. */
  const evaluateRejectionRef = useRef<string | null>(null)
  const pendingSaveRef = useRef<PendingSave | null>(null)
  const handlersRef = useRef<{ onPlan: (plan: DayOpeningPlanView) => void; onFailure: (failure: SaveFailure) => void }>({
    onPlan: () => {},
    onFailure: () => {},
  })
  const [evaluator] = useState(() =>
    createEvaluator({
      saver: () => saverRef.current,
      onPlan: (plan) => handlersRef.current.onPlan(plan),
      onFailure: (failure) => handlersRef.current.onFailure(failure),
    }),
  )

  const commit = useCallback((next: Session | null) => {
    sessionRef.current = next
    setSession(next)
  }, [])
  const select = useCallback((next: Selection) => {
    selectionRef.current = next
    setSelection(next)
  }, [])
  const showBand = useCallback((next: Band | null) => {
    bandRef.current = next
    setBand(next)
  }, [])
  const markSaving = useCallback((value: boolean) => {
    savingRef.current = value
    setSaving(value)
  }, [])

  /** 얼마나·언제에 들어설 때 맞는 focus가 없으면 계산으로 받는다(판단 6). 그동안 칩·보기는 기다린다. */
  const requestEntry = useCallback(
    (target: Session) => {
      const step = current(target.flow)
      const focus = focusNow(step, itemOf(target.saved, keyOf(step)))
      if (!focus) {
        commit({ ...target, entryState: 'failed' })
        return
      }
      evaluator.request(toPlanRequest(target.saved, target.today.date, { focus }))
    },
    [evaluator, commit],
  )

  /**
   * 단계에 들어선다: 계산 줄을 비우고 판을 저장된 계획으로 되돌리고, 답을 저장된 계획에서 고른 채로 둔다.
   * 고르기면 골라 둔 것으로 계산하고(판단 8), 얼마나·언제면 들어설 때의 focus를 잡는다(판단 5·6).
   */
  const enter = useCallback(
    (next: Session) => {
      evaluator.reset()
      evaluateFailedRef.current = false
      evaluateRejectionRef.current = null
      const step = current(next.flow)
      const entry = entryFrom(next.saved, step)
      const entered: Session = {
        ...next,
        view: next.saved,
        entry,
        entryState: focusStepOf(step) === null || entry !== null ? 'ready' : 'loading',
      }
      commit(entered)
      const chosen = selectionFor(entered)
      select(chosen)
      showBand(null)
      if (entered.entryState === 'loading') requestEntry(entered)
      else if (step.kind === 'pick' && chosen.pick.length > 0) {
        evaluator.request(toPlanRequest(entered.saved, entered.today.date, { picking: chosen.pick.map(refOf) }))
      } else if (step.kind === 'budget') {
        // R12: 저장 응답의 막대(`deferChanged`·`showList`)는 그 저장 전 초안과 견준 값이다. 들어설 때 편집 없이 계산해 저장된 초안과
        // 견준 막대를 그린다. 응답은 `view`만 바꾼다(판단 3). 실패하면 저장된 막대를 둔다(판단 10).
        evaluator.request(toPlanRequest(entered.saved, entered.today.date, {}))
      }
    },
    [evaluator, commit, select, showBand, requestEntry],
  )

  const askSuggestions = useCallback(
    (next: Session) => {
      const { taskIds, scheduleIds } = suggestionIdsOf(next.saved)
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
      markSaving(false)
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
    [enter, askSuggestions, markSaving],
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

  /** 충돌·날짜 바뀜(R4·R4b): 서버 문구를 한 번 알리고 새 기록으로 다시 세운다. */
  const restartFrom = useCallback(
    (message: string) => {
      addToast(message, 'info')
      // `begin`이 그릴 수 없는 계획으로 던져도 같은 길로 알린다(then의 두 번째 인자는 첫 처리기의 throw를 받지 않는다).
      refreshToday(dayKey)
        .then((today) => {
          begin(today)
        })
        // 다시 읽기가 실패하면 죽은 화면에 두지 않고 불러오기 실패 화면으로 둔다(다시 시도가 R1을 새로 읽는다, 다시 정하기와 같다).
        .catch((error: unknown) => setLoad({ status: 'error', message: getRequestFailureMessage(error, LABELS.todayCard.failed) }))
    },
    [addToast, dayKey, begin],
  )

  // 저장 줄: 충돌·날짜 바뀜은 서버 문구를 한 번 알리고 새 기록으로 다시 세운다. 규칙 위반은 그 단계에 서버 문구를 보인다.
  useEffect(() => {
    const saver = saverRef.current
    if (!saver) return
    saver.setOnEffect((effect) => {
      addToast(effect.message, 'info')
      // `begin`이 그릴 수 없는 계획으로 던져도 같은 길로 알린다(then의 두 번째 인자는 첫 처리기의 throw를 받지 않는다).
      refreshToday(dayKey)
        .then((today) => {
          begin(today)
        })
        // 다시 읽기가 실패하면 죽은 화면에 두지 않고 불러오기 실패 화면으로 둔다(다시 시도가 R1을 새로 읽는다, 다시 정하기와 같다).
        .catch((error: unknown) => setLoad({ status: 'error', message: getRequestFailureMessage(error, LABELS.todayCard.failed) }))
    })
    const sync = () => {
      const state = saver.state()
      setSaveFailed(state.status === 'failed' && state.failure?.kind === 'lost')
      const failure = state.failure
      if (failure && failure.kind === 'rejected' && seenFailure.current !== failure) {
        seenFailure.current = failure
        const active = sessionRef.current
        // 같은 단계면 회원이 고른 값을 두고(다시 고칠 수 있게) 띠만 걷는다. 마무리에서 기다리던 것이면 그 단계로 돌아간다.
        if (active && active.flow.at === savedAtRef.current) {
          showBand(null)
          // 회원이 고쳐 다음 계산이 성공하면 계산의 거절 줄처럼 지운다(들어설 때의 계산이 곧바로 지우지 않게 같은 단계에서만).
          evaluateRejectionRef.current = failure.message
        } else if (active) enter({ ...active, flow: { ...active.flow, at: savedAtRef.current } })
        // 마무리에서 기다리던 중이었으면 그 결과는 버린다. 고친 뒤 다시 마무리에 오면 새로 마친다.
        setFinish((previous) => (previous.status === 'done' ? previous : { status: 'idle' }))
        setRejection(failure.message)
      }
    }
    const stop = saver.subscribe(sync)
    return () => {
      stop()
    }
  }, [saverEpoch, dayKey, addToast, begin, enter, showBand])

  useEffect(
    () => () => {
      // 페이지가 사라져도 보내던 저장은 끝까지 간다. 결과를 들을 곳만 떼어 내고 계산은 버린다.
      saverRef.current?.setOnEffect(null)
      evaluator.reset()
    },
    [evaluator],
  )

  // 계산 응답은 `view`만 바꾼다(판단 3). 들어설 때의 focus를 기다리던 단계면 그것도 잡는다.
  const onPlan = useCallback(
    (plan: DayOpeningPlanView) => {
      const active = sessionRef.current
      if (!active) return
      const step = current(active.flow)
      const waiting = active.entryState !== 'ready'
      if (!soundPlan(plan)) {
        // 그릴 수 없는 응답은 잃은 응답처럼 둔다.
        evaluateFailedRef.current = true
        if (waiting) commit({ ...active, entryState: 'failed' })
        return
      }
      evaluateFailedRef.current = false
      const entry = waiting ? entryFrom(plan, step) : active.entry
      commit({ ...active, view: plan, entry, entryState: waiting ? (entry ? 'ready' : 'failed') : active.entryState })
      if (waiting && entry && step.kind === 'when' && selectionRef.current.when === null) {
        select({ ...selectionRef.current, when: entry.selected })
      }
      if (step.kind === 'pick' && plan.picked !== null) {
        select({ ...selectionRef.current, pick: plan.picked.map((ref) => ref.key) })
      }
      const shown = evaluateRejectionRef.current
      if (shown !== null) {
        evaluateRejectionRef.current = null
        setRejection((previous) => (previous === shown ? null : previous))
      }
    },
    [commit, select],
  )

  // 판단 10: 400은 서버 문구를 거절 줄에, 충돌·마친 날·날짜 바뀜은 한 번 알리고 다시 읽기, 잃은 응답은 조용히 둔다.
  const onFailure = useCallback(
    (failure: SaveFailure) => {
      if (failure.kind === 'conflict' || failure.kind === 'day-changed') {
        restartFrom(failure.message)
        return
      }
      evaluateFailedRef.current = true
      const active = sessionRef.current
      if (active && active.entryState === 'loading') commit({ ...active, entryState: 'failed' })
      if (failure.kind === 'rejected') {
        evaluateRejectionRef.current = failure.message
        setRejection(failure.message)
      }
    },
    [restartFrom, commit],
  )

  useEffect(() => {
    handlersRef.current = { onPlan, onFailure }
  }, [onPlan, onFailure])

  /** 저장된 계획에 회원이 바꾼 한 칸을 넣어 계산한다(저장 전 변경). */
  const evaluateEdit = (active: Session, edit: Edit | null, extras: { picking?: Ref[]; focus?: FocusRequest } = {}) =>
    evaluator.request(toPlanRequest(withEdit(active.saved, edit), active.today.date, extras))

  /** 저장 지점의 응답을 기다린다. 이 본문의 응답이 오면 저장된 계획을 바꾸고 다음 단계로, 잃으면 다시 시도를 기다린다. */
  const awaitSave = useCallback(
    async (pending: PendingSave) => {
      const { saver, body, flow, after, then } = pending
      markSaving(true)
      await saver.whenIdle()
      // 그사이 다시 읽어 새 줄로 세웠으면 그 흐름을 건드리지 않는다.
      if (saverRef.current !== saver) return
      markSaving(false)
      const state = saver.state()
      if (state.status !== 'saved' || state.plan === null || state.lastSent !== body) {
        pendingSaveRef.current = state.failure?.kind === 'lost' ? pending : null
        return
      }
      pendingSaveRef.current = null
      const active = sessionRef.current
      if (!active) return
      if (!soundPlan(state.plan)) {
        restartFrom(LABELS.todayCard.failed)
        return
      }
      if (active.flow !== flow) {
        // 응답을 잃은 뒤 돌아가 다시 시도한 저장: 저장된 계획은 이 응답이 되고(다음 요청이 에코한다), 회원은 지금 단계에 머문다.
        commit({ ...active, saved: state.plan, view: state.plan })
        return
      }
      setRejection(null)
      setNotes({})
      const next = after({ ...active, saved: state.plan }, state.plan)
      enter(next)
      then?.(next)
    },
    [markSaving, restartFrom, enter, commit],
  )

  /** 저장 지점(R2): 같은 편집을 저장하고, 응답을 기다린 뒤 `after`로 흐름을 세운다(낙관적 다음 화면 없음). */
  const savePoint = (
    edit: Edit | null,
    extras: { picking?: Ref[]; focus?: FocusRequest; shrink?: Ref },
    after: AfterSave = advanceAfterSave,
    then?: (next: Session) => void,
  ) => {
    const active = sessionRef.current
    const saver = saverRef.current
    if (!active || !saver || savingRef.current) return
    const body = toPlanRequest(withEdit(active.saved, edit), active.today.date, extras)
    savedAtRef.current = active.flow.at
    setRejection(null)
    setNotes({})
    // 판단 2: 보내는 중인 계산은 이 저장 앞의 version이라 저장이 먼저 닿으면 자기 저장과 부딪친다(G5). 저장 응답이 판을 바꾸므로 버린다.
    evaluator.reset()
    evaluateRejectionRef.current = null
    pendingSaveRef.current = null
    saver.change(body)
    void awaitSave({ saver, body, flow: active.flow, after, then })
  }

  const retrySave = () => {
    const saver = saverRef.current
    if (!saver) return
    saver.retry()
    if (saver.state().inFlight === null) return
    // 다시 보내는 저장도 보내는 중인 계산을 앞지를 수 있다(판단 2). 계산을 버리고, 들어설 보기를 기다리던 단계면 저장 뒤 version으로 다시 묻는다.
    evaluator.reset()
    evaluateRejectionRef.current = null
    const active = sessionRef.current
    if (active?.entryState === 'loading') requestEntry(active)
    const pending = pendingSaveRef.current
    if (pending && pending.saver === saver) void awaitSave(pending)
  }

  const goNext = useCallback(
    (active: Session, flow: Flow = active.flow) => {
      // 마무리 거절 문구(띠·줄 아래)는 그 단계에만 둔다. 다음 단계로 가져가지 않는다.
      setRejection(null)
      setNotes({})
      enter({ ...active, flow: advance(flow, active.saved) })
    },
    [enter],
  )

  /** 마무리 409 `ANSWER_MISSING`(판단 13): 다시 읽어 서버가 준 이어 할 단계로 가고 서버 문구를 거절 줄에 보인다. */
  const recoverAnswer = useCallback(
    (message: string) => {
      refreshToday(dayKey)
        .then((today) => {
          begin(today)
          setRejection(message)
        })
        .catch((error: unknown) => setFinish({ status: 'failed', message: getRequestFailureMessage(error, LABELS.todayCard.failed) }))
    },
    [dayKey, begin],
  )

  /**
   * 일정을 만들지 못한 마무리(409). R1을 다시 읽어 세우고 저절로 다시 보내지 않는다. 항목은 다시 읽은 `plan.items`의 `itemId`로 찾는다.
   * - 칸이 찼다(`SLOT_TAKEN`): 첫 해당 항목의 "언제"로(보기는 계산으로 받는다, 판단 14). 서버 문구는 띠로.
   * - 일정을 만들 수 없다(`NOT_SCHEDULABLE`): 확인 단계로, 그 줄 아래에 항목별 문구. 서버 문구는 띠로.
   * - 협업 할 일이 바뀌었다(`TASK_CHANGED`): 토스트 한 번, 최신 계획으로 확인 단계로.
   */
  const recoverFinish = useCallback(
    (failure: Extract<FinishFailure, { kind: 'schedule' }>) => {
      refreshToday(dayKey)
        .then((today) => {
          let keys = new Map<string, string>()
          begin(today, (next) => {
            keys = failedKeysOf(next.saved, failure.items)
            if (failure.code === 'SLOT_TAKEN') {
              const [key] = keys.keys()
              const at = key === undefined ? -1 : indexOf(next.flow, 'when', key)
              return at >= 0 ? { ...next, flow: goTo(next.flow, at) } : next
            }
            return { ...next, flow: goTo(next.flow, indexOf(next.flow, 'budget')) }
          })
          if (failure.code === 'TASK_CHANGED') {
            addToast(failure.message, 'info')
            return
          }
          setRejection(failure.message)
          if (failure.code === 'NOT_SCHEDULABLE') setNotes(Object.fromEntries(keys))
        })
        .catch((error: unknown) => setFinish({ status: 'failed', message: getRequestFailureMessage(error, LABELS.todayCard.failed) }))
    },
    [dayKey, begin, addToast],
  )

  /** 마무리(판단 13·15): 서버가 마칠 수 있다고 할 때만 저장 줄이 빈 뒤 마친다. 성공해야 축하로 간다. */
  const finishDay = useCallback(async () => {
    const active = sessionRef.current
    const saver = saverRef.current
    if (!active || !saver) return
    if (!active.saved.finish.ready) {
      enter({ ...active, flow: resumeFlow(active.saved, active.ctx) })
      return
    }
    const before = saver.state().failure
    setFinish({ status: 'finishing' })
    await saver.whenIdle()
    const state = saver.state()
    if (state.stopped) return
    // 기다리는 동안 거절된 저장은 저장 줄이 그 단계로 돌려보냈다(마무리 상태는 그때 처음으로 돌린다).
    if (state.failure?.kind === 'rejected' && state.failure !== before) return
    if (state.status === 'failed' && state.failure) {
      setFinish({ status: 'failed', message: state.failure.message })
      return
    }
    const latest = sessionRef.current ?? active
    try {
      const response = await finishDayOpening({
        date: latest.today.date,
        expectedVersion: state.version,
        taskVersions: taskVersionsOf(latest.saved),
      })
      setFinish({
        status: 'done',
        version: response.version,
        celebrate: true,
        from: latest.today.streak.current,
        to: response.streak.current,
        bumped: response.streakBumped,
      })
      const done = sessionRef.current
      if (done) commit({ ...done, finished: true, today: { ...done.today, streak: response.streak } })
      refreshToday(dayKey).then(
        (today) => {
          const shown = sessionRef.current
          if (shown) commit({ ...shown, today })
        },
        () => {},
      )
    } catch (error) {
      const failure = classifyFinishError(error)
      if (failure.kind === 'schedule') {
        recoverFinish(failure)
        return
      }
      if (failure.kind === 'answer-missing') {
        recoverAnswer(failure.message)
        return
      }
      if (failure.kind === 'conflict' || failure.kind === 'day-changed') {
        restartFrom(failure.message)
        return
      }
      setFinish({ status: 'failed', message: failure.message })
    }
  }, [dayKey, enter, commit, restartFrom, recoverFinish, recoverAnswer])

  /** 마친 날의 다시 정하기(R4b): 저장된 답을 모두 고른 채 고르기부터. */
  const reopen = useCallback(async () => {
    const active = sessionRef.current
    if (!active || finish.status !== 'done') return
    setBusy(true)
    try {
      let version: number
      try {
        version = (await reopenDayOpening({ date: active.today.date, expectedVersion: finish.version })).version
      } catch (error) {
        const failure = classifySaveError(error)
        if (failure.kind === 'conflict' || failure.kind === 'day-changed') restartFrom(failure.message)
        else addToast(failure.message, 'error')
        return
      }
      try {
        // 다시 정하기는 시작 전 일정의 시작·분을 달력 값에 맞춘다(계약 규칙 6). 옛 계획을 에코하면 그것을 덮으므로 R1을 다시 읽는다.
        const today = await refreshToday(dayKey)
        const fresh = sessionFrom(today)
        saverRef.current?.setOnEffect(null)
        saverRef.current = startSaverFor(today.date, today.opening?.version ?? version)
        setSaverEpoch((n) => n + 1)
        setSaveFailed(false)
        setRejection(null)
        setNotes({})
        setFinish({ status: 'idle' })
        const ctx = { ...fresh.ctx, askConsent: false }
        enter({ ...fresh, finished: false, ctx, flow: reopenFlow(fresh.saved, ctx) })
      } catch (error) {
        // 기록은 이미 다시 열렸다. 옛 계획으로 잇지 않고 불러오기 실패 화면으로 둔다(다시 시도가 R1을 새로 읽어 이어 하기로 세운다).
        setLoad({ status: 'error', message: getRequestFailureMessage(error, LABELS.todayCard.failed) })
      }
    } finally {
      setBusy(false)
    }
  }, [dayKey, finish, enter, restartFrom, addToast])

  /**
   * 첫 일 시작하기(판단 20): `saved.first`, 없으면 판의 첫 줄의 일정을 기존 일정 시작 경로로 시작한다. 할 일 항목의 일정은
   * 마무리가 만든 것이라 새로 읽은 기록(`opening.items`)에서 `itemId`로 찾는다. 실패하면 알리고 null. 보내는 중에 다시 부르면 null.
   */
  const startFirst = useCallback(async (): Promise<FirstTarget | null> => {
    const active = sessionRef.current
    if (!active || startingRef.current) return null
    const first = itemOf(active.saved, active.saved.first?.key ?? active.saved.panel.rows[0]?.key)
    if (!first) return { to: 'today' }
    startingRef.current = true
    setStarting(true)
    try {
      const today = await refreshToday(dayKey)
      const record = first.itemId === null ? undefined : today.opening?.items.find((candidate) => candidate.id === first.itemId)
      const scheduleId = (first.kind === 'SCHEDULE' ? first.scheduleId : null) ?? record?.scheduleId ?? null
      if (scheduleId === null) return first.taskId !== null ? { to: 'task', taskId: first.taskId } : { to: 'today' }
      // 마무리가 만들거나 옮긴 일정은 version이 바뀌었으니 새로 읽어 그 version과 상태로 시작한다.
      const detail = await fetchScheduleDetail(scheduleId)
      if (STARTABLE.has(detail.state)) {
        const started = await startSchedule(scheduleId, undefined, detail.version)
        upsertSchedule(started)
        setActiveSchedule(started.id)
        dispatchScheduleChanged({ scheduleId: started.id, reason: 'state-mutated', payload: { state: started.state } })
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
  const item = session ? itemOf(session.saved, keyOf(step)) : undefined
  const entryReady = session?.entryState === 'ready'

  const optionsView = useMemo(() => {
    if (!step || !item || (step.kind !== 'why' && step.kind !== 'done')) return null
    return optionsFor(suggestions, item, step.kind === 'why' ? 'impact' : 'doneCondition', selection.choice)
  }, [step, item, suggestions, selection.choice])

  const entry = session?.entry ?? null
  const zone = session?.today.zoneId ?? 'Asia/Seoul'
  const whenView = useMemo(
    () => (step?.kind === 'when' && entryReady ? whenChoicesOf(entry, zone, Date.now()) : null),
    [step?.kind, entryReady, entry, zone],
  )
  const chips = step?.kind === 'time' && entryReady ? (entry?.chips ?? null) : null

  /**
   * 오늘 가능한가의 계속: 켠 줄이 저장된 미룸과 다르면 단추 모양과 상관없이 그대로 저장한다(서버가 판단한다, 판단 22).
   * 계산이 거절됐거나 응답을 잃어 판이 앞 값이어도 회원이 켠 줄을 버리지 않는다. 같으면 저장 없이 다음 단계로.
   */
  const continueBudget = (active: Session) => {
    const keys = selectionRef.current.defer
    if (sameKeys(keys, deferredKeysOf(active.saved))) goNext(active)
    else savePoint({ kind: 'defer', keys }, {})
  }

  /** 계산을 기다린 뒤 한다(판단 7). 그사이 단계가 바뀌었으면 하지 않는다. */
  const afterEvaluate = (act: (active: Session) => void) => {
    const flowAtPress = sessionRef.current?.flow
    const run = () => {
      const active = sessionRef.current
      if (active && active.flow === flowAtPress) act(active)
    }
    if (evaluator.pending()) void evaluator.whenSettled().then(run)
    else run()
  }

  const cta = ((): CtaView | null => {
    if (!session || !step) return null
    const { today } = session
    const confirm = LABELS.common.confirm
    const next = LABELS.common.next
    if (step.kind === 'finish') {
      if (finish.status === 'failed')
        return {
          label: LABELS.common.retry,
          enabled: true,
          run: () => {
            saverRef.current?.retry()
            setFinish({ status: 'idle' })
          },
        }
      return { label: LABELS.finish.startFirst, enabled: finish.status === 'done' && !starting, run: () => {}, secondary: null }
    }
    if (band) {
      return {
        label: next,
        enabled: !saving,
        run: () => {
          const active = sessionRef.current
          if (!active) return
          const chosen = selectionRef.current
          const focusItem = item
          if ((step.kind === 'why' || step.kind === 'done') && focusItem) {
            const { text, source } = answerOf(chosen)
            const field = step.kind === 'why' ? 'impact' : 'doneCondition'
            savePoint({ kind: 'answer', key: step.key, field, text, source }, { focus: focusAfter(active.flow, focusItem) })
            return
          }
          if (step.kind === 'time' && focusItem) {
            const minutes = chosen.bandMinutes ?? chosen.minutes
            if (minutes === null) return
            savePoint({ kind: 'minutes', key: step.key, minutes }, { focus: focusAfter(active.flow, focusItem) })
            return
          }
          if (step.kind === 'when' && focusItem) {
            if (chosen.when === null) return
            savePoint({ kind: 'start', key: step.key, start: chosen.when }, { focus: focusAfter(active.flow, focusItem) })
            return
          }
          if (step.kind === 'budget') {
            continueBudget(active)
            return
          }
          goNext(active)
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
                const previous = sessionRef.current
                if (!previous || previous.yesterdayAnswers[Number(itemId)] !== outcome) return
                const rest = { ...previous.yesterdayAnswers }
                delete rest[Number(itemId)]
                commit({ ...previous, yesterdayAnswers: rest })
              })
            }
            commit({ ...session, yesterdayAnswers: { ...selection.yesterday } })
            showBand({ tone: 'good', title: LABELS.yesterday.bandTitle, body: LABELS.yesterday.bandBody })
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
            select({ ...selectionRef.current, warmupResult: result })
            showBand({ tone: result.tone, title: result.title, body: result.body })
          },
        }
      case 'pick':
        return {
          label: pickCta(selection.pick.length),
          enabled: selection.pick.length > 0 && !saving,
          run: () => {
            const picked = selectionRef.current.pick
            if (picked.length === 0) return
            savePoint(
              null,
              { picking: picked.map(refOf) },
              (saved, plan) => ({ ...saved, flow: afterPick(saved.flow, plan, saved.ctx) }),
              // 동의는 답했을 때만 끈다. 동의 단계에서 고르기로 돌아와 다시 골라도 동의를 다시 묻는다.
              (entered) => {
                if (current(entered.flow).kind !== 'consent') askSuggestions(entered)
              },
            )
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
              commit(answered)
              showBand({ tone: 'good', title: LABELS.consent.declinedTitle, body: LABELS.consent.declinedBody })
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
      case 'done': {
        const { text, source } = answerOf(selection)
        return {
          label: confirm,
          enabled: text.length > 0 && !saving,
          run: () => {
            if (!text) return
            showBand({ tone: 'good', title: step.kind === 'why' ? LABELS.why.bandTitle : LABELS.done.bandTitle, body: text })
            // 확인한 답으로 판을 계산한다(입력 중인 글은 부르지 않는다).
            const field = step.kind === 'why' ? 'impact' : 'doneCondition'
            evaluateEdit(session, { kind: 'answer', key: step.key, field, text, source }, { focus: focusNow(step, item) })
          },
        }
      }
      case 'time':
        return {
          label: confirm,
          enabled: selection.minutes !== null && entryReady && !saving,
          run: () => {
            if (selectionRef.current.minutes === null) return
            // 판단 7: 보내는 계산을 기다린 뒤 그 응답의 보정으로 띠를 만든다. 계산이 실패했으면 보정 칩 없이.
            afterEvaluate((active) => {
              // 기다리는 사이 다른 칩을 눌렀을 수 있다. 띠와 저장은 지금 눌려 있는 칩을 따른다.
              const minutes = selectionRef.current.minutes
              if (minutes === null) return
              const focus = active.view.focus
              const calibration =
                !evaluateFailedRef.current && focus && focus.key === step.key && focus.step === 'TIME' ? focus.calibration : null
              const offer = calibration?.offer ? calibration : null
              select({ ...selectionRef.current, bandMinutes: offer ? offer.suggestedMinutes : minutes })
              showBand({
                tone: 'good',
                title: timeBand(minutes),
                body: offer ? calibrationLine(offer.factor) : undefined,
                chips: offer
                  ? {
                      values: [offer.suggestedMinutes, minutes],
                      labels: calibrationChips(offer.suggestedMinutes, minutes, offer.factor),
                    }
                  : undefined,
              })
            })
          },
        }
      case 'when':
        return {
          label: confirm,
          enabled: selection.when !== null && entryReady && !saving,
          run: () => {
            const start = selectionRef.current.when
            if (start === null) return
            const label = whenView?.options.find((option) => option.value === start)?.label ?? formatWhen(start)
            showBand({ tone: 'good', title: whenBand(label) })
          },
        }
      case 'budget': {
        // 단추 모양은 서버 막대: 바뀐 것이 없으면 시간 안이면 계속, 넘치면 그대로 해 보기. 바뀌었으면 미루기 띠.
        const { budget } = session.view
        const on = selection.defer.length
        const label = budget.deferChanged ? (on > 0 ? deferCta(on) : confirm) : budget.fits ? next : LABELS.budget.keep
        return {
          label,
          enabled: !saving,
          run: () =>
            afterEvaluate((active) => {
              const latest = active.view.budget
              if (!latest.deferChanged) {
                if (latest.fits) continueBudget(active)
                else showBand({ tone: 'good', title: LABELS.budget.keepTitle, body: LABELS.budget.keepBody })
                return
              }
              const count = selectionRef.current.defer.length
              showBand({
                tone: 'good',
                title: count > 0 ? LABELS.budget.deferTitle : LABELS.budget.undeferTitle,
                body: latest.fits
                  ? deferBand(latest.selectedMinutes)
                  : deferOverBand(latest.selectedMinutes, latest.overMinutes),
              })
            }),
        }
      }
      case 'first':
        return {
          label: confirm,
          enabled: selection.first !== null && !saving,
          run: () => {
            const key = selectionRef.current.first
            if (key === null) return
            savePoint({ kind: 'first', key }, {})
          },
        }
      default:
        return null
    }
  })()

  /** 저장 전 변경: 선택을 바로 바꾸고 저장된 계획에 그 한 칸을 넣어 계산한다. 서버 값으로 판·막대가 바뀐다. */
  const choose = {
    pick: (key: string) => {
      const active = sessionRef.current
      if (!active || current(active.flow).kind !== 'pick' || savingRef.current) return
      const before = selectionRef.current.pick
      const pick = before.includes(key) ? before.filter((entry) => entry !== key) : [...before, key]
      select({ ...selectionRef.current, pick })
      if (pick.length === 0) {
        // 판단 8: 고른 것이 없으면 계산하지 않는다(남는 것이 미룬 항목뿐이면 서버가 거절한다).
        evaluator.reset()
        commit({ ...active, view: active.saved })
        return
      }
      evaluateEdit(active, null, { picking: pick.map(refOf) })
    },
    addSearched: (found: PickEntryView) => {
      const active = sessionRef.current
      if (!active || current(active.flow).kind !== 'pick' || savingRef.current || !ITEM_KEY.test(found.key)) return
      const catalog = active.catalog.some((known) => known.key === found.key) ? active.catalog : [...active.catalog, found]
      const withEntry = { ...active, catalog }
      commit(withEntry)
      const before = selectionRef.current.pick
      if (before.includes(found.key)) return
      const pick = [...before, found.key]
      select({ ...selectionRef.current, pick })
      evaluateEdit(withEntry, null, { picking: pick.map(refOf) })
    },
    minutes: (minutes: number) => {
      const active = sessionRef.current
      const now = active ? current(active.flow) : null
      if (!active || now?.kind !== 'time' || active.entryState !== 'ready' || bandRef.current || savingRef.current) return
      select({ ...selectionRef.current, minutes, bandMinutes: null })
      evaluateEdit(active, { kind: 'minutes', key: now.key, minutes }, { focus: focusNow(now, itemOf(active.saved, now.key)) })
    },
    bandMinutes: (minutes: number) => {
      const active = sessionRef.current
      const now = active ? current(active.flow) : null
      if (!active || now?.kind !== 'time' || !bandRef.current || savingRef.current) return
      select({ ...selectionRef.current, bandMinutes: minutes })
      evaluateEdit(active, { kind: 'minutes', key: now.key, minutes }, { focus: focusNow(now, itemOf(active.saved, now.key)) })
    },
    when: (start: string) => {
      const active = sessionRef.current
      const now = active ? current(active.flow) : null
      if (!active || now?.kind !== 'when' || active.entryState !== 'ready' || bandRef.current || savingRef.current) return
      select({ ...selectionRef.current, when: start })
      evaluateEdit(active, { kind: 'start', key: now.key, start }, { focus: focusNow(now, itemOf(active.saved, now.key)) })
    },
    defer: (key: string) => {
      const active = sessionRef.current
      if (!active || current(active.flow).kind !== 'budget' || bandRef.current || savingRef.current) return
      const before = selectionRef.current.defer
      let defer: string[]
      if (before.includes(key)) defer = before.filter((entry) => entry !== key)
      else {
        // 판단 22: 서버가 미룰 수 없다고 한 줄은 켜지 않는다.
        const row = itemOf(active.view, key)
        if (!row || !row.deferrable) return
        defer = [...before, key]
      }
      select({ ...selectionRef.current, defer })
      evaluateEdit(active, { kind: 'defer', keys: defer })
    },
    first: (key: string) => {
      const active = sessionRef.current
      if (!active || current(active.flow).kind !== 'first' || savingRef.current) return
      select({ ...selectionRef.current, first: key })
      evaluateEdit(active, { kind: 'first', key })
    },
    choice: (option: Option) => select({ ...selectionRef.current, choice: option, typed: '' }),
    typed: (text: string) => {
      const before = selectionRef.current
      select({ ...before, typed: text, choice: text ? null : before.choice })
    },
    yesterday: (itemId: number, outcome: Exclude<Outcome, 'NONE'>) => {
      const before = selectionRef.current
      select({ ...before, yesterday: { ...before.yesterday, [itemId]: outcome } })
    },
    warmup: (index: number) => select({ ...selectionRef.current, warmup: index }),
  }

  /** 들어설 때의 보기·칩 계산이 실패했으면 다시 부른다. */
  const retryEntry = () => {
    const active = sessionRef.current
    if (!active || active.entryState !== 'failed') return
    const loading: Session = { ...active, entryState: 'loading' }
    commit(loading)
    requestEntry(loading)
  }

  /** 오늘 가능한가: 서버 막대와 줄. 띠가 떠 있거나 서버 문구가 있으면 줄을 보인다. */
  const budgetView = ((): BudgetStepView | null => {
    if (!session || step?.kind !== 'budget') return null
    const { view } = session
    const noted = Object.keys(notes).length > 0
    return {
      budget: view.budget,
      rows: budgetRowsOf(view, selection.defer),
      list: view.budget.showList || band !== null || noted,
      changed: view.budget.deferChanged,
      notes,
    }
  })()

  /** 줄이기: 켜 둔 미루기와 함께 `shrink`를 저장하고 서버의 다시 묻기로 간다(띠 없이). */
  const shrink = (key: string) => {
    const active = sessionRef.current
    if (!active || current(active.flow).kind !== 'budget' || bandRef.current || savingRef.current) return
    const defer = selectionRef.current.defer
    if (defer.includes(key) || !itemOf(active.view, key)?.asks.includes('TIME')) return
    savePoint({ kind: 'defer', keys: defer }, { shrink: refOf(key) })
  }

  /** "언제"에 들어갈 칸이 없을 때: 얼마나를 줄이기(그 항목의 얼마나로). 저장하지 않는다. */
  const whenShrink = () => {
    const active = sessionRef.current
    const now = active ? current(active.flow) : null
    if (!active || now?.kind !== 'when' || bandRef.current || savingRef.current) return
    for (let index = active.flow.at - 1; index >= 0; index -= 1) {
      const candidate = active.flow.steps[index]
      if (candidate.kind === 'time' && candidate.key === now.key) {
        enter({ ...active, flow: goTo(active.flow, index) })
        return
      }
    }
  }

  /** "언제"에 들어갈 칸이 없을 때: 내일로 미루기(저장하고 다음 단계로). 서버가 미룰 수 없다고 하면 없다. */
  const whenDefer =
    session && step?.kind === 'when' && band === null && !saving && whenView?.canDefer
      ? () => {
          const active = sessionRef.current
          const now = active ? current(active.flow) : null
          if (!active || now?.kind !== 'when') return
          savePoint(
            { kind: 'defer', keys: [...deferredKeysOf(active.saved), now.key] },
            { focus: focusAfter(active.flow, itemOf(active.saved, now.key)) },
          )
        }
      : null

  /** 앞 단계가 있는지. 저장 중이라 지금 돌아갈 수 없어도 참이다(뒤로 키는 그때 흐름을 떠나지 않는다). */
  const hasPreviousStep = session !== null && previousIndex(session.flow, session.saved) !== null
  /** 저장하지 않고 한 단계 돌아간다. 띠·거절 문구·선택을 비우고 그 단계의 저장된 답을 고른 채 들어간다. */
  const canGoBack = hasPreviousStep && finish.status !== 'finishing' && !busy && !saving
  const goBack = () => {
    const active = sessionRef.current
    if (!active || !canGoBack) return
    setRejection(null)
    setNotes({})
    enter({ ...active, flow: stepBack(active.flow, active.saved) })
  }

  // 판은 서버 판 그대로다. 지금 묻는 줄(판단 19)만 밝히고, 마친 화면에서는 꽂는다.
  const pinned = step?.kind === 'finish' && finish.status === 'done'
  const askingKey = step && (step.kind === 'why' || step.kind === 'done' || step.kind === 'time' || step.kind === 'when') ? step.key : null
  const view = session?.view ?? EMPTY_PLAN
  const panel = useMemo((): PlanPanelView => panelFrom(view, { askingKey, pinned }), [view, askingKey, pinned])

  return {
    load,
    reload,
    session,
    step,
    item,
    selection,
    band,
    rejection,
    saveFailed,
    retrySave,
    saving,
    progress: session ? progressOf(session.flow) : 0,
    count: session ? stepCountOf(session.flow) : { n: 0, m: 0 },
    panel,
    optionsView,
    chips,
    whenView,
    entryState: session?.entryState ?? 'ready',
    retryEntry,
    choose,
    whenShrink,
    whenDefer,
    budgetView,
    shrink,
    canGoBack,
    hasPreviousStep,
    goBack,
    cta,
    begin,
    finish,
    reopen,
    startFirst,
    busy,
  }
}
