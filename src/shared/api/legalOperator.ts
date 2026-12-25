/** 빌드 환경이 준 운영자 이름(`VITE_LEGAL_OPERATOR_NAME`). 없거나 비어 있으면 `null`이다. */
export const readOperatorName = (raw: string | undefined): string | null => raw?.trim() || null
