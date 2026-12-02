import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { dateKicker, formatMinutes } from '../../model/format'
import { LABELS, streakDays } from '../../model/labels'

/** 숫자는 서버 값이다: 후보 수는 `pickCatalog.length`, 시간은 `plan.budget.capacityMinutes`(판단 17). */
type IntroStepProps = { date: string; candidateCount: number; capacityMinutes: number; streak: number }

const IntroStep = ({ date, candidateCount, capacityMinutes, streak }: IntroStepProps) => (
  <div className="day-opening__hero">
    <div className="day-opening__badge" aria-hidden="true">
      <WorkspaceIcon name="sun" width={56} height={56} />
    </div>
    <div className="day-opening__kicker">{dateKicker(date)}</div>
    <h1 tabIndex={-1}>{LABELS.intro.title}</h1>
    <p className="day-opening__lead">
      {LABELS.intro.lead}
      <br />
      {LABELS.intro.leadTime}
    </p>
    <dl className="day-opening__stats">
      <div>
        <dt>{LABELS.intro.candidates}</dt>
        <dd>{candidateCount}</dd>
      </div>
      <div>
        <dt>{LABELS.intro.remaining}</dt>
        <dd>{formatMinutes(capacityMinutes)}</dd>
      </div>
      <div>
        <dt>{LABELS.intro.streak}</dt>
        <dd>{streakDays(streak)}</dd>
      </div>
    </dl>
  </div>
)

export default IntroStep
