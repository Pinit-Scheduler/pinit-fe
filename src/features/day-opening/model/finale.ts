/** 마무리(핀 꽂기)의 시간표와 핀 자리. 순수 값이고 화면은 이 값을 읽어 속성과 타이머를 단다. */

import { CONFETTI_MS } from './labels'

export const FINALE = {
  pinDropMs: 700,
  pinEase: 'cubic-bezier(0.3, 1.4, 0.5, 1)',
  shadowMs: 700,
  ringDelayMs: 450,
  ringMs: 900,
  pressDelayMs: 300,
  pressMs: 500,
  numberDelayMs: 550,
  numberStepMs: 120,
  numberMs: 400,
  confettiDelayMs: 420,
} as const

export type FinalePhase = 'idle' | 'pin' | 'burst' | 'done'

export const finaleTimeline = (reduced: boolean): { phase: Exclude<FinalePhase, 'idle'>; atMs: number }[] =>
  reduced
    ? [{ phase: 'done', atMs: 0 }]
    : [
        { phase: 'pin', atMs: 0 },
        { phase: 'burst', atMs: FINALE.confettiDelayMs },
        { phase: 'done', atMs: FINALE.confettiDelayMs + CONFETTI_MS },
      ]

export const numberDelayMs = (index: number): number => FINALE.numberDelayMs + FINALE.numberStepMs * index

export type Box = { left: number; top: number; width: number; height: number }

/** 색종이가 시작하는 자리: 핀 상자 가로 가운데, 높이 75%(루트 기준). */
export const pinOrigin = (pin: Box, root: Box): { x: number; y: number } => ({
  x: pin.left - root.left + pin.width / 2,
  y: pin.top - root.top + pin.height * 0.75,
})
