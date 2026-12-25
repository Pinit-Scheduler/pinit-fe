/** SVG path의 `d`에 나올 수 있는 글자만으로 되어 있고 이동(M)으로 시작한다. */
const SVG_PATH = /^M[\d\s.,+\-MmLlHhVvCcSsQqTtAaZzEe]+$/

/** 빌드 환경이 준 Apple 로고(`VITE_APPLE_LOGO_PATH`). 없거나 path가 아니면 `null`이다. */
export const readAppleLogoPath = (raw: string | undefined): string | null => {
  const path = raw?.trim() ?? ''
  return SVG_PATH.test(path) ? path : null
}

/** 로고 없이 Apple 버튼을 보이는 것은 규정에 어긋난다. 로고가 없으면 목록에서 `apple`을 뺀다. */
export const providersWithLogo = (raw: string | undefined, appleLogoPath: string | null): string | undefined =>
  appleLogoPath ? raw : raw?.split(',').filter((name) => name.trim().toLowerCase() !== 'apple').join(',')
