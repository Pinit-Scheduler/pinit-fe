import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const flow = load('src/features/day-opening/model/flow.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const TODAY = '2026-11-30'
const ZONE = 'Asia/Seoul'

/** 할 일 항목. key `t:<id>`, 일정 없음. */
const item = (id, extra = {}) => ({
  key: 't:' + id,
  kind: 'NEW',
  taskId: id,
  scheduleId: null,
  taskVersion: null,
  scheduleStart: null,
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
  plannedStart: null,
  origin: null,
  scheduleState: null,
  deferred: false,
  ...extra,
})
/** 일정 항목. key `s:<id>`, 할 일 없음. */
const sched = (id, extra = {}) =>
  item(id, {
    key: 's:' + id,
    kind: 'SCHEDULE',
    taskId: null,
    scheduleId: id,
    title: 's' + id,
    importance: null,
    defaultMinutes: 30,
    scheduleStart: '2026-11-30T01:00:00Z',
    ...extra,
  })
const kinds = (f) => plain(f.steps).map((s) => s.kind + (s.key ? ':' + s.key : ''))
const ctx = (extra = {}) => ({ hasYesterday: false, hasWarmup: false, askConsent: false, preselectedCount: 3, ...extra })
const entry = (id, extra = {}) => {
  const { key, kind, taskId, scheduleId, taskVersion, scheduleStart, title, importance, deadlineDate, defaultMinutes, calibrationFactor } =
    item(id, extra)
  return { key, kind, taskId, scheduleId, taskVersion, scheduleStart, title, importance, deadlineDate, defaultMinutes, calibrationFactor, preselected: false }
}
const at10 = (id) => `${TODAY}T${String(8 + id).padStart(2, '0')}:00:00`
const answered = (id, extra = {}) =>
  item(id, {
    impact: '이유' + id,
    impactSource: 'AI',
    doneCondition: '조건' + id,
    doneConditionSource: 'TYPED',
    plannedMinutes: 60,
    plannedStart: at10(id),
    ...extra,
  })
const answeredSched = (id, extra = {}) =>
  sched(id, { impact: '이유' + id, impactSource: 'AI', doneCondition: '조건' + id, doneConditionSource: 'TYPED', ...extra })
const advanceTo = (f, kind) => {
  let next = f
  while (flow.current(next).kind !== kind) next = flow.advance(next)
  return next
}
const record = (taskId, position, extra = {}) => ({
  id: (taskId ?? 0) * 10 + position,
  taskId,
  position,
  taskTitle: '제목' + taskId,
  taskState: 'ACTIVE',
  impact: null,
  impactSource: null,
  doneCondition: null,
  doneConditionSource: null,
  plannedMinutes: null,
  scheduleId: null,
  plannedStart: null,
  scheduleOrigin: null,
  scheduleState: null,
  deferred: false,
  outcome: 'NONE',
  outcomeVia: null,
  actualMinutes: null,
  ...extra,
})
const candidate = (taskId, extra = {}) => ({
  taskId,
  title: 'c' + taskId,
  deadlineDate: null,
  importance: 5,
  defaultMinutes: 60,
  preselected: false,
  calibrationFactor: null,
  kind: 'NEW',
  scheduleId: null,
  scheduleStart: null,
  taskVersion: 1,
  ...extra,
})
const todayOf = (extra = {}) => ({
  date: TODAY,
  zoneId: ZONE,
  opening: null,
  candidates: [],
  scheduleCandidates: [],
  freeIntervals: [],
  remainingMinutes: 600,
  streak: { current: 0, todayDone: false },
  warmup: null,
  yesterdayPending: [],
  suggestions: { available: false, consent: { currentVersion: '2', consented: false, provider: 'x' }, dailyLimit: 0, usedToday: 0 },
  ...extra,
})

test('처음 단계는 어제와 몸풀기를 있을 때만 넣는다', () => {
  assert.deepEqual(kinds(flow.startFlow(ctx({ hasYesterday: true, hasWarmup: true }))), ['intro', 'yesterday', 'warmup', 'pick'])
  const start = flow.startFlow(ctx())
  assert.deepEqual(kinds(start), ['intro', 'pick'])
  assert.equal(start.at, 0)
  assert.equal(flow.current(start).kind, 'intro')
})

test('고른 뒤 할 일마다 세 문제가 붙는다', () => {
  const draft = { items: [item(2), item(1)], firstKey: null }
  const picked = flow.afterPick(advanceTo(flow.startFlow(ctx()), 'pick'), draft, ctx({ askConsent: true }))
  assert.deepEqual(kinds(picked), [
    'intro', 'pick', 'consent',
    'why:t:2', 'done:t:2', 'time:t:2', 'when:t:2',
    'why:t:1', 'done:t:1', 'time:t:1', 'when:t:1',
    'budget', 'first', 'finish',
  ])
  assert.equal(flow.current(picked).kind, 'consent')
  const noConsent = flow.afterPick(advanceTo(flow.startFlow(ctx()), 'pick'), draft, ctx())
  assert.equal(kinds(noConsent).includes('consent'), false)
  assert.equal(flow.current(noConsent).kind, 'why')
})

test('다시 고르면 뒤쪽을 새로 만든다', () => {
  const atPick = advanceTo(flow.startFlow(ctx()), 'pick')
  const once = flow.afterPick(atPick, { items: [item(1), item(2)], firstKey: null }, ctx())
  const back = { ...once, at: once.steps.findIndex((s) => s.kind === 'pick') }
  const twice = flow.afterPick(back, { items: [item(3)], firstKey: null }, ctx())
  assert.deepEqual(kinds(twice), ['intro', 'pick', 'why:t:3', 'done:t:3', 'time:t:3', 'when:t:3', 'budget', 'first', 'finish'])
})

test('고르기는 답을 지키고 미룬 일을 남긴다', () => {
  const draft = { items: [answered(1), item(2, { deferred: true }), item(3)], firstKey: 't:1' }
  const catalog = [entry(1), entry(2), entry(3), entry(4, { importance: 8, defaultMinutes: 45 })]
  const next = flow.applyPick(draft, ['t:1', 't:4'], catalog)
  assert.deepEqual(plain(next.items), [answered(1), item(2, { deferred: true }), item(4, { importance: 8, defaultMinutes: 45 })])
  assert.equal(next.firstKey, 't:1')
  assert.deepEqual(plain(draft.items.map((i) => i.key)), ['t:1', 't:2', 't:3'], '입력은 그대로')
  const again = flow.applyPick(draft, ['t:2'], catalog)
  assert.deepEqual(plain(again.items), [item(2)])
  assert.equal(again.firstKey, null, '고르지 않은 첫 순서는 비운다')
  const withSchedule = flow.applyPick({ items: [], firstKey: null }, ['s:7'], [sched(7)].map((s) => ({ ...entry(0, s), preselected: true })))
  assert.deepEqual(plain(withSchedule.items), [sched(7)], '일정 후보는 일정 항목이 된다')
})

test('합계와 넘침', () => {
  const draft = { items: [item(1, { plannedMinutes: 90 }), item(2), item(3, { plannedMinutes: 75, deferred: true })], firstKey: null }
  assert.deepEqual(plain(flow.budgetOf(draft, 120)), { total: 150, remaining: 120, over: 30, fits: false })
  assert.deepEqual(plain(flow.budgetOf(draft, 150)), { total: 150, remaining: 150, over: 0, fits: true })
  assert.equal(flow.minutesOf(item(2)), 60)
  assert.deepEqual(plain(flow.activeItems(draft).map((i) => i.key)), ['t:1', 't:2'])
})

test('줄이기를 두 번 해도 막대는 뒤로 가지 않고 매번 새 분으로 잰다', () => {
  let draft = { items: [item(1, { plannedMinutes: 60 }), item(2, { plannedMinutes: 120 })], firstKey: null }
  let f = flow.afterPick(advanceTo(flow.startFlow(ctx({ hasWarmup: true })), 'pick'), draft, ctx())
  const seen = [flow.progressOf(f)]
  const step = (next) => {
    f = next
    seen.push(flow.progressOf(f))
  }
  while (flow.current(f).kind !== 'budget') step(flow.advance(f))
  assert.equal(flow.budgetOf(draft, 120).total, 180)
  let result = flow.applyShrink(f, draft, [], 't:2')
  step(result.flow)
  draft = result.draft
  assert.equal(kinds(f)[f.at], 'done:t:2', '줄이기는 바로 그 일의 어디까지로 간다')
  step(flow.advance(f))
  assert.equal(kinds(f)[f.at], 'time:t:2')
  draft = { ...draft, items: draft.items.map((i) => (i.key === 't:2' ? { ...i, plannedMinutes: 90 } : i)) }
  step(flow.advance(f))
  assert.equal(kinds(f)[f.at], 'when:t:2', '분을 바꾸면 언제도 다시 묻는다')
  step(flow.advance(f))
  assert.equal(flow.current(f).kind, 'budget')
  assert.deepEqual(plain(flow.budgetOf(draft, 120)), { total: 150, remaining: 120, over: 30, fits: false })
  result = flow.applyShrink(f, draft, [], 't:2')
  step(result.flow)
  assert.deepEqual(kinds(f).slice(f.at, f.at + 4), ['done:t:2', 'time:t:2', 'when:t:2', 'budget'])
  assert.equal(kinds(f).filter((k) => k === 'done:t:2').length, 3)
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
  // 단계 3개 + 미리 고른 셋 × 네 문제 + 오늘 가능한가·첫 순서·마무리 = 분모 17
  assert.equal(flow.progressOf(flow.advance(start)), 6)
})

test('이어 하기는 첫 미완료 답에서 시작한다', () => {
  const draft = { items: [answered(1), item(2, { impact: '이유2', impactSource: 'TYPED' })], firstKey: null }
  const resumed = flow.resumeFlow(draft, ctx({ hasYesterday: true, hasWarmup: true, askConsent: true }))
  assert.equal(kinds(resumed)[resumed.at], 'done:t:2')
  assert.equal(kinds(resumed).includes('pick'), true)
  assert.ok(kinds(resumed).indexOf('pick') < resumed.at)
  for (const kind of ['intro', 'yesterday', 'warmup', 'consent']) assert.equal(kinds(resumed).includes(kind), false)
  const full = { items: [answered(1), answered(2)], firstKey: null }
  assert.equal(flow.current(flow.resumeFlow(full, ctx())).kind, 'budget')
  assert.equal(flow.current(flow.resumeFlow({ ...full, firstKey: 't:2' }, ctx())).kind, 'first')
  const skipDeferred = { items: [item(1, { deferred: true }), answered(2)], firstKey: null }
  assert.equal(flow.current(flow.resumeFlow(skipDeferred, ctx())).kind, 'budget')
  const time = { items: [answered(1, { plannedMinutes: null })], firstKey: null }
  assert.equal(kinds(flow.resumeFlow(time, ctx()))[flow.resumeFlow(time, ctx()).at], 'time:t:1')
})

test('다시 정하기는 고르기부터', () => {
  const draft = { items: [answered(1), answered(2)], firstKey: 't:1' }
  const reopened = flow.reopenFlow(draft, ctx())
  assert.equal(flow.current(reopened).kind, 'pick')
  const fromPick = flow.afterPick({ steps: [{ kind: 'pick' }], at: 0, shownProgress: 0, picked: false, preselectedCount: 3 }, draft, ctx())
  assert.deepEqual(kinds(reopened), kinds(fromPick))
})

test('기록 항목을 초안으로', () => {
  const catalog = [entry(4, { importance: 8, deadlineDate: '2026-11-30', defaultMinutes: 90, calibrationFactor: 1.2, taskVersion: 3 })]
  const draft = flow.draftFromOpening(
    [record(9, 1, { plannedMinutes: 45, impact: '왜', impactSource: 'HISTORY' }), record(4, 0), record(7, 2)],
    't:4',
    catalog,
    TODAY,
    ZONE,
  )
  assert.deepEqual(plain(draft.items.map((i) => i.key)), ['t:4', 't:9', 't:7'])
  assert.deepEqual(
    plain(draft.items[0]),
    item(4, { title: '제목4', importance: 8, deadlineDate: '2026-11-30', defaultMinutes: 90, calibrationFactor: 1.2, taskVersion: 3 }),
  )
  assert.deepEqual(
    plain(draft.items[1]),
    item(9, { title: '제목9', importance: null, defaultMinutes: 45, plannedMinutes: 45, impact: '왜', impactSource: 'HISTORY' }),
  )
  assert.equal(draft.items[2].defaultMinutes, 60)
  assert.equal(draft.firstKey, 't:4')
  const schedule = flow.draftFromOpening(
    [record(null, 0, { scheduleId: 70, taskTitle: '회의', plannedMinutes: 30, plannedStart: '2026-11-30T01:00:00Z', scheduleOrigin: 'EXISTING', scheduleState: 'NOT_STARTED' })],
    's:70',
    [],
    TODAY,
    ZONE,
  )
  assert.deepEqual(
    plain(schedule.items),
    [sched(70, { title: '회의', defaultMinutes: 30, plannedMinutes: 30, origin: 'EXISTING', scheduleState: 'NOT_STARTED' })],
    '일정 항목은 일정 키이고 시작은 scheduleStart에 둔다',
  )
  assert.equal(schedule.firstKey, 's:70')
  const broken = flow.draftFromOpening([record(null, 0)], null, [], TODAY, ZONE)
  assert.deepEqual(plain(broken.items), [], '가리키는 것이 없는 항목은 버린다')
})

test('단계 세기는 진행 어림과 같고 마무리에서 N = M', () => {
  const start = flow.startFlow(ctx({ preselectedCount: 3 }))
  assert.deepEqual(plain(flow.stepCountOf(start)), { n: 1, m: 17 })
  const draft = { items: [item(1), item(2), item(3)], firstKey: null }
  let f = flow.afterPick(advanceTo(start, 'pick'), draft, ctx())
  assert.deepEqual(plain(flow.stepCountOf(f)), { n: 3, m: 17 })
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
  assert.equal(flow.previousIndex(flow.startFlow(ctx()), { items: [], firstKey: null }), null)
  const draft = { items: [item(1)], firstKey: null }
  const resumed = flow.resumeFlow(draft, ctx())
  assert.equal(kinds(resumed)[resumed.at], 'why:t:1')
  const back = flow.goBack(resumed, draft)
  assert.equal(flow.current(back).kind, 'pick')
  assert.equal(flow.previousIndex(back, draft), null)
})

test('할 일마다의 단계를 한 칸씩 돌아간다', () => {
  const draft = { items: [item(1), item(2)], firstKey: null }
  let f = at(pickedFlow(draft), 'why:t:2')
  const seen = []
  while (flow.previousIndex(f, draft) !== null) {
    f = flow.goBack(f, draft)
    seen.push(kinds(f)[f.at])
  }
  assert.deepEqual(seen, ['when:t:1', 'time:t:1', 'done:t:1', 'why:t:1', 'pick', 'intro'])
})

test('미룬 일의 단계와 동의는 건너뛴다', () => {
  const draft = { items: [item(1), item(2), item(3, { deferred: true })], firstKey: null }
  const atBudget = at(pickedFlow({ items: [item(1), item(2), item(3)], firstKey: null }, { askConsent: true }), 'budget')
  assert.equal(kinds(flow.goBack(atBudget, draft))[flow.goBack(atBudget, draft).at], 'when:t:2')
  const atWhy = at(pickedFlow({ items: [item(1), item(2), item(3)], firstKey: null }, { askConsent: true }), 'why:t:1')
  const back = flow.goBack(atWhy, draft)
  assert.equal(flow.current(back).kind, 'pick')
  const first = at(atBudget, 'first')
  assert.equal(kinds(flow.goBack(first, draft))[flow.goBack(first, draft).at], 'budget')
})

test('마무리에서는 돌아가지 않는다', () => {
  const draft = { items: [item(1)], firstKey: null }
  const finish = advanceTo(pickedFlow(draft), 'finish')
  assert.equal(flow.previousIndex(finish, draft), null)
  assert.equal(flow.goBack(finish, draft), finish)
})

test('돌아가면 막대와 단계 세기가 줄고, 다시 앞으로 가면 끼워 넣기 규칙대로', () => {
  const draft = { items: [item(1), item(2)], firstKey: null }
  const f = at(pickedFlow(draft), 'why:t:2')
  const p2 = flow.progressOf(f)
  const back = flow.goBack(f, draft)
  assert.ok(flow.progressOf(back) < p2)
  assert.equal(flow.stepCountOf(back).n, flow.stepCountOf(f).n - 1)
  assert.equal(flow.progressOf(flow.advance(back)), p2)
})

test('돌아가도 입력을 바꾸지 않는다', () => {
  const draft = { items: [item(1), item(2)], firstKey: null }
  const f = at(pickedFlow(draft), 'why:t:2')
  const before = plain(f)
  const draftBefore = plain(draft)
  flow.goBack(f, draft)
  assert.deepEqual(plain(f), before)
  assert.deepEqual(plain(draft), draftBefore)
})

// ---- 미룰 일을 회원이 고른다 ----

const draftOf = (items, firstKey = null) => ({ items, firstKey })
const budgetFlow = (draft, extra = {}) => advanceTo(flow.afterPick(flow.startFlow(ctx()), draft, ctx(extra)), 'budget')

test('처음에는 아무것도 켜지 않고 이미 미룬 일만 켜진다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true }), answered(3)])
  const rows = flow.budgetRows(draft, flow.deferredKeys(draft))
  assert.deepEqual(rows.map((r) => r.deferred), [false, true, false])
  assert.deepEqual(rows.map((r) => r.locked), [false, false, false])
  assert.deepEqual(rows.map((r) => r.key), ['t:1', 't:2', 't:3'])
})

