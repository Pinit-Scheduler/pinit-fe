// 이용약관과 개인정보 처리방침의 빈칸. 문서(documents/*.ts)에서는 `{{키}}`로 적는다.
// null이면 화면에 〔draft〕로 보이고, Vercel의 운영 빌드가 실패한다(vite.config.ts).
// 이 저장소는 공개다. 공개하기로 정한 값만 적는다. 운영자 이름은 적지 않고 빌드 환경에서 받는다.
// vite.config.ts도 이 파일을 읽으므로 import.meta.env를 쓰거나 다른 모듈을 부르지 않는다.

export type LegalItem = {
  /** 초안의 〔 〕 안에 있던 말. 무엇을 채우거나 확인해야 하는지 알려 준다. */
  draft: string
  value: string | null
}

/** 운영자가 정할 값. 빈 문자열은 채운 것으로 보지 않는다. */
const LEGAL_INFO = {
  contactEmail: { draft: '문의용 이메일', value: 'pinit@go-gradually.me' },
  /** 예: '2027년 1월 4일' */
  termsEffectiveDate: { draft: '시행일', value: '2026년 12월 25일' },
  privacyEffectiveDate: { draft: '시행일', value: '2026년 12월 25일' },
} satisfies Record<string, LegalItem>

/**
 * 개인정보 처리방침에서 확인할 것. 확인을 마쳤고 문장에 더할 말이 없으면 ''로 둔다(표시가 사라진다).
 * 확인한 내용이 앞의 문장과 다르면 `documents/privacy.ts`의 문장도 고친다.
 */
const LEGAL_REVIEW_ITEMS = {
  /** 제1조: 접속 기록과 오류 기록의 처리 근거 */
  accessLogLegalBasis: { draft: '근거 적용 검토', value: '' },
  /** 제3조: '서버 기록 30일'이 웹 서버 접속 기록에도 맞는지 */
  accessLogRetention: { draft: '웹 서버 접속 기록의 기간 확인', value: '' },
  /** 제3조: '자동 백업 1일'이 현재 설정과 맞는지 */
  backupRetention: { draft: '현재 설정 확인', value: '' },
  /** 제3조: 법령에 따라 따로 보존하는 정보 */
  statutoryRetention: { draft: '해당하는 법령, 항목, 기간 확인', value: '' },
  /** 제4조: 탈퇴 처리 기록의 보유 기간. 문장으로 적는다. */
  withdrawalRecordRetention: {
    draft: '보유 기간 결정',
    value: '탈퇴 처리 기록은 탈퇴한 날부터 1년 동안 보관한 뒤 지웁니다.',
  },
  /** 제7조: AWS의 계약 상대 */
  awsContractParty: { draft: '계약 상대 확인', value: '' },
  /** 제7조: Google의 계약 상대 */
  googleContractParty: { draft: '계약 상대 확인', value: '' },
  /** 제8조: 국외 이전의 근거 */
  overseasTransferBasis: { draft: '근거 적용 검토', value: '' },
  /** 제8조: Vercel의 보유·이용 기간. 표의 칸이라 비워 둘 수 없다. */
  vercelRetention: {
    draft: '확인',
    value: '처리 목적에 필요한 기간. 계약이 끝나면 합리적인 기간 안에 삭제',
  },
  /** 제8조: Google의 보유·이용 기간. 표의 칸이라 비워 둘 수 없다. */
  googleRetention: { draft: '확인', value: '알림 메시지는 전달될 때까지 최대 4주, 기기 식별값은 삭제를 요청한 뒤 180일 안에 삭제' },
  /** 제9조: 앱 안에서 인공지능 동의를 철회하는 화면 */
  aiConsentWithdrawal: { draft: '앱 안에서 동의를 철회하는 화면이 아직 없음', value: '' },
  /** 제14조: 공소청 1301 */
  prosecutorPhone: { draft: '번호 확인', value: '' },
} satisfies Record<string, LegalItem>

/** 문서에 넣을 모든 값. 운영자 이름은 보호책임자의 성명으로도 쓴다. */
export const createLegalItems = (operatorName: string | null): Record<string, LegalItem> => ({
  operatorName: { draft: '운영자 이름 또는 상호', value: operatorName },
  ...LEGAL_INFO,
  ...LEGAL_REVIEW_ITEMS,
})

/** ''로 둘 수 없는 확인 항목. 비우면 문장이나 표의 칸이 빈다. */
const NEEDS_TEXT: readonly string[] = [
  'operatorName',
  ...Object.keys(LEGAL_INFO),
  'withdrawalRecordRetention',
  'vercelRetention',
  'googleRetention',
]

/** 아직 정하지 않은 항목. 하나라도 있으면 공개하지 않는다. */
export const unresolvedLegalItems = (items: Record<string, LegalItem>): string[] =>
  Object.entries(items)
    .filter(([key, { value }]) => value === null || (!value.trim() && NEEDS_TEXT.includes(key)))
    .map(([key]) => key)
