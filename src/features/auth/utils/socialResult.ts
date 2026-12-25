import { parseProvider, PROVIDER_NAMES, type AuthProvider } from './providers'

// 서버가 제공자 로그인·연결을 끝내고 주소에 붙여 보내는 `error` 코드의 문구. 주소는 누구나 만들 수 있으므로
// 받은 값은 화면에 쓰지 않고, 모르는 코드는 login_not_completed로 본다.
type Messages = Record<string, (providerName: string) => string>

const LOGIN_MESSAGES = {
  cancelled: () => '로그인을 취소했어요.',
  login_not_completed: () => '소셜 로그인을 마치지 못했어요. 로그인 화면에서 다시 시도해 주세요.',
  account_exists: (name) =>
    `이 이메일로 가입한 계정이 있어요. 아이디로 로그인한 뒤 설정에서 ${name} 계정을 연결해 주세요.`,
  provider_unavailable: (name) =>
    `지금은 ${name} 로그인을 쓸 수 없어요. 잠시 후 다시 시도하거나 다른 방법으로 로그인해 주세요.`,
  already_linked: () => '이미 다른 핀잇 계정에 연결된 계정이에요.',
  provider_already_linked: () =>
    '같은 서비스의 계정이 이미 연결되어 있어요. 바꾸려면 먼저 연결을 해제해 주세요.',
} satisfies Messages

const SETTINGS_MESSAGES = {
  ...LOGIN_MESSAGES,
  cancelled: () => '연결을 취소했어요.',
  login_not_completed: () => '계정을 연결하지 못했어요. 설정에서 다시 시도해 주세요.',
  provider_unavailable: () => '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
} satisfies Messages

const messageOf = (messages: Messages, code: string, provider: AuthProvider | null) => {
  const message = Object.hasOwn(messages, code) ? messages[code] : messages.login_not_completed
  return message(provider ? PROVIDER_NAMES[provider] : '소셜')
}

/** 로그인 콜백 화면의 문구. */
export const socialErrorMessage = (code: string, provider: AuthProvider | null): string =>
  messageOf(LOGIN_MESSAGES, code, provider)

/** 연결하다 실패했을 때의 문구. 다시 시도할 곳으로 설정을 말한다. */
export const linkErrorMessage = (code: string, provider: AuthProvider | null): string =>
  messageOf(SETTINGS_MESSAGES, code, provider)

export type SettingsResult =
  | { kind: 'linked'; provider: AuthProvider }
  | { kind: 'error'; message: string }

/** 연결을 끝낸 서버가 설정 화면 주소에 붙인 결과. 없거나 모르는 제공자면 null. */
export const readSettingsResult = (search: string): SettingsResult | null => {
  const params = new URLSearchParams(search)
  const code = params.get('error')
  if (code !== null) return { kind: 'error', message: linkErrorMessage(code, null) }
  const provider = parseProvider(params.get('linked'))
  return provider ? { kind: 'linked', provider } : null
}
