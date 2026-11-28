/** 연속 표시. 오늘 처음 마칠 때만 숫자를 올린다(다시 정하기 뒤 다시 마쳐도 그대로). */

import type { Streak } from '../api/dayOpeningApi'

export type { Streak }

export const streakTransition = (before: Streak, after: Streak): { from: number; to: number; bumped: boolean } => ({
  from: before.current,
  to: after.current,
  bumped: !before.todayDone && after.todayDone && after.current > before.current,
})
