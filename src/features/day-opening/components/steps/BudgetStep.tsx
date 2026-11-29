import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { Budget, BudgetChoice } from '../../model/flow'
import { budgetBar, budgetOverLead, deferOption, LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type BudgetStepProps = {
  budget: Budget
  deferTitle: string | null
  choice: BudgetChoice | null
  locked: boolean
  onChoose: (choice: BudgetChoice) => void
}

/** 오늘 가능한가: 고른 일의 합과 남은 시간 막대, 넘치면 세 갈래. */
const BudgetStep = ({ budget, deferTitle, choice, locked, onChoose }: BudgetStepProps) => {
  const max = Math.max(budget.total, budget.remaining, 1) * 1.08
  const bar = budgetBar(budget.total, budget.remaining)
  const options: [BudgetChoice, string][] = [
    ...(deferTitle !== null ? ([['defer', deferOption(deferTitle)]] as [BudgetChoice, string][]) : []),
    ['shrink', LABELS.budget.shrink],
    ['keep', LABELS.budget.keep],
  ]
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
          <span>{bar.total}</span>
          <span>{bar.remaining}</span>
        </div>
      </div>
      {budget.fits ? (
        <p className="day-opening__lead">{LABELS.budget.fitsBody}</p>
      ) : (
        <>
          <p className="day-opening__lead">{budgetOverLead(budget.over)}</p>
          <div className="day-opening__opts">
            {options.map(([value, label]) => (
              <button
                key={value}
                type="button"
                className="day-opening__opt"
                aria-pressed={choice === value}
                disabled={locked}
                onClick={() => onChoose(value)}
              >
                <span className="day-opening__mark" aria-hidden="true">
                  <WorkspaceIcon name="check" width={12} height={12} />
                </span>
                <span className="day-opening__opt-text">{label}</span>
              </button>
            ))}
          </div>
        </>
      )}
    </>
  )
}

export default BudgetStep
