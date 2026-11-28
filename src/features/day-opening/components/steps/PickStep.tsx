import { useEffect, useRef, useState } from 'react'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { searchTasks } from '@features/tasks/api/tasks'
import type { PickCatalogEntry } from '../../model/flow'
import { searchedDefaultMinutes } from '../../model/answers'
import { deadlineLabel } from '../../model/format'
import { expectedLabel, LABELS, pickLead } from '../../model/labels'
import StepHeading from './StepHeading'

type PickStepProps = {
  entries: PickCatalogEntry[]
  picked: readonly number[]
  today: string
  preselectedCount: number
  onToggle: (taskId: number) => void
  /** 검색으로 찾은 할 일을 목록에 더하고 고른다. */
  onAdd: (entry: PickCatalogEntry) => void
}

const SEARCH_DELAY_MS = 300

const PickCard = ({ entry, pressed, today, onClick }: { entry: PickCatalogEntry; pressed: boolean; today: string; onClick: () => void }) => {
  const deadline = deadlineLabel(entry.deadlineDate, today)
  return (
    <button type="button" className="day-opening__opt day-opening__opt--pick" aria-pressed={pressed} onClick={onClick}>
      <span className="day-opening__box" aria-hidden="true">
        <WorkspaceIcon name="check" width={14} height={14} />
      </span>
      <span className="day-opening__pick-text">
        <b>{entry.title}</b>
        <span className="day-opening__meta">
          <span className={`day-opening__pill${deadline.urgent ? ' day-opening__pill--hot' : ''}`}>{deadline.text}</span>
          <span>{expectedLabel(entry.defaultMinutes)}</span>
        </span>
      </span>
    </button>
  )
}

const PickStep = ({ entries, picked, today, preselectedCount, onToggle, onAdd }: PickStepProps) => {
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
            entries: page.content.map((task) => ({
              taskId: task.id,
              title: task.title,
              importance: task.importance,
              deadlineDate: task.dueDate?.date ?? null,
              defaultMinutes: searchedDefaultMinutes(task.expectedDuration),
              calibrationFactor: null,
            })),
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

  const known = new Set(entries.map((entry) => entry.taskId))
  const found =
    results && results.query === query.trim() ? results.entries.filter((entry) => !known.has(entry.taskId)) : null

  return (
    <>
      <StepHeading kicker={LABELS.pick.kicker} title={LABELS.pick.title} lead={pickLead(preselectedCount)} />
      {entries.length === 0 && <p className="day-opening__empty">{LABELS.pick.empty}</p>}
      <div className="day-opening__opts">
        {entries.map((entry) => (
          <PickCard
            key={entry.taskId}
            entry={entry}
            pressed={picked.includes(entry.taskId)}
            today={today}
            onClick={() => onToggle(entry.taskId)}
          />
        ))}
      </div>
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
          {found && found.length === 0 && <p className="day-opening__empty">{LABELS.pick.searchEmpty}</p>}
          {found && found.length > 0 && (
            <div className="day-opening__opts">
              {found.map((entry) => (
                <PickCard key={entry.taskId} entry={entry} pressed={false} today={today} onClick={() => onAdd(entry)} />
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
