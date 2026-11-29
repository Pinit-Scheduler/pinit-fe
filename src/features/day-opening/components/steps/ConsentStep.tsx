import StepHeading from './StepHeading'

type ConsentStepProps = { disclosure: { title: string; lead: string; sends: string } }

/** AI 동의 카드(ADR §12 Q1). 단추는 아래 띠에 있다. */
const ConsentStep = ({ disclosure }: ConsentStepProps) => (
  <>
    <StepHeading title={disclosure.title} lead={disclosure.lead} />
    <p className="day-opening__sends">{disclosure.sends}</p>
  </>
)

export default ConsentStep
