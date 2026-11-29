import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useScheduleCache } from '@contexts/ScheduleCacheContext'
import { useToast } from '@contexts/ToastContext'
import { fetchSchedules, startSchedule } from '@features/schedules/api/schedules'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { StatusPanel } from '@shared/components/common'
import { MOTION_EXIT_MS, prefersReducedMotion } from '@shared/motion/tokens'
import { useTweenedNumber } from '@shared/motion/useTweenedNumber'
import { dispatchScheduleChanged } from '@shared/utils/events'
import Celebration from '../components/Celebration'
import FinishStep from '../components/steps/FinishStep'
import FeedbackFooter from '../components/FeedbackFooter'
import FlowTopBar from '../components/FlowTopBar'
import PlanPanel from '../components/PlanPanel'
import BudgetStep from '../components/steps/BudgetStep'
import ChoiceStep from '../components/steps/ChoiceStep'
import ConsentStep from '../components/steps/ConsentStep'
import FirstStep from '../components/steps/FirstStep'
import IntroStep from '../components/steps/IntroStep'
import PickStep from '../components/steps/PickStep'
import TimeStep from '../components/steps/TimeStep'
import WarmupStep from '../components/steps/WarmupStep'
import YesterdayStep from '../components/steps/YesterdayStep'
import { useDayKey } from '../hooks/useDayOpeningToday'
import { useDayOpeningFlow } from '../hooks/useDayOpeningFlow'
import { useFinale } from '../hooks/useFinale'
import { usePlanOpen } from '../hooks/usePlanOpen'
import { useStepBackGuard } from '../hooks/useStepBackGuard'
import { activeItems } from '../model/flow'
import { keyIntent } from '../model/keys'
import { calibrationChips, disclosureFor, LABELS } from '../model/labels'
import { focusFromDraft, focusSearch } from '../model/planFocus'
import { filledKeys, PANEL_FILL_MS, type PlanPanelView } from '../model/planPanel'
import { closeAction } from '../model/today'
import { PLAN_PATH, TODAY_PATH } from '../paths'
import '../day-opening.css'

type Card = { key: string; element: ReactElement; phase: 'in' | 'out' }

/** 연속 숫자가 오르기 전에 기다리는 시간. */
const STREAK_BUMP_DELAY_MS = 700
const STARTABLE = new Set(['NOT_STARTED', 'SUSPENDED'])

