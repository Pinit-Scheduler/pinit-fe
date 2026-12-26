import type { SplitReport } from '../api/splitProposals'
import { REPORT_AS_PROPOSED, reportSections } from '../utils/splitProposalLabels'

/**
 * 제안의 보고서. 성과용 문장은 화면 머리에 늘 있어 여기서 되풀이하지 않는다.
 * 조각을 빼거나 고쳐도 글은 바뀌지 않는다. 뺀 조각이 있으면 그 점을 맨 위에 알린다.
 */
export default function SplitReportView({
  report,
  piecesRemoved,
}: {
  report: SplitReport
  piecesRemoved: boolean
}) {
  return (
    <section className="split-report" aria-label="보고서">
      {piecesRemoved && <p className="split-report__note">{REPORT_AS_PROPOSED}</p>}
      {reportSections(report).map(({ title, body }) => (
        <div key={title} className="split-report__section">
          <h2>{title}</h2>
          <p>{body}</p>
        </div>
      ))}
    </section>
  )
}
