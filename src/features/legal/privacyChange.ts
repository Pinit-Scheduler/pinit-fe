import { PRIVACY_CHANGES_AT } from './documents'

// 처리방침이 바뀌는 것을 회원에게 알리는 창의 규칙. 방침 제13조가 시행 전에 알린다고 약속한다.

const SHOWN_AFTER_CHANGE_MS = 30 * 24 * 60 * 60 * 1000

/** 시행 전부터 알리고, 그때 앱을 열지 않은 회원을 위해 시행한 뒤 30일까지 알린다. */
export const isPrivacyChangeNoticePeriod = (now: number) => now < PRIVACY_CHANGES_AT + SHOWN_AFTER_CHANGE_MS

const SEEN_KEY = 'pinit.privacyChangeSeen'
const seenKey = (subject: string) => `${SEEN_KEY}.${subject}`

/** 이 브라우저에서 이 회원에게 더 알리지 않는다. */
export const markPrivacyChangeSeen = (subject: string | null) => {
  if (subject === null) return
  try {
    window.localStorage.setItem(seenKey(subject), String(PRIVACY_CHANGES_AT))
  } catch {
    /* 저장하지 못하면 다음에 열 때 다시 알린다 */
  }
}

export const isPrivacyChangeSeen = (subject: string | null) => {
  if (subject === null) return false
  try {
    return window.localStorage.getItem(seenKey(subject)) === String(PRIVACY_CHANGES_AT)
  } catch {
    return false
  }
}
