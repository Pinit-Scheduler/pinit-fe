import { deadlineLabel } from '../../model/format'

/** 지금 묻는 할 일 한 줄: 제목과 마감 표시. */
const TaskLine = ({ title, deadlineDate, today }: { title: string; deadlineDate: string | null; today: string }) => {
  const deadline = deadlineLabel(deadlineDate, today)
  return (
    <div className="day-opening__taskline">
      <b>{title}</b>
      <span className={`day-opening__pill${deadline.urgent ? ' day-opening__pill--hot' : ''}`}>{deadline.text}</span>
    </div>
  )
}

export default TaskLine
