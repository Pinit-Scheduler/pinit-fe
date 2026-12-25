import type { LoginMethod } from '../features/settings/api/account'
import { joinProviderNames, parseProvider, PROVIDERS, type AuthProvider } from '../features/auth/utils/providers'
import { mockCategoryOwnerId } from './categories'
import { makeToken, mockUsers } from './db'
import { readMockRefreshCookie, readMockRefreshIssuedAt, setMockRefreshCookie, setMockRefreshIssuedAt } from './refreshCookie'

/**
 * 소셜 로그인, 로그인 수단 연결·해제, 본인 확인의 개발용 모크. 문구와 순서는 BE(`LoginMethodController`,
 * `ReauthenticationController`, `OidcLoginController`, `NaverLinkService`)에서 옮겼다.
 *
 * 로그인과 연결은 화면 전체가 이동했다 돌아오므로 상태를 localStorage에 둔다. 비밀번호, code, state는
 * 저장하지도 기록하지도 않는다. 제공자의 인가 화면은 같은 앱의 `/__mock/authorize/{provider}`가 대신한다.
 * 이 주소로 앱이 열리면 mockServer가 `landMockAuthorization`의 결과 주소로 옮긴다.
 */
const STORAGE_KEY = 'pinit.mock.social'
/** `buildAuthorizeUrl`(auth.ts)이 모의 모드에서 주는 주소의 앞부분과 같다. */
const AUTHORIZE_PATH = '/__mock/authorize/'

const MINUTE = 60_000
const ATTEMPT_LIMIT = 5
const ATTEMPT_WINDOW_MINUTES = 15
const RECENT_LOGIN_MINUTES = 10

/** 소셜 로그인은 언제나 demo 회원으로 끝난다. */
const DEMO_MEMBER_ID = 1

/** 서버는 state로만 셋을 구분한다. 모크는 state의 앞부분 `link-{시도 번호}-`, `reauth-{시도 번호}-`로 알아본다. */
const LINK_STATE = 'link-'
const REAUTH_STATE = 'reauth-'
const isErrandState = (state: string) => state.startsWith(LINK_STATE) || state.startsWith(REAUTH_STATE)
const REFUSED_CODE = 'mock-refused-'

const LOGIN_NOT_COMPLETED = '소셜 로그인을 마치지 못했어요. 로그인 화면에서 다시 시도해 주세요.'
const LINK_NOT_COMPLETED = '계정을 연결하지 못했어요. 설정에서 다시 시도해 주세요.'
const REAUTH_NOT_COMPLETED = '본인 확인을 마치지 못했어요. 설정에서 다시 시도해 주세요.'
const DIFFERENT_NAVER_ACCOUNT = '핀잇에 연결된 계정이 아니에요. 원래 쓰던 네이버 계정으로 다시 로그인해 주세요.'
const NOT_LINKED = '연결되지 않은 로그인 수단이에요.'
const LOGIN_METHOD_ALREADY_LINKED = '이미 연결한 로그인 수단이에요.'

type LinkedMethod = LoginMethod & { provider: AuthProvider }

type MockLoginMember = {
  kind: 'local' | 'social'
  methods: LinkedMethod[]
  /** 이번 15분 창에서 연결 시작·해제를 시도한 시각(ms). */
  attempts: number[]
}

type PendingErrand = { provider: AuthProvider; memberId: number; attempt: number }

type MockSocialState = {
  members: Record<string, MockLoginMember>
  /** 시작했지만 돌아오지 않은 연결. 돌아오면 지워 같은 state를 두 번 쓰지 못하게 한다. */
  pendingLink: PendingErrand | null
  /** 시작했지만 돌아오지 않은 본인 확인. */
  pendingReauth: PendingErrand | null
  /** 지금까지 시작한 연결과 본인 확인의 수. 버려졌거나 끝난 일의 state가 다음 일을 끝내지 못하게 한다. */
  linkAttempts: number
  /** 다음에 돌아올 로그인·연결을 끝낼 오류 코드. */
  failure: string | null
}

const readState = (): MockSocialState => {
  const empty: MockSocialState = { members: {}, pendingLink: null, pendingReauth: null, linkAttempts: 0, failure: null }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return stored ? { ...empty, ...(JSON.parse(stored) as Partial<MockSocialState>) } : empty
  } catch {
    return empty
  }
}

const updateState = (change: (state: MockSocialState) => void) => {
  const state = readState()
  change(state)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* 저장소를 쓸 수 없으면 처음 상태로 남는다 */
  }
}

