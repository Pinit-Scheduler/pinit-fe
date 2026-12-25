import { mockCategoryOwnerId } from './categories'

/**
 * 이용약관 동의의 개발용 모크. 서버처럼 아는 버전만 기록하고, 모르는 버전은 가입에서는 넘어가고 PUT에서는 400이다.
 * 새로고침해도 남도록 localStorage에 둔다. demo는 동의했고 pinit은 동의하지 않았다.
 */
const STORAGE_KEY = 'pinit.mock.terms'
const KNOWN_VERSIONS = ['1']
const DEMO_MEMBER_ID = 1

type MockTermsState = {
  agreed: Record<string, string | null>
  /** 이 값을 모르는 예전 서버처럼 계정 응답에서 뺀다. */
  omitted: boolean
  /** 다음 동의 한 번을 실패시킨다. */
  failNext: boolean
}

const readState = (): MockTermsState => {
  const initial: MockTermsState = { agreed: { [DEMO_MEMBER_ID]: '1' }, omitted: false, failNext: false }
  try {
    const stored = window.localStorage.getItem(STORAGE_KEY)
    return stored ? { ...initial, ...(JSON.parse(stored) as Partial<MockTermsState>) } : initial
  } catch {
    return initial
  }
}

const updateState = (change: (state: MockTermsState) => void) => {
  const state = readState()
  change(state)
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(state))
  } catch {
    /* 저장소를 쓸 수 없으면 처음 상태로 남는다 */
  }
}

const isKnown = (version: unknown): version is string =>
  typeof version === 'string' && KNOWN_VERSIONS.includes(version)

/** 새 회원의 동의. 버전이 없거나 모르는 값이면 동의하지 않은 회원으로 남는다. */
export const recordMockSignupTerms = (memberId: number, version: unknown) =>
  updateState((state) => { state.agreed[memberId] = isKnown(version) ? version : null })

/** 계정 응답(`GET /v0/me/account`)에 더할 값. */
export const mockAgreedTerms = (memberId: number): { agreedTermsVersion?: string | null } => {
  const { agreed, omitted } = readState()
  return omitted ? {} : { agreedTermsVersion: agreed[memberId] ?? null }
}

const refusal = (message: string, status: number) =>
  new Response(JSON.stringify({ message }), { status, headers: { 'Content-Type': 'application/json' } })

export const handleTermsAgreement = async (path: string, method: string, request: Request) => {
  if (method !== 'PUT' || path !== '/v0/me/terms-agreement') return null
  const memberId = mockCategoryOwnerId(request)
  if (memberId === null) return refusal('로그인이 필요합니다.', 401)
  if (readState().failNext) {
    updateState((state) => { state.failNext = false })
    return refusal('잠시 문제가 생겼어요. 다시 시도해 주세요.', 503)
  }
  const body = (await request.json().catch(() => null)) as { version?: unknown } | null
  const version = body?.version
  if (!isKnown(version)) return refusal('알 수 없는 약관 버전이에요.', 400)
  updateState((state) => { state.agreed[memberId] = version })
  return new Response(null, { status: 204 })
}

export const mockTermsControls = {
  /** demo 회원이 동의한 버전. null이면 동의하지 않은 회원이다. */
  setAgreed(version: string | null) {
    updateState((state) => { state.agreed[DEMO_MEMBER_ID] = version })
    return version
  },
  /** 계정 응답에 동의한 버전이 없는 예전 서버처럼 답한다. */
  setOmitted(on: boolean) {
    updateState((state) => { state.omitted = on })
    return on
  },
  /** 다음 동의 한 번을 서버 문구와 함께 실패시킨다. */
  failNext(on = true) {
    updateState((state) => { state.failNext = on })
    return on
  },
}
