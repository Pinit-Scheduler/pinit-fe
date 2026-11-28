import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { activeItems, minutesOf, type Draft, type DraftItem } from '../../model/flow'
import { formatMinutes } from '../../model/format'
import { expectedLabel, finishSummary, LABELS } from '../../model/labels'

type FinishStepProps = {
  draft: Draft
  streak: number
  /** 이번에 처음 마쳤을 때만 배지가 튀어나온다. */
  celebrate: boolean
  /** 마친 날을 다시 열었을 때만: 다시 정하기. */
  onReopen?: (() => void) | null
  reopenBusy?: boolean
}

/** 첫 순서 먼저, 그다음 목록 차례. */
const ordered = (draft: Draft): DraftItem[] => {
  const items = activeItems(draft)
  return [
    ...items.filter((item) => item.taskId === draft.firstTaskId),
    ...items.filter((item) => item.taskId !== draft.firstTaskId),
  ]
}

const FinishStep = ({ draft, streak, celebrate, onReopen, reopenBusy }: FinishStepProps) => {
  const items = ordered(draft)
  const deferred = draft.items.filter((item) => item.deferred)
  const total = items.reduce((sum, item) => sum + minutesOf(item), 0)
  return (
    <div className="day-opening__finish">
      <div className="day-opening__hero">
        <div className={`day-opening__badge${celebrate ? ' day-opening__badge--pop' : ''}`} aria-hidden="true">
          <WorkspaceIcon name="check" width={56} height={56} />
        </div>
        <h1 tabIndex={-1}>{LABELS.finish.title}</h1>
        <p className="day-opening__lead day-opening__summary">{finishSummary(items.length, total, streak)}</p>
      </div>
      <ol className="day-opening__plan">
        {items.map((item, index) => (
          <li key={item.taskId} style={{ ['--day-opening-order' as string]: index }}>
            <span className="day-opening__plan-n">{index + 1}</span>
            <div className="day-opening__plan-text">
              <b>{item.title}</b>
              <span>{LABELS.finish.donePrefix + (item.doneCondition ?? LABELS.finish.emptyValue)}</span>
              <span className="day-opening__plan-why">{LABELS.finish.whyPrefix + (item.impact ?? LABELS.finish.emptyValue)}</span>
            </div>
            <span className="day-opening__plan-min">{formatMinutes(minutesOf(item))}</span>
          </li>
        ))}
      </ol>
      {deferred.length > 0 && (
        <section className="day-opening__deferred" aria-label={LABELS.finish.deferredHeader}>
          <h2>{LABELS.finish.deferredHeader}</h2>
          <ul>
            {deferred.map((item) => (
              <li key={item.taskId}>
                <b>{item.title}</b>
                <span>{expectedLabel(minutesOf(item))}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {onReopen && (
        <button type="button" className="day-opening__link day-opening__reopen" disabled={reopenBusy} onClick={onReopen}>
          {LABELS.finish.reopen}
        </button>
      )}
    </div>
  )
}

export default FinishStep
