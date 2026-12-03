import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { BudgetStepView } from '../../hooks/useDayOpeningFlow'
import { clockOf, formatMinutes } from '../../model/format'
import { budgetBar, budgetOverLead, LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type BudgetStepProps = {
  view: BudgetStepView
  /** 회원 시간대. 일정 줄의 시작 시각을 그 시간대로 보인다. */
  zone: string
  locked: boolean
  onToggle: (key: string) => void
  onShrink: (key: string) => void
}

/**
 * 오늘 가능한가: 서버 막대(`plan.budget`)의 고른 일과 쓸 수 있는 시간, 목록이 보이면 줄마다 내일로 미루기·줄이기.
 * 일정 줄은 분 대신 시작 시각을 보인다. 줄이기는 서버가 얼마나를 묻는 켜지 않은 줄(`shrinkable`)에만 있다(판단 21).
 * 미룬 일정 줄은 달력에 그대로 있다고 알린다.
 */
const BudgetStep = ({ view, zone, locked, onToggle, onShrink }: BudgetStepProps) => {
  const { budget } = view
  const max = Math.max(budget.selectedMinutes, budget.capacityMinutes, 1) * 1.08
  const bar = budgetBar(budget.selectedMinutes, budget.capacityMinutes)
  return (
    <>
      <StepHeading kicker={LABELS.budget.kicker} title={budget.fits ? LABELS.budget.fitsTitle : LABELS.budget.overTitle} />
      <div className="day-opening__meter">
        <div className="day-opening__track">
          <i
            className={`day-opening__fill${budget.fits ? '' : ' is-over'}`}
            style={{ transform: `scaleX(${budget.selectedMinutes / max})` }}
          />
          <span className="day-opening__cap" style={{ left: `${(budget.capacityMinutes / max) * 100}%` }} />
        </div>
        <div className="day-opening__nums">
          <span>{bar.selected}</span>
          <span>{bar.capacity}</span>
        </div>
      </div>
      {!view.list ? (
        <p className="day-opening__lead">{LABELS.budget.fitsBody}</p>
      ) : (
        <>
          <p className="day-opening__lead">{budget.fits ? LABELS.budget.fitsDeferredLead : budgetOverLead(budget.overMinutes)}</p>
          <ul className="day-opening__budget-rows">
            {view.rows.map((row) => {
              const schedule = row.kind === 'SCHEDULE'
              const note = view.notes?.[row.key]
              return (
                <li key={row.key} className="day-opening__budget-row">
                  <button
                    type="button"
                    className="day-opening__opt"
                    aria-pressed={row.deferred}
                    aria-disabled={row.locked || undefined}
                    disabled={locked}
                    onClick={() => {
                      if (!row.locked) onToggle(row.key)
                    }}
                  >
                    <span className="day-opening__mark" aria-hidden="true">
                      <WorkspaceIcon name="check" width={12} height={12} />
                    </span>
                    <span className="day-opening__opt-text">{row.title}</span>
                    <span className="day-opening__budget-min">
                      {schedule && row.scheduleStart ? clockOf(row.scheduleStart, zone) : formatMinutes(row.minutes)}
                    </span>
                    {row.deferred && <span className="day-opening__src">{LABELS.budget.deferredTag}</span>}
                  </button>
                  {row.shrinkable && (
                    <button
                      type="button"
                      className="workspace-button day-opening__shrink"
                      aria-label={`${row.title} ${LABELS.budget.shrinkRow}`}
                      disabled={locked}
                      onClick={() => onShrink(row.key)}
                    >
                      {LABELS.budget.shrinkRow}
                    </button>
                  )}
                  {schedule && row.deferred && <p className="day-opening__budget-note">{LABELS.budget.calendarStays}</p>}
                  {note && (
                    <p className="day-opening__budget-note day-opening__budget-note--warn" role="alert">
                      {note}
                    </p>
                  )}
                </li>
              )
            })}
          </ul>
        </>
      )}
    </>
  )
}

export default BudgetStep
