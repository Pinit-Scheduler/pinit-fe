import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '@shared/motion/tokens'
import { CONFETTI_MS, CONFETTI_PIECES } from '../model/labels'

const COLOR_TOKENS = ['--workspace-blue', '--c-emerald-500', '--c-orange-500', '--c-amber-400']

/** 프레임마다 아래로 더하는 속도. */
const GRAVITY = 0.3
/** 색종이는 선명할 까닭이 없다. 큰 화면에서 캔버스가 너무 커지지 않게(사파리 한도 약 16.7MP) 배율을 묶는다. */
const MAX_PIXEL_RATIO = 1.5

type Piece = { x: number; y: number; vx: number; vy: number; size: number; spin: number; angle: number; color: string }

type CelebrationProps = {
  /** 조각이 튀어 나오는 자리(흐름 루트 기준 px). 마무리에서는 핀 자리다. */
  origin: { x: number; y: number }
}

/**
 * 하루 열기를 마칠 때 핀 자리에서 한 번 터지는 색종이(캔버스, 흐름 전체를 덮는다). 되풀이하지 않고 `CONFETTI_MS` 뒤 지운다.
 * 움직임 줄이기에서는 그리지 않는다(캔버스는 비어 있다).
 */
const Celebration = ({ origin }: CelebrationProps) => {
  const { x: originX, y: originY } = origin
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || prefersReducedMotion()) return
    const context = canvas.getContext('2d')
    if (!context) return
    const { width, height } = canvas.getBoundingClientRect()
    const ratio = Math.min(window.devicePixelRatio || 1, MAX_PIXEL_RATIO)
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.scale(ratio, ratio)
    const style = getComputedStyle(canvas)
    const colors = COLOR_TOKENS.map((token) => style.getPropertyValue(token).trim()).filter(Boolean)
    const pieces: Piece[] = Array.from({ length: CONFETTI_PIECES }, () => ({
      x: originX,
      y: originY,
      vx: (Math.random() - 0.5) * 11,
      vy: -Math.random() * 10 - 3,
      size: 5 + Math.random() * 5,
      spin: (Math.random() - 0.5) * 0.3,
      angle: Math.random() * Math.PI,
      color: colors[Math.floor(Math.random() * colors.length)] ?? '#345ce5',
    }))
    const start = performance.now()
    let frame = requestAnimationFrame(function draw(now) {
      const elapsed = now - start
      context.clearRect(0, 0, width, height)
      if (elapsed >= CONFETTI_MS) return
      const fade = Math.min(1, (CONFETTI_MS - elapsed) / 500)
      for (const piece of pieces) {
        piece.vy += GRAVITY
        piece.x += piece.vx
        piece.y += piece.vy
        piece.angle += piece.spin
        context.save()
        context.globalAlpha = fade
        context.translate(piece.x, piece.y)
        context.rotate(piece.angle)
        context.fillStyle = piece.color
        context.fillRect(-piece.size / 2, -piece.size / 4, piece.size, piece.size / 2)
        context.restore()
      }
      frame = requestAnimationFrame(draw)
    })
    return () => cancelAnimationFrame(frame)
  }, [originX, originY])

  return <canvas ref={canvasRef} className="day-opening__confetti" aria-hidden="true" />
}

export default Celebration
