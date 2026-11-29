import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { queryStore } from '@shared/utils/queryStore'
import { fetchDayOpeningToday, type DayOpeningToday } from './dayOpeningApi'

/** 흐름 페이지, 오늘 카드, 완료 확인 시트가 함께 읽는 R1의 질의 키. 계정 범위는 질의 저장소가 앞에 붙인다. */
export const TODAY_QUERY_KEY = 'day-opening/today'

export const todayQueryKey = (dayKey: string): string => `${TODAY_QUERY_KEY}/${dayKey}`

const scopedKey = (dayKey: string) => `${currentAccountScope()}|${todayQueryKey(dayKey)}`

/** 화면이 이미 아는 R1(저장한 결과 등)을 질의 저장소에 넣는다. `undefined`를 돌려주면 바꾸지 않는다. */
export const rememberToday = (
  dayKey: string,
  update: (previous: DayOpeningToday | undefined) => DayOpeningToday | undefined,
) => queryStore.setData<DayOpeningToday>(scopedKey(dayKey), update)

/** R1을 새로 읽어 질의 저장소에 넣는다. */
export const refreshToday = async (dayKey: string): Promise<DayOpeningToday> => {
  const today = await fetchDayOpeningToday()
  rememberToday(dayKey, () => today)
  return today
}
