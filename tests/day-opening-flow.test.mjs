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
  let result = flow.applyShrink(f, draft, [], 2)
  step(result.flow)
  draft = result.draft
  assert.equal(kinds(f)[f.at], 'done:2', '줄이기는 바로 그 일의 어디까지로 간다')
  step(flow.advance(f))
  assert.equal(kinds(f)[f.at], 'time:2')
  draft = { ...draft, items: draft.items.map((i) => (i.taskId === 2 ? { ...i, plannedMinutes: 90 } : i)) }
  step(flow.advance(f))
  assert.equal(flow.current(f).kind, 'budget')
  assert.deepEqual(plain(flow.budgetOf(draft, 120)), { total: 150, remaining: 120, over: 30, fits: false })
  result = flow.applyShrink(f, draft, [], 2)
  step(result.flow)
  assert.deepEqual(kinds(f).slice(f.at, f.at + 3), ['done:2', 'time:2', 'budget'])
  assert.equal(kinds(f).filter((k) => k === 'done:2').length, 3)
  while (flow.current(f).kind !== 'finish') step(flow.advance(f))
  const beforeFinish = seen.slice(0, -1)
  beforeFinish.forEach((value, i) => {
    if (i > 0) assert.ok(value >= beforeFinish[i - 1], `막대가 뒤로 갔다: ${seen}`)
    assert.ok(value < 100)
  })
  assert.equal(seen.at(-1), 100)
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

const pickedFlow = (draft, extra = {}) => flow.afterPick(advanceTo(flow.startFlow(ctx()), 'pick'), draft, ctx(extra))
const at = (f, label) => {
  let next = f
  while (kinds(next)[next.at] !== label) {
    const after = flow.advance(next)
    assert.notEqual(after.at, next.at, label + '에 닿지 못했다')
    next = after
  }
  return next
}

test('처음과 이어 하기의 고르기에서는 돌아갈 곳이 없다', () => {
  assert.equal(flow.previousIndex(flow.startFlow(ctx()), { items: [], firstTaskId: null }), null)
  const draft = { items: [item(1)], firstTaskId: null }
  const resumed = flow.resumeFlow(draft, ctx())
  assert.equal(kinds(resumed)[resumed.at], 'why:1')
  const back = flow.goBack(resumed, draft)
  assert.equal(flow.current(back).kind, 'pick')
  assert.equal(flow.previousIndex(back, draft), null)
})

test('할 일마다의 단계를 한 칸씩 돌아간다', () => {
  const draft = { items: [item(1), item(2)], firstTaskId: null }
  let f = at(pickedFlow(draft), 'why:2')
  const seen = []
  while (flow.previousIndex(f, draft) !== null) {
    f = flow.goBack(f, draft)
    seen.push(kinds(f)[f.at])
  }
  assert.deepEqual(seen, ['time:1', 'done:1', 'why:1', 'pick', 'intro'])
})

test('미룬 일의 단계와 동의는 건너뛴다', () => {
  const draft = { items: [item(1), item(2), item(3, { deferred: true })], firstTaskId: null }
  const atBudget = at(pickedFlow({ items: [item(1), item(2), item(3)], firstTaskId: null }, { askConsent: true }), 'budget')
  assert.equal(kinds(flow.goBack(atBudget, draft))[flow.goBack(atBudget, draft).at], 'time:2')
  const atWhy = at(pickedFlow({ items: [item(1), item(2), item(3)], firstTaskId: null }, { askConsent: true }), 'why:1')
  const back = flow.goBack(atWhy, draft)
  assert.equal(flow.current(back).kind, 'pick')
  const first = at(atBudget, 'first')
  assert.equal(kinds(flow.goBack(first, draft))[flow.goBack(first, draft).at], 'budget')
})

test('마무리에서는 돌아가지 않는다', () => {
  const draft = { items: [item(1)], firstTaskId: null }
  const finish = advanceTo(pickedFlow(draft), 'finish')
  assert.equal(flow.previousIndex(finish, draft), null)
  assert.equal(flow.goBack(finish, draft), finish)
})

test('돌아가면 막대와 단계 세기가 줄고, 다시 앞으로 가면 끼워 넣기 규칙대로', () => {
  const draft = { items: [item(1), item(2)], firstTaskId: null }
  const f = at(pickedFlow(draft), 'why:2')
  const p2 = flow.progressOf(f)
  const back = flow.goBack(f, draft)
  assert.ok(flow.progressOf(back) < p2)
  assert.equal(flow.stepCountOf(back).n, flow.stepCountOf(f).n - 1)
  assert.equal(flow.progressOf(flow.advance(back)), p2)
})

test('돌아가도 입력을 바꾸지 않는다', () => {
  const draft = { items: [item(1), item(2)], firstTaskId: null }
  const f = at(pickedFlow(draft), 'why:2')
  const before = plain(f)
  const draftBefore = plain(draft)
  flow.goBack(f, draft)
  assert.deepEqual(plain(f), before)
  assert.deepEqual(plain(draft), draftBefore)
})

// ---- 미룰 일을 회원이 고른다 ----

const draftOf = (items, firstTaskId = null) => ({ items, firstTaskId })
const budgetFlow = (draft, extra = {}) => advanceTo(flow.afterPick(flow.startFlow(ctx()), draft, ctx(extra)), 'budget')

