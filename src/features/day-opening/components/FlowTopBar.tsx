import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { LABELS, stepCount, streakPill } from '../model/labels'
import StreakPill from './StreakPill'

type FlowTopBarProps = {
  progress: number
  count: { n: number; m: number }
  streak: number
  /** 돌아갈 단계가 없으면 null(← 단추를 그리지 않는다). */
  onBack: (() => void) | null
  onClose: () => void
  /** 응답을 받지 못한 저장이 있으면 위 막대 아래 줄. */
  saveFailed: boolean
  onRetry: () => void
}

/** 흐름의 위 막대: 이전 단계, 그만하기, 연속, 머리 줄(하루 열기·N / M)과 진행 막대(뒤로 가지 않는다). */
const FlowTopBar = ({ progress, count, streak, onBack, onClose, saveFailed, onRetry }: FlowTopBarProps) => (
  <header className="day-opening__top">
    <div className="day-opening__top-row">
      {onBack && (
        <button type="button" className="day-opening__back" aria-label={LABELS.topBar.back} onClick={onBack}>
          <WorkspaceIcon name="back" width={22} height={22} />
        </button>
      )}
      <button type="button" className="day-opening__close" aria-label={LABELS.topBar.close} onClick={onClose}>
        <WorkspaceIcon name="close" width={22} height={22} />
      </button>
      <div className="day-opening__top-main">
        <div className="day-opening__top-head">
          <span className="day-opening__top-title">{LABELS.topBar.title}</span>
          <span className="day-opening__top-count">{stepCount(count.n, count.m)}</span>
        </div>
        <div
          className="day-opening__progress"
          role="progressbar"
          aria-label={LABELS.topBar.progress}
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={progress}
        >
          <i style={{ width: `${Math.max(4, progress)}%` }} />
        </div>
      </div>
      <StreakPill className="day-opening__streak" count={streak} label={streakPill(streak)} title={LABELS.topBar.streakTitle} />
    </div>
    {saveFailed && (
      <div className="day-opening__save-failed" role="status">
        <span>{LABELS.common.saveFailed}</span>
        <button type="button" onClick={onRetry}>
          {LABELS.common.retry}
        </button>
      </div>
    )}
  </header>
)

export default FlowTopBar
