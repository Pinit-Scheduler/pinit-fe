import { readOperatorName } from './legalOperator'
import { providersWithLogo, readAppleLogoPath } from './socialProviders'

const DEFAULT_VERSION = 'v0'

const SERVICE_VERSIONS = {
  api: 'v2',
  auth: DEFAULT_VERSION,
  notification: DEFAULT_VERSION,
} as const

/** 개발 모드의 모의 API(README). 운영 빌드에서는 언제나 false이고, 이 값으로 가른 코드는 번들에 남지 않는다. */
export const USES_MOCK_API =
  import.meta.env.DEV && import.meta.env.VITE_USE_MOCK_API === 'true'

/** Apple 공식 로고의 path. 사용권 계약이 재배포를 막아 저장소에 두지 않고 빌드 환경에서 받는다(docs/social-login.md). */
export const APPLE_LOGO_PATH = readAppleLogoPath(import.meta.env.VITE_APPLE_LOGO_PATH)

/** 네이버 말고 더 켤 소셜 로그인(README). `enabledProviders`로 읽는다. */
export const SOCIAL_PROVIDERS = providersWithLogo(import.meta.env.VITE_SOCIAL_PROVIDERS, APPLE_LOGO_PATH)

/** 이용약관과 개인정보 처리방침에 적을 운영자 이름. 저장소가 공개라 빌드 환경에서 받는다(docs/terms-agreement.md). */
export const LEGAL_OPERATOR_NAME = readOperatorName(import.meta.env.VITE_LEGAL_OPERATOR_NAME)

const normalizeVersion = (version?: string) =>
  (version ?? '').replace(/^\/+|\/+$/g, '')

const normalizeBaseUrl = (baseUrl: string) => baseUrl.replace(/\/+$/, '')

const ensurePath = (path: string) => (path.startsWith('/') ? path : `/${path}`)

const withVersion = (baseUrl: string, version?: string) => {
  const normalizedVersion = normalizeVersion(version)
  const normalizedBaseUrl = normalizeBaseUrl(baseUrl)
  return normalizedVersion
    ? `${normalizedBaseUrl}/${normalizedVersion}`
    : normalizedBaseUrl
}

const rawApiBaseUrl =
  import.meta.env.VITE_API_BASE_URL ||
  (import.meta.env.PROD
    ? 'https://mono.pinit.go-gradually.me'
    : 'http://localhost:8080')

const rawAuthBaseUrl =
  import.meta.env.VITE_AUTH_BASE_URL ||
  (import.meta.env.PROD
    ? 'https://mono.pinit.go-gradually.me'
    : 'http://localhost:8081')

const rawNotificationBaseUrl =
  import.meta.env.VITE_NOTIFICATION_API_BASE_URL ||
  (import.meta.env.PROD
    ? 'https://mono.pinit.go-gradually.me'
    : 'http://localhost:8082')

const API_VERSION = normalizeVersion(SERVICE_VERSIONS.api)
const AUTH_API_VERSION = normalizeVersion(SERVICE_VERSIONS.auth)
const NOTIFICATION_API_VERSION = normalizeVersion(SERVICE_VERSIONS.notification)

export const API_BASE_URLS = {
  v0: withVersion(rawApiBaseUrl, 'v0'),
  v1: withVersion(rawApiBaseUrl, 'v1'),
  v2: withVersion(rawApiBaseUrl, 'v2'),
}

export const API_BASE_URL = withVersion(rawApiBaseUrl, API_VERSION)
export const AUTH_BASE_URL = withVersion(rawAuthBaseUrl, AUTH_API_VERSION)
export const NOTIFICATION_BASE_URL = withVersion(
  rawNotificationBaseUrl,
  NOTIFICATION_API_VERSION,
)

export const buildApiUrl = (
  path: string,
  version: 'v0' | 'v1' | 'v2' | '' = 'v2',
) => {
  const base =
    version === ''
      ? normalizeBaseUrl(rawApiBaseUrl)
      : (API_BASE_URLS[version] ?? withVersion(rawApiBaseUrl, version))
  return `${base}${ensurePath(path)}`
}
export const buildAuthUrl = (path: string) =>
  `${AUTH_BASE_URL}${ensurePath(path)}`
export const buildNotificationUrl = (path: string) =>
  `${NOTIFICATION_BASE_URL}${ensurePath(path)}`

export const buildUrl = (baseUrl: string, path: string) =>
  `${normalizeBaseUrl(baseUrl)}${ensurePath(path)}`