const newMember = (kind: MockLoginMember['kind']): MockLoginMember => ({
  kind,
  // 시각을 저장하기 전에 연결한 네이버 계정처럼 linkedAt이 없다.
  methods: kind === 'social' ? [{ provider: 'naver', maskedEmail: null, linkedAt: null }] : [],
  attempts: [],
})

const memberOf = (state: MockSocialState, memberId: number) => state.members[memberId] ?? newMember('local')

export const readMockLoginMember = (memberId: number) => memberOf(readState(), memberId)

const updateMember = (memberId: number, change: (member: MockLoginMember) => void) =>
  updateState((state) => {
    const member = memberOf(state, memberId)
    change(member)
    state.members[memberId] = member
  })

const isLinked = (memberId: number, provider: AuthProvider) =>
  readMockLoginMember(memberId).methods.some((method) => method.provider === provider)

// 네이버는 이메일을 주지 않고, 카카오는 주지 않은 경우를 보여 준다.
const MASKED_EMAILS: Record<AuthProvider, string | null> = {
  naver: null,
  google: 'd***o@gmail.com',
  apple: 'a1***z9@privaterelay.appleid.com',
  kakao: null,
}

const addMethod = (memberId: number, provider: AuthProvider) =>
  updateMember(memberId, (member) => {
    const added = { provider, maskedEmail: MASKED_EMAILS[provider], linkedAt: new Date().toISOString() }
    member.methods = [...member.methods, added].sort(
      (a, b) => PROVIDERS.indexOf(a.provider) - PROVIDERS.indexOf(b.provider),
    )
  })

const linkStatePrefix = (attempt: number) => `${LINK_STATE}${attempt}-`

/** state가 지금 기다리는 연결의 것이면 그 연결을 꺼낸다. 다른 연결의 state는 기다리는 연결을 건드리지 않는다. */
const takePendingLink = (provider: AuthProvider, state: string) => {
  const { pendingLink } = readState()
  if (pendingLink?.provider !== provider || !state.startsWith(linkStatePrefix(pendingLink.attempt))) return null
  updateState((state) => { state.pendingLink = null })
  return pendingLink
}

const takePendingReauth = (provider: AuthProvider, state: string) => {
  const { pendingReauth } = readState()
  if (pendingReauth?.provider !== provider || !state.startsWith(`${REAUTH_STATE}${pendingReauth.attempt}-`)) return null
  updateState((state) => { state.pendingReauth = null })
  return pendingReauth
}

const takeFailure = () => {
  const { failure } = readState()
  if (failure !== null) updateState((state) => { state.failure = null })
  return failure
}

const newState = (prefix: string) => `${prefix}${Math.random().toString(36).slice(2)}`

