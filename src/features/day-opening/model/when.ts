/**
 * 하루 열기 "언제" 보기의 이름. 보기 자체는 서버(`plan.focus.options`)가 정한다.
 * 시각 문자열은 회원 시간대의 'YYYY-MM-DDTHH:mm:ss'다.
 */

import { epochOfLocal } from './format'
import { whenLabel } from './labels'

const STEP = 5 * 60_000

/** 'HH:mm' 부분. */
const clock = (local: string): string => local.slice(11, 16)

/**
 * 보기 이름. `nowLocal`(지금, 같은 시간대의 LocalDateTime)을 주면 시작이 [지금, 지금+5분)일 때 "지금 10:20"이다.
 * 서버 보기는 지난 시각을 빼고 5분 단위로 올림하므로, 지금 시작하는 보기는 이 구간에 든다.
 */
export const formatWhen = (start: string, nowLocal?: string): string => {
  let isNow = false
  if (nowLocal) {
    const diff = epochOfLocal(start, 'UTC') - epochOfLocal(nowLocal, 'UTC')
    isNow = diff >= 0 && diff < STEP
  }
  return whenLabel(clock(start), isNow)
}