test('여럿을 켜고 끄며 막대는 켜진 줄을 뺀다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  let ids = flow.toggleDefer(draft, [], 't:1')
  ids = flow.toggleDefer(draft, ids, 't:3')
  assert.deepEqual(plain(ids), ['t:1', 't:3'])
  assert.deepEqual(plain(flow.budgetWith(draft, ids, 120)), { total: 60, remaining: 120, over: 0, fits: true })
  assert.deepEqual(plain(flow.toggleDefer(draft, ids, 't:1')), ['t:3'])
})

test('마지막 한 줄은 켤 수 없다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  const rows = flow.budgetRows(draft, ['t:1', 't:2'])
  assert.equal(rows[2].locked, true)
  assert.equal(rows[0].locked, false)
  assert.deepEqual(plain(flow.toggleDefer(draft, ['t:1', 't:2'], 't:3')), ['t:1', 't:2'])
})

test('미루면 그 일의 남은 단계를 지우고 다시 넘쳐도 오늘 가능한가를 끼우지 않는다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  const f = budgetFlow(draft)
  const out = flow.applyDeferrals(f, draft, ['t:3'])
  assert.equal(out.draft.items[2].deferred, true)
  assert.equal(kinds(out.flow).filter((k) => k === 'budget').length, kinds(f).filter((k) => k === 'budget').length)
  assert.equal(out.flow.at, f.at)
  // 남은 60분에 세 일 180분이어도 끼우지 않는다
  assert.equal(flow.budgetWith(out.draft, [], 60).fits, false)
  assert.equal(kinds(out.flow).filter((k) => k === 'budget').length, 1)
})

