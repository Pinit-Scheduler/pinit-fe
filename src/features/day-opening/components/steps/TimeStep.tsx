import { formatMinutes } from '../../model/format'
import { LABELS } from '../../model/labels'
import NoteLine from '../NoteLine'
import StepHeading from './StepHeading'
import TaskLine from './TaskLine'

type TimeStepProps = {
  title: string
  deadlineDate: string | null
  /** 고른 일 가운데 몇 번째인지(1부터). */
  position: number
  today: string
  /** 서버 칩(`focus.chips`). 들어설 때의 계산을 기다리는 동안은 null. */
  chips: number[] | null
  chosen: number
  locked: boolean
  /** 칩을 받을 계산이 실패했다. */
  failed: boolean
  onRetry: () => void
  onChoose: (minutes: number) => void
}

/** 얼마나: 서버 칩 한 줄. 칩이 오기 전에는 기다림 자리, 받지 못했으면 다시 시도(판단 6). */
const TimeStep = ({ title, deadlineDate, position, today, chips, chosen, locked, failed, onRetry, onChoose }: TimeStepProps) => (
  <>
    <StepHeading kicker={LABELS.time.kicker} title={LABELS.time.title} />
    <TaskLine title={title} deadlineDate={deadlineDate} today={today} position={position} />
    {failed ? (
      <>
        <NoteLine tone="warn" role="alert" title={LABELS.todayCard.failed} />
        <div className="day-opening__when-actions">
          <button type="button" className="workspace-button" onClick={onRetry}>
            {LABELS.common.retry}
          </button>
        </div>
      </>
    ) : chips === null ? (
      <div className="day-opening__skeletons" aria-label={LABELS.options.loading} role="status">
        <span />
        <span />
      </div>
    ) : (
      <div className="day-opening__chips-grid">
        {chips.map((minutes) => (
          <button
            key={minutes}
            type="button"
            className="day-opening__opt day-opening__opt--chip"
            aria-pressed={chosen === minutes}
            disabled={locked}
            onClick={() => onChoose(minutes)}
          >
            {formatMinutes(minutes)}
          </button>
        ))}
      </div>
    )}
  </>
)

export default TimeStep
