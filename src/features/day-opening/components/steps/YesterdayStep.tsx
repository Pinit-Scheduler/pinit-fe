import type { DayOpeningItemView, Outcome } from '../../api/dayOpeningApi'
import { LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type Choice = Exclude<Outcome, 'NONE'>
type YesterdayStepProps = {
  items: DayOpeningItemView[]
  value: Record<number, Choice>
  onChange: (itemId: number, outcome: Choice) => void
  locked: boolean
}

const CHOICES: [Choice, string][] = [
  ['MET', LABELS.yesterday.met],
  ['PARTLY', LABELS.yesterday.partly],
  ['NOT_MET', LABELS.yesterday.notMet],
]

const YesterdayStep = ({ items, value, onChange, locked }: YesterdayStepProps) => (
  <>
    <StepHeading kicker={LABELS.yesterday.kicker} title={LABELS.yesterday.title} />
    <ul className="day-opening__yesterday">
      {items.map((item) => (
        <li key={item.id}>
          <b>{item.taskTitle}</b>
          {item.doneCondition && <span className="day-opening__meta">{LABELS.finish.donePrefix + item.doneCondition}</span>}
          <div className="day-opening__chips" role="group" aria-label={item.taskTitle}>
            {CHOICES.map(([outcome, label]) => (
              <button
                key={outcome}
                type="button"
                className="day-opening__chip"
                aria-pressed={value[item.id] === outcome}
                disabled={locked}
                onClick={() => onChange(item.id, outcome)}
              >
                {label}
              </button>
            ))}
          </div>
        </li>
      ))}
    </ul>
  </>
)

export default YesterdayStep
