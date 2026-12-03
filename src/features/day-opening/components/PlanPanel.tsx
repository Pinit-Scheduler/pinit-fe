import { Fragment, useId, type RefObject } from 'react'
import type { FinalePhase } from '../model/finale'
import { numberDelayMs } from '../model/finale'
import { formatMinutes } from '../model/format'
import { budgetBar, LABELS, panelSummary } from '../model/labels'
import type { PlanPanelView, PlanRow } from '../model/planPanel'
import './plan-panel.css'

type PlanPanelProps = {
  view: PlanPanelView
  /** 폰(640px 미만)에서만 쓰는 펼침. 넓은 화면에서는 늘 펼쳐 있다. */
  open: boolean
  onToggle: () => void
  /** 값이 새로 들어간 칸의 키(`<항목 키>:field`). 잠깐 밝게 보인다. */
  filled: readonly string[]
  finale: FinalePhase
  reduced: boolean
  /** 마무리 핀 상자. 색종이 시작점을 여기서 잰다. */
  pinRef: RefObject<HTMLSpanElement | null>
}

const Field = ({ label, value, filled }: { label: string; value: string | null; filled: boolean }) =>
  value === null ? (
    <span className="is-blank">{`${label} ·`}</span>
  ) : (
    <span className={filled ? 'is-filled' : undefined}>
      {`${label} `}
      <em>{value}</em>
    </span>
  )

/**
 * 마무리 핀: 판 오른쪽 위에 꽂힌다. `dropping`이면 떨어지며 튕기고(그림자·고리와 함께), 아니면 꽂힌 채 있다.
 * 장식이라 읽는 프로그램에는 숨긴다.
 */
const Pin = ({ dropping, pinRef }: { dropping: boolean; pinRef: RefObject<HTMLSpanElement | null> }) => (
  <span className={`day-opening-panel__pin ${dropping ? 'is-dropping' : 'is-placed'}`} ref={pinRef} aria-hidden="true">
    <span className="day-opening-panel__ring" />
    <svg className="day-opening-panel__pin-icon" width="48" height="48" viewBox="0 0 24 24" focusable="false">
      <path d="M12 2a6 6 0 0 0-6 6c0 4.2 6 11 6 11s6-6.8 6-11a6 6 0 0 0-6-6z" />
      <circle cx="12" cy="8" r="2.4" />
    </svg>
    <span className="day-opening-panel__shadow" />
  </span>
)

/** 오늘 계획 판: 고른 할 일과 지금까지 정한 왜·끝·분, 고른 일과 쓸 수 있는 시간 막대. 값은 서버 판(`panelFrom`)에서 온다. */
const PlanPanel = ({ view, open, onToggle, filled, finale, reduced, pinRef }: PlanPanelProps) => {
  const bodyId = useId()
  const bar = budgetBar(view.selectedMinutes, view.capacityMinutes)
  const dropping = finale === 'pin' || finale === 'burst'
  // 다시 연 날·움직임 줄이기·마무리가 끝난 뒤는 꽂힌 채다(눌림·튕김 없음).
  const pressing = view.pinned && !reduced && dropping
  const isFilled = (row: PlanRow, field: 'impact' | 'doneCondition' | 'minutes') => filled.includes(`${row.key}:${field}`)
  const rootClass = `day-opening-panel${open ? ' is-open' : ''}${view.pinned ? ' is-final' : ''}${pressing ? ' is-pinned' : ''}`
  return (
    <section className={rootClass} aria-label={LABELS.panel.title}>
      {view.pinned && <Pin dropping={dropping && !reduced} pinRef={pinRef} />}
      <div className="day-opening-panel__head">
        <h2>
          {`${LABELS.panel.title} `}
          <span className="day-opening-panel__sum">{`· ${panelSummary(view.rows.length, view.selectedMinutes, view.firstTime)}`}</span>
        </h2>
        <button type="button" className="day-opening-panel__toggle" aria-expanded={open} aria-controls={bodyId} onClick={onToggle}>
          {open ? LABELS.panel.collapse : LABELS.panel.expand}
        </button>
      </div>
      <div className="day-opening-panel__body" id={bodyId}>
        {view.rows.length > 0 ? (
          <ol className="day-opening-panel__rows">
            {view.rows.map((row, index) => (
              <Fragment key={row.key}>
                {index === view.untimedFrom && (
                  <li className="day-opening-panel__group" aria-hidden="true">
                    {LABELS.panel.untimed}
                  </li>
                )}
                <li
                  className={`day-opening-panel__row${row.now ? ' is-now' : ''}${view.pinned ? ' is-pinned' : ''}`}
                  aria-current={row.now ? 'step' : undefined}
                  style={
                    view.pinned
                      ? {
                          ['--day-opening-n-delay' as string]: `${numberDelayMs(index)}ms`,
                        }
                      : undefined
                  }
                >
                  <span className="day-opening-panel__n">{row.n}</span>
                  <div className="day-opening-panel__text">
                    <div className="day-opening-panel__title">
                      {row.time !== null && <span className="day-opening-panel__time">{`${row.time} · `}</span>}
                      {row.title}
                    </div>
                    <div className="day-opening-panel__fields">
                      <Field label={LABELS.panel.why} value={row.impact} filled={isFilled(row, 'impact')} />
                      <Field label={LABELS.panel.done} value={row.doneCondition} filled={isFilled(row, 'doneCondition')} />
                    </div>
                  </div>
                  <span className={`day-opening-panel__min${isFilled(row, 'minutes') ? ' is-filled' : ''}`}>
                    {row.minutes === null ? LABELS.panel.unset : formatMinutes(row.minutes)}
                  </span>
                </li>
              </Fragment>
            ))}
          </ol>
        ) : (
          <p className="day-opening-panel__empty">{LABELS.panel.empty}</p>
        )}
        {view.deferred.length > 0 && (
          <div className="day-opening-panel__deferred">
            <h3>{LABELS.finish.deferredHeader}</h3>
            <ul>
              {view.deferred.map((item) => (
                <li key={item.key}>{item.title}</li>
              ))}
            </ul>
          </div>
        )}
        <div className="day-opening-panel__meter">
          <div className="day-opening-panel__track">
            <i className={`day-opening-panel__fill${view.over ? ' is-over' : ''}`} style={{ width: `${view.meter.fill * 100}%` }} />
            <span className="day-opening-panel__cap" style={{ left: `${view.meter.cap * 100}%` }} />
          </div>
          <div className="day-opening-panel__nums">
            <span>{bar.selected}</span>
            <span>{bar.capacity}</span>
          </div>
        </div>
      </div>
    </section>
  )
}

export default PlanPanel
