import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { WarmupQuestion } from '../../api/dayOpeningApi'
import type { WarmupResult } from '../../model/warmup'
import { LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type WarmupStepProps = {
  question: WarmupQuestion
  chosen: number | null
  result: WarmupResult | null
  onChoose: (index: number) => void
}

const WarmupStep = ({ question, chosen, result, onChoose }: WarmupStepProps) => (
  <>
    <StepHeading kicker={LABELS.warmup.kicker} title={question.prompt} />
    <div className="day-opening__opts">
      {question.choices.map((choice, index) => {
        const right = result !== null && index === result.answerIndex
        const wrong = result !== null && !result.correct && index === result.chosenIndex
        return (
          <button
            key={choice}
            type="button"
            className={`day-opening__opt${right ? ' is-right' : ''}${wrong ? ' is-wrong' : ''}`}
            aria-pressed={chosen === index}
            disabled={result !== null}
            onClick={() => onChoose(index)}
          >
            <span className="day-opening__mark" aria-hidden="true">
              <WorkspaceIcon name="check" width={12} height={12} />
            </span>
            <span className="day-opening__opt-text">{choice}</span>
          </button>
        )
      })}
    </div>
  </>
)

export default WarmupStep
