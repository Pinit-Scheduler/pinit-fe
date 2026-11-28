import { LABELS } from './labels'

/** 몸풀기 문제. 서버가 준 정답 번호로 화면이 채점하고 저장하지 않는다(틀려도 잃는 것 없음). */

import type { WarmupQuestion } from '../api/dayOpeningApi'

export type { WarmupQuestion }

export type WarmupResult = {
  correct: boolean
  answerIndex: number
  chosenIndex: number
  tone: 'good' | 'miss'
  title: string
  body: string
}

export const gradeWarmup = (question: WarmupQuestion, chosenIndex: number): WarmupResult => {
  const correct = chosenIndex === question.answerIndex
  return {
    correct,
    answerIndex: question.answerIndex,
    chosenIndex,
    tone: correct ? 'good' : 'miss',
    title: correct ? LABELS.warmup.good : LABELS.warmup.miss,
    body: correct ? question.explanation : `${question.choices[question.answerIndex]} · ${question.explanation}`,
  }
}
