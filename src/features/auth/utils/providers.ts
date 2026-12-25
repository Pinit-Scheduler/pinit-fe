export type AuthProvider = 'naver' | 'google' | 'apple' | 'kakao'

/** 화면과 문구에서 제공자를 늘어놓는 순서. BE의 `LoginProviders`와 같다. */
export const PROVIDERS: readonly AuthProvider[] = ['naver', 'google', 'apple', 'kakao']

export const PROVIDER_NAMES: Record<AuthProvider, string> = {
  naver: '네이버',
  google: 'Google',
  apple: 'Apple',
  kakao: '카카오',
}

export const parseProvider = (value: unknown): AuthProvider | null =>
  PROVIDERS.find((provider) => provider === value) ?? null

/**
 * 공식 로고가 저장소에 없어 시작 버튼을 보이지 않는 제공자. Apple은 로고를 직접 그리는 것을 금하고,
 * 공식 파일은 사용권 계약에 동의해야 쓸 수 있다. 로고를 `ProviderMark`에 넣을 때 여기서 빼면 켤 수 있다.
 */
const PROVIDERS_WITHOUT_LOGO: readonly AuthProvider[] = ['apple']

/**
 * 로그인·연결 시작 버튼을 보여 줄 제공자. `raw`는 쉼표로 이은 `VITE_SOCIAL_PROVIDERS`다.
 * 어떤 제공자가 켜졌는지 알려 주는 API가 없어 빌드할 때 정한다. 네이버는 언제나 있다.
 */
export const enabledProviders = (raw: string | undefined): AuthProvider[] => {
  const listed = (raw ?? '').split(',').map((name) => name.trim().toLowerCase())
  return PROVIDERS.filter(
    (provider) =>
      provider === 'naver' || (listed.includes(provider) && !PROVIDERS_WITHOUT_LOGO.includes(provider)),
  )
}

/** 예: 'Google 또는 카카오'. 받은 순서와 관계없이 `PROVIDERS` 순서로 잇는다. */
export const joinProviderNames = (providers: AuthProvider[]): string =>
  PROVIDERS.filter((provider) => providers.includes(provider))
    .map((provider) => PROVIDER_NAMES[provider])
    .join(' 또는 ')

const IN_APP_BROWSER = /KAKAOTALK|NAVER\(inapp|Instagram|\bFB(?:AN|AV|_IAB)\b|\bLine\//i

/** 카카오톡, 네이버, 인스타그램, 페이스북, 라인 앱이 링크를 여는 화면. Google은 이런 웹뷰의 로그인을 막는다. */
export const isInAppBrowser = (userAgent: string): boolean => IN_APP_BROWSER.test(userAgent)

/** 앱 안 브라우저에서 Google 로그인이나 연결을 누르면 이동하지 않고 보이는 안내. */
export const GOOGLE_BLOCKED_MESSAGE =
  '이 브라우저에서는 Google 로그인을 쓸 수 없어요. Safari나 Chrome에서 핀잇을 열어 주세요.'
