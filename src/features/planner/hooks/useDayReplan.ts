import { useEffect, useRef, useState } from 'react'
import { ApiError } from '@shared/api/httpClient'
import { getRequestFailureMessage, readFailureMessage } from '@shared/api/errorMessage'
import { getAccessToken, getTokenSubject } from '@shared/api/authTokens'
import { evictWorkspaceResource, getResourceRevision } from '@features/spaces/metadata'
import { applyDayReplan, previewDayReplan, setScheduleTimePinned } from '../api/replanning'
import { buildReplanApplyRequest, companionsFor, REPLAN_OVERLAP_MESSAGE, validateReplanDelay } from '../utils/replanning'
import type { DayReplanPreview } from '../types/replan'

const actor = () => {
  const token = getAccessToken()
  return token ? getTokenSubject(token) : null
}
/** 409는 서버 문구를 보인다. 겹침 거절(`REPLAN_OVERLAP`)일 때만 함께 골라야 하는 일정의 제목을 덧붙인다. */
const conflictMessage = (serverMessage: string | null | undefined, preview: DayReplanPreview, selectedIds: number[]) => {
  const base = serverMessage ?? '현재 상태에서는 이 동작을 할 수 없어요. 선택하지 않은 일정과 선행 작업을 확인하거나 새 미리보기를 받아 주세요.'
  if (serverMessage !== REPLAN_OVERLAP_MESSAGE) return base
  const titles = companionsFor(preview, selectedIds).flatMap((id) => {
    const change = preview.changes.find((item) => item.scheduleId === id)
    return change ? [change.title] : []
  })
  return titles.length ? `${base} 함께 골라야 하는 일정: ${titles.join(', ')}` : base
}
const denied = (error: unknown) => error instanceof ApiError && [401, 403, 404, 410].includes(error.status)

type Phase = 'idle' | 'preview' | 'apply' | 'pin'
/** 서버에 저장하는 중인 단계. 이때는 페이지의 보정 설정과 "시작까지 여유"를 막는다. */
const saving = (phase: Phase) => phase === 'apply' || phase === 'pin'

/** 서버에서 바뀐 일정과 그 이유. 적용은 `day-replanned`, 시각 고정은 `time-pinned`다. */
export type ReplanChangeReason = 'day-replanned' | 'time-pinned'

type Options = {
  /** 패널을 다시 마운트해도(보정 설정 변경) 회원이 넣은 "시작까지 여유"를 이어 간다. 없으면 `'0'`. */
  initialDelay?: string
  onDelayChange?: (value: string) => void
  /** 적용·시각 고정을 저장하는 동안 true. 끝나거나 화면이 지워지면 false. 패널이 살아 있는 동안 같은 함수여야 한다. */
  onBusyChange?: (busy: boolean) => void
  /** 켜면 패널이 열릴 때 미리보기를 한 번 받는다. 빈 화면 대신 오늘 배치를 바로 보인다. */
  autoPreview?: boolean
}

/**
 * 오늘 일정 자동 배치는 내 하루 전체라서 스페이스·프로젝트를 보내지 않고, 스페이스 선택이 바뀌어도 미리보기를 지우지 않는다.
 * 각 훅은 한 회원에 속한다. `onApplied`는 서버에서 바뀐 일정 id와 이유를 받는다(적용한 일정은 `day-replanned`,
 * 시각 고정을 바꾼 일정은 `time-pinned`, 저장 한 번에 한 번).
 */