const json = (data: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json', ...headers } })

const refusal = (message: string, status = 400) => json({ message }, status)

/** 네이버는 code와 state를 콜백 화면에 준다. 정해 둔 실패는 code에 실어 교환·완료 요청이 그 답을 하게 한다. */
const landNaver = (state: string) => {
  const failure = takeFailure()
  const answer: Record<string, string> = failure === 'cancelled'
    ? { error: 'access_denied' }
    : { code: failure === null ? 'mock-code' : `${REFUSED_CODE}${failure}` }
  return `/login/callback/naver?${new URLSearchParams({ ...answer, state })}`
}

/** 모의 인가 주소면 서버가 하듯 로그인이나 연결을 끝내고 브라우저를 보낼 주소를, 다른 주소면 null을 준다. */
export const landMockAuthorization = (pathname: string, search: string): string | null => {
  if (!pathname.startsWith(AUTHORIZE_PATH)) return null
  const provider = parseProvider(pathname.slice(AUTHORIZE_PATH.length))
  if (!provider) return null
  const state = new URLSearchParams(search).get('state') ?? newState('login-')
  if (provider === 'naver') return landNaver(state)

  const callback = `/login/callback/${provider}`
  if (!isErrandState(state)) {
    const failure = takeFailure()
    if (failure !== null) return `${callback}?error=${encodeURIComponent(failure)}`
    setMockRefreshCookie(DEMO_MEMBER_ID)
    return callback
  }

  if (state.startsWith(REAUTH_STATE)) {
    const reauth = takePendingReauth(provider, state)
    if (!reauth) return `${callback}?error=login_not_completed`
    const failure = takeFailure() ?? (readMockRefreshCookie() === reauth.memberId ? null : 'login_not_completed')
    if (failure !== null) return `/app/settings?reauth_error=${encodeURIComponent(failure)}`
    setMockRefreshCookie(reauth.memberId)
    return `/app/settings?reauthenticated=${provider}`
  }

  const link = takePendingLink(provider, state)
  // 이미 썼거나 버려진 state는 연결이었는지 알 수 없어 로그인처럼 끝난다.
  if (!link) return `${callback}?error=login_not_completed`
  const failure = takeFailure()
    ?? (readMockRefreshCookie() === link.memberId ? null : 'login_not_completed')
    ?? (isLinked(link.memberId, provider) ? 'provider_already_linked' : null)
  if (failure !== null) return `/app/settings?error=${encodeURIComponent(failure)}`
  addMethod(link.memberId, provider)
  return `/app/settings?linked=${provider}`
}

/** 네이버 로그인의 code 교환(`GET /v0/login/oauth2/code/{provider}`). */
export const exchangeMockSocialLogin = (searchParams: URLSearchParams) => {
  if (searchParams.has('error')) return new Response(null, { status: 400 })
  if (isErrandState(searchParams.get('state') ?? '') || searchParams.get('code')?.startsWith(REFUSED_CODE))
    return refusal(LOGIN_NOT_COMPLETED)
  setMockRefreshCookie(DEMO_MEMBER_ID)
  return json({ token: makeToken(DEMO_MEMBER_ID), refreshToken: 'mock-refresh' })
}

const completeNaverLink = (memberId: number, body: { code?: unknown; state?: unknown }) => {
  const code = typeof body.code === 'string' ? body.code : ''
  const link = typeof body.state === 'string' ? takePendingLink('naver', body.state) : null
  if (link?.memberId !== memberId || !code) return refusal(LINK_NOT_COMPLETED)
  if (code === `${REFUSED_CODE}already_linked`) return refusal('이미 다른 핀잇 계정에 연결된 네이버 계정이에요.')
  if (code === `${REFUSED_CODE}provider_already_linked` || isLinked(memberId, 'naver'))
    return refusal(LOGIN_METHOD_ALREADY_LINKED)
  if (code.startsWith(REFUSED_CODE)) return refusal(LINK_NOT_COMPLETED)
  addMethod(memberId, 'naver')
  return new Response(null, { status: 204 })
}

const completeNaverReauthentication = (memberId: number, body: { code?: unknown; state?: unknown }) => {
  const code = typeof body.code === 'string' ? body.code : ''
  const reauth = typeof body.state === 'string' ? takePendingReauth('naver', body.state) : null
  if (reauth?.memberId !== memberId || !code || readMockRefreshCookie() !== memberId) return refusal(REAUTH_NOT_COMPLETED)
  if (code === `${REFUSED_CODE}different_account`) return refusal(DIFFERENT_NAVER_ACCOUNT)
  if (code.startsWith(REFUSED_CODE)) return refusal(REAUTH_NOT_COMPLETED)
  setMockRefreshCookie(memberId)
  return new Response(null, { status: 204 })
}

/** 본인 확인을 시작한다. 연결 시작·해제와 달리 15분에 5번에 세지 않는다. */
const startReauthentication = (memberId: number, name: string) => {
  const provider = parseProvider(name)
  if (!provider || !isLinked(memberId, provider)) return refusal(NOT_LINKED)
  const attempt = readState().linkAttempts + 1
  updateState((state) => {
    state.linkAttempts = attempt
    state.pendingReauth = { provider, memberId, attempt }
  })
  const state = newState(`${REAUTH_STATE}${attempt}-`)
  return json({ authorizationUrl: `${window.location.origin}${AUTHORIZE_PATH}${provider}?state=${state}` })
}

/** 서버의 `MemberReauthentication`. 성공도 시도로 센다. 통과하면 null. */
const reauthenticate = (memberId: number, password: unknown, action: string): Response | null => {
  const now = Date.now()
  let limited = false
  updateMember(memberId, (member) => {
    // 서버처럼 첫 시도부터 15분이 지나면 처음부터 다시 센다.
    if (member.attempts[0] <= now - ATTEMPT_WINDOW_MINUTES * MINUTE) member.attempts = []
    limited = member.attempts.length >= ATTEMPT_LIMIT
    if (!limited) member.attempts.push(now)
  })
  if (limited) {
    return json({ message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' }, 429, {
      'Retry-After': String(ATTEMPT_WINDOW_MINUTES * 60),
    })
  }
  const { kind, methods } = readMockLoginMember(memberId)
  if (kind === 'local') {
    const isRight = mockUsers.some((user) => user.id === memberId && user.password === password)
    return isRight ? null : refusal('비밀번호가 맞지 않아요. 다시 입력해 주세요.', 403)
  }
  const loggedInRecently = readMockRefreshCookie() === memberId
    && readMockRefreshIssuedAt() >= now - RECENT_LOGIN_MINUTES * MINUTE
  if (loggedInRecently) return null
  const names = joinProviderNames(methods.map((method) => method.provider))
  return refusal(`${names}로 다시 로그인한 뒤 ${RECENT_LOGIN_MINUTES}분 안에 ${action} 주세요.`, 403)
}

const startLink = (memberId: number, name: string, password: unknown) => {
  const rejection = reauthenticate(memberId, password, '연결해')
  if (rejection) return rejection
  const provider = parseProvider(name)
  if (!provider) return refusal('지원하지 않는 로그인 방법이에요. 설정에서 다른 방법을 선택해 주세요.')
  if (isLinked(memberId, provider)) return refusal(LOGIN_METHOD_ALREADY_LINKED)
  const attempt = readState().linkAttempts + 1
  updateState((state) => {
    state.linkAttempts = attempt
    state.pendingLink = { provider, memberId, attempt }
  })
  return json({
    authorizationUrl: `${window.location.origin}${AUTHORIZE_PATH}${provider}?state=${newState(linkStatePrefix(attempt))}`,
  })
}

const unlink = (memberId: number, name: string, password: unknown) => {
  const rejection = reauthenticate(memberId, password, '연결을 해제해')
  if (rejection) return rejection
  const { kind, methods } = readMockLoginMember(memberId)
  if (!methods.some((method) => method.provider === name)) return refusal(NOT_LINKED)
  if (kind === 'social' && methods.length === 1)
    return refusal('마지막 로그인 수단은 연결을 해제할 수 없어요. 다른 로그인 수단을 먼저 연결해 주세요.')
  updateMember(memberId, (member) => {
    member.methods = member.methods.filter((method) => method.provider !== name)
  })
  // 서버는 이 기기의 로그인을 유지할 새 refresh 토큰 쿠키를 준다.
  setMockRefreshCookie(memberId)
  return new Response(null, { status: 204 })
}

const handleReauthentication = async (name: string, isComplete: boolean, request: Request) => {
  const memberId = mockCategoryOwnerId(request)
  if (memberId === null) return refusal('로그인이 필요합니다.', 401)
  if (!isComplete) return startReauthentication(memberId, name)
  return completeNaverReauthentication(memberId, ((await request.json().catch(() => null)) ?? {}) as object)
}

export const handleLoginMethods = async (path: string, method: string, request: Request) => {
  const reauth = path.match(/^\/v0\/me\/reauthentication\/([^/]+)(\/complete)?$/)
  if (reauth) {
    const [, name, complete] = reauth
    if (method !== 'POST' || (complete && name !== 'naver')) return null
    return handleReauthentication(name, Boolean(complete), request)
  }
  const route = path.match(/^\/v0\/me\/login-methods\/([^/]+)(\/link(?:\/complete)?)?$/)
  if (!route) return null
  const [, provider, action] = route
  const isKnown = action ? method === 'POST' : method === 'DELETE'
  if (!isKnown || (action === '/link/complete' && provider !== 'naver')) return null
  const memberId = mockCategoryOwnerId(request)
  if (memberId === null) return refusal('로그인이 필요합니다.', 401)

  const body = ((await request.json().catch(() => null)) ?? {}) as {
    currentPassword?: unknown
    code?: unknown
    state?: unknown
  }
  if (action === '/link/complete') return completeNaverLink(memberId, body)
  return action
    ? startLink(memberId, provider, body.currentPassword)
    : unlink(memberId, provider, body.currentPassword)
}

export const mockSocialControls = {
  /** demo 회원을 비밀번호 회원('local', 연결 없음)이나 네이버로 가입한 회원('social')으로 처음부터 만든다. */
  setMember(kind: 'local' | 'social') {
    updateState((state) => { state.members[DEMO_MEMBER_ID] = newMember(kind) })
    return kind
  },
  /** 소셜 회원의 마지막 로그인을 지금(true)이나 10분보다 오래전(false)으로 바꾼다. */
  setRecentLogin(on: boolean) {
    setMockRefreshIssuedAt(on ? Date.now() : 0)
    return on
  },
  /** 다음에 제공자에서 돌아올 때 이 오류 코드로 끝낸다. 예: 'cancelled', 'account_exists', 'different_account'. null이면 지운다. */
  failNext(code: string | null) {
    updateState((state) => { state.failure = code })
    return code
  },
}
