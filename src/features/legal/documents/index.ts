import type { LegalDocumentText } from '../legalText'
import { PRIVACY } from './privacy'
import { TERMS } from './terms'

export type LegalPath = '/terms' | '/privacy'

export const LEGAL_DOCUMENTS: Record<LegalPath, LegalDocumentText> = {
  '/terms': TERMS,
  '/privacy': PRIVACY,
}

export const isLegalPath = (href: string): href is LegalPath => href in LEGAL_DOCUMENTS