test('첫 순서를 미루면 비운다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)], 't:3')
  const f = budgetFlow(draft)
  assert.equal(flow.applyDeferrals(f, draft, ['t:3']).draft.firstKey, null)
  assert.equal(flow.applyDeferrals(f, draft, ['t:2']).draft.firstKey, 't:3')
})

test('다시 넣은 일의 빈 답을 묻는다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true, plannedMinutes: null }), answered(3)])
  const f = budgetFlow(draft)
  const out = flow.applyDeferrals(f, draft, [])
  assert.equal(out.draft.items[1].deferred, false)
  assert.deepEqual(kinds(out.flow).slice(out.flow.at + 1, out.flow.at + 3), ['time:t:2', 'budget'])
  const full = draftOf([answered(1), answered(2, { deferred: true }), answered(3)])
  const g = budgetFlow(full)
  assert.equal(flow.applyDeferrals(g, full, []).flow.steps.length, g.steps.length)
  const noStart = draftOf([answered(1), answered(2, { deferred: true, plannedStart: null }), answeredSched(7, { deferred: true, doneCondition: null })])
  const h = budgetFlow(noStart)
  const back = flow.applyDeferrals(h, noStart, [])
  assert.deepEqual(kinds(back.flow).slice(back.flow.at + 1, back.flow.at + 4), ['when:t:2', 'done:s:7', 'budget'], '시각 없는 할 일은 언제, 일정은 어디까지만')
})

