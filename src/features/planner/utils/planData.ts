/** Which day-plan data belongs on screen, and what the timeline shows. */

/** Everything the day-plan fetch depends on except the manual refresh counter. */
export const dayPlanKey = ({
  date,
  zoneId,
  horizonDays,
  spaceId,
  projectId,
  focus,
}: {
  date: string
  zoneId: string
  horizonDays: number
  spaceId: number | null
  projectId: number | null
  /** 하루 열기에서 고른 할 일과 분(ADR-0038 §5). 있으면 스페이스와 상관없이 그 할 일만 계획한다 */
  focus?: { taskIds: readonly number[]; minutes: readonly number[] } | null
}) =>
  `${date}@${zoneId}/${horizonDays}/${spaceId ?? 'all'}/${projectId ?? 'all'}` +
  (focus ? `/focus:${focus.taskIds.join(',')}:${focus.minutes.join(',')}` : '')

/**
 * Schedules on the timeline: the ones read with the plan plus the ones this page just created,
 * so a created schedule takes its block's place at once instead of after the refetch.
 */
export const withCreatedSchedules = <S extends { id: number }>(
  schedules: readonly S[],
  created: { date: string; schedules: readonly S[] } | null,
  planDate: string | null,
): S[] => {
  if (!created || created.date !== planDate || created.schedules.length === 0)
    return schedules as S[]
  const known = new Set(schedules.map((schedule) => schedule.id))
  const extra = created.schedules.filter((schedule) => !known.has(schedule.id))
  return extra.length === 0 ? (schedules as S[]) : [...schedules, ...extra]
}

/**
 * Whether an existing schedule keeps its planned time from new blocks. A completed schedule does not
 * (BE ADR-0034): the server proposes into its planned span and accepts a block there, so the page must
 * not report an overlap with it.
 */
export const blocksPlacement = (schedule: { state: string }): boolean =>
  schedule.state !== 'COMPLETED'
