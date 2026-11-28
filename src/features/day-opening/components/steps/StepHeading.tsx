type StepHeadingProps = { kicker?: string; title: string; lead?: string }

/** 카드 머리. 카드가 바뀌면 초점이 이 제목으로 온다. */
const StepHeading = ({ kicker, title, lead }: StepHeadingProps) => (
  <>
    {kicker && <div className="day-opening__kicker">{kicker}</div>}
    <h1 tabIndex={-1}>{title}</h1>
    {lead && <p className="day-opening__lead">{lead}</p>}
  </>
)

export default StepHeading
