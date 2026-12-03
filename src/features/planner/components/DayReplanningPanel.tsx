import { useEffect, useMemo, useState, type CSSProperties } from 'react'
import dayjs from 'dayjs'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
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
  const replan = useDayReplan(date, zoneId, onApplied, { initialDelay, onDelayChange, onBusyChange, autoPreview: true })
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
  const pinToggle = (scheduleId: number, title: string, pinned: boolean) => {
    const on = replan.pinning?.scheduleId === scheduleId ? replan.pinning.timePinned : pinned
    return (
      // 툴팁은 CSS(data-tip)로 그린다. title은 이름 뒤에 설명으로 한 번 더 읽혀 쓰지 않는다.
      <button type="button" role="switch" aria-checked={on} aria-label={`시각 고정: ${title}`} data-tip="시각 고정"
        id={`day-replan-pin-${scheduleId}`} className="day-replan__pin"
        onClick={() => void replan.setPinned(scheduleId, !on)}
        disabled={inputsOff || !isToday || replan.accessDenied}>
        <WorkspaceIcon name="pin" />
      </button>
    )
  }
  const format = (instant: string) => dayjs(instant).tz(preview?.zoneId ?? zoneId).format('HH:mm')
  const range = (start: string, end: string) => `${format(start)}–${format(end)}`
  const delayDescribedBy = ['day-replan-delay-unit', delayError ? 'day-replan-delay-error' : null].filter(Boolean).join(' ')

  return (
    <section className="day-replan" aria-labelledby={previewPresence.mounted && preview ? 'day-replan-result' : undefined} aria-busy={busy}>
      <form className="day-replan__controls" onSubmit={(event) => { event.preventDefault(); void replan.loadPreview() }}>
        <label htmlFor="day-replan-delay">시작까지 여유</label>
        <div className="day-replan__delay">
          <input id="day-replan-delay" type="number" min="0" max="240" step="1" inputMode="numeric"
            value={replan.delay} onChange={(event) => replan.changeDelay(event.target.value)}
            disabled={replan.phase === 'apply' || replan.phase === 'pin' || disabled || !isToday || replan.accessDenied}
            aria-invalid={Boolean(delayError)} aria-describedby={delayDescribedBy} />
          <span id="day-replan-delay-unit">분</span>
        </div>
        <button id="day-replan-submit" className="day-replan__primary" type="submit" disabled={busy || disabled || Boolean(delayError) || !isToday || replan.accessDenied}>
          {replan.phase === 'preview' ? '불러오는 중…' : '미리보기'}
        </button>
        <span className="day-replan__date">{dayjs(`${date}T12:00`).format('M월 D일')}</span>
        {delayError && <p id="day-replan-delay-error" className="day-replan__error">{delayError}</p>}
      </form>

      {!isToday && <p className="day-replan__error" role="status">날짜가 바뀌었어요. 화면을 다시 열어 주세요</p>}
      {replan.error && <p className="day-replan__error" role="alert">{replan.error}</p>}
      {replan.accessDenied && <p className="day-replan__error" role="status">이 화면을 쓸 수 없어요. 새로고침해 주세요</p>}
      {replan.pinStatus && <p className="day-replan__success" role="status">{replan.pinStatus}</p>}
      {replan.appliedCount !== null && <p className="day-replan__success" role="status">{replan.appliedCount}개 일정을 옮겼어요</p>}

      {previewPresence.mounted && preview && (
        <div className="day-replan__preview" data-state={leaving ? 'closing' : undefined}
          inert={leaving || undefined} aria-hidden={leaving || undefined}>
          <div className="day-replan__summary">
            <h2 id="day-replan-result" tabIndex={-1}>미리보기</h2>
            <span>옮길 일정 {preview.changes.length}개</span>
          </div>
          {preview.changes.length > 0
            ? <p className="day-replan__hint">체크한 일정만 옮겨요</p>
            : <p className="day-replan__empty">옮길 일정이 없어요</p>}
          {rows.length > 0 && (
            <ol className="day-replan__changes" aria-label="미리보기 시간표">
              {rows.map((row, index) => (
                <li key={row.item.scheduleId} className="day-replan__row" id={`day-replan-row-${row.item.scheduleId}`} tabIndex={-1} data-moved={row.moved || undefined}
                  style={{ '--replan-stagger': Math.min(index, 6) } as CSSProperties}>
                  <time className="day-replan__slot" dateTime={row.start}>{range(row.start, row.end)}</time>
                  <div className="day-replan__change-content">
                    <div className="day-replan__head">
                      {row.kind === 'change' ? (
                        <label className="day-replan__change">
                          <input type="checkbox" checked={shownSelectedIds.includes(row.item.scheduleId)}
                            onChange={(event) => replan.toggle(row.item.scheduleId, event.target.checked)} disabled={inputsOff} />
                          <span className="day-replan__title">{row.item.title}</span>
                        </label>
                      ) : <span className="day-replan__title">{row.item.title}</span>}
                      {row.kind === 'change'
                        ? pinToggle(row.item.scheduleId, row.item.title, false)
                        : row.item.reason === 'TIME_PINNED' && pinToggle(row.item.scheduleId, row.item.title, true)}
                    </div>
                    <TaskLines preview={preview} item={row.item} />
                    {row.kind === 'change' ? (
                      <p className="day-replan__meta">
                        {row.moved
                          ? <span>원래 <time dateTime={row.item.beforeStart}>{range(row.item.beforeStart, row.item.beforeEnd)}</time></span>
                          : <span>원래 시각에 남아요</span>}
                        {row.moved && row.item.calibrationApplied && <span>기록 기반 길이</span>}
                      </p>
                    ) : row.item.reason === 'TIME_PINNED' ? (
                      <p className="day-replan__meta"><span className="day-replan__tag"><WorkspaceIcon name="pin" />{replanReasonLabel(row.item.reason)}</span></p>
                    ) : <p className="day-replan__meta"><span>{replanReasonLabel(row.item.reason)}</span></p>}
                  </div>
                </li>
              ))}
            </ol>
          )}
          {preview.unplaced.length > 0 && (
            <div className="day-replan__reasons">
              <div className="day-replan__summary">
                <h2>못 옮기는 일정 {preview.unplaced.length}</h2>
                <span>원래 시각에 남아요</span>
              </div>
              <ul>{preview.unplaced.map((item) => (
                <li key={item.scheduleId}>
                  <div className="day-replan__head">
                    <span className="day-replan__title">{item.title}</span>
                    {pinToggle(item.scheduleId, item.title, false)}
                  </div>
                  <TaskLines preview={preview} item={item} />
                  <p className="day-replan__meta"><span>{replanReasonLabel(item.reason)}</span></p>
                </li>
              ))}</ul>
            </div>
          )}
          {expired && !leaving && <p className="day-replan__error" role="status">미리보기가 만료됐어요. 다시 받아 주세요</p>}
          {preview.changes.length > 0 && (
            <div className="day-replan__apply">
              <span className="sr-only" aria-live="polite">{selectedCount}개 선택</span>
              <button type="button" className="day-replan__primary"
                disabled={selectedCount === 0 || busy || disabled || expired || !isToday || replan.requiresPreview || replan.accessDenied}
                onClick={() => void replan.applySelection()}>
                {replan.phase === 'apply' ? '적용 중…' : replan.phase === 'pin' ? '고정 저장 중…' : selectedCount > 0 ? `${selectedCount}개 적용` : '적용'}
              </button>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export default DayReplanningPanel
