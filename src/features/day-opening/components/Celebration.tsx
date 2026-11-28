import { useEffect, useRef } from 'react'
import { prefersReducedMotion } from '@shared/motion/tokens'
import { CONFETTI_MS, CONFETTI_PIECES } from '../model/labels'

const COLOR_TOKENS = ['--workspace-blue', '--c-emerald-500', '--c-orange-500', '--c-amber-400']

type Piece = { x: number; y: number; vx: number; vy: number; size: number; spin: number; angle: number; color: string }

/**
 * 하루 열기를 마칠 때 한 번 떨어지는 색종이(캔버스). 되풀이하지 않고 `CONFETTI_MS` 뒤 지운다.
 * 움직임 줄이기에서는 그리지 않는다(캔버스는 비어 있다).
 */
const Celebration = () => {
  const canvasRef = useRef<HTMLCanvasElement>(null)

  useEffect(() => {
    const canvas = canvasRef.current
    if (!canvas || prefersReducedMotion()) return
    const context = canvas.getContext('2d')
    if (!context) return
    const { width, height } = canvas.getBoundingClientRect()
    const ratio = window.devicePixelRatio || 1
    canvas.width = Math.round(width * ratio)
    canvas.height = Math.round(height * ratio)
    context.scale(ratio, ratio)
    const style = getComputedStyle(canvas)
    const colors = COLOR_TOKENS.map((token) => style.getPropertyValue(token).trim()).filter(Boolean)
    const pieces: Piece[] = Array.from({ length: CONFETTI_PIECES }, () => ({
      x: width / 2 + (Math.random() - 0.5) * width * 0.4,
      y: height * 0.22,
      vx: (Math.random() - 0.5) * 7,
      vy: -4 - Math.random() * 6,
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
        piece.vy += 0.22
        piece.vx *= 0.99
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
  }, [])

  return <canvas ref={canvasRef} className="day-opening__confetti" aria-hidden="true" />
}

export default Celebration
