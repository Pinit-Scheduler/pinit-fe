import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { Option, OptionsView } from '../../model/answers'
import { LABELS, sourceLabel } from '../../model/labels'
import NoteLine from '../NoteLine'
import StepHeading from './StepHeading'
import TaskLine from './TaskLine'

type ChoiceStepProps = {
  field: 'impact' | 'doneCondition'
  title: string
  deadlineDate: string | null
  /** 고른 일 가운데 몇 번째인지(1부터). */
  position: number
  today: string
  /** 일정 항목의 시작('HH:mm'). 할 일 항목은 null. */
  time?: string | null
  view: OptionsView
  chosen: Option | null
  typed: string
  locked: boolean
  onChoose: (option: Option) => void
  onType: (text: string) => void
}

/** 왜·어디까지: 선택지(기다리는 동안은 회색 자리 둘) + 직접 쓰기 한 줄. */
const ChoiceStep = ({ field, title, deadlineDate, position, today, time, view, chosen, typed, locked, onChoose, onType }: ChoiceStepProps) => {
  const copy = field === 'impact' ? LABELS.why : LABELS.done
  return (
    <>
      <StepHeading kicker={copy.kicker} title={copy.title} />
      <TaskLine title={title} deadlineDate={deadlineDate} today={today} position={position} time={time} />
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
            <span className="day-opening__mark" aria-hidden="true">
              <WorkspaceIcon name="check" width={12} height={12} />
            </span>
            <span className="day-opening__opt-text">{option.text}</span>
            {sourceLabel(option.source) && <span className="day-opening__src">{sourceLabel(option.source)}</span>}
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
      {view.note && <NoteLine tone="info">{view.note === 'history' ? LABELS.options.history : LABELS.options.none}</NoteLine>}
    </>
  )
}

export default ChoiceStep
