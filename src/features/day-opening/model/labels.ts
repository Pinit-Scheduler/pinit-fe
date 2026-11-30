import { formatFactor, formatMinutes } from './format'

/**
 * 하루 열기 화면의 문구. 회원에게 보이는 글은 여기에만 둔다(서버가 준 문구는 그대로 보인다).
 * 분 뒤의 조사는 받침이 있는 것으로 쓴다(`30분으로`, `1시간이 넘쳐요`, `30분이에요`).
 */

/** 화면이 아는 AI 안내 버전. 서버 버전이 다르면 안내를 보이지 않는다. */
export const DAY_OPENING_DISCLOSURE_VERSION = '2'
export const CONFETTI_MS = 2400
export const CONFETTI_PIECES = 110
export const TIME_CHIPS = [30, 45, 60, 90, 120, 150] as const
export const SUGGESTION_TIMEOUT_MS = 8000

export const LABELS = {
  topBar: {
    title: '하루 열기',
    close: '그만하기',
    progress: '진행',
    streakTitle: '연속으로 하루를 연 날',
    back: '이전 단계',
  },
  intro: {
    title: '오늘 하루를 열어 볼까요?',
    lead: '문제 몇 개로 오늘 할 일을 정리해요.',
    leadTime: '3분이면 끝나요.',
    candidates: '오늘 후보',
    remaining: '남은 시간',
    streak: '연속',
    cta: '시작하기',
  },
  yesterday: {
    kicker: '어제 다짐',
    title: '어제 고른 일은 어떻게 됐나요?',
    met: '다 됐어요',
    partly: '일부만',
    notMet: '못 했어요',
    skip: '건너뛰기',
    bandTitle: '어제 다짐을 정리했어요',
    bandBody: '주간 회고에 그대로 남아요.',
  },
  warmup: {
    kicker: '몸풀기 문제',
    good: '맞아요!',
    miss: '정답은 이거예요',
  },
  pick: {
    kicker: '오늘 할 일 고르기',
    title: '오늘은 어떤 일을 할까요?',
    search: '다른 할 일 찾기',
    searchPlaceholder: '할 일 이름으로 찾기',
    searchEmpty: '찾는 할 일이 없어요.',
    empty: '오늘 고를 할 일이 없어요. 다른 할 일을 찾아 더해 보세요.',
    schedulesHeader: '오늘 일정',
    tasksHeader: '할 일',
    moveTag: '어제 일정 이어서',
    full: '오늘은 8개까지 고를 수 있어요.',
  },
  consent: {
    accept: '동의하고 계속',
    decline: 'AI 없이 할게요',
    declinedTitle: '직접 쓰거나 지난 답에서 골라요',
    declinedBody: '설정에서 다시 물어보게 할 수 있어요.',
  },
  why: {
    kicker: '왜 하나요?',
    title: '이 일을 하면 뭐가 좋아지나요?',
    input: '직접 쓰기',
    bandTitle: '좋아요, 이게 오늘의 이유예요',
  },
  done: {
    kicker: '어디까지 하나요?',
    title: '다 했다고 말하려면 무엇이 끝나 있어야 하나요?',
    input: '직접 쓰기 (한 줄)',
    bandTitle: '완료 조건을 정했어요',
  },
  options: {
    loading: '선택지를 만드는 중',
    history: '지난 하루 열기에서 쓴 답이에요.',
    none: '이번에는 제안이 없어요. 직접 써 주세요.',
    sourceAi: 'AI 제안',
    sourceHistory: '지난 답',
  },
  panel: {
    title: '오늘 계획',
    expand: '펼치기',
    collapse: '접기',
    empty: '고른 할 일이 여기에 쌓여요.',
    why: '왜',
    done: '끝',
    unset: '–',
    untimed: '시간 정하기 전',
  },
  time: {
    kicker: '얼마나 걸리나요?',
    title: '오늘 이 일에 몇 분 쓸까요?',
  },
  when: {
    kicker: '언제 하나요?',
    title: '언제 할까요?',
    empty: '오늘은 들어갈 칸이 없어요',
    shrink: '얼마나를 줄이기',
    defer: '내일로 미루기',
  },
  budget: {
    kicker: '오늘 가능한가요?',
    fitsTitle: '오늘 시간 안에 들어와요',
    fitsBody: '좋아요. 이대로 해 봐요.',
    overTitle: '오늘 남은 시간보다 많아요',
    keep: '그대로 해 보기',
    deferredTag: '내일로',
    shrinkRow: '줄이기',
    fitsDeferredLead: '미룬 일을 다시 넣으려면 눌러서 끄세요.',
    undeferTitle: '오늘 목록에 다시 넣었어요',
    deferTitle: '내일로 옮겼어요',
    keepTitle: '좋아요, 도전해 봐요',
    keepBody: '시간이 모자라면 하루 계획의 "오늘 남은 일정 다시 짜기"로 조정할 수 있어요.',
    calendarStays: '달력에는 그대로 있어요',
  },
  first: {
    kicker: '마지막 문제',
    title: '가장 먼저 손댈 일은 무엇인가요?',
  },
  finish: {
    kicker: '하루를 열었어요',
    title: '오늘은 이거 해 봐요!',
    donePrefix: '끝: ',
    deferredHeader: '내일로 미룬 일',
    startFirst: '첫 일 시작하기',
    reopen: '다시 정하기',
    startFirstFailed: '첫 일을 시작하지 못했어요.',
  },
  common: {
    confirm: '확인',
    next: '계속',
    saveFailed: '저장하지 못했어요',
    saveFailedMessage: '하루 열기를 저장하지 못했어요.',
    retry: '다시 시도',
  },
  todayCard: {
    title: '하루 열기',
    startBody: '문제 몇 개로 오늘 할 일을 정리해요. 3분이면 끝나요.',
    startCta: '하루 열기',
    resumeBody: '멈춘 곳부터 이어 가요.',
    resumeCta: '이어 하기',
    commitmentsTitle: '오늘의 다짐',
    review: '다시 보기',
    share: '오늘 몫 끝냈어요',
    met: '다 됐어요',
    partly: '일부만',
    notMet: '못 했어요',
    trashed: '삭제된 할 일',
    notAssigned: '내 담당이 아님',
    goneSchedule: '지운 일정',
    failed: '하루 열기를 불러오지 못했어요.',
    retry: '다시 시도',
  },
  completionSheet: {
    title: '오늘 다짐을 확인해요',
    conditionPrefix: '아침에 정한 조건: ',
    question: '다 됐나요?',
    noCondition: '오늘 아침에 고른 일이에요. 오늘 몫은 다 됐나요?',
    met: '다 됐어요',
    partly: '일부만',
    notMet: '못 했어요',
    later: '나중에',
    saved: '결과를 남겼어요.',
    failed: '결과를 남기지 못했어요.',
  },
  settings: {
    title: '하루 열기',
    autoOpen: '아침에 자동으로 열기',
    autoOpenBody: '그날 처음 오늘 화면을 열면 하루 열기를 띄워요. 끄면 오늘 화면의 카드에서 열어요.',
    askAgain: 'AI 선택지 다시 묻기',
    askAgainBody: '다음 하루 열기에서 AI 제안 동의를 다시 물어봐요.',
    askAgainCta: '다시 묻기',
  },
  plan: {
    showAll: '모든 작업 보기',
  },
  review: {
    title: '다짐 회고',
    lead: '아침에 정한 다짐과 결과를 모아 봐요.',
    met: '다 됐어요',
    partly: '일부만',
    notMet: '못 했어요',
    unknown: '확인 안 함',
    missesHeader: '지키지 못한 다짐',
    conditionPrefix: '조건: ',
    empty: '이번 주에는 하루 열기 기록이 없어요.',
  },
} as const

