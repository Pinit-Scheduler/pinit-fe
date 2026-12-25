import { parseProvider, PROVIDERS, type AuthProvider } from '@features/auth/utils/providers'
import type { AccountInfo } from '../api/account'

/**
 * 로그인 수단 한 줄.
 * - link: 연결할 수 있다.
 * - unlink: 해제할 수 있다.
 * - last: 비밀번호가 없는 회원의 하나뿐인 수단이라 해제할 수 없다.
 * - none: 핀잇 앱 안이라 보기만 한다. refresh token을 앱이 쥐고 있어 연결은 실패하고 해제는 앱의 세션을 끝낸다.
 */
export type LoginMethodRow = {
  provider: AuthProvider
  linked: boolean
  maskedEmail: string | null
  linkedAt: string | null
  action: 'link' | 'unlink' | 'last' | 'none'
}

/** 비밀번호로 로그인할 수 있는 회원인지. 값을 모르는 예전 서버에서는 소셜 회원만 비밀번호가 없다. */
export const hasPassword = (account: AccountInfo): boolean => account.hasPassword ?? !account.socialLogin

/** 연결한 제공자와 켜진 제공자. 꺼진 제공자도 연결돼 있으면 보인다. 로그인 수단을 모르는 예전 서버면 비어 있다. */
export const loginMethodRows = (
  account: AccountInfo,
  enabled: AuthProvider[],
  nativeShell: boolean,
): LoginMethodRow[] => {
  const { loginMethods } = account
  if (!loginMethods) return []
  // 여기서 모르는 제공자도 로그인할 수 있는 수단이므로, 하나 남았는지는 서버가 준 수로 센다.
  const canUnlink = hasPassword(account) || loginMethods.length > 1
  return PROVIDERS.flatMap((provider): LoginMethodRow[] => {
    const method = loginMethods.find((candidate) => parseProvider(candidate.provider) === provider)
    if (!method && !enabled.includes(provider)) return []
    const action = method ? (canUnlink ? 'unlink' : 'last') : 'link'
    return [{
      provider,
      linked: method !== undefined,
      maskedEmail: method?.maskedEmail ?? null,
      linkedAt: method?.linkedAt ?? null,
      action: nativeShell ? 'none' : action,
    }]
  })
}
