// 닫은 안내·"새 기능" 확인 같은 화면 편의 상태를 브라우저 저장소에 둔다.
// 사생활 보호 모드 등에서 저장소 접근이 실패할 수 있으므로 모두 try/catch로 감싸고, 실패하면 기본값을 쓴다.

type FlagStorage = Pick<Storage, 'getItem' | 'setItem'>

const defaultStorage = (): FlagStorage | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage
  } catch {
    return null
  }
}

export const readFlag = (key: string, storage: FlagStorage | null = defaultStorage()): boolean => {
  try {
    return storage?.getItem(key) === '1'
  } catch {
    return false
  }
}

export const writeFlag = (key: string, storage: FlagStorage | null = defaultStorage()): void => {
  try {
    storage?.setItem(key, '1')
  } catch {
    // 저장하지 못해도 화면은 동작한다. 다음에 다시 보일 뿐이다.
  }
}

export const NUDGE_KEYS = {
  /** 설정 목록의 "생활 시간" 새 기능 표시를 확인했다 */
  routinesNewBadgeSeen: 'pinit.routines.newBadgeSeen',
  /** 설정 목록의 "반복 관리" 새 기능 표시를 확인했다(ADR-0019) */
  recurrencesNewBadgeSeen: 'pinit.recurrences.newBadgeSeen',
  /** 계획 화면 상단 생활 시간 안내 카드를 닫았다 */
  planRoutinesCardDismissed: 'pinit.plan.routinesCardDismissed',
  /** 계획 화면 블록의 식사 시간 안내를 닫았다 */
  planMealHintDismissed: 'pinit.plan.mealHintDismissed',
  /** 계획 화면 시간창 기본값 안내를 닫았다 */
  planWindowHintDismissed: 'pinit.plan.windowHintDismissed',
  /** 계획 화면 상단 예상 대비 실제 보정 안내 카드를 닫았다(ADR-0018) */
  planCalibrationCardDismissed: 'pinit.plan.calibrationCardDismissed',
  /** 오늘 화면의 홈 화면 설치 안내를 닫았거나 설치했다 */
  installBannerDismissed: 'pinit.pwa.installBannerDismissed',
} as const

export const readText = (key: string, storage: FlagStorage | null = defaultStorage()): string | null => {
  try {
    return storage?.getItem(key) ?? null
  } catch {
    return null
  }
}

export const writeText = (key: string, value: string, storage: FlagStorage | null = defaultStorage()): void => {
  try {
    storage?.setItem(key, value)
  } catch {
    // 저장하지 못해도 화면은 동작한다. 다음 실행은 서버 값을 받을 때까지 기본 시간대로 그린다.
  }
}

export const STORAGE_KEYS = {
  /** 마지막으로 받은 회원 시간대(ADR-0028). 다음 실행의 첫 화면을 같은 시간대로 그린다 */
  displayZoneId: 'pinit.time.displayZoneId',
  /** 오늘 화면의 마인드맵 카드를 접었다(`'1'`) 폈다(`'0'`). 이 기기에만 기억한다 */
  mindMapCardCollapsed: 'pinit.mindMap.cardCollapsed',
  /** 그날 처음 오늘 화면을 열면 하루 열기를 띄운다(`'0'`이면 끈다, 없으면 켜짐). 이 기기에만 기억한다 */
  dayOpeningAutoOpen: 'pinit.dayOpening.autoOpen',
  /** 하루 열기를 저절로 연 날(`{계정}|{날짜}`). 하루에 한 번만 띄운다. 계정마다 `accountStorageKey`로 둔다 */
  dayOpeningAutoOpenedOn: 'pinit.dayOpening.autoOpenedOn',
  /** AI 제안 동의를 거절한 계정과 안내 버전(`{계정}|{버전}`). 설정의 다시 묻기가 지운다. 계정마다 `accountStorageKey`로 둔다 */
  dayOpeningAiDeclined: 'pinit.dayOpening.aiDeclined',
} as const

/** 계정마다 따로 두는 값의 키(`{키}.{계정}`). 같은 기기의 다른 계정이 덮거나 지우지 않는다. */
export const accountStorageKey = (key: string, account: string): string => `${key}.${account}`
