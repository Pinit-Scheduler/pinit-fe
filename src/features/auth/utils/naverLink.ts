import { getSessionStorage, type ReturnToStorage } from './returnTo'

// 네이버는 로그인, 연결, 본인 확인이 같은 콜백 주소로 돌아온다. 이 브라우저가 설정에서 시작한 일의 state를 기억해 구분한다.
// 다른 origin을 거쳐 같은 탭으로 돌아오므로 sessionStorage에 두고, 인가 주소의 나머지는 저장하지 않는다.
const NAVER_LINK_KEY = 'pinit.naverLink'

// 서버의 state(5분)보다 길게 보관한다. 늦게 돌아와도 서버가 거절하고 그 문구를 보여 준다.
const NAVER_LINK_TTL_MS = 10 * 60 * 1000

/** 설정에서 네이버로 나간 까닭. 연결 또는 본인 확인. */
export type NaverPurpose = 'link' | 'reauth'

export type NaverErrand = { purpose: NaverPurpose; state: string }

type StoredNaverLink = NaverErrand & {
  savedAt: number
}

/** 네이버로 떠나기 직전에 부른다. 네이버로 보낼 주소에서 `state`만 저장한다. */
export const rememberNaverErrand = (
  purpose: NaverPurpose,
  authorizationUrl: string,
  storage: ReturnToStorage | null = getSessionStorage(),
  now: number = Date.now(),
) => {
  if (!storage) return
  try {
    const state = new URL(authorizationUrl).searchParams.get('state')
    if (!state) return
    storage.setItem(
      NAVER_LINK_KEY,
      JSON.stringify({ purpose, state, savedAt: now } satisfies StoredNaverLink),
    )
  } catch {
    /* 저장하지 못하면 돌아왔을 때 로그인으로 다루고, 서버가 그 state를 거절한다 */
  }
}

/** 시작한 일. 읽어도 지우지 않는다. 없거나 만료·변조됐으면 null. */
export const readNaverErrand = (
  storage: ReturnToStorage | null = getSessionStorage(),
  now: number = Date.now(),
): NaverErrand | null => {
  if (!storage) return null
  try {
    const raw = storage.getItem(NAVER_LINK_KEY)
    if (!raw) return null
    const { purpose, state, savedAt } = JSON.parse(raw) as Partial<StoredNaverLink>
    if (typeof state !== 'string' || !state || typeof savedAt !== 'number') return null
    if (purpose !== 'link' && purpose !== 'reauth') return null
    return now - savedAt > NAVER_LINK_TTL_MS || savedAt > now ? null : { purpose, state }
  } catch {
    return null
  }
}

/** 시작한 일을 한 번 썼다. 완료 요청을 보내기 직전과 취소하고 돌아왔을 때 부른다. */
export const forgetNaverErrand = (storage: ReturnToStorage | null = getSessionStorage()) => {
  try {
    storage?.removeItem(NAVER_LINK_KEY)
  } catch {
    /* 지우지 못해도 10분 뒤에는 쓰지 않는다 */
  }
}

let latest: { state: string; result: Promise<void> } | null = null

/**
 * 연결이나 본인 확인의 완료 요청. state는 한 번만 쓸 수 있어, 같은 state로 다시 부르면 새로 보내지 않고 처음 요청의 결과를 준다
 * (개발 모드의 이중 실행). 저장한 state는 보내기 직전에 지운다. 답을 기다리다 새로고침해도 완료 요청이 또 나가지 않는다.
 */
export const finishNaverErrand = (
  payload: { code: string; state: string },
  complete: (payload: { code: string; state: string }) => Promise<void>,
  storage: ReturnToStorage | null = getSessionStorage(),
): Promise<void> => {
  if (latest?.state !== payload.state) {
    forgetNaverErrand(storage)
    latest = { state: payload.state, result: complete(payload) }
  }
  return latest.result
}
