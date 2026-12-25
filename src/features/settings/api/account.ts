import { buildAuthUrl } from '@shared/api/config'
import { httpClient } from '@shared/api/httpClient'

// ADR-0022 계정 API. refresh 토큰 쿠키를 주고받으므로 credentials를 항상 포함한다.

/** 연결한 소셜 계정 하나. `maskedEmail`은 제공자가 주지 않으면, `linkedAt`은 예전에 연결한 네이버면 null이다. */
export type LoginMethod = {
  provider: string
  maskedEmail: string | null
  linkedAt: string | null
}

export type AccountInfo = {
  /** 소셜 로그인 계정은 아이디가 없다(null). */
  username: string | null
  nickname: string
  socialLogin: boolean
  /** 등록한 이메일을 서버가 일부 가린 값. 화면은 받은 그대로 보여 준다. 소셜 계정이나 미등록이면 null. */
  email: string | null
  /** 이메일이 없는 로컬 계정이면 true. 등록 화면으로 보낸다. */
  emailRequired: boolean
  /** 로그인 수단을 모르는 예전 서버의 응답에는 아래 두 값이 없다. */
  hasPassword?: boolean
  /** 연결한 제공자. 네이버, Google, Apple, 카카오 순서다. 비밀번호가 있는 계정에도 있을 수 있다. */
  loginMethods?: LoginMethod[]
  /** 가장 최근에 동의한 이용약관의 버전. 동의한 적이 없으면 null이고, 예전 서버의 응답에는 없다. */
  agreedTermsVersion?: string | null
}

export type ChangePasswordPayload = {
  currentPassword: string
  newPassword: string
}

export type WithdrawalPayload = {
  /** 비밀번호가 있는 계정만 보낸다. 없는 계정은 최근 로그인의 refresh 토큰 쿠키로 재인증한다. */
  password: string | null
  confirmation: string
}

export const fetchAccount = () =>
  httpClient<AccountInfo>(buildAuthUrl('/me/account'), { credentials: 'include' })

// 비밀번호가 오가므로 요청과 응답을 로그에서 가린다.
export const changePassword = (payload: ChangePasswordPayload) =>
  httpClient<void>(buildAuthUrl('/me/password'), {
    method: 'POST',
    json: payload,
    credentials: 'include',
    sensitiveRequest: true,
    sensitiveResponse: true,
  })

export const withdrawAccount = (payload: WithdrawalPayload) =>
  httpClient<void>(buildAuthUrl('/me/withdrawal'), {
    method: 'POST',
    json: payload,
    credentials: 'include',
    sensitiveRequest: true,
    sensitiveResponse: true,
  })
