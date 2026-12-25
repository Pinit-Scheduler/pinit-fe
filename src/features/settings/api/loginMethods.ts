import type { AuthProvider } from '@features/auth/utils/providers'
import { buildAuthUrl } from '@shared/api/config'
import { httpClient } from '@shared/api/httpClient'

// 로그인 수단 연결·해제(BE ADR-0044)와 본인 확인(ADR-0047) API. 연결된 목록은 fetchAccount의 loginMethods에 있다.
// 비밀번호, 인가 코드, state, authorizationUrl이 오가므로 요청과 응답을 모두 로그에서 가린다.
// 비밀번호가 있는 계정은 currentPassword를 보내고, 없는 계정은 최근 로그인의 refresh 토큰 쿠키로 재인증한다.
const send = <T>(path: string, method: 'POST' | 'DELETE', json: unknown) =>
  httpClient<T>(buildAuthUrl(`/me/${path}`), {
    method,
    json,
    credentials: 'include',
    sensitiveRequest: true,
    sensitiveResponse: true,
  })

/** 연결을 시작한다. 브라우저를 `authorizationUrl`로 보내면 제공자를 거쳐 돌아온다. */
export const startLink = (provider: AuthProvider, currentPassword: string | null) =>
  send<{ authorizationUrl: string }>(`login-methods/${provider}/link`, 'POST', { currentPassword })

/** 해제한다. 다른 기기의 로그인은 끝나고, 이 기기는 응답의 새 refresh 토큰 쿠키로 유지된다. */
export const unlink = (provider: AuthProvider, currentPassword: string | null) =>
  send<void>(`login-methods/${provider}`, 'DELETE', { currentPassword })

/** 네이버만 연결을 FE 콜백 화면에서 끝낸다. state는 한 번만 쓸 수 있다. */
export const completeNaverLink = (payload: { code: string; state: string }) =>
  send<void>('login-methods/naver/link/complete', 'POST', payload)

/** 비밀번호가 없는 회원의 본인 확인을 시작한다. 돌아온 계정이 이 회원의 것인지는 서버가 비교한다. */
export const startReauthentication = (provider: AuthProvider) =>
  send<{ authorizationUrl: string }>(`reauthentication/${provider}`, 'POST', {})

/** 네이버만 본인 확인을 FE 콜백 화면에서 끝낸다. 성공하면 새 refresh 토큰 쿠키를 받는다. */
export const completeNaverReauthentication = (payload: { code: string; state: string }) =>
  send<void>('reauthentication/naver/complete', 'POST', payload)
