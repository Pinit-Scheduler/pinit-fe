import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const flow = load('src/features/day-opening/model/flow.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const item = (id, extra = {}) => ({
  taskId: id,
  title: 't' + id,
  importance: 5,
  deadlineDate: null,
  defaultMinutes: 60,
  calibrationFactor: null,
  impact: null,
  impactSource: null,
  doneCondition: null,
  doneConditionSource: null,
  plannedMinutes: null,
  deferred: false,
  ...extra,
})
const kinds = (f) => plain(f.steps).map((s) => s.kind + (s.taskId ? ':' + s.taskId : ''))
const ctx = (extra = {}) => ({ hasYesterday: false, hasWarmup: false, askConsent: false, preselectedCount: 3, ...extra })
const entry = (id, extra = {}) => {
  const { taskId, title, importance, deadlineDate, defaultMinutes, calibrationFactor } = item(id, extra)
  return { taskId, title, importance, deadlineDate, defaultMinutes, calibrationFactor }
}
const answered = (id, extra = {}) =>
  item(id, {
    impact: '이유' + id,
    impactSource: 'AI',
    doneCondition: '조건' + id,
    doneConditionSource: 'TYPED',
    plannedMinutes: 60,
    ...extra,
  })
const advanceTo = (f, kind) => {
  let next = f
  while (flow.current(next).kind !== kind) next = flow.advance(next)
  return next
}

test('처음 단계는 어제와 몸풀기를 있을 때만 넣는다', () => {
  assert.deepEqual(kinds(flow.startFlow(ctx({ hasYesterday: true, hasWarmup: true }))), ['intro', 'yesterday', 'warmup', 'pick'])
  const start = flow.startFlow(ctx())
  assert.deepEqual(kinds(start), ['intro', 'pick'])
  assert.equal(start.at, 0)
  assert.equal(flow.current(start).kind, 'intro')
})

test('고른 뒤 할 일마다 세 문제가 붙는다', () => {
  const draft = { items: [item(2), item(1)], firstTaskId: null }
  const picked = flow.afterPick(advanceTo(flow.startFlow(ctx()), 'pick'), draft, ctx({ askConsent: true }))
  assert.deepEqual(kinds(picked), ['intro', 'pick', 'consent', 'why:2', 'done:2', 'time:2', 'why:1', 'done:1', 'time:1', 'budget', 'first', 'finish'])
  assert.equal(flow.current(picked).kind, 'consent')
  const noConsent = flow.afterPick(advanceTo(flow.startFlow(ctx()), 'pick'), draft, ctx())
  assert.equal(kinds(noConsent).includes('consent'), false)
  assert.equal(flow.current(noConsent).kind, 'why')
})

test('다시 고르면 뒤쪽을 새로 만든다', () => {
  const atPick = advanceTo(flow.startFlow(ctx()), 'pick')
  const once = flow.afterPick(atPick, { items: [item(1), item(2)], firstTaskId: null }, ctx())
  const back = { ...once, at: once.steps.findIndex((s) => s.kind === 'pick') }
  const twice = flow.afterPick(back, { items: [item(3)], firstTaskId: null }, ctx())
  assert.deepEqual(kinds(twice), ['intro', 'pick', 'why:3', 'done:3', 'time:3', 'budget', 'first', 'finish'])
})

test('고르기는 답을 지키고 미룬 일을 남긴다', () => {
  const draft = { items: [answered(1), item(2, { deferred: true }), item(3)], firstTaskId: 1 }
  const catalog = [entry(1), entry(2), entry(3), entry(4, { importance: 8, defaultMinutes: 45 })]
  const next = flow.applyPick(draft, [1, 4], catalog)
  assert.deepEqual(plain(next.items), [answered(1), item(2, { deferred: true }), item(4, { importance: 8, defaultMinutes: 45 })])
  assert.equal(next.firstTaskId, 1)
  assert.deepEqual(plain(draft.items.map((i) => i.taskId)), [1, 2, 3], '입력은 그대로')
  const again = flow.applyPick(draft, [2], catalog)
  assert.deepEqual(plain(again.items), [item(2)])
  assert.equal(again.firstTaskId, null, '고르지 않은 첫 순서는 비운다')
})

test('합계와 넘침', () => {
  const draft = { items: [item(1, { plannedMinutes: 90 }), item(2), item(3, { plannedMinutes: 75, deferred: true })], firstTaskId: null }
  assert.deepEqual(plain(flow.budgetOf(draft, 120)), { total: 150, remaining: 120, over: 30, fits: false })
  assert.deepEqual(plain(flow.budgetOf(draft, 150)), { total: 150, remaining: 150, over: 0, fits: true })
  assert.equal(flow.minutesOf(item(2)), 60)
  assert.deepEqual(plain(flow.activeItems(draft).map((i) => i.taskId)), [1, 2])
})

