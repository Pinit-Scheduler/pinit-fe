/**
 * AI 동의 카드를 보일지. 서버가 AI를 쓸 수 있고, 아직 동의하지 않았고, 화면이 아는 안내 버전이고,
 * 이 기기에서 그 계정이 그 버전을 거절하지 않았을 때만 묻는다.
 */

import type { SuggestionAvailability } from '../api/dayOpeningApi'

export type { SuggestionAvailability }

export const declinedValue = (account: string, version: string): string => `${account}|${version}`

export const shouldAskConsent = (
  availability: SuggestionAvailability,
  declined: string | null,
  account: string,
  knownVersion: string,
): boolean => {
  const { available, consent } = availability
  if (!available || consent.consented || consent.currentVersion !== knownVersion) return false
  return declined !== declinedValue(account, consent.currentVersion)
}
