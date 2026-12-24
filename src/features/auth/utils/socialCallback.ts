import type { RefreshResult } from '@shared/api/authSession'
import {
  clearLogoutMarker,
  ensureDeviceId,
  getAccessToken,
  isAccessTokenExpired,
  isLoggedOut,
  markLoggedOut,
} from '@shared/api/authTokens'
import { getApiErrorMessage, getRequestFailureMessage } from '@shared/api/errorMessage'
import { resolveAuthEntry } from './authEntry'
import { parseProvider } from './providers'
import { socialErrorMessage } from './socialResult'

export const SOCIAL_LOGIN_FAILED = '소셜 로그인을 마치지 못했어요.'

/**
 * 콜백 화면이 할 일.
 * - refresh: Google·Apple·카카오. 서버가 로그인을 끝내고 쿠키를 심었다. 세션 갱신만 한다.
 * - failed: 서버가 로그인을 끝내지 못했다고 알렸다. 아무 요청도 하지 않는다.
 * - naver-login: 네이버의 code를 서버에 보내 로그인한다. 네이버가 준 error도 그대로 보낸다.
 * - naver-link: 이 브라우저가 시작한 네이버 연결이다. 연결을 끝낸다.
 * - to-settings: 네이버 연결이 code 없이 돌아왔다. 결과를 설정 화면에서 알린다.
 */
export type CallbackPlan =
  | { kind: 'unsupported' }
  | { kind: 'failed'; message: string }
  | { kind: 'refresh' }
  | { kind: 'naver-login' }
  | { kind: 'naver-link'; code: string; state: string }
  | { kind: 'to-settings'; path: string }

/** `naverLinkState`는 이 브라우저가 시작한 네이버 연결의 state다. 없으면 null. */
export const planCallback = (
  provider: string | undefined,
  search: string,
  naverLinkState: string | null,
): CallbackPlan => {
  const known = parseProvider(provider)
  if (!known) return { kind: 'unsupported' }
  const params = new URLSearchParams(search)
  const error = params.get('error')
  if (known !== 'naver') {
    return error === null ? { kind: 'refresh' } : { kind: 'failed', message: socialErrorMessage(error, known) }
  }

  // 네이버는 로그인과 연결이 같은 주소로 돌아온다. state가 시작한 연결과 같을 때만 연결이다.
  const state = params.get('state')
  if (!state || state !== naverLinkState) return { kind: 'naver-login' }
  if (error !== null) return { kind: 'to-settings', path: '/app/settings?error=cancelled' }
  const code = params.get('code')
  return code
    ? { kind: 'naver-link', code, state }
    : { kind: 'to-settings', path: '/app/settings?error=login_not_completed' }
}

export type RedirectLoginOutcome =
  | { kind: 'done' }
  | { kind: 'retry'; message: string }
  | { kind: 'failed'; message: string }

// 갱신하려고 로그아웃 표시를 지웠고 아직 로그인하지 못했다. 응답이 없어 다시 시도할 때까지 기억한다.
let isLogoutSuspended = false

/**
 * 서버가 끝낸 로그인의 access token을 받는다. 로그아웃 표시가 있으면 `refresh`가 서버에 묻지 않으므로
 * 먼저 지우고, 서버가 세션이 없다고 답하면 되돌린다. 응답이 없으면 쿠키는 살아 있을 수 있어 다시 시도하게 한다.
 */
export const finishRedirectLogin = async (
  refresh: () => Promise<RefreshResult>,
): Promise<RedirectLoginOutcome> => {
  if (isLoggedOut()) {
    isLogoutSuspended = true
    clearLogoutMarker()
  }
  const result = await refresh().catch(
    (error: unknown): RefreshResult => ({ kind: 'transient', status: 0, data: error }),
  )
  if (result.kind === 'transient') {
    const failure = { status: result.status, message: getApiErrorMessage(result.data) }
    return { kind: 'retry', message: getRequestFailureMessage(failure, SOCIAL_LOGIN_FAILED) }
  }
  const wasLoggedOut = isLogoutSuspended
  isLogoutSuspended = false
  if (result.kind === 'unauthorized') {
    if (wasLoggedOut) markLoggedOut()
    return { kind: 'failed', message: socialErrorMessage('login_not_completed', null) }
  }
  ensureDeviceId()
  return { kind: 'done' }
}

/**
 * 실패한 콜백 화면에서 나가는 길. 연결을 시작한 회원도 실패하면 이 화면으로 올 수 있어(state 만료 등),
 * 로그인한 상태면 설정으로 돌려보낸다.
 */
export const callbackExit = () => {
  const entry = resolveAuthEntry({
    loggedOut: isLoggedOut() || isLogoutSuspended,
    token: getAccessToken(),
    isExpired: isAccessTokenExpired,
  })
  return entry === 'ready'
    ? { label: '설정으로 돌아가기', path: '/app/settings' }
    : { label: '로그인 화면으로', path: '/login' }
}
