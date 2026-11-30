import { LABELS } from '../../model/labels'
import NoteLine from '../NoteLine'
import StepHeading from './StepHeading'
import TaskLine from './TaskLine'

type WhenStepProps = {
  title: string
  deadlineDate: string | null
  /** 이 할 일에 정한 분. */
  minutes: number
  /** 고른 일 가운데 몇 번째인지(1부터). */
  position: number
  today: string
  /** 시작 보기(`whenOptions`): 회원 시간대 LocalDateTime과 그 이름. */
  options: { value: string; label: string }[]
  chosen: string | null
  locked: boolean
  onChoose: (start: string) => void
  /** 들어갈 칸이 없을 때: 그 할 일의 얼마나로 돌아가 분을 줄인다. */
  onShrink: () => void
  /** 들어갈 칸이 없을 때: 내일로 미룬다. 남은 항목이 하나면 없다. */
  onDefer: (() => void) | null
}

/** 언제: 오늘 빈 칸의 시작 보기(분 칩과 같은 선택 행). 칸이 없으면 안내 줄과 줄이기·미루기. */
const WhenStep = ({ title, deadlineDate, minutes, position, today, options, chosen, locked, onChoose, onShrink, onDefer }: WhenStepProps) => (
  <>
    <StepHeading kicker={LABELS.when.kicker} title={LABELS.when.title} />
    <TaskLine title={title} deadlineDate={deadlineDate} today={today} position={position} minutes={minutes} />
    {options.length > 0 ? (
      <div className="day-opening__chips-grid">
        {options.map((option) => (
          <button
            key={option.value}
            type="button"
            className="day-opening__opt day-opening__opt--chip"
            aria-pressed={chosen === option.value}
            disabled={locked}
            onClick={() => onChoose(option.value)}
          >
            {option.label}
          </button>
        ))}
      </div>
    ) : (
      <>
        <NoteLine tone="info" title={LABELS.when.empty} />
        <div className="day-opening__when-actions">
          <button type="button" className="workspace-button" disabled={locked} onClick={onShrink}>
            {LABELS.when.shrink}
          </button>
          {onDefer && (
            <button type="button" className="workspace-button" disabled={locked} onClick={onDefer}>
              {LABELS.when.defer}
            </button>
          )}
        </div>
      </>
    )}
  </>
)

export default WhenStep
