import { useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { useOnboarding } from '@features/onboarding'
import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { isNativeShell } from '@shared/native/nativeShell'
import { accountStorageKey, readText, STORAGE_KEYS, writeText } from '@shared/utils/safeStorage'
import { requestCompletionCheck } from '../completionCheckStore'
import { useDayOpeningToday } from '../hooks/useDayOpeningToday'
import { formatMinutes } from '../model/format'
import { LABELS, streakBadge } from '../model/labels'
import StreakPill from './StreakPill'
import { autoOpenNow, cardFrom, openedOnValue, type CommitmentRow } from '../model/today'
import { DAY_OPENING_PATH } from '../paths'
import './day-opening-card.css'

const OUTCOME_LABELS = {
  MET: LABELS.todayCard.met,
  PARTLY: LABELS.todayCard.partly,
  NOT_MET: LABELS.todayCard.notMet,
} as const

const RowAction = ({ row }: { row: CommitmentRow }) => {
  if (row.action === 'share')
    return (
      <button
        type="button"
        className="workspace-button day-opening-card__share"
        onClick={() => requestCompletionCheck({ taskId: row.taskId, scheduleId: row.scheduleId, via: 'TODAY_SHARE' })}
      >
        {LABELS.todayCard.share}
      </button>
    )
  if (row.action === 'outcome' && row.outcome)
    return <span className={`day-opening-card__outcome day-opening-card__outcome--${row.outcome.toLowerCase()}`}>{OUTCOME_LABELS[row.outcome]}</span>
  return (
    <span className="day-opening-card__unavailable">
      {row.taskId === null
        ? LABELS.todayCard.goneSchedule
        : row.taskState === 'NOT_ASSIGNED'
          ? LABELS.todayCard.notAssigned
          : LABELS.todayCard.trashed}
    </span>
  )
}

/**
 * 오늘 화면 맨 위의 하루 열기 카드. 자기 질의(R1)로 처음·중간·마친 뒤를 그리고,
 * 그날 처음이면 하루 열기를 저절로 한 번 연다(이 기기, 설정의 자동 열기가 켜져 있을 때).
 */
export default function DayOpeningTodayCard() {
  const navigate = useNavigate()
  const { data, error, isInitialLoading, refetch } = useDayOpeningToday()
  const onboarding = useOnboarding()
  const opened = useRef(false)
  // 처음 들어온 회원의 둘러보기가 오늘 화면을 짚는 동안에는 열지 않는다. 둘러보기가 끝나면 그때 연다.
  const touring =
    onboarding.isLoading || (onboarding.tourAvailable && (onboarding.response?.pendingTour.length ?? 0) > 0)

  useEffect(() => {
    if (!data || opened.current || touring) return
    const account = currentAccountScope()
    const openedKey = accountStorageKey(STORAGE_KEYS.dayOpeningAutoOpenedOn, account)
    const open = autoOpenNow({
      eligible: data.autoOpen.eligible,
      enabled: readText(STORAGE_KEYS.dayOpeningAutoOpen) !== '0',
      nativeShell: isNativeShell(),
      openedOn: readText(openedKey),
      account,
      date: data.date,
    })
    if (!open) return
    opened.current = true
    writeText(openedKey, openedOnValue(account, data.date))
    navigate(DAY_OPENING_PATH, { state: { from: 'today' } })
  }, [data, navigate, touring])

  const openFlow = () => navigate(DAY_OPENING_PATH, { state: { from: 'today' } })

  if (isInitialLoading) return <section className="day-opening-card day-opening-card--placeholder" aria-hidden="true" />
  if (!data) {
    return (
      <section className="day-opening-card" aria-label={LABELS.todayCard.title}>
        <div className="workspace-inline-error" role="alert">
          <span>{error ?? LABELS.todayCard.failed}</span>
          <button type="button" className="workspace-button" onClick={refetch}>
            {LABELS.todayCard.retry}
          </button>
        </div>
      </section>
    )
  }

  const state = cardFrom(data)
  const streak = state.streak > 0 ? <StreakPill className="day-opening-card__streak" count={state.streak} label={streakBadge(state.streak)} /> : null

  if (state.kind !== 'commitments') {
    const start = state.kind === 'start'
    return (
      <section className="day-opening-card" aria-label={LABELS.todayCard.title}>
        <div className="day-opening-card__head">
          <h2>{LABELS.todayCard.title}</h2>
          {streak}
        </div>
        <div className="day-opening-card__body">
          <p>{start ? LABELS.todayCard.startBody : LABELS.todayCard.resumeBody}</p>
          <button type="button" className="workspace-button workspace-button--primary" onClick={openFlow}>
            {start ? LABELS.todayCard.startCta : LABELS.todayCard.resumeCta}
          </button>
        </div>
      </section>
    )
  }

  return (
    <section className="day-opening-card" aria-label={LABELS.todayCard.commitmentsTitle}>
      <div className="day-opening-card__head">
        <h2>{LABELS.todayCard.commitmentsTitle}</h2>
        <div className="day-opening-card__tools">
          {streak}
          <button type="button" className="day-opening-card__review" onClick={openFlow}>
            {LABELS.todayCard.review}
          </button>
        </div>
      </div>
      <ul className="day-opening-card__rows">
        {state.rows.map((row) => (
          <li key={row.itemId} className={row.action === 'unavailable' ? 'is-unavailable' : undefined}>
            <div className="day-opening-card__text">
              <b>
                {row.time && <span className="day-opening-card__time">{row.time}</span>}
                {row.title}
              </b>
              {row.doneCondition && <span>{LABELS.finish.donePrefix + row.doneCondition}</span>}
            </div>
            {row.plannedMinutes !== null && <span className="day-opening-card__minutes">{formatMinutes(row.plannedMinutes)}</span>}
            <RowAction row={row} />
          </li>
        ))}
      </ul>
    </section>
  )
}
