import { currentTokenSubject } from './currentTokenSubject'
import { getSessionStorage, RETURN_TO_TTL_MS, type ReturnToStorage } from './returnTo'

// 설정에서 다시 로그인하러 나간 회원. 다른 계정을 골라 돌아온 것을 알아보려고 같은 탭에만 기억한다.
const REAUTH_KEY = 'pinit.reauth'

type StoredReauth = {
  subject: string
  savedAt: number
}

/** 다시 로그인하러 나가기 직전에 부른다. */
export const rememberReauth = (
  storage: ReturnToStorage | null = getSessionStorage(),
  now: number = Date.now(),
) => {
  const subject = currentTokenSubject()
  if (!storage || subject === null) return
  try {
    storage.setItem(REAUTH_KEY, JSON.stringify({ subject, savedAt: now } satisfies StoredReauth))
  } catch {
    /* 저장하지 못하면 보통 로그인으로 다룬다 */
  }
}

/**
 * 다시 로그인을 시작한 회원. 읽어도 지우지 않는다. 없거나 만료·변조됐으면 null.
 * 그 사이 로그아웃했거나 다른 회원으로 로그인했으면 다시 로그인이 아니므로 null이다. 그래서 새 토큰을 받기 전에 읽는다.
 */
export const readReauthSubject = (
  storage: ReturnToStorage | null = getSessionStorage(),
  now: number = Date.now(),
): string | null => {
  if (!storage) return null
  try {
    const raw = storage.getItem(REAUTH_KEY)
    if (!raw) return null
    const { subject, savedAt } = JSON.parse(raw) as Partial<StoredReauth>
    if (typeof subject !== 'string' || typeof savedAt !== 'number') return null
    if (now - savedAt > RETURN_TO_TTL_MS || savedAt > now) return null
    return subject === currentTokenSubject() ? subject : null
  } catch {
    return null
  }
}

export const forgetReauth = (storage: ReturnToStorage | null = getSessionStorage()) => {
  try {
    storage?.removeItem(REAUTH_KEY)
  } catch {
    /* 지우지 못해도 15분 뒤에는 쓰지 않는다 */
  }
}
