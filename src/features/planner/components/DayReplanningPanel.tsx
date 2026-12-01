import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import dayjs from 'dayjs'
import { usePresence } from '@shared/motion/usePresence'
import useDayReplan, { type ReplanChangeReason } from '../hooks/useDayReplan'
import { isReplanExpired, pinFocusTarget, relationTitles, replanReasonLabel, validateReplanDelay } from '../utils/replanning'
import type { DayReplanPreview, ReplanChange, ReplanProtected, ReplanRelations } from '../types/replan'
import './DayReplanningPanel.css'

type Props = {
  date: string
  zoneId: string
  onApplied: (ids: number[], reason: ReplanChangeReason) => void
  disabled?: boolean
  /** 다시 마운트해도 이어 갈 "시작까지 여유"와, 바뀔 때 알릴 곳. 페이지가 들고 있다. */
  initialDelay?: string
  onDelayChange?: (value: string) => void
  /** 적용·시각 고정을 저장하는 동안 true. 페이지가 보정 설정을 막는 데 쓴다. */
  onBusyChange?: (busy: boolean) => void
}

/** 작업이 연결된 일정만 작업 줄과 선후 줄을 보인다. 응답에서 제목을 찾지 못한 관계는 뺀다. 보일 것이 없으면 줄도 없다. */
const TaskLines = ({ preview, item }: { preview: DayReplanPreview; item: ReplanRelations }) => {
  if (item.taskId === null) return null
  const before = relationTitles(preview, item.predecessorTaskIds)
  const after = relationTitles(preview, item.successorTaskIds)
  if (!item.taskTitle && before.length === 0 && after.length === 0) return null
  return (
    <div className="day-replan__task">
      {item.taskTitle && <span><small>작업</small> {item.taskTitle}</span>}
      {before.length > 0 && <span>먼저: {before.join(', ')}</span>}
      {after.length > 0 && <span>다음: {after.join(', ')}</span>}
    </div>
  )
}

/**
 * 미리보기 결과 시간표의 한 줄. 그대로인 일정(유지·고르지 않은 이동)은 원래 시각을, 고른 이동은 새 시각을 보인다.
 * 줄 차례는 고름과 상관없이 정한다(이동은 새 시각, 유지는 제 시각). 체크를 바꿔도 줄이 옮겨 가지 않아 포커스와 자리를 잃지 않는다.
 * 못 놓은 일정은 시각이 없어 시간표에 넣지 않는다.
 */
type Row =
  | { kind: 'change'; item: ReplanChange; start: string; end: string; moved: boolean }
  | { kind: 'kept'; item: ReplanProtected; start: string; end: string; moved: false }

const timetable = (preview: DayReplanPreview, selectedIds: number[]): Row[] => {
  const selected = new Set(selectedIds)
  const rows: Row[] = [
    ...preview.changes.map((item): Row => selected.has(item.scheduleId)
      ? { kind: 'change', item, start: item.afterStart, end: item.afterEnd, moved: true }
      : { kind: 'change', item, start: item.beforeStart, end: item.beforeEnd, moved: false }),
    ...preview.protectedSchedules.map((item): Row => ({ kind: 'kept', item, start: item.start, end: item.end, moved: false })),
  ]
  const order = (row: Row) => Date.parse(row.kind === 'change' ? row.item.afterStart : row.item.start)
  return rows.sort((a, b) => order(a) - order(b) || a.item.scheduleId - b.item.scheduleId)
}

