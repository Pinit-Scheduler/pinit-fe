import type { RefreshResult } from '@shared/api/authSession'
import {
  clearLogoutMarker,
  ensureDeviceId,
  getAccessToken,
  isLoggedOut,
  markLoggedOut,
} from '@shared/api/authTokens'
import { getApiErrorMessage, getRequestFailureMessage } from '@shared/api/errorMessage'
import type { NaverErrand, NaverPurpose } from './naverLink'
import { parseProvider } from './providers'
import { socialErrorMessage, unknownErrandMessage } from './socialResult'

export const SOCIAL_LOGIN_FAILED = '소셜 로그인을 마치지 못했어요.'
export const SOCIAL_LINK_FAILED = '계정을 연결하지 못했어요.'
export const REAUTH_FAILED = '본인 확인을 마치지 못했어요.'

/**
 * 콜백 화면이 할 일.
 * - refresh: Google·Apple·카카오. 서버가 로그인을 끝내고 쿠키를 심었다. 세션 갱신만 한다.
 * - failed: 서버가 로그인을 끝내지 못했다고 알렸다. 아무 요청도 하지 않는다. `returnsMember`면 로그인한 회원은
 *   설정으로 돌아간다(`callbackExit`).
 * - errand-failed: 로그인한 회원에게 온 login_not_completed나 모르는 코드다. 설정에서 시작한 연결이나 본인 확인의
 *   state가 만료되면 서버가 무엇이었는지 알 수 없어 여기로 보낸다.
 * - naver-login: 네이버의 code를 서버에 보내 로그인한다. 네이버가 준 error도 그대로 보낸다.
 * - naver-errand: 이 브라우저가 설정에서 시작한 네이버 연결이나 본인 확인이다. 끝낸다.
 * - to-settings: 그 일이 code 없이 돌아왔다. 결과를 설정 화면에서 알린다.
 */
export type CallbackPlan =
  | { kind: 'unsupported' }
  | { kind: 'failed'; message: string; returnsMember: boolean }
  | { kind: 'errand-failed'; message: string }
  | { kind: 'refresh' }
  | { kind: 'naver-login' }
  | { kind: 'naver-errand'; purpose: NaverPurpose; code: string; state: string }
  | { kind: 'to-settings'; purpose: NaverPurpose; path: string }

// 갱신하려고 로그아웃 표시를 지웠고 아직 로그인하지 못했다. 응답이 없어 다시 시도할 때까지 기억한다.
let isLogoutSuspended = false

/** 로그아웃하지 않았고 토큰이 저장되어 있다. 토큰은 만료됐을 수 있다. */
export const isSignedIn = (): boolean =>
  !isLoggedOut() && !isLogoutSuspended && getAccessToken() !== null

// 로그인에서만 이 화면으로 오는 코드. 설정에서 시작한 일이 이렇게 실패하면 서버가 설정 화면으로 보낸다.
const LOGIN_ONLY_CODES: readonly string[] = ['cancelled', 'account_exists', 'provider_unavailable']

// 이렇게 끝난 회원은 여전히 로그인되어 있다. 설정으로 돌려보낸다. account_exists는
// 아이디로 로그인하라는 문구라 넣지 않는다. 나머지 코드는 로그인한 회원에게 errand-failed가 된다.
const MEMBER_RETURN_CODES: readonly string[] = ['cancelled', 'provider_unavailable']

const ERROR_PARAM: Record<NaverPurpose, string> = { link: 'error', reauth: 'reauth_error' }

/** `errand`는 이 브라우저가 설정에서 시작한 네이버 연결이나 본인 확인이다. 없으면 null. `isMember`는 `isSignedIn()`이다. */
export const planCallback = (
  provider: string | undefined,
  search: string,
  errand: NaverErrand | null,
  isMember: boolean,
): CallbackPlan => {
  const known = parseProvider(provider)
  if (!known) return { kind: 'unsupported' }
  const params = new URLSearchParams(search)
  const error = params.get('error')
  if (known !== 'naver') {
    if (error === null) return { kind: 'refresh' }
    return isMember && !LOGIN_ONLY_CODES.includes(error)
      ? { kind: 'errand-failed', message: unknownErrandMessage(error, known) }
      : {
          kind: 'failed',
          message: socialErrorMessage(error, known),
          returnsMember: MEMBER_RETURN_CODES.includes(error),
        }
  }

  // 네이버는 로그인도 같은 주소로 돌아온다. state가 시작한 일과 같을 때만 그 일이다.
  const state = params.get('state')
  if (!state || !errand || state !== errand.state) return { kind: 'naver-login' }
  const { purpose } = errand
  const toSettings = (reason: string): CallbackPlan =>
    ({ kind: 'to-settings', purpose, path: `/app/settings?${ERROR_PARAM[purpose]}=${reason}` })
  if (error !== null) return toSettings('cancelled')
  const code = params.get('code')
  return code ? { kind: 'naver-errand', purpose, code, state } : toSettings('login_not_completed')
}

export type RedirectLoginOutcome =
  | { kind: 'done' }
  | { kind: 'retry'; message: string }
  | { kind: 'failed'; message: string }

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
    // 앞서 쓰던 토큰이 남아 있으면 설정으로 돌아간다(callbackExit). 그때는 로그인 화면을 말하지 않는다.
    return {
      kind: 'failed',
      message: isSignedIn() ? SOCIAL_LOGIN_FAILED : socialErrorMessage('login_not_completed', null),
    }
  }
  ensureDeviceId()
  return { kind: 'done' }
}

/**
 * 실패한 콜백 화면에서 나가는 길. 설정에서 연결이나 본인 확인을 시작한 회원도 실패하면 이 화면으로 올 수 있어(state 만료 등),
 * 로그아웃하지 않았고 토큰이 저장되어 있으면 설정으로 돌려보낸다. 토큰이 만료됐으면 AuthGuard가 갱신하고,
 * 세션이 끝났으면 로그인 화면으로 보낸다. 서버가 로그인의 실패라고 알린 것(failed)은 `MEMBER_RETURN_CODES`만
 * 설정으로 간다.
 */
export const callbackExit = (plan: CallbackPlan) =>
  isSignedIn() && (plan.kind !== 'failed' || plan.returnsMember)
    ? { label: '설정으로 돌아가기', path: '/app/settings' }
    : { label: '로그인 화면으로', path: '/login' }
