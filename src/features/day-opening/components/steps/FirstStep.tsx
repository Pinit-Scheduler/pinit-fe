import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { PlanItemView } from '../../api/dayOpeningApi'
import { clockOf, formatMinutes } from '../../model/format'
import { expectedLabel, LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type FirstStepProps = {
  /** 저장된 계획의 항목 가운데 미루지 않은 것(초안 차례). */
  items: PlanItemView[]
  /** 고른 항목의 키. */
  chosen: string | null
  /** 회원 시간대. 일정 항목의 시작 시각을 그 시간대로 보인다. */
  zone: string
  locked: boolean
  onChoose: (key: string) => void
}

/** 항목의 시작('HH:mm'): 일정은 그 일정의 시작, 할 일은 서버 계획의 `plannedStart`(회원 시간대 LocalDateTime). */
const startOf = (item: PlanItemView, zone: string): string | null => {
  const at = item.kind === 'SCHEDULE' ? item.scheduleStart : item.plannedStart
  return at ? clockOf(at, zone) : null
}

const FirstStep = ({ items, chosen, zone, locked, onChoose }: FirstStepProps) => (
  <>
    <StepHeading kicker={LABELS.first.kicker} title={LABELS.first.title} />
    <div className="day-opening__opts">
      {items.map((item) => {
        const start = startOf(item, zone)
        return (
          <button
            key={item.key}
            type="button"
            className="day-opening__opt"
            aria-pressed={chosen === item.key}
            disabled={locked}
            onClick={() => onChoose(item.key)}
          >
            <span className="day-opening__mark" aria-hidden="true">
              <WorkspaceIcon name="check" width={12} height={12} />
            </span>
            <span className="day-opening__pick-text">
              {start ? (
                <span className="day-opening__pick-title">
                  <span className="day-opening__pick-time">{start}</span>
                  <b>{item.title}</b>
                </span>
              ) : (
                <b>{item.title}</b>
              )}
              <span className="day-opening__meta">
                {item.kind === 'SCHEDULE' ? formatMinutes(item.minutes) : expectedLabel(item.minutes)}
              </span>
            </span>
          </button>
        )
      })}
    </div>
  </>
)

export default FirstStep
