import useRevalidatingQuery from '@shared/hooks/useRevalidatingQuery'
import { fetchWeeklyReview } from '@features/calibration/api/calibration'
import type { WeeklyReviewResponse } from '@features/calibration/types/calibration'
import { shortDate } from '../model/format'
import { missKey } from '../model/today'
import {
  LABELS,
  reviewDeferred,
  reviewItems,
  reviewLongestStreak,
  reviewMeasured,
  reviewOpenedDays,
  reviewSegment,
  reviewUnknown,
} from '../model/labels'
import './commitment-review.css'

const SEGMENTS = [
  ['met', LABELS.review.met],
  ['partly', LABELS.review.partly],
  ['notMet', LABELS.review.notMet],
  ['unknown', LABELS.review.unknown],
] as const

const MISS_LABELS = { PARTLY: LABELS.review.partly, NOT_MET: LABELS.review.notMet } as const

/**
 * 통계 주간 보기의 "다짐 회고"(설계 §8). 주간 리뷰 응답의 `commitments`가 있을 때만 그린다. 읽는 중·실패·`commitments` 없음(D5 전 서버)이면
 * 아무것도 그리지 않는다. 실패는 같은 주소를 읽는 `WeeklyReviewSection`이 보인다.
 */
const CommitmentReviewSection = ({ weekStart }: { weekStart: string }) => {
  const query = useRevalidatingQuery<WeeklyReviewResponse>(
    'statistics/commitments/' + weekStart,
    () => fetchWeeklyReview(weekStart),
    { invalidateOn: ['task', 'schedule'] },
  )

  const commitments = query.data?.commitments
  if (!commitments) return null

  const measured = commitments.items - commitments.actualUnknown
  return (
    <section className="commitment-review" aria-busy={query.isRefreshing || undefined}>
      <div className="commitment-review__head">
        <h2>{LABELS.review.title}</h2>
        <p>{LABELS.review.lead}</p>
      </div>
      {commitments.openedDays === 0 ? (
        <p className="commitment-review__empty">{LABELS.review.empty}</p>
      ) : (
        <>
          <ul className="commitment-review__stats">
            <li>{reviewOpenedDays(commitments.openedDays)}</li>
            <li>{reviewLongestStreak(commitments.longestStreak)}</li>
            <li>{reviewItems(commitments.items)}</li>
          </ul>
          <div className="commitment-review__bar">
            {SEGMENTS.filter(([key]) => commitments[key] > 0).map(([key, label]) => (
              <span
                key={key}
                className={`commitment-review__segment commitment-review__segment--${key}`}
                style={{ flexGrow: commitments[key] }}
                aria-label={reviewSegment(label, commitments[key])}
                role="img"
              />
            ))}
          </div>
          <ul className="commitment-review__legend">
            {SEGMENTS.map(([key, label]) => (
              <li key={key}>
                <span className={`commitment-review__dot commitment-review__segment--${key}`} aria-hidden="true" />
                {reviewSegment(label, commitments[key])}
              </li>
            ))}
          </ul>
          <p className="commitment-review__line">{reviewDeferred(commitments.deferred)}</p>
          <p className="commitment-review__line">
            {measured > 0 && <span>{reviewMeasured(measured, commitments.plannedMinutes, commitments.actualMinutes)}</span>}
            {commitments.actualUnknown > 0 && <span>{reviewUnknown(commitments.actualUnknown)}</span>}
          </p>
          {commitments.misses.length > 0 && (
            <div className="commitment-review__misses">
              <h3>{LABELS.review.missesHeader}</h3>
              <ul>
                {commitments.misses.map((miss) => (
                  <li key={missKey(miss)}>
                    <div>
                      <b>
                        {shortDate(miss.date)} {miss.taskTitle}
                      </b>
                      {miss.doneCondition && <span>{LABELS.review.conditionPrefix + miss.doneCondition}</span>}
                    </div>
                    <span className={`commitment-review__badge commitment-review__badge--${miss.outcome.toLowerCase()}`}>
                      {MISS_LABELS[miss.outcome]}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </>
      )}
    </section>
  )
}

export default CommitmentReviewSection
