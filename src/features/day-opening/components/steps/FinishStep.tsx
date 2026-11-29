import { finishLead, LABELS } from '../../model/labels'

type FinishStepProps = {
  streak: number
  /** 마친 날을 다시 열었을 때만: 다시 정하기. */
  onReopen?: (() => void) | null
  reopenBusy?: boolean
}

/** 마무리: 제목과 요약. 고른 일 목록과 미룬 일은 오늘 계획 판에 있다. */
const FinishStep = ({ streak, onReopen, reopenBusy }: FinishStepProps) => {
  return (
    <div className="day-opening__finish">
      <div className="day-opening__kicker">{LABELS.finish.kicker}</div>
      <h1 tabIndex={-1}>{LABELS.finish.title}</h1>
      <p className="day-opening__lead day-opening__summary">{finishLead(streak)}</p>
      {onReopen && (
        <button type="button" className="day-opening__link day-opening__reopen" disabled={reopenBusy} onClick={onReopen}>
          {LABELS.finish.reopen}
        </button>
      )}
    </div>
  )
}

export default FinishStep
