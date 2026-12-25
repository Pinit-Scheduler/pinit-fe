import { useTimePreferences } from '@contexts/TimePreferencesContext'
import useRevalidatingQuery from '@shared/hooks/useRevalidatingQuery'
import { getTodayWithOffset, toDateKey } from '@shared/utils/datetime'
import { fetchDayOpeningToday, type DayOpeningToday } from '../api/dayOpeningApi'
import { todayQueryKey } from '../api/dayOpeningQuery'
import { LABELS } from '../model/labels'

/** 오늘(회원 시간대)의 질의 열쇠. 날짜나 시간대가 바뀌면 다른 열쇠다. */
export const useDayKey = (): string => {
  const { offsetMinutes } = useTimePreferences()
  return `${toDateKey(getTodayWithOffset(offsetMinutes))}@${offsetMinutes}`
}

/** R1. 오늘 카드와 완료 확인 시트가 함께 읽는다. 작업·일정이 바뀌면 다시 읽는다. `enabled`가 false면 읽지 않는다. */
export const useDayOpeningToday = (enabled = true) => {
  const dayKey = useDayKey()
  const query = useRevalidatingQuery<DayOpeningToday>(enabled ? todayQueryKey(dayKey) : null, fetchDayOpeningToday, {
    invalidateOn: ['task', 'schedule'],
    errorMessage: LABELS.todayCard.failed,
  })
  return { ...query, dayKey }
}