const DayReplanningPanel = ({ date, zoneId, onApplied, disabled = false, initialDelay, onDelayChange, onBusyChange }: Props) => {
  const replan = useDayReplan(date, zoneId, onApplied, { initialDelay, onDelayChange, onBusyChange })
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000)
    return () => window.clearInterval(timer)
  }, [])
  const isToday = dayjs(now).tz(zoneId).format('YYYY-MM-DD') === date
  // The preview fades out where it was (a new delay, a new preview, an applied change) instead of
  // vanishing. While it leaves it keeps the selection it had, and ignores input.
  const shownPreview = useMemo(
    () => (replan.preview ? { preview: replan.preview, selectedIds: replan.selectedIds } : null),
    [replan.preview, replan.selectedIds],
  )
  const previewPresence = usePresence(shownPreview)
  const leaving = previewPresence.closing
  const preview = previewPresence.value?.preview ?? null
  const shownSelectedIds = previewPresence.value?.selectedIds ?? replan.selectedIds
  const expired = replan.preview ? isReplanExpired(replan.preview.plannedAt, now) : false
  const busy = replan.phase !== 'idle'
  const delayError = validateReplanDelay(replan.delay)
  const selectedCount = replan.selectedIds.length
  const rows = preview ? timetable(preview, shownSelectedIds) : []
  const inputsOff = busy || disabled
  // 시각 고정을 바꾸면 저장하는 동안 토글이 꺼지고 미리보기가 새로 그려져 포커스를 잃는다.
  // 다 끝나면(입력이 다시 켜지면) 같은 일정의 토글로 돌아간다.
  const { restoreFocus, focusRestored } = replan
  useEffect(() => {
    if (restoreFocus === null || busy) return
    document.getElementById(pinFocusTarget(replan.preview, restoreFocus))?.focus()
    focusRestored()
  }, [restoreFocus, busy, replan.preview, focusRestored])
  /**
   * 고정 상태를 미리보기로 아는 줄에만 토글을 둔다. 이동·못 놓은 일정은 고정되지 않은 것(고정된 일정은 움직이지 않는다),
   * `TIME_PINNED`로 유지한 일정은 고정된 것이다. 다른 이유로 유지한 일정은 고정과 상관없이 그대로라 토글이 없다.
   */
  const pinToggle = (scheduleId: number, title: string, pinned: boolean) => (
    <label className="day-replan__pin">
      <input type="checkbox" role="switch" aria-label={`${title} 시각 고정`} id={`day-replan-pin-${scheduleId}`}
        checked={replan.pinning?.scheduleId === scheduleId ? replan.pinning.timePinned : pinned}
        onChange={(event) => void replan.setPinned(scheduleId, event.target.checked)}
        disabled={inputsOff || !isToday || replan.accessDenied} />
      <span>시각 고정</span>
    </label>
  )
  const format = (instant: string) => dayjs(instant).tz(preview?.zoneId ?? zoneId).format('HH:mm')
  const range = (start: string, end: string) => `${format(start)}–${format(end)}`

  return (
    <section className="day-replan" aria-labelledby="day-replan-title" aria-busy={busy}>
      <div className="day-replan__heading">
        <div>
          <h2 id="day-replan-title">오늘 남은 일정 다시 짜기</h2>
          <p>아직 시작하지 않은 일정을 지금부터 빈 시간에 다시 배치해요.</p>
        </div>
        <span className="day-replan__date">{dayjs(`${date}T12:00`).format('M월 D일')}</span>
      </div>

      <form className="day-replan__controls" onSubmit={(event) => { event.preventDefault(); void replan.loadPreview() }}>
        <label htmlFor="day-replan-delay">시작까지 여유(분)</label>
        <div className="day-replan__delay">
          <input id="day-replan-delay" type="number" min="0" max="240" step="1" inputMode="numeric"
            value={replan.delay} onChange={(event) => replan.changeDelay(event.target.value)}
            disabled={replan.phase === 'apply' || replan.phase === 'pin' || disabled || !isToday || replan.accessDenied}
            aria-invalid={Boolean(delayError)} aria-describedby={delayError ? 'day-replan-delay-error' : undefined} />
        </div>
        <button id="day-replan-submit" className="day-replan__primary" type="submit" disabled={busy || disabled || Boolean(delayError) || !isToday || replan.accessDenied}>
          {replan.phase === 'preview' ? '다시 배치하는 중…' : '변경 미리보기'}
        </button>
        {delayError && <p id="day-replan-delay-error" className="day-replan__error">{delayError}</p>}
      </form>

      <p className="day-replan__policy">시각 고정·반복·진행 중·일시정지·완료 일정은 그대로 두고, 생활 시간과 마감·선행 작업을 지켜 배치해요. 그대로 두는 일정과도 겹치지 않게 하고, 일정 사이에는 10분을 비워요.</p>
      {!isToday && <p className="day-replan__error" role="status">날짜가 바뀌었어요. 오늘 계획을 다시 열어 주세요.</p>}
      {replan.error && <p className="day-replan__error" role="alert">{replan.error}</p>}
      {replan.accessDenied && <p className="day-replan__error" role="status">이 계획을 이용할 수 없어요. 화면을 새로고침한 뒤 다시 시도해 주세요.</p>}
      {replan.pinStatus && <p className="day-replan__success" role="status">{replan.pinStatus}</p>}
      {replan.appliedCount !== null && <p className="day-replan__success" role="status">{replan.appliedCount}개 일정의 시간을 변경했어요. 일정 목록에서 확인할 수 있어요.</p>}

      {previewPresence.mounted && preview && (
        <div className="day-replan__preview" data-state={leaving ? 'closing' : undefined}
          inert={leaving || undefined} aria-hidden={leaving || undefined}>
          <div className="day-replan__summary">
            <h3 id="day-replan-result" tabIndex={-1}>미리보기 결과</h3>
            <span>{preview.changes.length}개 이동 제안</span>
          </div>
          <p className="day-replan__hint">체크한 일정만 옮겨요. 선택하지 않은 일정은 원래 시간에 남아서 충돌하거나 선행 순서가 맞지 않으면 전체 적용이 거절될 수 있어요. 시각 고정을 바꾸면 새 미리보기를 받아요.</p>
          {preview.changes.length === 0 && <p className="day-replan__empty">지금 옮길 수 있는 일정이 없어요. 아래 유지·배치 불가 사유를 확인해 주세요.</p>}
          {rows.length > 0 && (
            <ol className="day-replan__changes" aria-label="미리보기 결과 시간표">
              {rows.map((row, index) => (
                <li key={row.item.scheduleId} className="day-replan__row" id={`day-replan-row-${row.item.scheduleId}`} tabIndex={-1} data-moved={row.moved || undefined}
                  style={{ '--replan-stagger': Math.min(index, 6) } as CSSProperties}>
                  <time className="day-replan__slot" dateTime={row.start}>{range(row.start, row.end)}</time>
                  <div className="day-replan__change-content">
                    {row.kind === 'change' ? (
                      <label className="day-replan__change">
                        <input type="checkbox" checked={shownSelectedIds.includes(row.item.scheduleId)}
                          onChange={(event) => replan.toggle(row.item.scheduleId, event.target.checked)} disabled={inputsOff} />
                        <span className="day-replan__title">{row.item.title}</span>
                        {row.moved && <span className="day-replan__badge">바뀜</span>}
                      </label>
                    ) : <span className="day-replan__title">{row.item.title}</span>}
                    <TaskLines preview={preview} item={row.item} />
                    {row.kind === 'change' ? (
                      <>
                        <div className="day-replan__times">
                          <span><small>변경 전</small><time dateTime={row.item.beforeStart}>{range(row.item.beforeStart, row.item.beforeEnd)}</time></span>
                          <span aria-hidden="true">→</span>
                          <span><small>변경 후</small><time dateTime={row.item.afterStart}>{range(row.item.afterStart, row.item.afterEnd)}</time></span>
                        </div>
                        {!row.moved && <span className="day-replan__reason">원래 시각에 남아요</span>}
                        {row.item.calibrationApplied && <small className="day-replan__hint">시간 보정 설정 반영</small>}
                      </>
                    ) : <span className="day-replan__reason">{replanReasonLabel(row.item.reason)}</span>}
                    {row.kind === 'change'
                      ? pinToggle(row.item.scheduleId, row.item.title, false)
                      : row.item.reason === 'TIME_PINNED' && pinToggle(row.item.scheduleId, row.item.title, true)}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {preview.unplaced.length > 0 && (
            <div className="day-replan__reasons">
              <h3>배치하지 못한 일정 · {preview.unplaced.length}개</h3>
              <p className="day-replan__hint">적용해도 이 일정은 원래 시간에 남아요.</p>
              <ul>{preview.unplaced.map((item) => <li key={item.scheduleId}><strong>{item.title}</strong><TaskLines preview={preview} item={item} /><span>{replanReasonLabel(item.reason)}</span>{pinToggle(item.scheduleId, item.title, false)}</li>)}</ul>
            </div>
          )}
          {expired && !leaving && <p className="day-replan__error" role="status">미리보기가 15분 지나 만료됐어요. 새 미리보기를 받아 주세요.</p>}
          {preview.changes.length > 0 && (
            <div className="day-replan__apply">
              <span aria-live="polite">{selectedCount}개 선택</span>
              <button type="button" className="day-replan__primary"
                disabled={selectedCount === 0 || busy || disabled || expired || !isToday || replan.requiresPreview || replan.accessDenied}
                onClick={() => void replan.applySelection()}>{replan.phase === 'apply' ? '변경 적용 중…' : replan.phase === 'pin' ? '시각 고정 저장 중…' : '선택한 변경 적용'}</button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export default DayReplanningPanel
