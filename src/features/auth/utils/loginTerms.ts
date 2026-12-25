import { getSessionStorage, type ReturnToStorage } from './returnTo'

// 네이버 로그인은 콜백 화면이 약관 버전을 보낸다. 로그인 화면에서 시작한 것을 알아보려고 그 화면이 보여 준 버전을
// 같은 탭에만 기억한다. 설정의 다시 로그인은 기억하지 않으므로, 없으면 보내지 않는다.
const LOGIN_TERMS_KEY = 'pinit.loginTerms'

// 서버의 state(5분)보다 길고, 버려진 로그인이 나중 로그인에 끼어들지 않을 만큼 짧다.
const LOGIN_TERMS_TTL_MS = 10 * 60 * 1000

type StoredLoginTerms = {
  version: string
  savedAt: number
}

/** 로그인 화면에서 네이버로 나가기 직전에 부른다. */
export const rememberLoginTerms = (
  version: string,
  storage: ReturnToStorage | null = getSessionStorage(),
  now: number = Date.now(),
) => {
  try {
    storage?.setItem(LOGIN_TERMS_KEY, JSON.stringify({ version, savedAt: now } satisfies StoredLoginTerms))
  } catch {
    /* 저장하지 못하면 버전 없이 로그인한다. 새 회원이면 앱에서 묻는다 */
  }
}

/** 로그인 화면이 보여 준 약관의 버전. 읽어도 지우지 않는다. 없거나 만료·변조됐으면 null. */
export const readLoginTerms = (
  storage: ReturnToStorage | null = getSessionStorage(),
  now: number = Date.now(),
): string | null => {
  try {
    const raw = storage?.getItem(LOGIN_TERMS_KEY)
    if (!raw) return null
    const { version, savedAt } = JSON.parse(raw) as Partial<StoredLoginTerms>
    if (typeof version !== 'string' || !version || typeof savedAt !== 'number') return null
    return now - savedAt > LOGIN_TERMS_TTL_MS || savedAt > now ? null : version
  } catch {
    return null
  }
}

export const forgetLoginTerms = (storage: ReturnToStorage | null = getSessionStorage()) => {
  try {
    storage?.removeItem(LOGIN_TERMS_KEY)
  } catch {
    /* 지우지 못해도 10분 뒤에는 쓰지 않는다 */
  }
}