/** 카드 하나에 질문 하나. 열쇠가 바뀌면 옛 카드는 옆으로 밀려 나가고 새 카드가 들어온다. */
const useCardSwap = (key: string, element: ReactElement): Card[] => {
  const [leaving, setLeaving] = useState<Card | null>(null)
  const last = useRef<{ key: string; element: ReactElement } | null>(null)
  useEffect(() => {
    const previous = last.current
    last.current = { key, element }
    if (!previous || previous.key === key || prefersReducedMotion()) return
    setLeaving({ key: previous.key, element: previous.element, phase: 'out' })
    const timer = setTimeout(() => setLeaving(null), MOTION_EXIT_MS)
    return () => clearTimeout(timer)
    // 옛 카드는 바뀐 순간의 모습으로 둔다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key])
  useEffect(() => {
    if (last.current?.key === key) last.current = { key, element }
  })
  return [...(leaving && leaving.key !== key ? [leaving] : []), { key, element, phase: 'in' }]
}

const DayOpeningPage = () => {
  const dayKey = useDayKey()
  const navigate = useNavigate()
  const location = useLocation()
  const flow = useDayOpeningFlow(dayKey)
  const { session, step, item, selection, setSelection, band, cta } = flow
  const rootRef = useRef<HTMLDivElement>(null)
  const bodyRef = useRef<HTMLDivElement>(null)
  const stageRef = useRef<HTMLDivElement>(null)
  const pinRef = useRef<HTMLSpanElement>(null)
  /** 폰에서 오늘 계획 줄을 펼쳤는지(마무리에서는 늘 펼친다). 넓은 화면에서는 판이 늘 펼쳐 있다. */
  const [planOpen, setPlanOpen] = usePlanOpen(step?.kind === 'finish')
  const { addToast } = useToast()
  const { upsertSchedule, setActiveSchedule } = useScheduleCache()
  const finish = flow.finish
  const [bumpShown, setBumpShown] = useState(false)
  const celebrating = finish.status === 'done' && finish.celebrate
  // 처음 마친 날의 마무리: 핀을 꽂고 핀 자리에서 색종이. 다시 연 마친 날은 꽂힌 채(움직임 없음).
  const finaleActive = celebrating && step?.kind === 'finish'
  const finale = useFinale(finaleActive, { root: rootRef, pin: pinRef })
  // 폰에서는 핀이 보이도록 접힌 계획 줄을 먼저 펼친다(마무리에 들어설 때 이미 펼치지만, 그 사이 접었어도).
  const [wasFinaleActive, setWasFinaleActive] = useState(finaleActive)
  if (finaleActive !== wasFinaleActive) {
    setWasFinaleActive(finaleActive)
    if (finaleActive) setPlanOpen(true)
  }
  useEffect(() => {
    if (!celebrating || !finish.bumped) return
    const timer = setTimeout(() => setBumpShown(true), prefersReducedMotion() ? 0 : STREAK_BUMP_DELAY_MS)
    return () => clearTimeout(timer)
  }, [celebrating, finish])
  const streakTarget =
    finish.status === 'done' && finish.bumped ? (bumpShown ? finish.to : finish.from) : (session?.today.streak.current ?? 0)
  const tweened = Math.round(useTweenedNumber(streakTarget))
  // 숫자가 올라가는 것은 이번에 처음 마쳤을 때뿐이다. 그 밖에는 받은 값을 그대로 보인다.
  const streakShown = celebrating && finish.bumped ? tweened : streakTarget

  /** 그만하기: 오늘 화면에서 열었으면 그 기록으로 돌아가고, 아니면 오늘 화면으로 바꾼다. */
  const closeNow = useCallback(() => {
    const action = closeAction(location.state, (window.history.state as { idx?: number } | null)?.idx)
    if (action.back) navigate(-1)
    else navigate(action.to, { replace: true })
  }, [location.state, navigate])

  // 뒤로 키는 한 단계 뒤로. 떠나는 길은 모두 exit를 지나 막아 주는 기록을 먼저 걷는다.
  const { exit } = useStepBackGuard({
    canGoBack: flow.canGoBack,
    hasPrevious: flow.hasPreviousStep,
    onBack: flow.goBack,
    onLeave: closeNow,
  })
  const close = useCallback(() => exit(closeNow), [exit, closeNow])

  /** 첫 일 시작하기: 오늘 일정이 있으면 시작하고 오늘 화면으로, 없으면 오늘 화면을 배경으로 작업 상세를 연다. */
  const startFirst = async () => {
    if (!session) return
    const draft = session.draft
    const taskId = draft.firstTaskId ?? activeItems(draft)[0]?.taskId
    if (taskId === undefined) {
      exit(() => navigate(TODAY_PATH, { replace: true }))
      return
    }
    try {
      const schedules = await fetchSchedules(
        { dateTime: `${session.today.date}T12:00:00`, zoneId: session.today.zoneId },
        { allSpaces: true, mine: true },
      )
      const linked = schedules.find((schedule) => schedule.taskId === taskId && schedule.state !== 'COMPLETED')
      if (linked) {
        if (STARTABLE.has(linked.state)) {
          const saved = await startSchedule(linked.id, undefined, linked.version)
          upsertSchedule(saved)
          setActiveSchedule(saved.id)
          dispatchScheduleChanged({ scheduleId: saved.id, reason: 'state-mutated', payload: { state: saved.state } })
        }
        exit(() => navigate(TODAY_PATH, { replace: true }))
        return
      }
      const background = { pathname: TODAY_PATH, search: '', hash: '', state: null, key: 'day-opening' }
      exit(() => navigate(`/app/tasks/${taskId}`, { replace: true, state: { backgroundLocation: background, returnTo: TODAY_PATH } }))
    } catch (error) {
      addToast(getRequestFailureMessage(error, LABELS.finish.startFirstFailed), 'error')
    }
  }

  const ctaRef = useRef(cta)
  useEffect(() => {
    ctaRef.current = cta
  })
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const intent = keyIntent(event, Boolean(ctaRef.current?.enabled))
      if (intent === 'close') {
        event.preventDefault()
        close()
        return
      }
      if (intent !== 'confirm') return
      // 선택지 단추 위의 Enter는 그 단추를 누른다. 단추 띠의 단추는 브라우저가 누른다.
      if (event.target instanceof HTMLButtonElement) return
      event.preventDefault()
      ctaRef.current?.run()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [close])

  const cardKey = session && step ? `${session.flow.at}:${step.kind}:${'taskId' in step ? step.taskId : ''}` : 'none'

  useEffect(() => {
    if (cardKey === 'none') return
    if (bodyRef.current) bodyRef.current.scrollTop = 0
    const heading = stageRef.current?.querySelector<HTMLElement>('.day-opening__card[data-phase="in"] h1')
    heading?.focus({ preventScroll: true })
  }, [cardKey])

  // 판에 값이 새로 들어간 칸을 잠깐 밝힌다. 판이 바뀐 렌더에서 앞 판과 견주고(흐름을 처음 그릴 때는 견주지 않는다),
  // PANEL_FILL_MS 뒤 비운다. 움직임 줄이기에서는 늘 비어 있다.
  const panel = flow.panel
  const [seen, setSeen] = useState<{ panel: PlanPanelView; live: boolean }>({ panel, live: Boolean(session) })
  const [filled, setFilled] = useState<string[]>([])
  if (seen.panel !== panel) {
    setSeen({ panel, live: Boolean(session) })
    setFilled(seen.live && session && !prefersReducedMotion() ? filledKeys(seen.panel, panel) : [])
  }
  useEffect(() => {
    if (filled.length === 0) return
    const timer = setTimeout(() => setFilled([]), PANEL_FILL_MS)
    return () => clearTimeout(timer)
  }, [filled])

  const locked = band !== null
  const today = session?.today
  // 몇 번째 할 일인지는 판의 번호를 따른다(다시 연 날은 첫 순서가 판의 맨 위다).
  const position = (panel.currentIndex ?? 0) + 1

  const renderStep = (): ReactElement => {
    if (!session || !step || !today) return <></>
    switch (step.kind) {
      case 'intro':
        return (
          <IntroStep
            date={today.date}
            candidateCount={today.candidates.length}
            remainingMinutes={today.remainingMinutes}
            streak={today.streak.current}
          />
        )
      case 'yesterday':
        return (
          <YesterdayStep
            items={today.yesterdayPending}
            value={selection.yesterday}
            locked={locked}
            onChange={(itemId, outcome) =>
              setSelection((previous) => ({ ...previous, yesterday: { ...previous.yesterday, [itemId]: outcome } }))
            }
          />
        )
      case 'warmup':
        return today.warmup ? (
          <WarmupStep
            question={today.warmup}
            chosen={selection.warmup}
            result={selection.warmupResult}
            onChoose={(index) => setSelection((previous) => ({ ...previous, warmup: index }))}
          />
        ) : (
          <></>
        )
      case 'pick':
        return (
          <PickStep
            entries={session.catalog}
            picked={selection.pick}
            today={today.date}
            preselectedCount={session.ctx.preselectedCount}
            onToggle={(taskId) =>
              setSelection((previous) => ({
                ...previous,
                pick: previous.pick.includes(taskId) ? previous.pick.filter((id) => id !== taskId) : [...previous.pick, taskId],
              }))
            }
            onAdd={(entry) => {
              flow.setSession({ ...session, catalog: [...session.catalog, entry] })
              setSelection((previous) => ({ ...previous, pick: [...previous.pick, entry.taskId] }))
            }}
          />
        )
      case 'consent': {
        const disclosure = disclosureFor(today.suggestions.consent.currentVersion, today.suggestions.consent.provider)
        return disclosure ? <ConsentStep disclosure={disclosure} /> : <></>
      }
      case 'why':
      case 'done':
        return item && flow.optionsView ? (
          <ChoiceStep
            field={step.kind === 'why' ? 'impact' : 'doneCondition'}
            title={item.title}
            deadlineDate={item.deadlineDate}
            position={position}
            today={today.date}
            view={flow.optionsView}
            chosen={selection.choice}
            typed={selection.typed}
            locked={locked}
            onChoose={(option) => setSelection((previous) => ({ ...previous, choice: option, typed: '' }))}
            onType={(text) => setSelection((previous) => ({ ...previous, typed: text, choice: text ? null : previous.choice }))}
          />
        ) : (
          <></>
        )
      case 'time':
        return item ? (
          <TimeStep
            title={item.title}
            deadlineDate={item.deadlineDate}
            position={position}
            today={today.date}
            chips={flow.timeChips}
            chosen={selection.minutes ?? item.defaultMinutes}
            locked={locked}
            onChoose={(minutes) => setSelection((previous) => ({ ...previous, minutes }))}
          />
        ) : (
          <></>
        )
      case 'budget':
        return flow.budgetView ? (
          <BudgetStep view={flow.budgetView} locked={locked} onToggle={flow.toggleDeferRow} onShrink={flow.shrink} />
        ) : (
          <></>
        )
      case 'first':
        return (
          <FirstStep
            items={activeItems(session.draft)}
            chosen={selection.first}
            locked={locked}
            onChoose={(taskId) => setSelection((previous) => ({ ...previous, first: taskId }))}
          />
        )
      case 'finish':
        return (
          <FinishStep
            streak={finish.status === 'done' ? finish.to : streakTarget}
            onReopen={finish.status === 'done' && !finish.celebrate ? () => void flow.reopen() : null}
            reopenBusy={flow.busy}
          />
        )
    }
  }

  const cards = useCardSwap(cardKey, renderStep())

  if (flow.load.status === 'loading' || (!session && flow.load.status !== 'error')) {
    return (
      <div className="day-opening day-opening--status">
        <StatusPanel variant="loading" title={LABELS.todayCard.title} />
      </div>
    )
  }
  if (flow.load.status === 'error' || !session || !cta) {
    return (
      <div className="day-opening day-opening--status">
        <StatusPanel
          variant="error"
          title={flow.load.status === 'error' ? flow.load.message : LABELS.todayCard.failed}
          action={
            <div className="day-opening__status-actions">
              <button type="button" className="workspace-button" onClick={() => void flow.reload()}>
                {LABELS.todayCard.retry}
              </button>
              <button type="button" className="workspace-button workspace-button--ghost" onClick={close}>
                {LABELS.topBar.close}
              </button>
            </div>
          }
        />
      </div>
    )
  }

  const atFinish = step?.kind === 'finish'
  const planFocus = focusFromDraft(session.draft.items)
  const finishBand =
    atFinish && finish.status === 'failed' ? { tone: 'miss' as const, title: LABELS.common.saveFailed, body: finish.message } : null
  const footerCta =
    atFinish && finish.status === 'done' ? { ...cta, run: () => void startFirst() } : cta
  const footerSecondary =
    atFinish && finish.status === 'done' && planFocus
      ? { label: LABELS.finish.toPlan, onClick: () => exit(() => navigate(`${PLAN_PATH}?${focusSearch(planFocus)}`)) }
      : null
  const shownBand = band ?? finishBand
  const chips = band?.chips
  const chipLabels = chips && item ? calibrationChips(chips.values[0], chips.values[1], item.calibrationFactor ?? 1) : null

  return (
    <div className="day-opening" ref={rootRef} data-finale={finale.phase === 'idle' ? undefined : finale.phase}>
      <FlowTopBar
        progress={flow.progress}
        count={flow.count}
        streak={streakShown}
        onBack={flow.canGoBack ? flow.goBack : null}
        onClose={close}
        saveFailed={flow.saveFailed}
        onRetry={flow.retrySave}
      />
      <div className="day-opening__body" ref={bodyRef}>
        <div className="day-opening__main">
          <div className="day-opening__stage" ref={stageRef}>
            {cards.map((card) => (
              <section key={card.key} className="day-opening__card" data-phase={card.phase} aria-hidden={card.phase === 'out' || undefined}>
                {card.element}
              </section>
            ))}
          </div>
          <FeedbackFooter
            tone={shownBand ? shownBand.tone : flow.rejection ? 'miss' : 'none'}
            title={shownBand?.title}
            body={shownBand?.body}
            error={flow.rejection}
            extra={
              chips && chipLabels ? (
                <div className="day-opening__mini-row">
                  {chips.values.map((value, index) => (
                    <button
                      key={value}
                      type="button"
                      className="day-opening__mini"
                      aria-pressed={selection.bandMinutes === value}
                      onClick={() => setSelection((previous) => ({ ...previous, bandMinutes: value }))}
                    >
                      {chipLabels[index]}
                    </button>
                  ))}
                </div>
              ) : null
            }
            ctaLabel={footerCta.label}
            ctaEnabled={footerCta.enabled}
            onCta={footerCta.run}
            secondary={atFinish ? footerSecondary : band ? null : cta.secondary}
          />
        </div>
        <aside className={`day-opening__aside${panel.pinned ? ' is-final' : ''}`}>
          <PlanPanel
            view={panel}
            open={planOpen}
            onToggle={() => setPlanOpen((open) => !open)}
            filled={filled}
            finale={finale.phase}
            reduced={finale.reduced}
            pinRef={pinRef}
          />
        </aside>
      </div>
      {finale.phase === 'burst' && finale.origin && <Celebration origin={finale.origin} />}
    </div>
  )
}

export default DayOpeningPage
