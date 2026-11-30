import { deadlineLabel, formatMinutes } from '../../model/format'
import { taskOrdinal } from '../../model/labels'

type TaskLineProps = {
  title: string
  deadlineDate: string | null
  today: string
  position: number
  /** 일정 항목의 시작('HH:mm'). 있으면 마감 대신 보인다. */
  time?: string | null
  /** 정한 분. 있으면 마감 옆에 보인다("언제"). */
  minutes?: number | null
}

/** 지금 묻는 항목: 파란 점, 제목과 마감(일정이면 시작 시각) 표시, 아래에 몇 번째 할 일인지. */
const TaskLine = ({ title, deadlineDate, today, position, time, minutes }: TaskLineProps) => {
  const deadline = deadlineLabel(deadlineDate, today)
  return (
    <div className="day-opening__taskline">
      <span className="day-opening__taskline-dot" aria-hidden="true" />
      <div className="day-opening__taskline-text">
        <b>{title}</b>
        {time ? (
          <span className="day-opening__pill">{time}</span>
        ) : (
          <span className={`day-opening__pill${deadline.urgent ? ' day-opening__pill--hot' : ''}`}>{deadline.text}</span>
        )}
        {minutes != null && <span className="day-opening__pill">{formatMinutes(minutes)}</span>}
        <div className="day-opening__taskline-meta">{taskOrdinal(position)}</div>
      </div>
    </div>
  )
}

export default TaskLine
