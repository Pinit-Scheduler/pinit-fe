/** 하루 열기 화면의 표시 도우미. React·DOM·dayjs 없이 날짜 문자열('YYYY-MM-DD')과 분만 다룬다. */

const WEEKDAYS = ['일요일', '월요일', '화요일', '수요일', '목요일', '금요일', '토요일'] as const

const parseDate = (date: string): [number, number, number] => {
  const [y, m, d] = date.split('-').map(Number)
  return [y, m, d]
}

const utcOf = (date: string): number => {
  const [y, m, d] = parseDate(date)
  return Date.UTC(y, m - 1, d)
}

/** 45→'45분', 60→'1시간', 90→'1시간 30분', 0→'0분' */
export const formatMinutes = (minutes: number): string => {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  if (hours === 0) return `${rest}분`
  if (rest === 0) return `${hours}시간`
  return `${hours}시간 ${rest}분`
}

/** 두 날짜 사이의 날 수(toDate − fromDate). */
export const daysBetween = (fromDate: string, toDate: string): number =>
  Math.round((utcOf(toDate) - utcOf(fromDate)) / 86_400_000)

/** 마감 표시. n ≤ 1이면 급함. */
export const deadlineLabel = (deadlineDate: string | null, today: string): { text: string; urgent: boolean } => {
  if (!deadlineDate) return { text: '마감 없음', urgent: false }
  const days = daysBetween(today, deadlineDate)
  if (days === 0) return { text: '오늘 마감', urgent: true }
  if (days < 0) return { text: `마감 ${-days}일 지남`, urgent: true }
  return { text: `D-${days}`, urgent: days <= 1 }
}

/** '2026-11-28' → '11월 28일 토요일' */
export const dateKicker = (date: string): string => {
  const [, m, d] = parseDate(date)
  return `${m}월 ${d}일 ${WEEKDAYS[new Date(utcOf(date)).getUTCDay()]}`
}

/** '2026-11-28' → '11/28' */
export const shortDate = (date: string): string => {
  const [, m, d] = parseDate(date)
  return `${m}/${d}`
}

/** 1.25→'1.25', 1.2→'1.2', 1→'1' */
export const formatFactor = (factor: number): string => String(Math.round(factor * 100) / 100)