export const pickCta = (n: number): string => (n === 0 ? '하나 이상 골라 주세요' : `${n}개로 시작`)

export const pickLead = (n: number): string =>
  n === 0 ? '마감이 가까운 순서로 보여 드려요.' : `마감과 중요도를 보고 ${n}개를 먼저 골라 뒀어요.`

export const expectedLabel = (minutes: number): string => `예상 ${formatMinutes(minutes)}`

export const budgetOverLead = (overMinutes: number): string => `${formatMinutes(overMinutes)}이 넘쳐요. 내일로 미룰 일을 눌러 고르세요.`

export const budgetBar = (total: number, remaining: number): { total: string; remaining: string } => ({
  total: `고른 일 ${formatMinutes(total)}`,
  remaining: `남은 시간 ${formatMinutes(remaining)}`,
})

export const deferBand = (total: number): string =>
  `할 일은 그대로 남고 오늘 목록에서만 빠져요. 이제 ${formatMinutes(total)}이에요.`

export const deferCta = (n: number): string => `${n}개 내일로 미루기`

export const deferOverBand = (total: number, over: number): string =>
  `할 일은 그대로 남고 오늘 목록에서만 빠져요. 이제 ${formatMinutes(total)}, 아직 ${formatMinutes(over)}이 넘쳐요. 하루 계획의 "오늘 남은 일정 다시 짜기"로 조정할 수 있어요.`

