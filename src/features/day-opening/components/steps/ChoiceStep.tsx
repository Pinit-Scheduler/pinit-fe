import type { Option, OptionsView } from '../../model/answers'
import { LABELS } from '../../model/labels'
import StepHeading from './StepHeading'
import TaskLine from './TaskLine'

type ChoiceStepProps = {
  field: 'impact' | 'doneCondition'
  title: string
  deadlineDate: string | null
  today: string
  view: OptionsView
  chosen: Option | null
  typed: string
  locked: boolean
  onChoose: (option: Option) => void
  onType: (text: string) => void
}

/** 왜·어디까지: 선택지(기다리는 동안은 회색 자리 둘) + 직접 쓰기 한 줄. */
const ChoiceStep = ({ field, title, deadlineDate, today, view, chosen, typed, locked, onChoose, onType }: ChoiceStepProps) => {
  const copy = field === 'impact' ? LABELS.why : LABELS.done
  return (
    <>
      <StepHeading kicker={copy.kicker} title={copy.title} />
      <TaskLine title={title} deadlineDate={deadlineDate} today={today} />
      <div className="day-opening__opts" aria-busy={view.loading || undefined}>
        {view.options.map((option) => (
          <button
            key={option.text}
            type="button"
            className="day-opening__opt"
            aria-pressed={chosen?.text === option.text && !typed}
            disabled={locked}
            onClick={() => onChoose(option)}
          >
            {option.text}
          </button>
        ))}
        {view.loading && (
          <div className="day-opening__skeletons" aria-label={LABELS.options.loading} role="status">
            <span />
            <span />
          </div>
        )}
        <input
          className="day-opening__free"
          type="text"
          value={typed}
          placeholder={copy.input}
          aria-label={copy.input}
          disabled={locked}
          onChange={(event) => onType(event.target.value)}
        />
      </div>
      {view.note && <p className="day-opening__note">{view.note === 'history' ? LABELS.options.history : LABELS.options.none}</p>}
    </>
  )
}

export default ChoiceStep
