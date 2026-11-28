import type { ReactNode } from 'react'

export type FooterTone = 'none' | 'good' | 'miss'

type FeedbackFooterProps = {
  tone: FooterTone
  title?: string
  body?: string
  /** 띠 안의 덧붙임(보정 칩 등). */
  extra?: ReactNode
  /** 서버가 거절한 저장의 문구. 띠 아래 줄에 그대로 보이고 화면 읽기 프로그램이 바로 읽는다. */
  error?: string | null
  ctaLabel: string
  ctaEnabled: boolean
  onCta: () => void
  secondary?: { label: string; onClick: () => void } | null
}

/** 아래 단추 띠. 확인한 답의 피드백 띠와 단추 하나(필요하면 둘째 단추). */
const FeedbackFooter = ({ tone, title, body, extra, error, ctaLabel, ctaEnabled, onCta, secondary }: FeedbackFooterProps) => (
  <footer className={`day-opening__foot day-opening__foot--${tone}`}>
    <div className="day-opening__foot-inner">
      <div className="day-opening__band" role="status" aria-live="polite">
        {tone !== 'none' && title && (
          <div className="day-opening__band-text">
            <strong>{title}</strong>
            {body && <span>{body}</span>}
            {extra}
          </div>
        )}
      </div>
      {error && (
        <p className="day-opening__foot-error" role="alert">
          {error}
        </p>
      )}
      <div className="day-opening__foot-actions">
        {secondary && (
          <button type="button" className="day-opening__secondary" onClick={secondary.onClick}>
            {secondary.label}
          </button>
        )}
        <button type="button" className="day-opening__cta" disabled={!ctaEnabled} onClick={onCta} data-cta="">
          {ctaLabel}
        </button>
      </div>
    </div>
  </footer>
)

export default FeedbackFooter