export const timeBand = (minutes: number): string => `${formatMinutes(minutes)}으로 잡았어요`

/** "언제"를 확인한 띠. `label`은 보기 이름(`whenLabel`). */
export const whenBand = (label: string): string => `${label}에 시작해요`

export const calibrationLine = (factor: number): string =>
  factor < 1
    ? `최근 기록을 보면 비슷한 일은 예상의 ${formatFactor(factor)}배면 끝났어요.`
    : `최근 기록을 보면 비슷한 일은 예상보다 ${formatFactor(factor)}배 걸렸어요.`

/** 보정 칩 둘: 보정한 분으로 늘리기(줄이기), 고른 분 그대로. */
export const calibrationChips = (adjusted: number, chosen: number, factor: number): [string, string] => [
  `${formatMinutes(adjusted)}으로 ${factor < 1 ? '줄이기' : '늘리기'}`,
  `${formatMinutes(chosen)} 그대로`,
]

export const finishSummary = (count: number, total: number, streak: number): string =>
  `${count}개 · ${formatMinutes(total)} · 연속 ${streak}일`

export const taskOrdinal = (n: number): string => `${n}번째 할 일`

export const finishLead = (streak: number): string => `연속 ${streak}일째예요. 계획은 오늘 화면 위쪽 카드에 그대로 남아요.`

export const stepCount = (n: number, m: number): string => `${n} / ${m}`

export const streakPill = (n: number): string => `${n}일 연속`

export const panelSummary = (count: number, total: number, firstTime: string | null = null): string =>
  `${count}개 · ${formatMinutes(total)}${firstTime ? ` · 첫 일 ${firstTime}` : ''}`

export const sourceLabel = (source: 'AI' | 'HISTORY' | 'TYPED'): string | null =>
  source === 'AI' ? LABELS.options.sourceAi : source === 'HISTORY' ? LABELS.options.sourceHistory : null

export const streakDays = (n: number): string => `${n}일`

export const streakBadge = (n: number): string => `연속 ${n}일`

export const planFocusBand = (n: number): string => `하루 열기에서 고른 ${n}개만 오늘 몫 시간으로 보여 줘요.`

export const reviewOpenedDays = (n: number): string => `하루를 연 날 ${n}/7일`

export const reviewLongestStreak = (n: number): string => `가장 긴 연속 ${n}일`

export const reviewItems = (n: number): string => `다짐한 일 ${n}개`

export const reviewDeferred = (n: number): string => `미룬 일 ${n}개`

export const reviewMeasured = (n: number, planned: number, actual: number): string =>
  `실제 시간을 아는 ${n}개: 예상 ${formatMinutes(planned)} · 실제 ${formatMinutes(actual)}`

export const reviewUnknown = (n: number): string => `실제 시간 모름 ${n}개`

export const reviewSegment = (label: string, n: number): string => `${label} ${n}개`

/** 버전별 AI 안내. 화면이 모르는 버전이면 null(안내 없이 동의를 받지 않는다). */
export const disclosureFor = (
  version: string,
  provider: string,
): { title: string; lead: string; sends: string } | null => {
  if (version !== DAY_OPENING_DISCLOSURE_VERSION) return null
  return {
    title: '선택지를 AI가 제안해도 될까요?',
    lead: `‘왜’와 ‘어디까지’의 선택지를 만들려고 고른 할 일과 일정의 아래 내용을 외부 AI 제공자(${provider})에게 보내요. 처음 한 번만 물어봐요.`,
    sends:
      '고른 할 일과 일정의 제목·설명·시작·길이, 할 일의 마감·중요도·난이도·예상 시간, 같은 할 일에 지난 하루 열기에서 남긴 이유와 완료 조건(최근 3개)',
  }
}

/** "언제" 보기 이름. 지금 시작이면 "지금 10:20", 아니면 "14:30". */
export const whenLabel = (time: string, now: boolean): string => (now ? `지금 ${time}` : time)
