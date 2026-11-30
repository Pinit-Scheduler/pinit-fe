import { useEffect, useRef, useState } from 'react'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { searchTasks } from '@features/tasks/api/tasks'
import type { PickCatalogEntry } from '../../model/flow'
import { searchedDefaultMinutes, searchView } from '../../model/answers'
import { clockOf, deadlineLabel, formatMinutes } from '../../model/format'
import { expectedLabel, LABELS, pickLead } from '../../model/labels'
import StepHeading from './StepHeading'

type PickStepProps = {
  entries: PickCatalogEntry[]
  /** 고른 항목의 키. */
  picked: readonly string[]
  today: string
  /** 회원 시간대. 일정의 시작 시각을 그 시간대로 보인다. */
  zone: string
  preselectedCount: number
  /** 8개(`MAX_ITEMS`)를 골라 더 고를 수 없다. 고르지 않은 카드와 찾은 할 일을 막고 짧게 알린다. */
  full: boolean
  onToggle: (key: string) => void
  /** 검색으로 찾은 할 일을 목록에 더하고 고른다(새로 일정을 만들 할 일 `NEW`). */
  onAdd: (entry: PickCatalogEntry) => void
}

const SEARCH_DELAY_MS = 300

type CardProps = { entry: PickCatalogEntry; pressed: boolean; disabled: boolean; today: string; zone: string; onClick: () => void }

/** 고르기 카드. 일정은 시작 시각을 제목 앞에 보이고, 할 일은 마감과 예상 시간을 보인다. */
const PickCard = ({ entry, pressed, disabled, today, zone, onClick }: CardProps) => {
  const schedule = entry.kind === 'SCHEDULE'
  const deadline = deadlineLabel(entry.deadlineDate, today)
  return (
    <button
      type="button"
      className="day-opening__opt day-opening__opt--pick"
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
    >
      <span className="day-opening__mark" aria-hidden="true">
        <WorkspaceIcon name="check" width={12} height={12} />
      </span>
      <span className="day-opening__pick-text">
        {schedule && entry.scheduleStart ? (
          <span className="day-opening__pick-title">
            <span className="day-opening__pick-time">{clockOf(entry.scheduleStart, zone)}</span>
            <b>{entry.title}</b>
          </span>
        ) : (
          <b>{entry.title}</b>
        )}
        <span className="day-opening__meta">
          {schedule ? (
            <span>{formatMinutes(entry.defaultMinutes)}</span>
          ) : (
            <>
              <span className={`day-opening__pill${deadline.urgent ? ' day-opening__pill--hot' : ''}`}>{deadline.text}</span>
              {entry.kind === 'MOVE' && <span className="day-opening__pill">{LABELS.pick.moveTag}</span>}
              <span>{expectedLabel(entry.defaultMinutes)}</span>
            </>
          )}
        </span>
      </span>
    </button>
  )
}

const PickStep = ({ entries, picked, today, zone, preselectedCount, full, onToggle, onAdd }: PickStepProps) => {
  const [searching, setSearching] = useState(false)
  const [query, setQuery] = useState('')
  const [results, setResults] = useState<{ query: string; entries: PickCatalogEntry[] } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searching) inputRef.current?.focus()
  }, [searching])

  useEffect(() => {
    const text = query.trim()
    if (!text) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchTasks({ spaceId: null, projectId: null, size: 10, params: [['q', text], ['status', 'OPEN']], signal: controller.signal }).then(
        (page) =>
          setResults({
            query: text,
            entries: page.content.map(
              (task): PickCatalogEntry => ({
                key: `t:${task.id}`,
                kind: 'NEW',
                taskId: task.id,
                scheduleId: null,
                taskVersion: task.version ?? null,
                scheduleStart: null,
                title: task.title,
                importance: task.importance,
                deadlineDate: task.dueDate?.date ?? null,
                defaultMinutes: searchedDefaultMinutes(task.expectedDuration),
                calibrationFactor: null,
                preselected: false,
              }),
            ),
          }),
        () => {
          if (!controller.signal.aborted) setResults({ query: text, entries: [] })
        },
      )
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  // 이미 목록에 있는 할 일(할 일이 붙은 오늘 일정 포함)은 검색 결과에서 뺀다.
  const known = new Set(entries.flatMap((entry) => (entry.taskId !== null ? [entry.taskId] : [])))
  const { found, empty } = searchView(results, query, known)
  const schedules = entries.filter((entry) => entry.kind === 'SCHEDULE')
  const tasks = entries.filter((entry) => entry.kind !== 'SCHEDULE')
  const cards = (list: PickCatalogEntry[]) => (
    <div className="day-opening__opts">
      {list.map((entry) => (
        <PickCard
          key={entry.key}
          entry={entry}
          pressed={picked.includes(entry.key)}
          disabled={full && !picked.includes(entry.key)}
          today={today}
          zone={zone}
          onClick={() => onToggle(entry.key)}
        />
      ))}
    </div>
  )

  return (
    <>
      <StepHeading kicker={LABELS.pick.kicker} title={LABELS.pick.title} lead={pickLead(preselectedCount)} />
      {entries.length === 0 && <p className="day-opening__empty">{LABELS.pick.empty}</p>}
      {schedules.length > 0 && (
        <section className="day-opening__group" aria-label={LABELS.pick.schedulesHeader}>
          <h2 className="day-opening__group-title">{LABELS.pick.schedulesHeader}</h2>
          {cards(schedules)}
        </section>
      )}
      {tasks.length > 0 && (
        <section className="day-opening__group" aria-label={LABELS.pick.tasksHeader}>
          <h2 className="day-opening__group-title">{LABELS.pick.tasksHeader}</h2>
          {cards(tasks)}
        </section>
      )}
      {full && (
        <p className="day-opening__empty" role="status">
          {LABELS.pick.full}
        </p>
      )}
      {searching ? (
        <div className="day-opening__search">
          <input
            ref={inputRef}
            className="day-opening__free"
            type="search"
            value={query}
            placeholder={LABELS.pick.searchPlaceholder}
            aria-label={LABELS.pick.searchPlaceholder}
            onChange={(event) => setQuery(event.target.value)}
          />
          {empty && <p className="day-opening__empty">{LABELS.pick.searchEmpty}</p>}
          {found && found.length > 0 && (
            <div className="day-opening__opts">
              {found.map((entry) => (
                <PickCard
                  key={entry.key}
                  entry={entry}
                  pressed={false}
                  disabled={full}
                  today={today}
                  zone={zone}
                  onClick={() => onAdd(entry)}
                />
              ))}
            </div>
          )}
        </div>
      ) : (
        <button type="button" className="day-opening__link" onClick={() => setSearching(true)}>
          <WorkspaceIcon name="search" width={16} height={16} />
          {LABELS.pick.search}
        </button>
      )}
    </>
  )
}

export default PickStep
