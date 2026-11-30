import { useRef, useState } from 'react'
import type { CSSProperties } from 'react'
import type { Task } from '../types/task'
import { completeTask, reopenTask, fetchTaskDetail } from '../api/tasks'
import { useTaskCache } from '@contexts/TaskCacheContext'
import {
  dispatchTaskChanged,
  dispatchScheduleChanged,
} from '@shared/utils/events'
import { formatDateWithOffset } from '@shared/utils/datetime'
import { formatIsoDurationLabel } from '@shared/utils/isoDuration'
import { cardPath } from '@features/spaces/cardPath'
import {
  conflictMessage,
  conflictReloadedMessage,
  isEditConflict,
} from '@features/spaces/conflicts'
import SpacePath from '@features/spaces/SpacePath'
import { routeScope } from '@features/spaces/scope'
import { useSpaces } from '@features/spaces/store'
import { useLocation } from 'react-router-dom'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import CompletionCheck from '@shared/components/motion/CompletionCheck'
import './WorkspaceTaskCard.css'
import { saveTaskCompletion } from '../utils/taskCompletion'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { isLockedBySplit } from '@features/task-split/api/splitErrors'
import SplitChip from '@features/task-split/components/SplitChip'
import { useSplitSummary } from '@features/task-split/hooks/useSplitSummary'
import { requestSplitStart } from '@features/task-split/splitStartStore'
import { cardRetryOf, splitEntryOf } from '@features/task-split/utils/splitEntry'
import { requestCompletionCheck } from '@features/day-opening/completionCheckStore'
export default function WorkspaceTaskCard({
  task,
  onOpen,
  onAssign,
}: {
  task: Task
  onOpen: () => void
  onAssign?: () => void
}) {
  const { tasksById, setTask } = useTaskCache()
  const { pathname } = useLocation()
  const { selectedSpaceId, selectedProjectId, spaces, projects } = useSpaces()
  const item = tasksById[task.id] ?? task
  const done = item.completed ?? item.isCompleted ?? false
  const [pending, setPending] = useState(false),
    [error, setError] = useState<string | null>(null)
  const [refreshOnly, setRefreshOnly] = useState(false)
  // The state the person asked for, shown at once while the save runs. Cleared when the save
  // settles: on success the cache holds the same value, on failure the check rolls back.
  const [optimisticDone, setOptimisticDone] = useState<boolean | null>(null)
  const shownDone = optimisticDone ?? done
  const lock = useRef(false)
  const { summary } = useSplitSummary()
  const entry = splitEntryOf(item.split, summary?.available ?? false)
  const retry = cardRetryOf(entry, refreshOnly)
  const toggle = async () => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    setOptimisticDone(!done)
    setError(null)
    setRefreshOnly(false)
    try {
      const result = await saveTaskCompletion(item, {
        mutate: done ? reopenTask : completeTask,
        refresh: fetchTaskDetail,
        onSaved: (saved) => {
          setTask(saved)
          dispatchTaskChanged({ taskId: item.id, reason: 'state-mutated' })
          dispatchScheduleChanged({ reason: 'task-state-mutated' })
        },
      })
      // 오늘 하루 열기에 고른 일이면 다짐을 확인한다(ADR-0038 §6). 다시 미완료로 돌린 것은 묻지 않는다.
      if (!done) requestCompletionCheck({ taskId: item.id, scheduleId: null, via: 'COMPLETION' })
      setTask(result.task)
      setError(result.refreshError)
      setRefreshOnly(result.refreshError !== null)
    } catch (e) {
      if (isEditConflict(e)) {
        // 다른 참여자가 먼저 바꿨다. 최신 작업을 캐시에 넣어 카드와 다음 시도가 새 버전을 쓰게 한다.
        // 목록 전체를 다시 받으면 카드가 다시 그려져 안내가 사라지므로 이벤트는 보내지 않는다. 자동으로 다시 보내지 않는다.
        setError(conflictReloadedMessage(e))
        try {
          setTask(await fetchTaskDetail(item.id))
        } catch {
          setError(`${conflictMessage(e)} 최신 내용을 불러오지 못했어요.`)
          setRefreshOnly(true)
        }
      } else {
        setError(
          getRequestFailureMessage(
            e,
            '작업 상태를 바꾸지 못했어요.',
          ),
        )
        // 화면이 낡아 잠긴 원본에 보냈다. 다시 읽어 잠금 표시가 뜨게 한다(ADR-0035 §9).
        if (isLockedBySplit(e))
          try {
            setTask(await fetchTaskDetail(item.id))
          } catch {
            // 잠금 표시를 아직 못 받았다. 같은 요청을 다시 보내지 않고 작업만 다시 읽게 한다.
            setRefreshOnly(true)
          }
      }
    } finally {
      lock.current = false
      setPending(false)
      setOptimisticDone(null)
    }
  }
  const refreshDetail = async () => {
    if (lock.current) return
    lock.current = true
    setPending(true)
    try {
      setTask(await fetchTaskDetail(item.id))
      setError(null)
      setRefreshOnly(false)
    } catch {
      setError('상태는 저장되었지만 최신 정보를 불러오지 못했어요.')
    } finally {
      lock.current = false
      setPending(false)
    }
  }
  return (
    <article
      className={'workspace-task' + (shownDone ? ' is-completed' : '')}
      aria-busy={pending || undefined}
    >
      {/* Permission decides disabled; a pending save does not, so the check never dims mid-stroke. */}
      <CompletionCheck
        className="workspace-task__check"
        checked={shownDone}
        disabled={
          !(done ? item.allowedActions?.reopen : item.allowedActions?.complete)
        }
        onChange={() => void toggle()}
        label={item.title + (shownDone ? ' 완료 취소' : ' 완료')}
      />
      <div className="workspace-task__copy">
        <button className="workspace-task__title" onClick={onOpen}>
          <span className="motion-strike" data-done={shownDone || undefined}>
            {item.title}
          </span>
        </button>
        <div className="workspace-task__meta">
          <SpacePath
            path={cardPath(
              routeScope(pathname),
              { spaceId: selectedSpaceId, projectId: selectedProjectId },
              item,
              spaces,
              projects,
            )}
          />
          <span>{item.assigneeNickname ?? '담당자 미정'}</span>
          {item.recurrence && <span>반복</span>}
          <SplitChip entry={entry} onPress={() => requestSplitStart(item)} />
          {!shownDone && (item.inboundDependencyCount ?? 0) > 0 && (
            <span>이전 작업 {item.inboundDependencyCount}개 남음</span>
          )}
        </div>
        {(item.previousTaskIds?.length ?? 0) + (item.nextTaskIds?.length ?? 0) >
          0 && (
          <button className="workspace-task__connection" onClick={onOpen}>
            <WorkspaceIcon name="map" />
            이전 {item.previousTaskIds?.length ?? 0} · 다음{' '}
            {item.nextTaskIds?.length ?? 0}
          </button>
        )}
        <details className="workspace-task__description">
          <summary>
            설명 · 예상{' '}
            {formatIsoDurationLabel(item.effectiveExpectedDuration) ??
              '시간 미입력'}
          </summary>
          <p>{item.description || '등록된 설명이 없어요.'}</p>
          {onAssign && !shownDone && item.allowedActions?.schedule && (
            <button className="workspace-button" onClick={onAssign}>
              일정 배정
            </button>
          )}
        </details>
      </div>
      <div className="workspace-task__side">
        <span>
          {shownDone ? '완료' : formatDateWithOffset(item.dueDate, 'M/D') + ' 마감'}
        </span>
        <div className="workspace-task__meters">
          {[
            [item.importance, 9, '중요도'],
            [item.difficulty, 21, '난이도'],
          ].map(([value, max, label], i) => (
            <span
              key={label}
              className={'workspace-meter workspace-meter--' + i}
              style={
                {
                  '--fill':
                    Math.min(100, (Number(value) / Number(max)) * 100) + '%',
                } as CSSProperties
              }
              aria-label={label + ' ' + value + ' / ' + max}
            >
              {value}
            </span>
          ))}
        </div>
      </div>
      {error && (
        <div
          className="workspace-inline-error workspace-task__error"
          role="alert"
        >
          <span>{error}</span>
          {retry && (
            <button
              disabled={pending}
              onClick={() =>
                void (retry === 'refresh' ? refreshDetail() : toggle())
              }
            >
              {retry === 'refresh' ? '정보 다시 불러오기' : '다시 시도'}
            </button>
          )}
        </div>
      )}
    </article>
  )
}