test('미루기 대상은 중요도가 가장 낮은 것, 같으면 뒤', () => {
  const of = (importances) => ({ items: importances.map((importance, i) => item(i + 1, { importance })), firstTaskId: null })
  assert.equal(flow.deferTarget(of([5, 3, 3])), 3)
  assert.equal(flow.deferTarget(of([null, 4])), 2)
  assert.equal(flow.deferTarget(of([4, null])), 1)
  assert.equal(flow.deferTarget(of([null, null])), 2)
  assert.equal(flow.deferTarget(of([5])), null)
  assert.equal(flow.deferTarget({ items: [item(1), item(2, { deferred: true })], firstTaskId: null }), null)
})

test('줄이기 대상은 가장 긴 것, 같으면 앞', () => {
  const draft = { items: [60, 90, 90].map((m, i) => item(i + 1, { plannedMinutes: m })), firstTaskId: null }
  assert.equal(flow.shrinkTarget(draft), 2)
})

const throughToBudget = (draft) => {
  const picked = flow.afterPick(advanceTo(flow.startFlow(ctx()), 'pick'), draft, ctx())
  return advanceTo(picked, 'budget')
}

test('미룬 뒤에도 넘치면 오늘 가능한가를 한 번 더 본다', () => {
  const draft = {
    items: [item(1, { plannedMinutes: 120, importance: 9 }), item(2, { plannedMinutes: 120, importance: 8 }), item(3, { plannedMinutes: 30, importance: 1 })],
    firstTaskId: null,
  }
  const atBudget = throughToBudget(draft)
  const over = flow.applyBudgetChoice(atBudget, draft, 'defer', 100)
  assert.equal(over.draft.items[2].deferred, true)
  assert.equal(over.flow.at, atBudget.at, '띠의 계속이 넘긴다')
  assert.equal(flow.current(flow.advance(over.flow)).kind, 'budget')
  const fits = flow.applyBudgetChoice(atBudget, draft, 'defer', 250)
  assert.equal(flow.current(flow.advance(fits.flow)).kind, 'first')
  const keep = flow.applyBudgetChoice(atBudget, draft, 'keep', 100)
  assert.deepEqual(kinds(keep.flow), kinds(atBudget))
  assert.equal(keep.draft, draft)
})

test('줄이기를 두 번 해도 막대는 뒤로 가지 않고 매번 새 분으로 잰다', () => {
  let draft = { items: [item(1, { plannedMinutes: 60 }), item(2, { plannedMinutes: 120 })], firstTaskId: null }
  let f = flow.afterPick(advanceTo(flow.startFlow(ctx({ hasWarmup: true })), 'pick'), draft, ctx())
  const seen = [flow.progressOf(f)]
  const step = (next) => {
    f = next
    seen.push(flow.progressOf(f))
  }
  while (flow.current(f).kind !== 'budget') step(flow.advance(f))
  assert.equal(flow.budgetOf(draft, 120).total, 180)
  let result = flow.applyBudgetChoice(f, draft, 'shrink', 120)
  step(result.flow)
  draft = result.draft
  step(flow.advance(f))
  assert.equal(kinds(f)[f.at], 'done:2')
  step(flow.advance(f))
  assert.equal(kinds(f)[f.at], 'time:2')
  draft = { ...draft, items: draft.items.map((i) => (i.taskId === 2 ? { ...i, plannedMinutes: 90 } : i)) }
  step(flow.advance(f))
  assert.equal(flow.current(f).kind, 'budget')
  assert.deepEqual(plain(flow.budgetOf(draft, 120)), { total: 150, remaining: 120, over: 30, fits: false })
  result = flow.applyBudgetChoice(f, draft, 'shrink', 120)
  step(result.flow)
  assert.deepEqual(kinds(f).slice(f.at + 1, f.at + 4), ['done:2', 'time:2', 'budget'])
  assert.equal(kinds(f).filter((k) => k === 'done:2').length, 3)
  while (flow.current(f).kind !== 'finish') step(flow.advance(f))
  const beforeFinish = seen.slice(0, -1)
  beforeFinish.forEach((value, i) => {
    if (i > 0) assert.ok(value >= beforeFinish[i - 1], `막대가 뒤로 갔다: ${seen}`)
    assert.ok(value < 100)
  })
  assert.equal(seen.at(-1), 100)
})

test('미룬 일이 첫 순서면 첫 순서를 비운다', () => {
  const draft = { items: [item(1, { importance: 9 }), item(2, { importance: 1 })], firstTaskId: 2 }
  const result = flow.applyBudgetChoice(throughToBudget(draft), draft, 'defer', 30)
  assert.equal(result.draft.firstTaskId, null)
  const other = { ...draft, firstTaskId: 1 }
  assert.equal(flow.applyBudgetChoice(throughToBudget(other), other, 'defer', 30).draft.firstTaskId, 1)
})

