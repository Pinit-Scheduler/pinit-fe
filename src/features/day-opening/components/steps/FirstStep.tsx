import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { DraftItem } from '../../model/flow'
import { isTaskItem, minutesOf } from '../../model/flow'
import { clockOf, formatMinutes } from '../../model/format'
import { expectedLabel, LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type FirstStepProps = {
  items: DraftItem[]
  /** 고른 항목의 키. */
  chosen: string | null
  /** 회원 시간대. 일정 항목의 시작 시각을 그 시간대로 보인다. */
  zone: string
  locked: boolean
  onChoose: (key: string) => void
}

/** 항목의 시작('HH:mm'): 일정은 그 일정의 시작, 할 일은 "언제"에서 정한 시각. */
const startOf = (item: DraftItem, zone: string): string | null => {
  if (!isTaskItem(item)) return item.scheduleStart ? clockOf(item.scheduleStart, zone) : null
  return item.plannedStart ? clockOf(item.plannedStart, zone) : null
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
                {isTaskItem(item) ? expectedLabel(minutesOf(item)) : formatMinutes(minutesOf(item))}
              </span>
            </span>
          </button>
        )
      })}
    </div>
  </>
)

export default FirstStep