test('줄이기는 켜 둔 미루기를 먼저 넣는다', () => {
  const draft = draftOf([answered(1), answered(2), answered(3)])
  const f = budgetFlow(draft)
  const out = flow.applyShrink(f, draft, ['t:1'], 't:3')
  assert.equal(out.draft.items[0].deferred, true)
  assert.equal(kinds({ steps: [flow.current(out.flow)] })[0], 'done:t:3')
  assert.deepEqual(kinds(out.flow).slice(out.flow.at + 1, out.flow.at + 4), ['time:t:3', 'when:t:3', 'budget'])
  assert.ok(flow.progressOf(out.flow) >= flow.progressOf(f))
  const same = flow.applyShrink(f, draft, ['t:3'], 't:3')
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
  assert.equal(flow.deferChanged(draft, ['t:3', 't:2']), false)
  assert.equal(flow.deferChanged(draft, ['t:2']), true)
  assert.equal(flow.deferChanged(draft, []), true)
})

test('미룰 일 고르기는 입력을 바꾸지 않는다', () => {
  const draft = draftOf([answered(1), answered(2, { deferred: true, plannedMinutes: null }), answered(3)], 't:1')
  const f = budgetFlow(draft)
  const before = [plain(f), plain(draft)]
  flow.applyDeferrals(f, draft, ['t:1'])
  flow.applyShrink(f, draft, [], 't:3')
  assert.deepEqual([plain(f), plain(draft)], before)
})

test('새로 미룬 일의 지금 뒤 단계는 지운다', () => {
  const draft = draftOf([item(1), item(2), item(3)])
  const f = flow.afterPick(flow.startFlow(ctx()), draft, ctx())
  const out = flow.applyDeferrals(f, draft, ['t:3'])
  assert.ok(!kinds(out.flow).includes('why:t:3'))
  assert.ok(!kinds(out.flow).includes('time:t:3'))
  assert.ok(!kinds(out.flow).includes('when:t:3'))
  assert.equal(out.flow.at, f.at)
})

// ---- 일정 기준(ADR-0039): 항목 키, 언제, 일정 항목 ----

test('할_일은_왜_어디까지_얼마나_언제를_묻는다', () => {
  const draft = { items: [item(1), item(2, { kind: 'MOVE' })], firstKey: null }
  const picked = pickedFlow(draft)
  assert.deepEqual(kinds(picked), [
    'intro', 'pick',
    'why:t:1', 'done:t:1', 'time:t:1', 'when:t:1',
    'why:t:2', 'done:t:2', 'time:t:2', 'when:t:2',
    'budget', 'first', 'finish',
  ])
  const seen = []
  let f = at(picked, 'why:t:1')
  for (let i = 0; i < 4; i += 1, f = flow.advance(f)) seen.push(flow.current(f))
  assert.deepEqual(plain(seen), [
    { kind: 'why', key: 't:1' },
    { kind: 'done', key: 't:1' },
    { kind: 'time', key: 't:1' },
    { kind: 'when', key: 't:1' },
  ])
})

