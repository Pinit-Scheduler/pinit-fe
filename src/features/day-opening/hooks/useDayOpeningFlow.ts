import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { getRequestFailureMessage, readFailureMessage } from '@shared/api/errorMessage'
import { useToast } from '@contexts/ToastContext'
import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { accountStorageKey, readText, STORAGE_KEYS, writeText } from '@shared/utils/safeStorage'
import {
  classifySaveError,
  finishDayOpening,
  isConsentOutdated,
  reopenDayOpening,
  saveDayOpeningConsent,
  saveOutcome,
  toSaveRequest,
  type DayOpeningToday,
  type Outcome,
} from '../api/dayOpeningApi'
import { refreshToday } from '../api/dayOpeningQuery'
import { calibrationOffer, optionsFor, timeChips, type Option } from '../model/answers'
import { declinedValue, shouldAskConsent } from '../model/consent'
import {
  activeItems,
  advance,
  afterPick,
  applyBudgetChoice,
  applyPick,
  budgetOf,
  current,
  deferTarget,
  draftFromOpening,
  progressOf,
  reopenFlow,
  resumeFlow,
  startFlow,
  stepCountOf,
  type BudgetChoice,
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
  LABELS,
  pickCta,
  timeBand,
} from '../model/labels'
import { pendingAnswer, planPanelView, type PlanPanelView } from '../model/planPanel'
import { streakTransition } from '../model/streak'
import { gradeWarmup, type WarmupResult } from '../model/warmup'
import { currentSaver, startSaver, type DayOpeningSaver } from './dayOpeningSaver'
import { useSuggestions } from './useSuggestions'

export type Band = { tone: 'good' | 'miss'; title: string; body?: string; chips?: { values: number[]; labels: string[] } }

/** 단계마다 화면이 들고 있는 답(아직 초안에 넣지 않은 것). 단계가 바뀌면 처음부터. */
export type Selection = {
  yesterday: Record<number, Exclude<Outcome, 'NONE'>>
  warmup: number | null
  warmupResult: WarmupResult | null
  pick: number[]
  choice: Option | null
  typed: string
  minutes: number | null
  bandMinutes: number | null
  budget: BudgetChoice | null
  first: number | null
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
  budget: null,
  first: null,
}

export type Session = {
  today: DayOpeningToday
  flow: Flow
  draft: Draft
  ctx: FlowContext
  catalog: PickCatalogEntry[]
  finished: boolean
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
  const known = new Set(session.today.candidates.map((candidate) => candidate.taskId))
  const key = searchedKey(session.today.date)
  // 목록에는 기록에서 되살린 항목(예상 시간을 모르는 기본값)도 있으므로 뒤에 더한 것이 앞의 것을 덮는다.
  const byId = new Map((searchedEntries.get(key) ?? []).map((entry) => [entry.taskId, entry]))
  for (const entry of session.catalog) if (!known.has(entry.taskId)) byId.set(entry.taskId, entry)
  if (byId.size > 0) searchedEntries.set(key, [...byId.values()])
}

const catalogOf = (today: DayOpeningToday, draft: Draft): PickCatalogEntry[] => {
  const entries: PickCatalogEntry[] = today.candidates.map((candidate) => ({
    taskId: candidate.taskId,
    title: candidate.title,
    importance: candidate.importance,
    deadlineDate: candidate.deadlineDate,
    defaultMinutes: candidate.defaultMinutes,
    calibrationFactor: candidate.calibrationFactor,
  }))
  for (const entry of searchedEntries.get(searchedKey(today.date)) ?? []) {
    if (!entries.some((known) => known.taskId === entry.taskId)) entries.push(entry)
  }
  for (const item of draft.items) {
    if (entries.some((entry) => entry.taskId === item.taskId)) continue
    const { taskId, title, importance, deadlineDate, defaultMinutes, calibrationFactor } = item
    entries.push({ taskId, title, importance, deadlineDate, defaultMinutes, calibrationFactor })
  }
  return entries
}

