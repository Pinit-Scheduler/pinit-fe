import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const steps = load('src/features/day-opening/model/steps.ts')
const planModel = load('src/features/day-opening/model/plan.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const TASK_ASKS = ['WHY', 'DONE', 'TIME', 'WHEN']
const SCHEDULE_ASKS = ['WHY', 'DONE']

/** 서버 계획 항목. key `t:<id>`·`s:<id>`. */
const item = (key, extra = {}) => {
  const id = Number(key.slice(2))
  const task = key.startsWith('t:')
  return {
    key,
    itemId: null,
    kind: task ? 'NEW' : 'SCHEDULE',
    taskId: task ? id : null,
    scheduleId: task ? null : id,
    taskVersion: null,
    title: key,
    importance: 5,
    deadlineDate: null,
    impact: null,
    impactSource: null,
    doneCondition: null,
    doneConditionSource: null,
    plannedMinutes: null,
    defaultMinutes: 60,
    minutes: 60,
    plannedStart: null,
    scheduleStart: null,
    deferred: false,
    deferrable: true,
    asks: task ? TASK_ASKS : SCHEDULE_ASKS,
    missing: [],
    ...extra,
  }
}
const ctx = { hasYesterday: false, hasWarmup: false, askConsent: true, preselectedCount: 2 }
const kinds = (flow) => plain(flow.steps.map((step) => (step.key ? `${step.kind} ${step.key}` : step.kind)))
const picked = (plan, context = ctx) => steps.afterPick(steps.startFlow(context), plan, context)

test('고른_뒤_단계는_서버_asks와_고정된_꼬리다', () => {
  const plan = { items: [item('t:1'), item('s:2'), item('t:3', { deferred: true })] }
  const flow = picked(plan)
  assert.deepEqual(kinds(flow), [
    'intro', 'pick', 'consent',
    'why t:1', 'done t:1', 'time t:1', 'when t:1',
    'why s:2', 'done s:2',
    'budget', 'first', 'finish',
  ])
  assert.equal(flow.at, flow.steps.findIndex((step) => step.kind === 'pick') + 1)
  assert.equal(flow.picked, true)
  assert.deepEqual(plain(steps.current(flow)), { kind: 'consent' })
  const noConsent = picked(plan, { ...ctx, askConsent: false })
  assert.equal(kinds(noConsent)[2], 'why t:1')
  assert.deepEqual(plain(steps.current(noConsent)), { kind: 'why', key: 't:1' })
  // 서버 asks 그대로: 얼마나를 묻지 않는 항목은 그 단계가 없다.
  assert.deepEqual(kinds(picked({ items: [item('t:1', { asks: ['WHY', 'WHEN'] })] }, { ...ctx, askConsent: false })).slice(2, 4), ['why t:1', 'when t:1'])
})

test('서버_단계_이름은_흐름_단계로_바뀐다', () => {
  assert.deepEqual(plain(steps.stepOf('t:1', 'WHY')), { kind: 'why', key: 't:1' })
  assert.deepEqual(plain(steps.stepOf('t:1', 'DONE')), { kind: 'done', key: 't:1' })
  assert.deepEqual(plain(steps.stepOf('s:2', 'TIME')), { kind: 'time', key: 's:2' })
  assert.deepEqual(plain(steps.stepOf('t:1', 'WHEN')), { kind: 'when', key: 't:1' })
  assert.deepEqual(plain(steps.stepOf(null, 'BUDGET')), { kind: 'budget' })
  assert.deepEqual(plain(steps.stepOf(null, 'FIRST')), { kind: 'first' })
})

test('이어_하기는_resume의_단계로_간다', () => {
  const items = [item('t:1'), item('s:2')]
  const at = (resume) => steps.current(steps.resumeFlow({ items, resume }, ctx))
  assert.deepEqual(plain(at({ key: 't:1', step: 'WHEN' })), { kind: 'when', key: 't:1' })
  assert.deepEqual(plain(at({ key: null, step: 'FIRST' })), { kind: 'first' })
  assert.deepEqual(plain(at({ key: null, step: 'BUDGET' })), { kind: 'budget' })
  assert.deepEqual(plain(at(null)), { kind: 'pick' })
  const flow = steps.resumeFlow({ items, resume: { key: 's:2', step: 'DONE' } }, ctx)
  assert.equal(flow.picked, true)
  assert.deepEqual(kinds(flow), ['pick', 'why t:1', 'done t:1', 'time t:1', 'when t:1', 'why s:2', 'done s:2', 'budget', 'first', 'finish'])
})

test('끝낸_날은_고르기부터_다시_연다', () => {
  const flow = steps.reopenFlow({ items: [item('t:1')] }, ctx)
  assert.equal(flow.at, 0)
  assert.deepEqual(plain(steps.current(flow)), { kind: 'pick' })
  assert.equal(flow.steps.length, 8)
})

test('다시_묻기는_지금_뒤에_끼우고_이미_뒤에_있는_것은_건너뛴다', () => {
  const plan = { items: [item('t:1'), item('t:2')] }
  const flow = picked(plan, { ...ctx, askConsent: false })
  const budget = steps.goTo(flow, steps.indexOf(flow, 'budget'))
  const reask = [
    { key: 't:1', step: 'DONE' },
    { key: 't:1', step: 'TIME' },
    { key: 't:1', step: 'WHEN' },
    { key: null, step: 'BUDGET' },
  ]
  const inserted = steps.insertReask(budget, reask)
  assert.deepEqual(kinds(inserted).slice(inserted.at), ['budget', 'done t:1', 'time t:1', 'when t:1', 'budget', 'first', 'finish'])
  assert.equal(inserted.at, budget.at)

  const when = steps.goTo(flow, steps.indexOf(flow, 'when', 't:1'))
  const same = steps.insertReask(when, [{ key: 't:2', step: 'WHEN' }])
  assert.deepEqual(kinds(same), kinds(when))
  assert.deepEqual(plain(same.steps), plain(when.steps))
  // 이미 뒤에 있는 것만 건너뛰고 나머지는 끼운다.
  const mixed = steps.insertReask(when, [{ key: 't:2', step: 'WHEN' }, { key: null, step: 'FIRST' }])
  assert.equal(kinds(mixed).length, kinds(when).length)
  const fresh = steps.insertReask(when, [{ key: 't:1', step: 'WHY' }])
  assert.deepEqual(kinds(fresh).slice(fresh.at, fresh.at + 3), ['when t:1', 'why t:1', 'why t:2'])
  assert.equal(steps.insertReask(when, []), when)
})

test('앞뒤로_갈_때_미룬_항목과_없는_항목의_단계는_건너뛴다', () => {
  const full = { items: [item('t:1'), item('t:2'), item('t:3')] }
  const flow = picked(full, { ...ctx, askConsent: false })
  const afterWhen1 = steps.goTo(flow, steps.indexOf(flow, 'when', 't:1'))
  const deferred = { items: [item('t:1'), item('t:2', { deferred: true }), item('t:3')] }
  assert.deepEqual(plain(steps.current(steps.advance(afterWhen1, deferred))), { kind: 'why', key: 't:3' })
  assert.deepEqual(plain(steps.current(steps.advance(afterWhen1, full))), { kind: 'why', key: 't:2' })
  // 계획에서 없어진 항목도 건너뛴다.
  const gone = { items: [item('t:1'), item('t:3')] }
  assert.deepEqual(plain(steps.current(steps.advance(afterWhen1, gone))), { kind: 'why', key: 't:3' })

  const atWhy3 = steps.goTo(flow, steps.indexOf(flow, 'why', 't:3'))
  assert.equal(steps.previousIndex(atWhy3, deferred), steps.indexOf(flow, 'when', 't:1'))
  assert.deepEqual(plain(steps.current(steps.goBack(atWhy3, deferred))), { kind: 'when', key: 't:1' })
  assert.deepEqual(plain(steps.current(steps.goBack(atWhy3, full))), { kind: 'when', key: 't:2' })
  assert.deepEqual(plain(steps.current(steps.goBack(atWhy3, gone))), { kind: 'when', key: 't:1' })
  // 끝에서는 더 가지 않고, 마무리·맨 앞에서는 돌아가지 않는다.
  const finish = steps.goTo(flow, steps.indexOf(flow, 'finish'))
  assert.equal(steps.advance(finish, full).at, finish.at)
  assert.equal(steps.previousIndex(finish, full), null)
  assert.equal(steps.goBack(finish, full), finish)
  assert.equal(steps.previousIndex(steps.startFlow(ctx), full), null)
  // 동의 단계는 돌아갈 때 건너뛴다.
  const consent = picked(full)
  const why1 = steps.advance(consent, full)
  assert.deepEqual(plain(steps.current(why1)), { kind: 'why', key: 't:1' })
  assert.deepEqual(plain(steps.current(steps.goBack(why1, full))), { kind: 'pick' })
})

test('계산의_focus는_지금_항목과_단계이고_저장의_focus는_다음이_같은_항목의_얼마나_언제일_때만_단계를_싣는다', () => {
  const t1 = item('t:1')
  const s2 = item('s:2')
  assert.deepEqual(plain(steps.focusNow({ kind: 'time', key: 't:1' }, t1)), { taskId: 1, scheduleId: null, step: 'TIME' })
  assert.deepEqual(plain(steps.focusNow({ kind: 'when', key: 't:1' }, t1)), { taskId: 1, scheduleId: null, step: 'WHEN' })
  assert.deepEqual(plain(steps.focusNow({ kind: 'why', key: 's:2' }, s2)), { taskId: null, scheduleId: 2, step: null })
  assert.deepEqual(plain(steps.focusNow({ kind: 'done', key: 't:1' }, t1)), { taskId: 1, scheduleId: null, step: null })
  for (const step of [{ kind: 'pick' }, { kind: 'budget' }, { kind: 'first' }, { kind: 'finish' }]) {
    assert.equal(steps.focusNow(step, t1), undefined)
  }
  assert.equal(steps.focusNow({ kind: 'time', key: 't:1' }, undefined), undefined)

  const plan = { items: [t1, item('t:2'), s2] }
  const flow = picked(plan, { ...ctx, askConsent: false })
  const on = (kind, key) => steps.goTo(flow, steps.indexOf(flow, kind, key))
  assert.deepEqual(plain(steps.focusAfter(on('done', 't:1'), t1)), { taskId: 1, scheduleId: null, step: 'TIME' })
  assert.deepEqual(plain(steps.focusAfter(on('time', 't:1'), t1)), { taskId: 1, scheduleId: null, step: 'WHEN' })
  assert.deepEqual(plain(steps.focusAfter(on('when', 't:1'), t1)), { taskId: 1, scheduleId: null, step: null })
  assert.deepEqual(plain(steps.focusAfter(on('why', 't:1'), t1)), { taskId: 1, scheduleId: null, step: null })
  assert.deepEqual(plain(steps.focusAfter(on('done', 's:2'), s2)), { taskId: null, scheduleId: 2, step: null })
  assert.equal(steps.focusAfter(on('budget'), undefined), undefined)
  assert.equal(steps.focusAfter(on('first'), t1), undefined)
  assert.equal(steps.focusAfter(on('pick'), undefined), undefined)
})

test('옮긴_단계_함수는_steps_모듈에_있다', () => {
  for (const name of ['startFlow', 'current', 'goTo', 'progressOf', 'stepCountOf', 'taskKey', 'scheduleKey']) {
    assert.equal(typeof steps[name], 'function', name)
  }
  assert.equal(steps.taskKey(1), 't:1')
  assert.equal(steps.scheduleKey(2), 's:2')
  const flow = picked({ items: [item('t:1')] }, { ...ctx, askConsent: false })
  assert.deepEqual(plain(steps.stepCountOf(flow)), { n: 3, m: 9 })
  assert.equal(steps.progressOf(flow), Math.round((2 / 8) * 100))
})

// ---- 단계 이동과 진행 막대(FE에 남는 것) ----

/** 서버 단계 이름까지 앞으로 간다. 닿지 못하면 실패한다. */
const forwardTo = (flow, plan, label) => {
  let next = flow
  while (kinds(next)[next.at] !== label) {
    const after = steps.advance(next, plan)
    assert.notEqual(after.at, next.at, `${label}에 닿지 못했다`)
    next = after
  }
  return next
}
const noConsent = (extra = {}) => ({ ...ctx, askConsent: false, preselectedCount: 3, ...extra })

test('처음_단계는_어제와_몸풀기를_있을_때만_넣는다', () => {
  assert.deepEqual(kinds(steps.startFlow(noConsent({ hasYesterday: true, hasWarmup: true }))), ['intro', 'yesterday', 'warmup', 'pick'])
  const start = steps.startFlow(noConsent())
  assert.deepEqual(kinds(start), ['intro', 'pick'])
  assert.equal(start.at, 0)
  assert.equal(start.picked, false)
  assert.deepEqual(plain(steps.current(start)), { kind: 'intro' })
})

test('다시_고르면_뒤쪽을_새로_만든다', () => {
  const once = picked({ items: [item('t:1'), item('t:2')] }, noConsent())
  const back = steps.goTo(once, steps.indexOf(once, 'pick'))
  const twice = steps.afterPick(back, { items: [item('t:3')] }, noConsent())
  assert.deepEqual(kinds(twice), ['intro', 'pick', 'why t:3', 'done t:3', 'time t:3', 'when t:3', 'budget', 'first', 'finish'])
  assert.deepEqual(plain(steps.current(twice)), { kind: 'why', key: 't:3' })
})

test('고르기_전_막대는_어림한다', () => {
  const start = steps.startFlow(noConsent({ hasWarmup: true, preselectedCount: 3 }))
  assert.equal(steps.progressOf(start), 0)
  // 단계 3개(시작·몸풀기·고르기) + 미리 고른 셋 × 네 문제 + 오늘 가능한가·첫 순서·마무리 = 분모 17
  assert.equal(steps.progressOf(steps.advance(start, { items: [] })), Math.round((1 / 17) * 100))
  assert.equal(steps.progressOf(steps.advance(start, { items: [] })), 6)
  // 미리 고른 것이 없으면 어림이 짧다: 분모 2 + 0 + 3 = 5
  const none = steps.startFlow(noConsent({ hasWarmup: true, preselectedCount: 0 }))
  assert.equal(steps.progressOf(steps.advance(none, { items: [] })), 20)
  // 고른 뒤에는 어림이 아니라 실제 단계 수로 잰다(동의가 있으면 그것도 센다).
  const plan = { items: [item('t:1')] }
  const withConsent = steps.afterPick(steps.goTo(start, 2), plan, { ...noConsent({ hasWarmup: true }), askConsent: true })
  assert.deepEqual(kinds(withConsent).slice(3, 4), ['consent'])
  // 시작·몸풀기·고르기·동의·네 문제·오늘 가능한가·첫 순서·마무리 = 11단계, 동의(자리 3)는 3 / 10
  assert.equal(withConsent.steps.length, 11)
  assert.equal(steps.progressOf(withConsent), 30)
})

test('단계_세기는_진행_어림과_같고_마무리에서_N_=_M', () => {
  const start = steps.startFlow(noConsent({ preselectedCount: 3 }))
  assert.deepEqual(plain(steps.stepCountOf(start)), { n: 1, m: 17 })
  const plan = { items: [item('t:1'), item('t:2'), item('t:3')] }
  let flow = steps.afterPick(steps.goTo(start, steps.indexOf(start, 'pick')), plan, noConsent())
  assert.deepEqual(plain(steps.stepCountOf(flow)), { n: 3, m: 17 })
  const seen = []
  for (;;) {
    const { n, m } = steps.stepCountOf(flow)
    assert.ok(n <= m)
    assert.equal(m, flow.steps.length, '고른 뒤 M은 단계 수')
    seen.push(n)
    if (steps.current(flow).kind === 'finish') break
    flow = steps.advance(flow, plan)
  }
  assert.deepEqual(seen, Array.from({ length: 15 }, (_, i) => i + 3), '한 칸에 하나씩')
  const last = steps.stepCountOf(flow)
  assert.equal(last.n, last.m)
  assert.equal(steps.progressOf(flow), 100)
})

test('처음과_이어_하기의_고르기에서는_돌아갈_곳이_없다', () => {
  const plan = { items: [item('t:1')], resume: { key: 't:1', step: 'WHY' } }
  assert.equal(steps.previousIndex(steps.startFlow(ctx), plan), null)
  const resumed = steps.resumeFlow(plan, ctx)
  assert.equal(kinds(resumed)[resumed.at], 'why t:1')
  const back = steps.goBack(resumed, plan)
  assert.deepEqual(plain(steps.current(back)), { kind: 'pick' })
  assert.equal(steps.previousIndex(back, plan), null)
  assert.equal(steps.goBack(back, plan), back)
})

test('할_일마다의_단계를_한_칸씩_돌아간다', () => {
  const plan = { items: [item('t:1'), item('t:2')] }
  let flow = forwardTo(picked(plan, noConsent()), plan, 'why t:2')
  const seen = []
  while (steps.previousIndex(flow, plan) !== null) {
    flow = steps.goBack(flow, plan)
    seen.push(kinds(flow)[flow.at])
  }
  assert.deepEqual(seen, ['when t:1', 'time t:1', 'done t:1', 'why t:1', 'pick', 'intro'])
})

test('돌아가면_막대와_단계_세기가_줄고_다시_앞으로_가면_끼워_넣기_규칙대로', () => {
  const plan = { items: [item('t:1'), item('t:2')] }
  const flow = forwardTo(picked(plan, noConsent()), plan, 'why t:2')
  const p2 = steps.progressOf(flow)
  const back = steps.goBack(flow, plan)
  assert.ok(steps.progressOf(back) < p2, '돌아가면 막대가 준다')
  assert.equal(steps.stepCountOf(back).n, steps.stepCountOf(flow).n - 1)
  assert.equal(steps.progressOf(steps.advance(back, plan)), p2, '다시 가면 같은 자리 값')
  // 돌아간 자리에서 다시 묻기를 끼우면 막대는 그 자리 값에서 뒤로 가지 않고, 앞으로 가며 끼운 단계를 밟는다.
  const reasked = steps.insertReask(back, [{ key: 't:1', step: 'WHY' }])
  assert.equal(steps.progressOf(reasked), steps.progressOf(back))
  const next = steps.advance(reasked, plan)
  assert.equal(kinds(next)[next.at], 'why t:1')
  assert.ok(steps.progressOf(next) > steps.progressOf(back))
  assert.equal(kinds(steps.advance(next, plan))[steps.advance(next, plan).at], 'why t:2')
})

test('돌아가도_입력을_바꾸지_않는다', () => {
  const plan = { items: [item('t:1'), item('t:2')] }
  const flow = forwardTo(picked(plan, noConsent()), plan, 'why t:2')
  const before = plain(flow)
  const planBefore = plain(plan)
  steps.goBack(flow, plan)
  steps.advance(flow, plan)
  steps.insertReask(flow, [{ key: 't:1', step: 'WHY' }])
  assert.deepEqual(plain(flow), before)
  assert.deepEqual(plain(plan), planBefore)
})

test('줄이기_다시_묻기를_두_번_끼워도_막대는_뒤로_가지_않는다', () => {
  const plan = { items: [item('t:1'), item('t:2')] }
  let flow = steps.afterPick(steps.goTo(steps.startFlow(noConsent({ hasWarmup: true })), 2), plan, noConsent({ hasWarmup: true }))
  const seen = [steps.progressOf(flow)]
  const step = (next) => {
    flow = next
    seen.push(steps.progressOf(flow))
  }
  const shrink = [
    { key: 't:2', step: 'DONE' },
    { key: 't:2', step: 'TIME' },
    { key: 't:2', step: 'WHEN' },
    { key: null, step: 'BUDGET' },
  ]
  while (steps.current(flow).kind !== 'budget') step(steps.advance(flow, plan))
  const atBudget = steps.progressOf(flow)
  step(steps.insertReask(flow, shrink))
  assert.equal(kinds(flow)[flow.at], 'budget', '끼워도 지금 자리는 그대로')
  // 단계가 늘어 그 자리의 실제 비율은 줄지만(8 / 13 < 8 / 9) 보이는 막대는 그대로다.
  assert.equal(steps.progressOf(flow), atBudget)
  assert.ok(Math.round((flow.at / (flow.steps.length - 1)) * 100) < atBudget)
  step(steps.advance(flow, plan))
  assert.equal(kinds(flow)[flow.at], 'done t:2', '줄이기 다음은 그 일의 어디까지')
  step(steps.advance(flow, plan))
  assert.equal(kinds(flow)[flow.at], 'time t:2')
  step(steps.advance(flow, plan))
  assert.equal(kinds(flow)[flow.at], 'when t:2')
  step(steps.advance(flow, plan))
  assert.equal(steps.current(flow).kind, 'budget')
  step(steps.insertReask(flow, shrink))
  assert.deepEqual(kinds(flow).slice(flow.at, flow.at + 5), ['budget', 'done t:2', 'time t:2', 'when t:2', 'budget'])
  assert.equal(kinds(flow).filter((label) => label === 'done t:2').length, 3)
  assert.equal(kinds(flow).filter((label) => label === 'budget').length, 3)
  while (steps.current(flow).kind !== 'finish') step(steps.advance(flow, plan))
  const beforeFinish = seen.slice(0, -1)
  beforeFinish.forEach((value, i) => {
    if (i > 0) assert.ok(value >= beforeFinish[i - 1], `막대가 뒤로 갔다: ${seen}`)
    assert.ok(value < 100, `마무리 전에 100: ${seen}`)
  })
  assert.equal(seen.at(-1), 100)
})

test('withEdit는_회원이_바꾼_한_칸만_바꾼다', () => {
  const t1 = item('t:1', { plannedMinutes: 30, plannedStart: '2026-11-30T09:00:00' })
  const t2 = item('t:2', { plannedMinutes: 20, plannedStart: '2026-11-30T10:00:00', deferred: false })
  const first = { key: 't:2', taskId: 2, scheduleId: null }
  const plan = { items: [t1, t2], first }

  const minutes = planModel.withEdit(plan, { kind: 'minutes', key: 't:1', minutes: 45 })
  assert.equal(minutes.items[0].plannedMinutes, 45)
  assert.equal(minutes.items[0].plannedStart, '2026-11-30T09:00:00')
  assert.deepEqual(plain(minutes.items[1]), plain(t2))
  assert.deepEqual(plain(minutes.first), plain(first))

  const start = planModel.withEdit(plan, { kind: 'start', key: 't:1', start: '2026-11-30T11:00:00' })
  assert.equal(start.items[0].plannedStart, '2026-11-30T11:00:00')
  assert.equal(start.items[0].plannedMinutes, 30)
  assert.deepEqual(plain(start.items[1]), plain(t2), '다른 항목의 시작은 그대로다')
  assert.deepEqual(plain(start.first), plain(first), '첫 순서도 지우지 않는다')

  const impact = planModel.withEdit(plan, { kind: 'answer', key: 't:2', field: 'impact', text: '이유', source: 'TYPED' })
  assert.equal(impact.items[1].impact, '이유')
  assert.equal(impact.items[1].impactSource, 'TYPED')
  assert.equal(impact.items[1].doneCondition, null)
  assert.equal(impact.items[1].doneConditionSource, null)
  assert.deepEqual(plain(impact.items[0]), plain(t1))
  const done = planModel.withEdit(plan, { kind: 'answer', key: 't:1', field: 'doneCondition', text: '끝', source: 'AI' })
  assert.equal(done.items[0].doneCondition, '끝')
  assert.equal(done.items[0].doneConditionSource, 'AI')
  assert.equal(done.items[0].impact, null)

  const defer = planModel.withEdit(plan, { kind: 'defer', keys: ['t:2'] })
  assert.deepEqual(plain(defer.items.map((entry) => entry.deferred)), [false, true])
  assert.deepEqual(plain(defer.first), plain(first))
  const undefer = planModel.withEdit({ items: defer.items, first }, { kind: 'defer', keys: [] })
  assert.deepEqual(plain(undefer.items.map((entry) => entry.deferred)), [false, false])

  const firstEdit = planModel.withEdit(plan, { kind: 'first', key: 's:3' })
  assert.deepEqual(plain(firstEdit.first), { key: 's:3', taskId: null, scheduleId: 3 })
  assert.deepEqual(plain(firstEdit.items), plain(plan.items))

  assert.equal(planModel.withEdit(plan, null), plan)
  // 입력은 바뀌지 않는다.
  assert.equal(plan.items[0].plannedMinutes, 30)
})

test('키와_참조를_오간다', () => {
  assert.deepEqual(plain(planModel.refOf('t:1')), { taskId: 1, scheduleId: null })
  assert.deepEqual(plain(planModel.refOf('s:2')), { taskId: null, scheduleId: 2 })
  assert.throws(() => planModel.refOf('x:1'))
  const plan = { items: [item('t:1'), item('s:2')] }
  assert.equal(planModel.itemOf(plan, 's:2').key, 's:2')
  assert.equal(planModel.itemOf(plan, 't:9'), undefined)
  assert.equal(planModel.itemOf(plan, undefined), undefined)
})