test('고르기 전 막대는 어림한다', () => {
  const start = flow.startFlow(ctx({ hasYesterday: false, hasWarmup: true, preselectedCount: 3 }))
  assert.equal(flow.progressOf(start), 0)
  assert.equal(flow.progressOf(flow.advance(start)), 7)
})

test('이어 하기는 첫 미완료 답에서 시작한다', () => {
  const draft = { items: [answered(1), item(2, { impact: '이유2', impactSource: 'TYPED' })], firstTaskId: null }
  const resumed = flow.resumeFlow(draft, ctx({ hasYesterday: true, hasWarmup: true, askConsent: true }))
  assert.equal(kinds(resumed)[resumed.at], 'done:2')
  assert.equal(kinds(resumed).includes('pick'), true)
  assert.ok(kinds(resumed).indexOf('pick') < resumed.at)
  for (const kind of ['intro', 'yesterday', 'warmup', 'consent']) assert.equal(kinds(resumed).includes(kind), false)
  const full = { items: [answered(1), answered(2)], firstTaskId: null }
  assert.equal(flow.current(flow.resumeFlow(full, ctx())).kind, 'budget')
  assert.equal(flow.current(flow.resumeFlow({ ...full, firstTaskId: 2 }, ctx())).kind, 'first')
  const skipDeferred = { items: [item(1, { deferred: true }), answered(2)], firstTaskId: null }
  assert.equal(flow.current(flow.resumeFlow(skipDeferred, ctx())).kind, 'budget')
  const time = { items: [answered(1, { plannedMinutes: null })], firstTaskId: null }
  assert.equal(kinds(flow.resumeFlow(time, ctx()))[flow.resumeFlow(time, ctx()).at], 'time:1')
})

test('다시 정하기는 고르기부터', () => {
  const draft = { items: [answered(1), answered(2)], firstTaskId: 1 }
  const reopened = flow.reopenFlow(draft, ctx())
  assert.equal(flow.current(reopened).kind, 'pick')
  const fromPick = flow.afterPick({ steps: [{ kind: 'pick' }], at: 0, shownProgress: 0, picked: false, preselectedCount: 3 }, draft, ctx())
  assert.deepEqual(kinds(reopened), kinds(fromPick))
})

test('기록 항목을 초안으로', () => {
  const record = (taskId, position, extra = {}) => ({
    id: taskId * 10,
    taskId,
    position,
    taskTitle: '제목' + taskId,
    taskState: 'ACTIVE',
    impact: null,
    impactSource: null,
    doneCondition: null,
    doneConditionSource: null,
    plannedMinutes: null,
    deferred: false,
    outcome: 'NONE',
    outcomeVia: null,
    actualMinutes: null,
    ...extra,
  })
  const catalog = [entry(4, { importance: 8, deadlineDate: '2026-11-30', defaultMinutes: 90, calibrationFactor: 1.2 })]
  const draft = flow.draftFromOpening(
    [record(9, 1, { plannedMinutes: 45, impact: '왜', impactSource: 'HISTORY' }), record(4, 0), record(7, 2)],
    4,
    catalog,
  )
  assert.deepEqual(plain(draft.items.map((i) => i.taskId)), [4, 9, 7])
  assert.deepEqual(plain(draft.items[0]), item(4, { title: '제목4', importance: 8, deadlineDate: '2026-11-30', defaultMinutes: 90, calibrationFactor: 1.2 }))
  assert.deepEqual(
    plain(draft.items[1]),
    item(9, { title: '제목9', importance: null, defaultMinutes: 45, plannedMinutes: 45, impact: '왜', impactSource: 'HISTORY' }),
  )
  assert.equal(draft.items[2].defaultMinutes, 60)
  assert.equal(draft.firstTaskId, 4)
})

test('단계 세기는 진행 어림과 같고 마무리에서 N = M', () => {
  const start = flow.startFlow(ctx({ preselectedCount: 3 }))
  assert.deepEqual(plain(flow.stepCountOf(start)), { n: 1, m: 14 })
  const draft = { items: [item(1), item(2), item(3)], firstTaskId: null }
  let f = flow.afterPick(advanceTo(start, 'pick'), draft, ctx())
  assert.deepEqual(plain(flow.stepCountOf(f)), { n: 3, m: 14 })
  for (;;) {
    const { n, m } = flow.stepCountOf(f)
    assert.ok(n <= m)
    if (flow.current(f).kind === 'finish') break
    f = flow.advance(f)
  }
  const last = flow.stepCountOf(f)
  assert.equal(last.n, last.m)
})