const useDayReplan = (
  date: string, zoneId: string, onApplied: (ids: number[], reason: ReplanChangeReason) => void | Promise<void>, options: Options = {},
) => {
  const [delay, setDelay] = useState(options.initialDelay ?? '0')
  const [preview, setPreview] = useState<DayReplanPreview | null>(null)
  const [selectedIds, setSelectedIds] = useState<number[]>([])
  const [phase, setPhase] = useState<Phase>('idle')
  /** 저장 중인 시각 고정. 새 미리보기가 올 때까지 그 행의 토글은 누른 값으로 보인다. */
  const [pinning, setPinning] = useState<{ scheduleId: number; timePinned: boolean } | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [requiresPreview, setRequiresPreview] = useState(false)
  const [accessDenied, setAccessDenied] = useState(false)
  const [appliedCount, setAppliedCount] = useState<number | null>(null)
  /** 시각 고정 저장 결과 알림. 사용자가 다른 일을 하면 지운다. */
  const [pinStatus, setPinStatus] = useState<string | null>(null)
  /** 시각 고정을 끝까지 마친 일정(새 미리보기까지). 패널이 이 일정의 토글로 포커스를 돌려준 뒤 `focusRestored`로 지운다. */
  const [restoreFocus, setRestoreFocus] = useState<number | null>(null)
  const request = useRef(0)
  const busy = useRef(false)
  const work = useRef<Phase>('idle')
  const alive = useRef(true)
  const controller = useRef<AbortController | null>(null)
  const previewRef = useRef<DayReplanPreview | null>(null)
  const previewRevision = useRef(0)
  /**
   * 이번 미리보기에서 회원이 체크를 푼 바뀜. 시각 고정 뒤 저절로 받는 새 미리보기에 다시 나와도 풀린 채로 둔다
   * (고르지 않은 일정이 옮겨지지 않게). 회원이 새 미리보기를 직접 받으면 처음처럼 모두 고른다.
   */
  const deselected = useRef(new Set<number>())
  const reportBusy = useRef(options.onBusyChange)
  const autoPreview = useRef(options.autoPreview)
  /** 화면의 단계를 바꾸고, 저장 중인지 페이지에 알린다. */
  const showPhase = (next: Phase) => {
    setPhase(next)
    reportBusy.current?.(saving(next))
  }

  useEffect(() => {
    alive.current = true
    // 패널이 살아 있는 동안 같은 함수다(Options 참고). 지워질 때 저장 중 표시를 풀어 페이지가 잠긴 채 남지 않게 한다.
    const releaseBusy = reportBusy.current
    const cancelRequest = () => {
      ++request.current
      controller.current?.abort()
    }
    const invalidate = () => {
      cancelRequest()
      busy.current = false
      work.current = 'idle'
      previewRef.current = null
      setPhase('idle')
      reportBusy.current?.(false)
      setPreview(null)
      setSelectedIds([])
      setPinning(null)
      setError(null)
      setAppliedCount(null)
      setPinStatus(null)
      setRestoreFocus(null)
      setRequiresPreview(true)
    }
    let subject = actor()
    const authChanged = () => {
      const next = actor()
      if (next === subject) return
      subject = next
      invalidate()
    }
    const changedResources = (event: Event) => {
      const detail = (event as CustomEvent<{ scheduleIds?: number[]; taskIds?: number[] }>).detail
      const current = previewRef.current
      const affected = current && (
        [...current.changes, ...current.protectedSchedules, ...current.unplaced].some((item) => detail?.scheduleIds?.includes(item.scheduleId)) ||
        [...current.changes, ...current.protectedSchedules, ...current.unplaced]
          .some((item) => item.taskId !== null && detail?.taskIds?.includes(item.taskId))
      )
      // A pending response also carries the resource revision from request start.
      if (affected || work.current !== 'idle') invalidate()
    }
    window.addEventListener('auth:changed', authChanged)
    window.addEventListener('workspace:resources-evicted', changedResources)
    // 렌더가 끝난 뒤에 받는다. StrictMode의 두 번째 마운트가 끝난 뒤라 요청은 한 번만 나간다.
    if (autoPreview.current) queueMicrotask(() => { if (alive.current) void fetchPreview(false) })
    return () => {
      alive.current = false
      cancelRequest()
      // StrictMode는 같은 상태로 다시 마운트한다. 끊긴 요청이 잠금을 쥔 채 남지 않게 푼다.
      busy.current = false
      work.current = 'idle'
      releaseBusy?.(false)
      window.removeEventListener('auth:changed', authChanged)
      window.removeEventListener('workspace:resources-evicted', changedResources)
    }
    // 마운트 때 한 번만 돈다. 첫 미리보기는 마운트 때의 여유로 받는다.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  const currentRequest = (sequence: number, subject: string | null, revision: number) =>
    alive.current && sequence === request.current && subject === actor() &&
    revision === getResourceRevision()

  const clearPreview = () => {
    previewRef.current = null
    setPreview(null)
    setSelectedIds([])
    setPinning(null)
    setRequiresPreview(true)
  }
  const changeDelay = (value: string) => {
    if (busy.current && saving(work.current)) return
    ++request.current
    controller.current?.abort()
    busy.current = false
    work.current = 'idle'
    setDelay(value)
    options.onDelayChange?.(value)
    clearPreview()
    setError(null)
    setAppliedCount(null)
    setPinStatus(null)
    setRestoreFocus(null)
    showPhase('idle')
  }

  /**
   * 새 미리보기를 받는다. `afterPin`이면 시각 고정이 부른 것이라 회원이 푼 체크를 지키고 고정 알림을 남긴다.
   * 끝날 때 이 요청이 아직 최신이었는지 돌려준다(그 사이 여유를 바꾸는 등 다른 요청이 앞섰으면 false).
   */
  const fetchPreview = async (afterPin: boolean): Promise<boolean> => {
    if (busy.current || accessDenied) return false
    const validation = validateReplanDelay(delay)
    if (validation) { setError(validation); return false }
    if (!afterPin) {
      deselected.current = new Set()
      setPinStatus(null)
      setRestoreFocus(null)
    }
    busy.current = true
    work.current = 'preview'
    const sequence = ++request.current
    const subject = actor()
    const revision = getResourceRevision()
    controller.current?.abort()
    controller.current = new AbortController()
    showPhase('preview')
    setError(null)
    setAppliedCount(null)
    clearPreview()
    try {
      const next = await previewDayReplan({ date, zoneId, delayMinutes: Number(delay) }, controller.current.signal)
      if (!currentRequest(sequence, subject, revision)) return false
      previewRef.current = next
      previewRevision.current = revision
      setPreview(next)
      setSelectedIds(next.changes.map((change) => change.scheduleId).filter((id) => !deselected.current.has(id)))
      setRequiresPreview(false)
    } catch (err) {
      if (!currentRequest(sequence, subject, revision)) return false
      if (denied(err)) { clearPreview(); setAccessDenied(true) }
      setError(getRequestFailureMessage(err, '미리보기를 불러오지 못했어요'))
    } finally {
      if (alive.current && sequence === request.current) {
        busy.current = false
        work.current = 'idle'
        showPhase('idle')
      }
    }
    return alive.current && sequence === request.current
  }
  const loadPreview = async () => { await fetchPreview(false) }

  const toggle = (id: number, selected: boolean) => {
    if (busy.current || accessDenied) return
    if (selected) deselected.current.delete(id)
    else deselected.current.add(id)
    setSelectedIds((previous) => selected ? [...new Set([...previous, id])] : previous.filter((value) => value !== id))
    setError(null)
    setPinStatus(null)
  }
  const focusRestored = () => setRestoreFocus(null)

  const applySelection = async () => {
    if (busy.current || !preview || requiresPreview || accessDenied) return
    if (previewRevision.current !== getResourceRevision()) { clearPreview(); return }
    const payload = buildReplanApplyRequest(preview, selectedIds)
    if (payload.selectedScheduleIds.length === 0) return
    busy.current = true
    work.current = 'apply'
    const sequence = ++request.current
    const subject = actor()
    const revision = getResourceRevision()
    showPhase('apply')
    setError(null)
    setPinStatus(null)
    let applied: number[] | null = null
    try {
      const response = await applyDayReplan(payload)
      const current = currentRequest(sequence, subject, revision)
      if (subject !== actor()) return
      if (current) {
        applied = response.appliedScheduleIds
        setAppliedCount(applied.length)
        clearPreview()
        work.current = 'idle'
      }
      // Evict committed IDs after a view switch too; never upsert old-scope data.
      response.appliedScheduleIds.forEach((id) => evictWorkspaceResource('schedule', id, true))
      if (!current) return
    } catch (err) {
      if (!currentRequest(sequence, subject, revision)) return
      const uncertain = !(err instanceof ApiError) || err.status === 0 || err.status >= 500
      if (denied(err)) { clearPreview(); setAccessDenied(true) }
      else setRequiresPreview(uncertain)
      const serverMessage = readFailureMessage(err)
      setError(uncertain
        ? ['적용 결과를 확인하지 못했어요. 일정을 확인하고 새 미리보기를 받아 주세요.', serverMessage].filter(Boolean).join(' ')
        : err instanceof ApiError && err.status === 409
          ? conflictMessage(serverMessage, preview, selectedIds)
          : getRequestFailureMessage(err, '적용하지 못했어요'))
    } finally {
      if (alive.current && sequence === request.current) {
        busy.current = false
        work.current = 'idle'
        showPhase('idle')
      }
    }
    if (applied && alive.current && sequence === request.current) {
      try { await onApplied(applied, 'day-replanned') } catch {
        if (alive.current && sequence === request.current && subject === actor())
          setError('일정 변경은 저장됐어요. 화면을 갱신하지 못했으니 일정 목록을 다시 열어 주세요.')
      }
    }
  }

  /**
   * 미리보기의 한 일정의 시각 고정을 바꾼다. 누른 때부터 옛 미리보기는 적용할 수 없고, 저장되면 곧바로 새 미리보기를 받는다.
   * 저장하지 못했으면(결과를 모르는 경우 포함) 새 미리보기를 받아야 적용할 수 있다.
   * 결과는 `pinStatus`로 알리고, 끝나면(새 미리보기까지) `restoreFocus`로 그 일정의 토글에 포커스를 돌려달라고 한다.
   */
  const setPinned = async (scheduleId: number, timePinned: boolean) => {
    if (busy.current || accessDenied || !previewRef.current) return
    busy.current = true
    work.current = 'pin'
    const sequence = ++request.current
    const subject = actor()
    controller.current?.abort()
    showPhase('pin')
    setPinning({ scheduleId, timePinned })
    setRequiresPreview(true)
    setError(null)
    setAppliedCount(null)
    setPinStatus(null)
    setRestoreFocus(null)
    try {
      await setScheduleTimePinned(scheduleId, timePinned)
    } catch (err) {
      if (alive.current && sequence === request.current) {
        busy.current = false
        work.current = 'idle'
        showPhase('idle')
        setPinning(null)
        if (subject === actor()) {
          setError(getRequestFailureMessage(err, '시각 고정을 바꾸지 못했어요. 새 미리보기를 받아 주세요.'))
          setPinStatus('시각 고정을 바꾸지 못했어요')
          setRestoreFocus(scheduleId)
        }
      }
      return
    }
    if (subject !== actor()) return
    const current = alive.current && sequence === request.current
    // The pin is saved: drop the schedule's old version as apply does. That also drops this preview.
    evictWorkspaceResource('schedule', scheduleId, true)
    if (!alive.current) return
    try { void Promise.resolve(onApplied([scheduleId], 'time-pinned')).catch(() => {}) } catch { /* only a cache refresh */ }
    if (!current) return
    busy.current = false
    work.current = 'idle'
    showPhase('idle')
    // The eviction above cleared the screen state; announce after it.
    setPinStatus(timePinned ? '시각 고정을 켰어요' : '시각 고정을 껐어요')
    if (await fetchPreview(true)) setRestoreFocus(scheduleId)
  }

  return {
    delay, changeDelay, preview, selectedIds, toggle, loadPreview, applySelection, setPinned, pinning, phase, error,
    requiresPreview, accessDenied, appliedCount, pinStatus, restoreFocus, focusRestored,
  }
}

export default useDayReplan
