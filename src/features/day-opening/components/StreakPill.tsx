import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'

type StreakPillProps = {
  count: number
  /** 숫자를 포함한 전체 글("12일 연속"). 숫자만 `<b>`로 감싸 바꿔 읽을 수 있게 한다. */
  label: string
  title?: string
  className?: string
}

/** 연속 알약: 달력 체크 아이콘과 "N일 연속". */
const StreakPill = ({ count, label, title, className }: StreakPillProps) => {
  const text = String(count)
  const at = label.indexOf(text)
  return (
    <span className={`day-opening-streak${className ? ` ${className}` : ''}`} title={title}>
      <WorkspaceIcon name="calendarCheck" width={16} height={16} aria-hidden="true" />
      <span>
        {at < 0 ? (
          label
        ) : (
          <>
            {label.slice(0, at)}
            <b className="day-opening-streak__n">{text}</b>
            {label.slice(at + text.length)}
          </>
        )}
      </span>
    </span>
  )
}

export default StreakPill
