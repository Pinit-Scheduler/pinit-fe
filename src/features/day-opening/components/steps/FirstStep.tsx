import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import type { DraftItem } from '../../model/flow'
import { minutesOf } from '../../model/flow'
import { expectedLabel, LABELS } from '../../model/labels'
import StepHeading from './StepHeading'

type FirstStepProps = { items: DraftItem[]; chosen: number | null; locked: boolean; onChoose: (taskId: number) => void }

const FirstStep = ({ items, chosen, locked, onChoose }: FirstStepProps) => (
  <>
    <StepHeading kicker={LABELS.first.kicker} title={LABELS.first.title} />
    <div className="day-opening__opts">
      {items.map((item) => (
        <button
          key={item.taskId}
          type="button"
          className="day-opening__opt"
          aria-pressed={chosen === item.taskId}
          disabled={locked}
          onClick={() => onChoose(item.taskId)}
        >
          <span className="day-opening__mark" aria-hidden="true">
            <WorkspaceIcon name="check" width={12} height={12} />
          </span>
          <span className="day-opening__pick-text">
            <b>{item.title}</b>
            <span className="day-opening__meta">{expectedLabel(minutesOf(item))}</span>
          </span>
        </button>
      ))}
    </div>
  </>
)

export default FirstStep
