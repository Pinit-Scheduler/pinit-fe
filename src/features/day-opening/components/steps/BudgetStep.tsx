import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { BudgetView } from '../../model/flow'
import { clockOf, formatMinutes } from '../../model/format'
import { budgetBar, budgetOverLead, LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type BudgetStepProps = {
  view: BudgetView
  /** 회원 시간대. 일정 줄의 시작 시각을 그 시간대로 보인다. */
  zone: string
  locked: boolean
  onToggle: (key: string) => void
  onShrink: (key: string) => void
}

/**
 * 오늘 가능한가: 고른 일의 합과 남은 시간 막대, 넘치거나 미룬 일이 있으면 줄마다 내일로 미루기·줄이기.
 * 일정 줄은 분 대신 시작 시각을 보이고(합계에 넣지 않는다) 줄이지 않는다. 미룬 일정 줄은 달력에 그대로 있다고 알린다.
 */
const BudgetStep = ({ view, zone, locked, onToggle, onShrink }: BudgetStepProps) => {
  const { budget } = view
  const max = Math.max(budget.total, budget.remaining, 1) * 1.08
  const bar = budgetBar(budget.total, budget.remaining)
  return (
    <>
      <StepHeading kicker={LABELS.budget.kicker} title={budget.fits ? LABELS.budget.fitsTitle : LABELS.budget.overTitle} />
      <div className="day-opening__meter">
        <div className="day-opening__track">
          <i
            className={`day-opening__fill${budget.fits ? '' : ' is-over'}`}
            style={{ transform: `scaleX(${budget.total / max})` }}
          />
          <span className="day-opening__cap" style={{ left: `${(budget.remaining / max) * 100}%` }} />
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
          <p className="day-opening__lead">{budget.fits ? LABELS.budget.fitsDeferredLead : budgetOverLead(budget.over)}</p>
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
                  {!row.deferred && !schedule && (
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