test('일정만_고르면_얼마나_언제가_없다', () => {
  const draft = { items: [sched(7), sched(8, { taskId: 3, defaultMinutes: 60 })], firstKey: null }
  const picked = pickedFlow(draft)
  assert.deepEqual(kinds(picked), ['intro', 'pick', 'why:s:7', 'done:s:7', 'why:s:8', 'done:s:8', 'budget', 'first', 'finish'])
  assert.deepEqual(plain(flow.budgetOf(draft, 0)), { total: 0, remaining: 0, over: 0, fits: true }, '넘침도 없다')
  assert.equal(flow.showBudgetList(draft, 0), false)
  const full = { items: [answeredSched(7), answeredSched(8, { taskId: 3 })], firstKey: null }
  assert.equal(flow.current(flow.resumeFlow(full, ctx())).kind, 'budget', '분·시각이 없어도 이어 하기는 오늘 가능한가로')
  const shrunk = flow.applyShrink(at(picked, 'budget'), draft, [], 's:7')
  assert.deepEqual(kinds(shrunk.flow), kinds(picked), '일정은 줄이지 않는다')
})

test('넘침은_할_일의_분만_센다', () => {
  const draft = draftOf([
    item(1, { plannedMinutes: 90 }),
    sched(7, { plannedMinutes: 60 }),
    item(2, { kind: 'MOVE', plannedMinutes: 30 }),
    item(3, { plannedMinutes: 45, deferred: true }),
    sched(8, { taskId: 4, defaultMinutes: 120 }),
  ])
  assert.deepEqual(plain(flow.budgetOf(draft, 100)), { total: 120, remaining: 100, over: 20, fits: false })
  assert.deepEqual(plain(flow.budgetWith(draft, ['t:1', 't:3'], 100)), { total: 30, remaining: 100, over: 0, fits: true })
  assert.deepEqual(plain(flow.budgetWith(draft, ['s:7', 's:8', 't:3'], 100)), { total: 120, remaining: 100, over: 20, fits: false }, '일정을 미뤄도 합계는 그대로')
  assert.deepEqual(
    plain(flow.budgetRows(draft, []).map((r) => [r.key, r.kind, r.minutes])),
    [['t:1', 'NEW', 90], ['s:7', 'SCHEDULE', 60], ['t:2', 'MOVE', 30], ['t:3', 'NEW', 45], ['s:8', 'SCHEDULE', 120]],
    '일정 줄도 미룰 수 있게 보인다',
  )
})

test('후보는_일정이_시작_순서로_먼저_오고_할_일은_서버_순서다', () => {
  const today = todayOf({
    candidates: [
      candidate(3, { preselected: true, taskVersion: 4 }),
      candidate(5, { kind: 'TODAY_SCHEDULE', scheduleId: 50, scheduleStart: '2026-11-30T05:00:00Z', defaultMinutes: 45 }),
      candidate(1, { kind: 'MOVE', scheduleId: 10, scheduleStart: '2026-11-29T01:00:00Z', taskVersion: 2 }),
    ],
    scheduleCandidates: [
      { scheduleId: 70, title: '회의', start: '2026-11-30T06:00:00Z', plannedMinutes: 30, state: 'NOT_STARTED', preselected: true },
      { scheduleId: 71, title: '아침 회의', start: '2026-11-30T00:00:00Z', plannedMinutes: 15, state: 'IN_PROGRESS', preselected: true },
    ],
  })
  const catalog = flow.catalogFromToday(today)
  assert.deepEqual(plain(catalog.map((e) => e.key)), ['s:71', 's:50', 's:70', 't:3', 't:1'])
  assert.deepEqual(plain(catalog[0]), {
    key: 's:71', kind: 'SCHEDULE', taskId: null, scheduleId: 71, taskVersion: null, scheduleStart: '2026-11-30T00:00:00Z',
    title: '아침 회의', importance: null, deadlineDate: null, defaultMinutes: 15, calibrationFactor: null, preselected: true,
  })
  assert.deepEqual(plain(catalog[1]), {
    key: 's:50', kind: 'SCHEDULE', taskId: 5, scheduleId: 50, taskVersion: 1, scheduleStart: '2026-11-30T05:00:00Z',
    title: 'c5', importance: 5, deadlineDate: null, defaultMinutes: 45, calibrationFactor: null, preselected: false,
  })
  assert.deepEqual(plain(catalog[4]), {
    key: 't:1', kind: 'MOVE', taskId: 1, scheduleId: null, taskVersion: 2, scheduleStart: null,
    title: 'c1', importance: 5, deadlineDate: null, defaultMinutes: 60, calibrationFactor: null, preselected: false,
  }, '옮길 할 일은 할 일 항목이다')
  assert.equal(catalog[3].preselected, true)
})