test('처음에는 아무것도 켜지 않고 이미 미룬 일만 켜진다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true }), answered(3)])
  const rows = flow.budgetRows(draft, flow.deferredIds(draft))
  assert.deepEqual(rows.map((r) => r.deferred), [false, true, false])
  assert.deepEqual(rows.map((r) => r.locked), [false, false, false])
})

test('여럿을 켜고 끄며 막대는 켜진 줄을 뺀다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  let ids = flow.toggleDefer(draft, [], 1)
  ids = flow.toggleDefer(draft, ids, 3)
  assert.deepEqual(plain(ids), [1, 3])
  assert.deepEqual(plain(flow.budgetWith(draft, ids, 120)), { total: 60, remaining: 120, over: 0, fits: true })
  assert.deepEqual(plain(flow.toggleDefer(draft, ids, 1)), [3])
})

test('마지막 한 줄은 켤 수 없다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  const rows = flow.budgetRows(draft, [1, 2])
  assert.equal(rows[2].locked, true)
  assert.equal(rows[0].locked, false)
  assert.deepEqual(plain(flow.toggleDefer(draft, [1, 2], 3)), [1, 2])
})

test('미루면 그 일의 남은 단계를 지우고 다시 넘쳐도 오늘 가능한가를 끼우지 않는다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  const f = budgetFlow(draft)
  const out = flow.applyDeferrals(f, draft, [3])
  assert.equal(out.draft.items[2].deferred, true)
  assert.equal(kinds(out.flow).filter((k) => k === 'budget').length, kinds(f).filter((k) => k === 'budget').length)
  assert.equal(out.flow.at, f.at)
  // 남은 60분에 세 일 180분이어도 끼우지 않는다
  assert.equal(flow.budgetWith(out.draft, [], 60).fits, false)
  assert.equal(kinds(out.flow).filter((k) => k === 'budget').length, 1)
})

test('첫 순서를 미루면 비운다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)], 3)
  const f = budgetFlow(draft)
  assert.equal(flow.applyDeferrals(f, draft, [3]).draft.firstTaskId, null)
  assert.equal(flow.applyDeferrals(f, draft, [2]).draft.firstTaskId, 3)
})

test('다시 넣은 일의 빈 답을 묻는다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true, plannedMinutes: null }), answered(3)])
  const f = budgetFlow(draft)
  const out = flow.applyDeferrals(f, draft, [])
  assert.equal(out.draft.items[1].deferred, false)
  assert.deepEqual(kinds(out.flow).slice(out.flow.at + 1, out.flow.at + 3), ['time:2', 'budget'])
  const full = draftOf([answered(1), answered(2, { deferred: true }), answered(3)])
  const g = budgetFlow(full)
  assert.equal(flow.applyDeferrals(g, full, []).flow.steps.length, g.steps.length)
})

test('줄이기는 켜 둔 미루기를 먼저 넣는다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  const f = budgetFlow(draft)
  const out = flow.applyShrink(f, draft, [1], 3)
  assert.equal(out.draft.items[0].deferred, true)
  assert.equal(kinds({ steps: [flow.current(out.flow)] })[0], 'done:3')
  assert.deepEqual(kinds(out.flow).slice(out.flow.at + 1, out.flow.at + 3), ['time:3', 'budget'])
  assert.ok(flow.progressOf(out.flow) >= flow.progressOf(f))
  const same = flow.applyShrink(f, draft, [3], 3)
  assert.equal(same.flow.at, f.at)
  assert.deepEqual(kinds(same.flow), kinds(f))
})

test('목록은 넘치거나 미룬 일이 있을 때 보인다', () => {
  const over = draftOf([answered(1), answered(2)])
  assert.equal(flow.showBudgetList(over, 60), true)
  assert.equal(flow.showBudgetList(over, 120), false)
  const deferred = draftOf([answered(1), answered(2, { deferred: true })])
  assert.equal(flow.showBudgetList(deferred, 120), true)
})

test('deferChanged는 차례와 상관없이 집합을 비교한다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true }), answered(3, { deferred: true })])
  assert.equal(flow.deferChanged(draft, [3, 2]), false)
  assert.equal(flow.deferChanged(draft, [2]), true)
  assert.equal(flow.deferChanged(draft, []), true)
})

test('미룰 일 고르기는 입력을 바꾸지 않는다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true, plannedMinutes: null }), answered(3)], 1)
  const f = budgetFlow(draft)
  const before = [plain(f), plain(draft)]
  flow.applyDeferrals(f, draft, [1])
  flow.applyShrink(f, draft, [], 3)
  assert.deepEqual([plain(f), plain(draft)], before)
})

test('새로 미룬 일의 지금 뒤 단계는 지운다', () => {
  const draft = draftOf([item(1), item(2), item(3)])
  const f = flow.afterPick(flow.startFlow(ctx()), draft, ctx())
  const out = flow.applyDeferrals(f, draft, [3])
  assert.ok(!kinds(out.flow).includes('why:3'))
  assert.ok(!kinds(out.flow).includes('time:3'))
  assert.equal(out.flow.at, f.at)
})