const itemOf = (draft: Draft, step: Step): DraftItem | undefined =>
  'taskId' in step ? draft.items.find((item) => item.taskId === step.taskId) : undefined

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
            ? activeItems(session.draft).map((entry) => entry.taskId)
            : session.today.candidates.filter((candidate) => candidate.preselected).map((candidate) => candidate.taskId),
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
    case 'first':
      return { ...EMPTY_SELECTION, first: session.draft.firstTaskId }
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
    preselectedCount: today.candidates.filter((candidate) => candidate.preselected).length,
  }
  const opening = today.opening
  if (!opening) {
    const draft: Draft = { items: [], firstTaskId: null }
    return { today, flow: startFlow(ctx), draft, ctx, catalog: catalogOf(today, draft), finished: false }
  }
  const base = draftFromOpening(opening.items, opening.firstTaskId, catalogOf(today, { items: [], firstTaskId: null }))
  const flow = resumeFlow(base, ctx)
  const finished = opening.finishedAt !== null
  return {
    today,
    flow: finished ? { ...flow, at: flow.steps.length - 1, shownProgress: 100 } : flow,
    draft: base,
    ctx: { ...ctx, askConsent: false },
    catalog: catalogOf(today, base),
    finished,
  }
}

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
  const [load, setLoad] = useState<LoadState>({ status: 'loading' })
  const [session, setSession] = useState<Session | null>(null)
  const [selection, setSelection] = useState<Selection>(EMPTY_SELECTION)
  const [band, setBand] = useState<Band | null>(null)
  const [rejection, setRejection] = useState<string | null>(null)
  const [saveFailed, setSaveFailed] = useState(false)
  const [busy, setBusy] = useState(false)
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

  const askSuggestions = useCallback(
    (next: Session) => {
      const ids = activeItems(next.draft).map((item) => item.taskId)
      if (ids.length > 0) request(next.today.date, ids)
    },
    [request],
  )

  const begin = useCallback(
    (today: DayOpeningToday) => {
      const next = sessionFrom(today)
      saverRef.current?.setOnEffect(null)
      saverRef.current = startSaverFor(today.date, today.opening?.version ?? 0)
      setSaverEpoch((n) => n + 1)
      setSaveFailed(false)
      setRejection(null)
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
    const request = toSaveRequest(draft, active.today.date, 0)
    savedAtRef.current = active.flow.at
    setRejection(null)
    saver.change({ date: request.date, items: request.items, firstTaskId: request.firstTaskId })
  }, [])

  const goNext = useCallback(
    (active: Session, draft: Draft = active.draft, flow: Flow = active.flow) => {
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

  /** 첫 순서 저장이 끝나기를 기다린 뒤 마친다. 성공해야 축하로 간다. */
  const finishDay = useCallback(async () => {
    const active = sessionRef.current
    const saver = saverRef.current
    if (!active || !saver) return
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
    try {
      const response = await finishDayOpening({ date: active.today.date, expectedVersion: saved.version })
      const transition = streakTransition(active.today.streak, response.streak)
      setFinish({ status: 'done', version: response.version, celebrate: true, ...transition })
      setSession((previous) => (previous ? { ...previous, finished: true, today: { ...previous.today, streak: response.streak } } : previous))
      refreshToday(dayKey).then(
        (today) => setSession((previous) => (previous ? { ...previous, today } : previous)),
        () => {},
      )
    } catch (error) {
      const failure = classifySaveError(error)
      if (failure.kind === 'conflict' || failure.kind === 'day-changed') {
        restartFrom(failure.message)
        return
      }
      setFinish({ status: 'failed', message: failure.message })
    }
  }, [dayKey, restartFrom])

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

  const atFinish = session !== null && current(session.flow).kind === 'finish'
  const shouldFinish = atFinish && !session?.finished && finish.status === 'idle'
  useEffect(() => {
    if (shouldFinish) void finishDay()
  }, [shouldFinish, finishDay])

  const step = session ? current(session.flow) : null
  const item = session && step ? itemOf(session.draft, step) : undefined

  const optionsView = useMemo(() => {
    if (!step || !item || (step.kind !== 'why' && step.kind !== 'done')) return null
    return optionsFor(suggestions, item.taskId, step.kind === 'why' ? 'impact' : 'doneCondition', selection.choice)
  }, [step, item, suggestions, selection.choice])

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
      return { label: LABELS.finish.startFirst, enabled: finish.status === 'done', run: () => {} }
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
              entry.taskId === step.taskId ? { ...entry, [field]: answerText, [`${field}Source`]: source } : entry,
            )
            const nextDraft = { ...draft, items }
            persist(session, nextDraft)
            goNext(session, nextDraft)
            return
          }
          if (step.kind === 'time') {
            const minutes = selection.bandMinutes ?? selection.minutes
            const items = draft.items.map((entry) => (entry.taskId === step.taskId ? { ...entry, plannedMinutes: minutes } : entry))
            const nextDraft = { ...draft, items }
            persist(session, nextDraft)
            goNext(session, nextDraft)
            return
          }
          if (step.kind === 'budget' && selection.budget === 'defer') persist(session, draft)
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
            for (const [itemId, outcome] of chosen) {
              saveOutcome(Number(itemId), { outcome, via: 'NEXT_MORNING' }).catch((error: unknown) =>
                addToast(getRequestFailureMessage(error, LABELS.completionSheet.failed), 'error'),
              )
            }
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
          enabled: selection.pick.length > 0,
          run: () => {
            const picked = applyPick(draft, selection.pick, session.catalog)
            persist(session, picked)
            const nextFlow = afterPick(flow, picked, session.ctx)
            const nextSession: Session = { ...session, draft: picked, flow: nextFlow, ctx: { ...session.ctx, askConsent: false } }
            enter(nextSession)
            if (current(nextFlow).kind !== 'consent') askSuggestions(nextSession)
          },
        }
      case 'consent': {
        const proceed = () => {
          askSuggestions(session)
          goNext(session)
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
              askSuggestions(session)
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
      case 'budget': {
        const budget = budgetOf(draft, today.remainingMinutes)
        if (budget.fits) return { label: next, enabled: true, run: () => goNext(session) }
        return {
          label: confirm,
          enabled: selection.budget !== null,
          run: () => {
            const choice = selection.budget
            if (!choice) return
            const result = applyBudgetChoice(flow, draft, choice, today.remainingMinutes)
            setSession({ ...session, flow: result.flow, draft: result.draft })
            if (choice === 'defer') {
              setBand({ tone: 'good', title: LABELS.budget.deferTitle, body: deferBand(budgetOf(result.draft, today.remainingMinutes).total) })
            } else if (choice === 'shrink') {
              setBand({ tone: 'good', title: LABELS.budget.shrinkTitle, body: LABELS.budget.shrinkBody })
            } else {
              setBand({ tone: 'good', title: LABELS.budget.keepTitle, body: LABELS.budget.keepBody })
            }
          },
        }
      }
      case 'first':
        return {
          label: confirm,
          enabled: selection.first !== null,
          run: () => {
            if (selection.first === null) return
            const nextDraft = { ...draft, firstTaskId: selection.first }
            persist(session, nextDraft)
            goNext(session, nextDraft)
          },
        }
      default:
        return null
    }
  })()

  // 판은 흐름의 지금 답에서 계산한다. 값이 바뀔 때만 새 판(화면은 판이 바뀐 것을 보고 새로 들어간 칸을 밝힌다).
  const confirmed = band !== null
  // 확인하기 전에는 판에 글을 보이지 않으니, 직접 쓰기의 글자마다 판을 새로 만들지 않는다.
  const panelText = confirmed ? answerText : ''
  const panelMinutes = selection.bandMinutes ?? selection.minutes
  const pinned = step?.kind === 'finish' && finish.status === 'done'
  const panel = useMemo(
    (): PlanPanelView =>
      planPanelView({
        draft: session?.draft ?? { items: [], firstTaskId: null },
        step,
        pending: pendingAnswer(step, { confirmed, text: panelText, minutes: panelMinutes }),
        picking:
          session && step?.kind === 'pick'
            ? selection.pick.flatMap((id) => session.catalog.filter((entry) => entry.taskId === id))
            : null,
        remainingMinutes: session?.today.remainingMinutes ?? 0,
        pinned,
      }),
    [session, step, confirmed, panelText, panelMinutes, selection.pick, pinned],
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
    deferTitle: session ? (session.draft.items.find((entry) => entry.taskId === deferTarget(session.draft))?.title ?? null) : null,
    cta,
    begin,
    enter,
    finish,
    reopen,
    busy,
  }
}