test('다시_정하기에서_만든_일정의_할_일은_할_일_후보다', () => {
  const opening = {
    id: 1, date: TODAY, startedAt: '2026-11-29T23:00:00Z', finishedAt: '2026-11-29T23:10:00Z', firstTaskId: 5, firstScheduleId: null, version: 3,
    items: [
      record(5, 0, { scheduleId: 50, plannedMinutes: 60, plannedStart: '2026-11-30T05:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' }),
      record(6, 1, { scheduleId: 60, plannedMinutes: 30, plannedStart: '2026-11-30T07:00:00Z', scheduleOrigin: 'MOVED', scheduleState: 'NOT_STARTED' }),
    ],
  }
  const today = todayOf({
    opening,
    candidates: [
      candidate(5, { kind: 'TODAY_SCHEDULE', scheduleId: 50, scheduleStart: '2026-11-30T05:00:00Z' }),
      candidate(6, { kind: 'TODAY_SCHEDULE', scheduleId: 60, scheduleStart: '2026-11-30T07:00:00Z' }),
    ],
  })
  const catalog = flow.catalogFromToday(today)
  assert.deepEqual(plain(catalog.map((e) => [e.key, e.kind, e.scheduleId])), [['t:5', 'NEW', null], ['t:6', 'MOVE', null]])
  const draft = flow.draftFromOpening(opening.items, 't:5', catalog, TODAY, ZONE)
  assert.deepEqual(plain(draft.items.map((i) => [i.key, i.kind, i.taskId, i.scheduleId, i.plannedStart, i.origin])), [
    ['t:5', 'NEW', 5, null, '2026-11-30T14:00:00', 'CREATED'],
    ['t:6', 'MOVE', 6, null, '2026-11-30T16:00:00', 'MOVED'],
  ], '만든·옮긴 일정의 시각은 보인 그대로이고 다시 정한다')
  assert.equal(draft.firstKey, 't:5')
  assert.deepEqual(kinds(flow.reopenFlow(draft, ctx())).filter((k) => k.startsWith('when')), ['when:t:5', 'when:t:6'])
})

test('옛_모양_항목의_할_일이_오늘_일정이면_일정_항목이_된다', () => {
  const today = todayOf({
    candidates: [
      candidate(5, { kind: 'TODAY_SCHEDULE', scheduleId: 50, scheduleStart: '2026-11-30T05:00:00Z', defaultMinutes: 45 }),
      candidate(6),
    ],
  })
  const catalog = flow.catalogFromToday(today)
  const draft = flow.draftFromOpening(
    [record(5, 0, { plannedMinutes: 45, impact: '왜5', impactSource: 'TYPED' }), record(6, 1, { plannedMinutes: null })],
    't:5',
    catalog,
    TODAY,
    ZONE,
  )
  assert.deepEqual(plain(draft.items[0]), {
    ...item(5, {
      key: 's:50', kind: 'SCHEDULE', scheduleId: 50, taskVersion: 1, scheduleStart: '2026-11-30T05:00:00Z',
      title: '제목5', defaultMinutes: 45, impact: '왜5', impactSource: 'TYPED',
    }),
  })
  assert.equal(draft.items[0].plannedStart, null, '일정 항목은 시각을 보내지 않는다')
  assert.equal(draft.firstKey, 's:50', '첫 순서도 일정 키로')
  assert.deepEqual(plain([draft.items[1].key, draft.items[1].kind, draft.items[1].scheduleId]), ['t:6', 'NEW', null])
  const resumed = flow.resumeFlow(draft, ctx())
  assert.deepEqual(kinds(resumed).filter((k) => k.endsWith('s:50')), ['why:s:50', 'done:s:50'], '일정 항목은 왜·어디까지만')
  assert.deepEqual(kinds(resumed).filter((k) => k.endsWith('t:6')), ['why:t:6', 'done:t:6', 'time:t:6', 'when:t:6'], '그 밖은 얼마나·언제를 묻는다')
})

test('오늘이_아닌_시각은_비우고_언제를_다시_묻는다', () => {
  const answers = { impact: '왜', impactSource: 'TYPED', doneCondition: '끝', doneConditionSource: 'TYPED', plannedMinutes: 60 }
  const draft = flow.draftFromOpening(
    [
      // 서울 00:00(오늘의 시작)은 UTC로 전날 15:00이다.
      record(2, 0, { ...answers, plannedStart: '2026-11-29T15:00:00Z' }),
      // 서울 전날 10:00: 달력에서 다른 날로 옮긴 것
      record(1, 1, { ...answers, scheduleId: 10, plannedStart: '2026-11-29T01:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' }),
      record(3, 2, { ...answers, plannedStart: '2026-11-30T15:00:00Z' }),
    ],
    null,
    [],
    TODAY,
    ZONE,
  )
  assert.deepEqual(plain(draft.items.map((i) => i.plannedStart)), ['2026-11-30T00:00:00', null, null])
  assert.equal(draft.items[1].plannedMinutes, 60, '분은 그대로')
  const resumed = flow.resumeFlow(draft, ctx())
  assert.equal(kinds(resumed)[resumed.at], 'when:t:1')
})

test('앞_항목_시각을_바꾸면_뒤_항목의_시각이_겹치면_비운다', () => {
  const draft = draftOf([
    item(4, { plannedStart: `${TODAY}T10:15:00`, plannedMinutes: 30 }),
    item(1, { plannedStart: `${TODAY}T10:00:00`, plannedMinutes: 60 }),
    sched(7, { plannedMinutes: 60 }),
    item(2, { plannedStart: `${TODAY}T10:30:00`, plannedMinutes: 30 }),
    item(3, { plannedStart: `${TODAY}T11:00:00`, plannedMinutes: 30 }),
    item(5, { plannedStart: `${TODAY}T09:30:00`, plannedMinutes: 45 }),
    item(6, { plannedStart: `${TODAY}T10:45:00`, plannedMinutes: 30, deferred: true }),
  ])
  const before = plain(draft)
  const next = flow.clearOverlapsAfter(draft, 't:1')
  assert.deepEqual(plain(next.items.map((i) => i.plannedStart)), [
    `${TODAY}T10:15:00`,
    `${TODAY}T10:00:00`,
    null,
    null,
    `${TODAY}T11:00:00`,
    null,
    null,
  ])
  assert.deepEqual(plain(draft), before, '입력은 그대로')
  assert.equal(next.items[2], draft.items[2], '일정 항목은 건드리지 않는다')
  const deferred = draftOf(draft.items.map((i) => (i.key === 't:1' ? { ...i, deferred: true } : i)))
  assert.deepEqual(plain(flow.clearOverlapsAfter(deferred, 't:1')), plain(deferred), '미룬 항목은 칸을 잡지 않는다')
})

