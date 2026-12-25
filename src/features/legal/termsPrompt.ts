import type { AccountInfo } from '@features/settings/api/account'
import { TERMS_VERSION } from './termsVersion'

// 이미 가입한 회원에게 약관 동의를 묻는 대화상자의 규칙.

/**
 * 이 회원에게 물어야 하는지. 응답에 값이 아예 없으면(예전 서버) 묻지 않는다.
 * 이메일을 등록해야 하는 회원은 곧 등록 화면으로 가므로 등록을 마친 뒤에 묻는다.
 */
export const needsTermsAgreement = (account: AccountInfo | null) =>
  account !== null &&
  !account.emailRequired &&
  account.agreedTermsVersion !== undefined &&
  account.agreedTermsVersion !== TERMS_VERSION

const CLOSED_KEY = 'pinit.termsPromptClosed'
const closedValue = (subject: string) => `${subject}|${TERMS_VERSION}`

/** 이 탭에서 이 회원에게 더 묻지 않는다. "나중에"를 눌렀거나 동의했다. 탭을 닫으면 사라진다. */
export const closeTermsPrompt = (subject: string | null) => {
  if (subject === null) return
  try {
    window.sessionStorage.setItem(CLOSED_KEY, closedValue(subject))
  } catch {
    /* 저장하지 못하면 새로고침할 때 다시 묻는다 */
  }
}

export const isTermsPromptClosed = (subject: string | null) => {
  if (subject === null) return false
  try {
    return window.sessionStorage.getItem(CLOSED_KEY) === closedValue(subject)
  } catch {
    return false
  }
}
