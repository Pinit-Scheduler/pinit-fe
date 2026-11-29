import { deadlineLabel } from '../../model/format'
import { taskOrdinal } from '../../model/labels'

type TaskLineProps = { title: string; deadlineDate: string | null; today: string; position: number }

/** 지금 묻는 할 일: 파란 점, 제목과 마감 표시, 아래에 몇 번째 할 일인지. */
const TaskLine = ({ title, deadlineDate, today, position }: TaskLineProps) => {
  const deadline = deadlineLabel(deadlineDate, today)
  return (
    <div className="day-opening__taskline">
      <span className="day-opening__taskline-dot" aria-hidden="true" />
      <div className="day-opening__taskline-text">
        <b>{title}</b>
        <span className={`day-opening__pill${deadline.urgent ? ' day-opening__pill--hot' : ''}`}>{deadline.text}</span>
        <div className="day-opening__taskline-meta">{taskOrdinal(position)}</div>
      </div>
    </div>
  )
}

export default TaskLine
