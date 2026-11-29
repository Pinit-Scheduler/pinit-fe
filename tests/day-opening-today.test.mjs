import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const today = load('src/features/day-opening/model/today.ts')
const focus = load('src/features/day-opening/model/planFocus.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const row = (id, taskId, position, extra = {}) => ({
  id,
  taskId,
  position,
  taskTitle: '할 일 ' + taskId,
  taskState: 'ACTIVE',
  impact: null,
  impactSource: null,
  doneCondition: '조건 ' + taskId,
  doneConditionSource: 'TYPED',
  plannedMinutes: 30,
  deferred: false,
  outcome: 'NONE',
  outcomeVia: null,
  actualMinutes: null,
  ...extra,
})
const opening = (items, extra = {}) => ({
  id: 1,
  date: '2026-11-28',
  startedAt: '2026-11-28T00:10:00Z',
  finishedAt: '2026-11-28T00:20:00Z',
  firstTaskId: null,
  version: 3,
  items,
  ...extra,
})
const day = (openingValue, extra = {}) => ({
  date: '2026-11-28',
  opening: openingValue,
  candidates: [{ taskId: 1 }, { taskId: 2 }],
  streak: { current: 12, todayDone: false },
  ...extra,
})

test('카드는 처음·중간·마친 뒤 셋', () => {
  assert.deepEqual(plain(today.cardState(day(null))), { kind: 'start', streak: 12 })
  assert.deepEqual(plain(today.cardState(day(opening([row(1, 1, 0)], { finishedAt: null })))), { kind: 'resume', streak: 12 })
  const done = plain(today.cardState(day(opening([row(2, 5, 1), row(1, 4, 0), row(3, 6, 2, { deferred: true })]))))
  assert.equal(done.kind, 'commitments')
  assert.deepEqual(done.rows.map((r) => r.taskId), [4, 5])
  assert.deepEqual(done.rows[0], {
    itemId: 1,
    taskId: 4,
    title: '할 일 4',
    doneCondition: '조건 4',
    plannedMinutes: 30,
    action: 'share',
    outcome: null,
    taskState: 'ACTIVE',
  })
})

test('오늘 몫 단추는 빈 결과의 살아 있는 할 일에만', () => {
  const rows = plain(
    today.cardState(
      day(
        opening([
          row(1, 1, 0),
          row(2, 2, 1, { outcome: 'MET', outcomeVia: 'COMPLETION' }),
          row(3, 3, 2, { taskState: 'TRASHED' }),
          row(4, 4, 3, { taskState: 'NOT_ASSIGNED', outcome: 'PARTLY' }),
        ]),
      ),
    ).rows,
  )
  assert.deepEqual(rows.map((r) => [r.action, r.outcome]), [
    ['share', null],
    ['outcome', 'MET'],
    ['unavailable', null],
    ['unavailable', 'PARTLY'],
  ])
})

test('자동 열기는 하루에 한 번, 시작 전, 후보가 있을 때만', () => {
  const input = (extra = {}) => ({ enabled: true, nativeShell: false, today: day(null), openedOn: null, account: 'a', ...extra })
  assert.equal(today.shouldAutoOpen(input()), true)
  assert.equal(today.shouldAutoOpen(input({ openedOn: today.openedOnValue('a', '2026-11-28') })), false)
  assert.equal(today.shouldAutoOpen(input({ openedOn: today.openedOnValue('a', '2026-11-27') })), true)
  assert.equal(today.shouldAutoOpen(input({ openedOn: today.openedOnValue('b', '2026-11-28') })), true)
  assert.equal(today.shouldAutoOpen(input({ enabled: false })), false)
  assert.equal(today.shouldAutoOpen(input({ nativeShell: true })), false)
  assert.equal(today.shouldAutoOpen(input({ today: day(opening([row(1, 1, 0)], { finishedAt: null })) })), false)
  assert.equal(today.shouldAutoOpen(input({ today: day(opening([row(1, 1, 0)])) })), false)
  assert.equal(today.shouldAutoOpen(input({ today: day(null, { candidates: [] }) })), false)
  assert.equal(today.openedOnValue('a', '2026-11-28'), 'a|2026-11-28')
})

test('완료 확인은 오늘 기록의 빈 결과에만', () => {
  const items = [row(70, 7, 0), row(80, 8, 1, { outcome: 'MET' }), row(90, 9, 2, { deferred: true })]
  const finished = day(opening(items))
  assert.deepEqual(plain(today.completionTarget(finished, 7)), { itemId: 70, title: '할 일 7', doneCondition: '조건 7' })
  for (const taskId of [8, 9, 10]) assert.equal(today.completionTarget(finished, taskId), null)
  assert.equal(today.completionTarget(day(null), 7), null)
  assert.equal(today.completionTarget(undefined, 7), null)
  assert.equal(today.completionTarget(day(opening(items, { finishedAt: null })), 7)?.itemId, 70)
})

test('닫기는 오늘에서 연 것만 뒤로', () => {
  assert.deepEqual(plain(today.closeAction({ from: 'today' }, 3)), { back: true })
  assert.deepEqual(plain(today.closeAction({ from: 'today' }, 0)), { back: false, to: '/app/today' })
  assert.deepEqual(plain(today.closeAction(null, 3)), { back: false, to: '/app/today' })
  assert.deepEqual(plain(today.closeAction({ from: 'today' }, undefined)), { back: false, to: '/app/today' })
})

test('하루 계획으로는 목록 차례로(배치 차례는 플래너가 정한다), 미룬 것과 분 없는 것은 빼고', () => {
  const items = [
    { taskId: 1, plannedMinutes: 60, deferred: false },
    { taskId: 4, plannedMinutes: 90, deferred: false },
    { taskId: 5, plannedMinutes: null, deferred: false },
    { taskId: 6, plannedMinutes: 30, deferred: true },
  ]
  const value = focus.focusFromDraft(items)
  assert.deepEqual(plain(value), { taskIds: [1, 4], minutes: [60, 90] })
  assert.equal(focus.focusSearch(value), 'taskIds=1,4&minutes=60,90')
  assert.equal(focus.focusFromDraft([items[2], items[3]]), null)
})

test('주소의 고른 일을 읽는다', () => {
  const value = focus.readFocus('taskIds=4,1&minutes=90,60')
  assert.deepEqual(plain(value), { taskIds: [4, 1], minutes: [90, 60] })
  assert.deepEqual(plain(focus.readFocus(new URLSearchParams('date=2026-11-28&taskIds=4&minutes=30'))), { taskIds: [4], minutes: [30] })
  for (const search of ['taskIds=4,1&minutes=90', 'taskIds=4,a&minutes=90,60', 'taskIds=&minutes=', 'taskIds=0&minutes=30', 'taskIds=4&minutes=-5', 'taskIds=4', '']) {
    assert.equal(focus.readFocus(search), null, search)
  }
  assert.equal(focus.plannedMinutesFor(value, 1), 60)
  assert.equal(focus.plannedMinutesFor(value, 9), undefined)
  assert.equal(focus.plannedMinutesFor(null, 1), undefined)
})
