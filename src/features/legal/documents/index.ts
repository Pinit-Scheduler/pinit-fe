import type { LegalDocumentText } from '../legalText'
import { currentPrivacyEdition, privacyDocument, PRIVACY_CHANGES_AT } from './privacy'
import { TERMS } from './terms'

/** `/privacy`는 지금 시행하는 방침이고, 날짜가 붙은 주소는 그 판이다. 더하면 App.tsx의 경로도 더한다. */
const LEGAL_PATHS = ['/terms', '/privacy', '/privacy/2026-12-25', '/privacy/2027-01-02'] as const

export type LegalPath = (typeof LEGAL_PATHS)[number]

export const legalDocument = (path: LegalPath, now = Date.now()): LegalDocumentText => {
  if (path === '/terms') return TERMS
  if (path === '/privacy/2026-12-25') return privacyDocument('2026-12-25', now)
  if (path === '/privacy/2027-01-02') return privacyDocument('2027-01-02', now)
  return privacyDocument(currentPrivacyEdition(now), now)
}

export const isLegalPath = (href: string): href is LegalPath => LEGAL_PATHS.some((path) => path === href)

export { PRIVACY_CHANGES_AT }
