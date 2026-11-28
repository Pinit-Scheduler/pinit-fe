import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { LABELS } from '../model/labels'

type FlowTopBarProps = {
  progress: number
  streak: number
  onClose: () => void
  /** 응답을 받지 못한 저장이 있으면 위 막대 아래 줄. */
  saveFailed: boolean
  onRetry: () => void
}

/** 흐름의 위 막대: 그만하기, 진행 막대(뒤로 가지 않는다), 연속. */
const FlowTopBar = ({ progress, streak, onClose, saveFailed, onRetry }: FlowTopBarProps) => (
  <header className="day-opening__top">
    <div className="day-opening__top-row">
      <button type="button" className="day-opening__close" aria-label={LABELS.topBar.close} onClick={onClose}>
        <WorkspaceIcon name="close" width={22} height={22} />
      </button>
      <div
        className="day-opening__progress"
        role="progressbar"
        aria-label={LABELS.topBar.progress}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-valuenow={progress}
      >
        <i style={{ transform: `scaleX(${Math.max(0.04, progress / 100)})` }} />
      </div>
      <span className="day-opening__streak" title={LABELS.topBar.streakTitle}>
        <svg viewBox="0 0 16 16" width="16" height="16" aria-hidden="true">
          <path
            d="M8 1.5c.6 2.2 3.8 3.6 3.8 7.2A3.8 3.8 0 0 1 8 12.5a3.8 3.8 0 0 1-3.8-3.8c0-1.5.7-2.5 1.5-3.3.1 1.2.7 1.9 1.4 2.2C7 5.8 7.2 3.4 8 1.5Z"
            fill="currentColor"
          />
        </svg>
        {streak}
      </span>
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
