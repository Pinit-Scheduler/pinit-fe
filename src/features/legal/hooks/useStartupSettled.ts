import { willAutoOpen } from '@features/day-opening/autoOpen'
import { useDayOpeningToday } from '@features/day-opening/hooks/useDayOpeningToday'
import { DAY_OPENING_PATH } from '@features/day-opening/paths'
import { useOnboarding } from '@features/onboarding'
import { isNativeShell } from '@shared/native/nativeShell'

const TODAY_PATH = '/app/today'

/**
 * 앱을 열 때 저절로 뜨는 다른 것이 끝났는지. 둘러보기, 하루 열기, 약관 동의, 처리방침 변경 안내 순서다.
 * 오늘 화면에서는 하루 열기가 저절로 열릴지 정해질 때까지 기다린다.
 */
export const useStartupSettled = (pathname: string) => {
  const onboarding = useOnboarding()
  const waitsForDayOpening = pathname === TODAY_PATH && !isNativeShell()
  const { data, error } = useDayOpeningToday(waitsForDayOpening)
  const touring =
    onboarding.isLoading || (onboarding.tourAvailable && (onboarding.response?.pendingTour.length ?? 0) > 0)
  if (touring || pathname === DAY_OPENING_PATH) return false
  if (!waitsForDayOpening) return true
  return data ? !willAutoOpen(data) : error !== null
}
