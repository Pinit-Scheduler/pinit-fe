/**
 * 하루 열기 화면의 표시 도우미. React·DOM·dayjs 없이 날짜 문자열('YYYY-MM-DD')과 분을 다루고,
 * 회원 시간대의 시각은 `Intl`로만 구한다.
 */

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

const zoneFormats = new Map<string, Intl.DateTimeFormat>()

const zoneFormat = (zone: string): Intl.DateTimeFormat => {
  let format = zoneFormats.get(zone)
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: zone,
      hourCycle: 'h23',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      second: '2-digit',
    })
    zoneFormats.set(zone, format)
  }
  return format
}

/** 오프셋이 붙은 시각(Instant)인가. 'Z'나 '+09:00' 따위로 끝난다. */
const hasOffset = (value: string): boolean => /(?:[zZ]|[+-]\d{2}:?\d{2})$/.test(value)

/**
 * 시각(Instant 문자열이나 epoch ms)을 회원 시간대의 'YYYY-MM-DDTHH:mm:ss'로.
 * 오프셋 없는 문자열은 이미 그 시간대의 시각이라 보고 그대로 돌려준다.
 */
export const localDateTimeOf = (at: string | number, zone: string): string => {
  if (typeof at === 'string' && !hasOffset(at)) return at
  const parts: Record<string, string> = {}
  for (const part of zoneFormat(zone).formatToParts(new Date(at))) parts[part.type] = part.value
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}

/** 회원 시간대의 'YYYY-MM-DDTHH:mm:ss'(오프셋 없음)를 epoch ms로. `localDateTimeOf`의 거꾸로다. */
export const epochOfLocal = (local: string, zone: string): number => {
  const [datePart, timePart = '00:00:00'] = local.split('T')
  const [y, m, d] = datePart.split('-').map(Number)
  const [hh, mm, ss = 0] = timePart.split(':').map(Number)
  const asUtc = Date.UTC(y, m - 1, d, hh, mm, ss)
  let guess = asUtc
  for (let i = 0; i < 2; i += 1) {
    const shown = localDateTimeOf(guess, zone)
    const [sd, st] = shown.split('T')
    const [sy, sm, sdd] = sd.split('-').map(Number)
    const [sh, smin, ss2] = st.split(':').map(Number)
    guess += asUtc - Date.UTC(sy, sm - 1, sdd, sh, smin, ss2)
  }
  return guess
}

/** 시각(Instant 또는 회원 시간대 LocalDateTime)의 회원 시간대 'HH:mm'. */
export const clockOf = (at: string, zone: string): string => localDateTimeOf(at, zone).slice(11, 16)
