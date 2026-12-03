/**
 * AI 동의 카드를 이 화면에서 보일지. 묻는지는 서버(`consent.ask`)가 정하고, 화면은 아는 안내 버전인지와
 * 이 기기에서 그 계정이 그 버전을 거절했는지만 본다(화면 조건).
 */

export const declinedValue = (account: string, version: string): string => `${account}|${version}`

export const askConsentHere = (
  ask: boolean,
  currentVersion: string,
  declined: string | null,
  account: string,
  knownVersion: string,
): boolean => ask && currentVersion === knownVersion && declined !== declinedValue(account, currentVersion)
