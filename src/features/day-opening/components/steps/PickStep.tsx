import { useEffect, useRef, useState } from 'react'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { searchPickableTasks, type PickEntryView } from '../../api/dayOpeningApi'
import { clockOf, deadlineLabel, formatMinutes } from '../../model/format'
import { expectedLabel, LABELS, pickLead } from '../../model/labels'
import StepHeading from './StepHeading'

type PickStepProps = {
  entries: PickEntryView[]
  /** 고른 항목의 키. */
  picked: readonly string[]
  today: string
  /** 회원 시간대. 일정의 시작 시각을 그 시간대로 보인다. */
  zone: string
  preselectedCount: number
  /** 서버가 한도에 찼다고 했다(`view.limits.full`). 고르지 않은 카드와 찾은 할 일을 막고 짧게 알린다. */
  full: boolean
  onToggle: (key: string) => void
  /** 검색으로 찾은 할 일(서버 항목 그대로)을 목록에 더하고 고른다. */
  onAdd: (entry: PickEntryView) => void
}

const SEARCH_DELAY_MS = 300
const SEARCH_SIZE = 10

type CardProps = { entry: PickEntryView; pressed: boolean; disabled: boolean; today: string; zone: string; onClick: () => void }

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
  const [results, setResults] = useState<{ query: string; entries: PickEntryView[]; empty: boolean } | null>(null)
  const inputRef = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (searching) inputRef.current?.focus()
  }, [searching])

  // 찾기는 서버(`GET /today/pickable-tasks`)가 한다. 고를 수 있는지·기본 분은 서버 항목 그대로다.
  useEffect(() => {
    const text = query.trim()
    if (!text) return
    const controller = new AbortController()
    const timer = setTimeout(() => {
      searchPickableTasks(text, SEARCH_SIZE, controller.signal).then(
        (page) => setResults({ query: text, entries: page.entries, empty: page.empty }),
        () => {
          // 실패는 결과 없음으로 둔다. "찾는 할 일이 없어요"는 서버가 비었다고 할 때만이다.
          if (!controller.signal.aborted) setResults({ query: text, entries: [], empty: false })
        },
      )
    }, SEARCH_DELAY_MS)
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [query])

  // 지금 글자의 결과만 보인다. 이미 목록에 있는 키는 뺀다(찾은 것을 더한 뒤에도 서버가 비었다고 하지 않았으면 없다고 하지 않는다).
  const current = results && results.query === query.trim() ? results : null
  const known = new Set(entries.map((entry) => entry.key))
  const found = current ? current.entries.filter((entry) => !known.has(entry.key)) : null
  const empty = current?.empty ?? false
  const schedules = entries.filter((entry) => entry.kind === 'SCHEDULE')
  const tasks = entries.filter((entry) => entry.kind !== 'SCHEDULE')
  const cards = (list: PickEntryView[]) => (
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