test('줄여서_뒤_항목_시각이_지워지면_그_항목의_언제를_다시_묻는다', () => {
  // 첫 항목(10:00~11:00)을 줄여 다시 고르는 길: 뒤 항목(10:30)은 겹쳐 시각이 지워지고, 그 언제는 이미 지나 있다.
  const draft = draftOf([
    answered(1, { plannedStart: `${TODAY}T10:00:00` }),
    answered(2, { plannedStart: `${TODAY}T10:30:00` }),
    answered(3, { plannedStart: `${TODAY}T13:00:00` }),
  ])
  let f = budgetFlow(draft)
  const shrunk = flow.applyShrink(f, draft, [], 't:1')
  f = shrunk.flow
  assert.equal(kinds(f)[f.at], 'done:t:1')
  f = flow.advance(f)
  f = flow.advance(f)
  assert.equal(kinds(f)[f.at], 'when:t:1')
  const after = flow.clearOverlapsAfter({ ...shrunk.draft, items: shrunk.draft.items.map((i) => (i.key === 't:1' ? { ...i, plannedStart: `${TODAY}T10:00:00` } : i)) }, 't:1')
  assert.deepEqual(plain(after.items.map((i) => i.plannedStart)), [`${TODAY}T10:00:00`, null, `${TODAY}T13:00:00`])
  const asked = flow.askClearedWhens(f, shrunk.draft, after)
  assert.equal(kinds(asked)[asked.at], 'when:t:1')
  const next = flow.advance(asked)
  assert.equal(kinds(next)[next.at], 'when:t:2', '지워진 항목의 언제를 바로 다시 묻는다')
  assert.equal(kinds(flow.advance(next))[flow.advance(next).at], 'budget', '그 뒤에 오늘 가능한가')
  assert.equal(kinds(asked).filter((k) => k === 'when:t:3').length, 1, '지워지지 않은 항목은 더하지 않는다')
  // 언제가 아직 앞에 남아 있으면(되돌아가 고친 경우) 끼우지 않는다.
  const early = flow.afterPick(flow.startFlow(ctx()), draft, ctx())
  const at = early.steps.findIndex((s) => s.kind === 'when' && s.key === 't:1')
  const same = flow.askClearedWhens({ ...early, at }, draft, after)
  assert.deepEqual(kinds(same), kinds(early))
  assert.equal(flow.hasUntimedTask(after), true)
  assert.equal(flow.hasUntimedTask(draft), false)
})

test('되돌아가_다시_겹쳐도_언제를_두_번_묻지_않는다', () => {
  const draft = draftOf([
    answered(1, { plannedStart: `${TODAY}T10:00:00` }),
    answered(2, { plannedStart: `${TODAY}T10:30:00` }),
  ])
  const cleared = flow.clearOverlapsAfter(draft, 't:1')
  const f = budgetFlow(draft)
  const first = flow.askClearedWhens(f, draft, cleared)
  assert.equal(kinds(first).filter((k) => k === 'when:t:2').length, 2, '처음 지워지면 하나를 끼운다')
  // 끼운 t:2의 언제에 답하고(그 칸에 다시 시각이 들어옴) 앞의 t:1 언제로 되돌아가 다시 겹치게 고친다.
  const back = flow.goTo(first, kinds(first).indexOf('when:t:1'))
  const again = flow.askClearedWhens(back, { ...draft, items: draft.items.map((i) => (i.key === 't:2' ? { ...i, plannedStart: `${TODAY}T10:30:00` } : i)) }, cleared)
  assert.equal(kinds(again).filter((k) => k === 'when:t:2').length, 2, '이미 앞에 있는 언제는 더하지 않는다')
})

test('이어_하기는_시각이_없는_첫_항목의_언제로_간다', () => {
  const draft = draftOf([answered(1), answeredSched(7), answered(2, { plannedStart: null }), answered(3, { plannedStart: null })])
  const resumed = flow.resumeFlow(draft, ctx())
  assert.equal(kinds(resumed)[resumed.at], 'when:t:2')
  assert.deepEqual(plain(flow.current(resumed)), { kind: 'when', key: 't:2' })
})

