import { ensureDeviceId, setAuthTokens } from '@shared/api/authTokens'
import { buildAuthUrl, USES_MOCK_API } from '@shared/api/config'
import { httpClient } from '@shared/api/httpClient'
import { refreshAccessTokenFromCookie } from '@shared/api/authSession'
import type { AuthProvider } from '../utils/providers'

export type { AuthProvider }

export type LoginResponse = {
  token?: string
  refreshToken?: string
  /** 이메일이 없는 로컬 회원이면 true. 소셜 로그인 응답에는 없을 수 있다. */
  emailRequired?: boolean
}

export type SocialLoginPayload = {
  code?: string
  state?: string
  accessToken?: string
  error?: string
  errorDescription?: string
  /** 로그인 화면에서 시작했을 때 그 화면이 보여 준 약관의 버전. 서버는 새 회원을 만들 때만 기록한다. */
  termsVersion?: string
}

export type SignupPayload = {
  username: string
  password: string
  nickname: string
  /** 정규화한 이메일과 그 이메일로 받은 6자리 코드. 서버 설정과 관계없이 항상 함께 보낸다. */
  email: string
  code: string
  /** 가입 화면이 보여 준 약관의 버전. */
  termsVersion: string
}

export type LoginPayload = {
  username: string
  password: string
}

/**
 * 브라우저를 보낼 로그인 시작 주소. 모의 모드에서는 제공자 대신 같은 앱을 거쳐 콜백으로 돌아온다(`src/mocks/loginMethods.ts`).
 * `termsVersion`은 가입 안내 문장을 보여 준 로그인 화면만 준다. 설정에서 다시 로그인할 때는 주지 않는다.
 */
export const buildAuthorizeUrl = (provider: AuthProvider, termsVersion?: string) => {
  const url = USES_MOCK_API ? `/__mock/authorize/${provider}` : buildAuthUrl(`/login/oauth2/authorize/${provider}`)
  return termsVersion ? `${url}?${new URLSearchParams({ termsVersion })}` : url
}

export const exchangeSocialLogin = async (provider: AuthProvider, payload: SocialLoginPayload) => {
  const query = new URLSearchParams()
  if (payload.code) query.set('code', payload.code)
  if (payload.state) query.set('state', payload.state)
  if (payload.accessToken) query.set('access_token', payload.accessToken)
  if (payload.error) query.set('error', payload.error)
  if (payload.errorDescription) query.set('error_description', payload.errorDescription)
  if (payload.termsVersion) query.set('termsVersion', payload.termsVersion)

  const url = buildAuthUrl(`/login/oauth2/code/${provider}?${query.toString()}`)
  const response = await httpClient<LoginResponse>(url, {
    method: 'GET',
    credentials: 'include',
    anonymous: true,
  })

  setAuthTokens({
    accessToken: response?.token ?? null,
  })
  ensureDeviceId()

  return response
}

export const login = async (payload: LoginPayload) => {
  const url = buildAuthUrl('/login')
  const response = await httpClient<LoginResponse>(url, {
    method: 'POST',
    json: payload,
    credentials: 'include',
    anonymous: true,
  })

  setAuthTokens({
    accessToken: response?.token ?? null,
  })
  ensureDeviceId()

  return response
}

export const signup = async (payload: SignupPayload) => {
  const url = buildAuthUrl('/signup')
  return httpClient<void>(url, {
    method: 'POST',
    json: payload,
    credentials: 'include',
    anonymous: true,
  })
}

export const logout = async () => {
  const url = buildAuthUrl('/logout')
  await httpClient<void>(url, {
    method: 'POST',
    credentials: 'include',
  })
  setAuthTokens({ accessToken: null })
}

export const refreshAccessToken = async () => {
  const token = await refreshAccessTokenFromCookie()
  if (!token) throw new Error('토큰 재발급에 실패했습니다.')
  return { token } satisfies LoginResponse
}
