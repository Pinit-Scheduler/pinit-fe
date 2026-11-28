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
    <div className={`day-opening__opts${question.choices.length === 3 && question.choices.every((c) => c.length <= 6) ? ' day-opening__opts--grid' : ''}`}>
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
            {choice}
          </button>
        )
      })}
    </div>
  </>
)

export default WarmupStep
