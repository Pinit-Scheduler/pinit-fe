import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const answers = load('src/features/day-opening/model/answers.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))
const task = (taskId) => ({ taskId, scheduleId: null })

const ready = (source, items, requestId = 1) =>
  answers.receiveSuggestions(answers.startSuggestions(requestId), requestId, { source, items })
const ai = ready('AI', [
  { taskId: 1, impacts: ['a', 'b', 'c', 'd'], doneConditions: ['x'] },
  { taskId: 2, impacts: [], doneConditions: [] },
])

test('AI 선택지는 앞의 셋', () => {
  assert.deepEqual(plain(answers.optionsFor(ai, task(1), 'impact', null)), {
    loading: false,
    options: [
      { text: 'a', source: 'AI' },
      { text: 'b', source: 'AI' },
      { text: 'c', source: 'AI' },
    ],
    note: null,
  })
  assert.deepEqual(plain(answers.optionsFor(ai, task(1), 'doneCondition', null).options), [{ text: 'x', source: 'AI' }])
})

test('지난 답은 지난 답이라고 말한다', () => {
  const history = ready('HISTORY', [{ taskId: 1, impacts: ['지난 이유'], doneConditions: [] }])
  assert.deepEqual(plain(answers.optionsFor(history, task(1), 'impact', null)), {
    loading: false,
    options: [{ text: '지난 이유', source: 'HISTORY' }],
    note: 'history',
  })
})

test('없으면 직접 쓰는 칸만', () => {
  const none = ready('NONE', [])
  assert.deepEqual(plain(answers.optionsFor(none, task(1), 'impact', null)), { loading: false, options: [], note: 'none' })
  assert.deepEqual(plain(answers.optionsFor(ai, task(3), 'impact', null)), { loading: false, options: [], note: 'none' })
  const history = ready('HISTORY', [{ taskId: 1, impacts: [], doneConditions: [] }])
  assert.deepEqual(plain(answers.optionsFor(history, task(1), 'impact', null)), { loading: false, options: [], note: 'none' })
  assert.deepEqual(plain(answers.optionsFor(ai, task(2), 'impact', null)).note, 'none')
  const typed = { text: '직접', source: 'TYPED' }
  assert.equal(answers.optionsFor(none, task(1), 'impact', typed).note, 'none', '넣은 답은 목록으로 세지 않는다')
})

test('기다리는 동안', () => {
  const loading = answers.startSuggestions(1)
  assert.deepEqual(plain(answers.optionsFor(loading, task(1), 'impact', null)), { loading: true, options: [], note: null })
  const chosen = { text: '고른 답', source: 'HISTORY' }
  assert.deepEqual(plain(answers.optionsFor(loading, task(1), 'impact', chosen)), { loading: true, options: [chosen], note: null })
})

test('늦게 온 제안이 고른 답을 바꾸지 않는다', () => {
  const chosen = { text: '직접 쓴 이유', source: 'TYPED' }
  const loading = answers.startSuggestions(4)
  assert.deepEqual(plain(answers.optionsFor(loading, task(1), 'impact', chosen).options[0]), chosen)
  const arrived = answers.receiveSuggestions(loading, 4, { source: 'AI', items: [{ taskId: 1, impacts: ['a', 'b', 'c'], doneConditions: [] }] })
  const view = plain(answers.optionsFor(arrived, task(1), 'impact', chosen))
  assert.deepEqual(view.options[0], chosen)
  assert.equal(view.options.length, 4)
  const same = answers.receiveSuggestions(answers.startSuggestions(5), 5, {
    source: 'AI',
    items: [{ taskId: 1, impacts: ['a', ' 직접  쓴 이유 ', 'c'], doneConditions: [] }],
  })
  const merged = plain(answers.optionsFor(same, task(1), 'impact', chosen))
  assert.deepEqual(merged.options, [chosen, { text: 'a', source: 'AI' }, { text: 'c', source: 'AI' }])
  assert.equal(answers.sameText(' a  b', 'a b '), true)
  assert.equal(answers.sameText('a b', 'ab'), false)
})

test('끊은 뒤에 온 응답은 버린다', () => {
  const timedOut = answers.timeoutSuggestions(answers.startSuggestions(1), 1)
  assert.deepEqual(plain(timedOut), { status: 'ready', requestId: 1, response: { source: 'NONE', items: [] } })
  const late = answers.receiveSuggestions(timedOut, 1, { source: 'AI', items: [{ taskId: 1, impacts: ['a'], doneConditions: [] }] })
  assert.deepEqual(plain(late), plain(timedOut))
  const other = answers.receiveSuggestions(answers.startSuggestions(2), 1, { source: 'AI', items: [] })
  assert.deepEqual(plain(other), { status: 'loading', requestId: 2 })
  assert.deepEqual(plain(answers.timeoutSuggestions(ai, 1)), plain(ai), '이미 받았으면 그대로')
})

test('시간 칩', () => {
  assert.deepEqual(plain(answers.timeChips(60)), [30, 45, 60, 90, 120, 150])
  assert.deepEqual(plain(answers.timeChips(75)), [30, 45, 60, 75, 90, 120, 150])
  assert.deepEqual(plain(answers.timeChips(20)), [20, 30, 45, 60, 90, 120, 150])
})

test('보정', () => {
  assert.equal(answers.adjustByFactor(90, 1.2), 110)
  assert.equal(answers.adjustByFactor(60, 1.25), 75)
  assert.equal(answers.adjustByFactor(5, 0.5), 5)
  assert.equal(answers.adjustByFactor(700, 1.6), 720)
  assert.equal(answers.calibrationOffer(60, 1.05), null)
  assert.equal(answers.calibrationOffer(60, null), null)
  assert.deepEqual(plain(answers.calibrationOffer(60, 1.25)), { adjusted: 75, factor: 1.25 })
  assert.equal(answers.calibrationOffer(10, 0.92), null)
  assert.equal(answers.calibrationOffer(5, 0.8), null, '보정해도 같은 분이면 없음')
})

test('검색한 할 일의 기본 분', () => {
  assert.equal(answers.searchedDefaultMinutes('PT1H20M'), 80)
  assert.equal(answers.searchedDefaultMinutes('PT7M'), 10)
  assert.equal(answers.searchedDefaultMinutes(null), 60)
  assert.equal(answers.searchedDefaultMinutes(undefined), 60)
  assert.equal(answers.searchedDefaultMinutes('PT13H'), 720)
  assert.equal(answers.searchedDefaultMinutes('PT0M'), 60)
})

test('같은 날 같은 고른 목록이면 같은 열쇠', () => {
  assert.equal(answers.suggestionsKey('2026-11-28', [5, 1, 4, 1]), '2026-11-28|1,4,5')
  assert.notEqual(answers.suggestionsKey('2026-11-29', [1, 4, 5]), '2026-11-28|1,4,5')
  assert.notEqual(answers.suggestionsKey('2026-11-28', [1, 4]), '2026-11-28|1,4,5')
  assert.equal(answers.suggestionsKey('2026-11-28', [4, 1], [9, 7]), '2026-11-28|1,4|s7,9', '일정은 따로 센다')
  assert.notEqual(answers.suggestionsKey('2026-11-28', [], [1]), answers.suggestionsKey('2026-11-28', [1]))
})

test('할_일_없는_일정_항목은_일정_id로_선택지를_찾는다', () => {
  const both = ready('AI', [
    { taskId: 1, scheduleId: null, impacts: ['할 일 1'], doneConditions: [] },
    { taskId: null, scheduleId: 1, impacts: ['일정 1'], doneConditions: [] },
  ])
  assert.deepEqual(plain(answers.optionsFor(both, { taskId: 1, scheduleId: null }, 'impact', null).options.map((o) => o.text)), ['할 일 1'])
  assert.deepEqual(plain(answers.optionsFor(both, { taskId: null, scheduleId: 1 }, 'impact', null).options.map((o) => o.text)), ['일정 1'])
})

test('오늘_일정에_붙은_할_일은_taskIds로_선택지를_받는다', () => {
  // 서버(R3)는 할 일이 붙은 일정을 scheduleIds에서 빼고, 그 할 일을 taskIds로 받아 할 일 id로 답한다.
  const response = ready('AI', [
    { taskId: 3, scheduleId: null, impacts: ['할 일 3'], doneConditions: [] },
    { taskId: null, scheduleId: 30, impacts: ['다른 일정'], doneConditions: [] },
  ])
  assert.deepEqual(plain(answers.optionsFor(response, { taskId: 3, scheduleId: 30 }, 'impact', null).options.map((o) => o.text)), ['할 일 3'], '할 일 id로 찾는다')
})

test('검색 결과: 찾은 것을 목록에 더한 뒤에는 "찾는 할 일이 없어요"를 남기지 않는다', () => {
  const entry = { taskId: 6, title: 'A' }
  const results = { query: 'A', entries: [entry] }
  assert.deepEqual(plain(answers.searchView(results, 'A', new Set())), { found: [entry], empty: false })
  // 더한 뒤: 이미 목록에 있어 보일 것은 없지만 서버는 비어 있지 않게 답했다
  assert.deepEqual(plain(answers.searchView(results, 'A', new Set([6]))), { found: [], empty: false })
  // 서버가 아무것도 주지 않았을 때만 없다고 말한다
  assert.deepEqual(plain(answers.searchView({ query: 'z', entries: [] }, ' z ', new Set())), { found: [], empty: true })
  // 다른 글자를 쓰는 중이거나 결과가 없으면 아무것도 보이지 않는다
  assert.deepEqual(plain(answers.searchView(results, 'AB', new Set())), { found: null, empty: false })
  assert.deepEqual(plain(answers.searchView(null, 'A', new Set())), { found: null, empty: false })
})
