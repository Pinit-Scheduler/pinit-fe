import { useEffect, useId, useState, useSyncExternalStore } from 'react'
import { createPortal } from 'react-dom'
import { useToast } from '@contexts/ToastContext'
import { readFailureMessage } from '@shared/api/errorMessage'
import Modal from '@shared/components/common/Modal'
import { usePresence } from '@shared/motion/usePresence'
import { saveOutcome, type Outcome } from '../api/dayOpeningApi'
import { refreshToday, rememberToday } from '../api/dayOpeningQuery'
import {
  clearCompletionCheck,
  currentCompletionCheck,
  subscribeCompletionCheck,
  type CompletionCheckRequest,
} from '../completionCheckStore'
import { useDayKey } from '../hooks/useDayOpeningToday'
import { LABELS } from '../model/labels'
import { completionTarget } from '../model/today'
import './day-opening-card.css'

type Target = { itemId: number; title: string; doneCondition: string | null; via: CompletionCheckRequest['via'] }
type Choice = Exclude<Outcome, 'NONE'>

const CHOICES: [Choice, string][] = [
  ['MET', LABELS.completionSheet.met],
  ['PARTLY', LABELS.completionSheet.partly],
  ['NOT_MET', LABELS.completionSheet.notMet],
]

/**
 * 완료 확인 시트(ADR-0038 §6). 앱 셸에 한 번만 둔다. 요청을 받으면 R1을 새로 읽어, 그 할 일이 오늘 기록에 있고
 * 결과가 없고 미루지 않았을 때만 띄운다. `나중에`·닫기는 아무것도 보내지 않는다.
 */
const CompletionCheckHost = () => {
  const request = useSyncExternalStore(subscribeCompletionCheck, currentCompletionCheck)
  const dayKey = useDayKey()
  const { addToast } = useToast()
  const [target, setTarget] = useState<Target | null>(null)
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const presence = usePresence(target)
  const titleId = useId()

  // 앱 셸이 사라지면(로그아웃, 계정 전환) 남은 요청을 비운다. 다음 계정에서 지난 요청의 시트가 뜨지 않게.
  useEffect(() => () => clearCompletionCheck(), [])

  useEffect(() => {
    if (!request) return
    let live = true
    refreshToday(dayKey).then(
      (today) => {
        if (!live) return
        const found = completionTarget(today, request.taskId)
        if (found) {
          setError(null)
          setTarget({ ...found, via: request.via })
        }
        clearCompletionCheck()
      },
      () => {
        if (live) clearCompletionCheck()
      },
    )
    return () => {
      live = false
    }
  }, [request, dayKey])

  const close = () => {
    if (!saving) setTarget(null)
  }

  const answer = async (outcome: Choice) => {
    if (!target || saving) return
    setSaving(true)
    setError(null)
    try {
      await saveOutcome(target.itemId, { outcome, via: target.via })
      rememberToday(dayKey, (previous) =>
        previous?.opening
          ? {
              ...previous,
              opening: {
                ...previous.opening,
                items: previous.opening.items.map((item) =>
                  item.id === target.itemId ? { ...item, outcome, outcomeVia: target.via } : item,
                ),
              },
            }
          : undefined,
      )
      addToast(LABELS.completionSheet.saved, 'success')
      setTarget(null)
    } catch (failure) {
      setError(readFailureMessage(failure) ?? LABELS.completionSheet.failed)
    } finally {
      setSaving(false)
    }
  }

  const shown = presence.value
  if (!presence.mounted || !shown) return null
  return createPortal(
    <Modal
      sheet
      closing={presence.closing}
      backdropClassName="confirm-dialog__backdrop day-opening-sheet__backdrop"
      className="confirm-dialog day-opening-sheet"
      labelledBy={titleId}
      onClose={close}
    >
      <h2 id={titleId}>{LABELS.completionSheet.title}</h2>
      <div className="day-opening-sheet__task">
        <b>{shown.title}</b>
        {shown.doneCondition ? (
          <>
            <p>{LABELS.completionSheet.conditionPrefix + shown.doneCondition}</p>
            <p>{LABELS.completionSheet.question}</p>
          </>
        ) : (
          <p>{LABELS.completionSheet.noCondition}</p>
        )}
      </div>
      {error && (
        <p className="day-opening-sheet__error" role="alert">
          {error}
        </p>
      )}
      <div className="day-opening-sheet__choices">
        {CHOICES.map(([outcome, label]) => (
          <button
            key={outcome}
            type="button"
            className={`workspace-button${outcome === 'MET' ? ' workspace-button--primary' : ''}`}
            disabled={saving}
            onClick={() => void answer(outcome)}
          >
            {label}
          </button>
        ))}
      </div>
      <button type="button" className="day-opening-sheet__later" disabled={saving} onClick={close}>
        {LABELS.completionSheet.later}
      </button>
    </Modal>,
    document.querySelector('.workspace-theme') ?? document.body,
  )
}

export default CompletionCheckHost