test('시작한_만든_일정_항목은_일정_항목으로_다시_연다', () => {
  const answers = { impact: '왜', impactSource: 'TYPED', doneCondition: '끝', doneConditionSource: 'TYPED', plannedMinutes: 60 }
  const items = [
    record(5, 0, { ...answers, scheduleId: 50, plannedStart: '2026-11-30T00:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'IN_PROGRESS' }),
    record(6, 1, { ...answers, scheduleId: 60, plannedStart: '2026-11-30T01:00:00Z', scheduleOrigin: 'MOVED', scheduleState: 'SUSPENDED' }),
    record(7, 2, { ...answers, scheduleId: 70, plannedStart: '2026-11-30T02:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'COMPLETED' }),
    record(8, 3, { ...answers, scheduleId: 80, plannedStart: '2026-11-30T05:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' }),
  ]
  const today = todayOf({
    opening: { id: 1, date: TODAY, startedAt: '2026-11-29T23:00:00Z', finishedAt: '2026-11-29T23:10:00Z', firstTaskId: 5, firstScheduleId: null, version: 3, items },
    candidates: [
      candidate(5, { kind: 'TODAY_SCHEDULE', scheduleId: 50, scheduleStart: '2026-11-30T00:00:00Z' }),
      candidate(6, { kind: 'TODAY_SCHEDULE', scheduleId: 60, scheduleStart: '2026-11-30T01:00:00Z' }),
      candidate(8, { kind: 'TODAY_SCHEDULE', scheduleId: 80, scheduleStart: '2026-11-30T05:00:00Z' }),
    ],
  })
  const catalog = flow.catalogFromToday(today)
  assert.deepEqual(plain(catalog.map((e) => e.key)), ['s:50', 's:60', 't:8'], '시작한 일정은 일정 후보, 시작 전 만든 일정은 할 일 후보')
  const draft = flow.draftFromOpening(items, 't:5', catalog, TODAY, ZONE)
  assert.deepEqual(plain(draft.items.map((i) => [i.key, i.kind, i.taskId, i.scheduleId, i.plannedStart, i.origin, i.scheduleState])), [
    ['s:50', 'SCHEDULE', 5, 50, null, 'CREATED', 'IN_PROGRESS'],
    ['s:60', 'SCHEDULE', 6, 60, null, 'MOVED', 'SUSPENDED'],
    ['s:70', 'SCHEDULE', 7, 70, null, 'CREATED', 'COMPLETED'],
    ['t:8', 'NEW', 8, null, '2026-11-30T14:00:00', 'CREATED', 'NOT_STARTED'],
  ])
  assert.equal(draft.items[0].scheduleStart, '2026-11-30T00:00:00Z')
  assert.equal(draft.firstKey, 's:50', '첫 순서도 일정 키를 따라간다')
  const reopened = kinds(flow.reopenFlow(draft, ctx()))
  assert.deepEqual(reopened.filter((k) => k.startsWith('time') || k.startsWith('when')), ['time:t:8', 'when:t:8'], '시작한 일정에는 얼마나·언제가 없다')
})

test('지운_만든_일정_항목은_할_일_항목으로_시각을_지킨다', () => {
  const answers = { impact: '왜', impactSource: 'TYPED', doneCondition: '끝', doneConditionSource: 'TYPED', plannedMinutes: 45 }
  const items = [
    record(5, 0, { ...answers, scheduleId: 50, plannedStart: '2026-11-30T05:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'GONE' }),
    record(6, 1, { ...answers, scheduleId: 60, plannedStart: '2026-11-30T06:00:00Z', scheduleOrigin: 'MOVED', scheduleState: 'GONE' }),
  ]
  const today = todayOf({ opening: { id: 1, date: TODAY, startedAt: '2026-11-29T23:00:00Z', finishedAt: null, firstTaskId: null, firstScheduleId: 60, version: 4, items }, candidates: [candidate(5), candidate(6)] })
  const catalog = flow.catalogFromToday(today)
  const draft = flow.draftFromOpening(items, flow.firstKeyOf(today.opening), catalog, TODAY, ZONE)
  assert.deepEqual(plain(draft.items.map((i) => [i.key, i.kind, i.scheduleId, i.plannedStart, i.plannedMinutes, i.origin])), [
    ['t:5', 'NEW', null, '2026-11-30T14:00:00', 45, 'CREATED'],
    ['t:6', 'MOVE', null, '2026-11-30T15:00:00', 45, 'MOVED'],
  ])
  assert.equal(draft.firstKey, 't:6', '지운 일정의 첫 순서는 할 일 키로')
  assert.equal(flow.current(flow.resumeFlow(draft, ctx())).kind, 'first', '시각이 있으니 언제를 다시 묻지 않는다')
})

test('지운_만든_일정의_할_일에_새_오늘_일정이_생기면_일정_항목이다', () => {
  const answers = { impact: '왜', impactSource: 'TYPED', doneCondition: '끝', doneConditionSource: 'TYPED', plannedMinutes: 45 }
  const items = [
    record(5, 0, { ...answers, scheduleId: 50, plannedStart: '2026-11-30T05:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'GONE' }),
    record(6, 1, { ...answers, scheduleId: 60, plannedStart: '2026-11-30T06:00:00Z', scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' }),
  ]
  const today = todayOf({
    opening: { id: 1, date: TODAY, startedAt: '2026-11-29T23:00:00Z', finishedAt: '2026-11-29T23:10:00Z', firstTaskId: 5, firstScheduleId: null, version: 3, items },
    candidates: [
      // 지운 일정 대신 달력에서 새로 만든 오늘 일정
      candidate(5, { kind: 'TODAY_SCHEDULE', scheduleId: 55, scheduleStart: '2026-11-30T08:00:00Z' }),
      candidate(6, { kind: 'TODAY_SCHEDULE', scheduleId: 60, scheduleStart: '2026-11-30T06:00:00Z' }),
    ],
  })
  const catalog = flow.catalogFromToday(today)
  assert.deepEqual(plain(catalog.map((e) => [e.key, e.kind])), [['s:55', 'SCHEDULE'], ['t:6', 'NEW']], '같은 일정이고 시작 전일 때만 할 일 후보')
  const draft = flow.draftFromOpening(items, 't:5', catalog, TODAY, ZONE)
  assert.deepEqual(plain(draft.items.map((i) => [i.key, i.kind, i.scheduleId, i.plannedStart])), [
    ['s:55', 'SCHEDULE', 55, null],
    ['t:6', 'NEW', null, '2026-11-30T15:00:00'],
  ], '목록과 초안의 키가 같다')
  assert.equal(draft.firstKey, 's:55')
})

test('고르기는_여덟_개까지', () => {
  // 서버(R2)는 항목을 8개(MAX_ITEMS)까지 받는다. 고르지 않아도 남는 미룬 항목도 센다.
  assert.equal(flow.MAX_ITEMS, 8)
  const keys = (n) => Array.from({ length: n }, (_, i) => `t:${i + 1}`)
  const empty = { items: [], firstKey: null }
  assert.deepEqual(plain(flow.togglePick(empty, keys(7), 't:8')), keys(8), '여덟째는 고른다')
  assert.deepEqual(plain(flow.togglePick(empty, keys(8), 't:9')), keys(8), '아홉째는 고르지 않는다')
  assert.deepEqual(plain(flow.togglePick(empty, keys(8), 't:3')), keys(8).filter((k) => k !== 't:3'), '가득 차도 뺄 수는 있다')
  assert.equal(flow.pickFull(empty, keys(7)), false)
  assert.equal(flow.pickFull(empty, keys(8)), true)
  const withDeferred = { items: [item(20, { deferred: true })], firstKey: null }
  assert.equal(flow.pickFull(withDeferred, keys(7)), true, '남는 미룬 항목도 센다')
  assert.equal(flow.pickFull(withDeferred, [...keys(6), 't:20']), false, '다시 고른 미룬 항목은 한 번만 센다')
  assert.deepEqual(plain(flow.togglePick(withDeferred, keys(7), 't:8')), keys(7))
})
