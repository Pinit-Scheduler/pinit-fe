import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'
import { hookRunner } from './support/hooks.mjs'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const panel = load('src/features/day-opening/model/planPanel.ts')
const finale = load('src/features/day-opening/model/finale.ts')
const flow = load('src/features/day-opening/model/flow.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const item = (id, extra = {}) => ({
  key: 't:' + id,
  kind: 'NEW',
  taskId: id,
  scheduleId: null,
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
const entry = (id, extra = {}) => {
  const { key, kind, taskId, scheduleId, title, importance, deadlineDate, defaultMinutes, calibrationFactor } = item(id, extra)
  return { key, kind, taskId, scheduleId, title, importance, deadlineDate, defaultMinutes, calibrationFactor }
}
const input = (draft, extra = {}) => ({ zone: 'Asia/Seoul', draft, step: null, pending: null, picking: null, deferPreview: null, remainingMinutes: 200, pinned: false, ...extra })

test('줄은 미루지 않은 항목이고 첫 순서가 맨 앞이다', () => {
  const draft = { items: [item(1), item(2, { deferred: true }), item(3)], firstKey: 't:3' }
  const view = panel.planPanelView(input(draft))
  assert.deepEqual(plain(view.rows.map((r) => r.key)), ['t:3', 't:1'])
  assert.deepEqual(plain(view.rows.map((r) => r.n)), [1, 2])
  assert.deepEqual(plain(view.deferred), [{ key: 't:2', title: 't2' }])
})

test('지금 묻는 줄만 now이고 마무리에는 없다', () => {
  const draft = { items: [item(1), item(2), item(3)], firstKey: 't:3' }
  const view = panel.planPanelView(input(draft, { step: { kind: 'done', key: 't:1' } }))
  assert.equal(view.currentIndex, 1)
  assert.deepEqual(plain(view.rows.map((r) => r.now)), [false, true, false])
  for (const step of [{ kind: 'budget' }, { kind: 'finish' }]) {
    assert.equal(panel.planPanelView(input(draft, { step })).currentIndex, null)
  }
  assert.equal(panel.planPanelView(input(draft, { step: { kind: 'done', key: 't:1' }, pinned: true })).currentIndex, null)
  assert.equal(panel.planPanelView(input(draft, { pinned: true })).pinned, true)
})

test('확인한 왜·끝은 띠가 떠 있을 때만 판에 보인다', () => {
  const step = { kind: 'why', key: 't:1' }
  assert.equal(panel.pendingAnswer(step, { confirmed: false, text: 'a', minutes: null }), null)
  assert.equal(panel.pendingAnswer(step, { confirmed: true, text: '', minutes: null }), null)
  assert.equal(panel.pendingAnswer(null, { confirmed: true, text: 'a', minutes: 30 }), null)
  assert.equal(panel.pendingAnswer({ kind: 'budget' }, { confirmed: true, text: 'a', minutes: 30 }), null)
  const pending = panel.pendingAnswer(step, { confirmed: true, text: 'a', minutes: null })
  assert.deepEqual(plain(pending), { key: 't:1', field: 'impact', text: 'a' })
  assert.deepEqual(plain(panel.pendingAnswer({ kind: 'done', key: 't:2' }, { confirmed: true, text: 'b', minutes: null })), {
    key: 't:2',
    field: 'doneCondition',
    text: 'b',
  })
  const draft = { items: [item(1)], firstKey: null }
  const before = plain(draft)
  const view = panel.planPanelView(input(draft, { step, pending }))
  assert.equal(view.rows[0].impact, 'a')
  assert.deepEqual(plain(draft), before)
})

test('시간 단계에서는 고르는 칩 값이 바로 보인다', () => {
  const pending = panel.pendingAnswer({ kind: 'time', key: 't:1' }, { confirmed: false, text: '', minutes: 45 })
  assert.deepEqual(plain(pending), { key: 't:1', field: 'minutes', minutes: 45 })
  const draft = { items: [item(1)], firstKey: null }
  const view = panel.planPanelView(input(draft, { step: { kind: 'time', key: 't:1' }, pending }))
  assert.equal(view.rows[0].minutes, 45)
  assert.equal(view.selectedMinutes, 45)
})

test('합계는 정한 분만 더하고 미룬 일은 뺀다', () => {
  const draft = {
    items: [item(1, { plannedMinutes: 60 }), item(2), item(3, { plannedMinutes: 30, deferred: true })],
    firstKey: null,
  }
  const view = panel.planPanelView(input(draft))
  assert.equal(view.selectedMinutes, 60)
  assert.equal(view.rows[1].minutes, null)
})

test('시간을 모두 정하면 합계가 budgetOf와 같다', () => {
  const draft = {
    items: [item(1, { plannedMinutes: 45 }), item(2, { plannedMinutes: 90, deferred: true }), item(3, { plannedMinutes: 120 })],
    firstKey: 't:3',
  }
  assert.equal(panel.planPanelView(input(draft)).selectedMinutes, flow.budgetOf(draft, 200).total)
})

test('넘치면 over와 overMinutes', () => {
  const draft = { items: [item(1, { plannedMinutes: 150 }), item(2, { plannedMinutes: 100 })], firstKey: null }
  const view = panel.planPanelView(input(draft))
  assert.equal(view.over, true)
  assert.equal(view.overMinutes, 50)
  assert.equal(view.meter.fill, 250 / (250 * 1.08))
  assert.equal(view.meter.cap, 200 / (250 * 1.08))
  const empty = panel.planPanelView(input({ items: [], firstKey: null }, { remainingMinutes: 0 }))
  assert.deepEqual(plain(empty.meter), { fill: 0, cap: 0 })
  assert.equal(empty.over, false)
})

test('고르기 단계에서는 고르는 차례로 줄이 생기고 저장된 답은 남는다', () => {
  const draft = { items: [item(1, { impact: '이유', plannedMinutes: 30 })], firstKey: null }
  const view = panel.planPanelView(input(draft, { step: { kind: 'pick' }, picking: [entry(5), entry(1)] }))
  assert.deepEqual(plain(view.rows.map((r) => r.key)), ['t:5', 't:1'])
  assert.equal(view.rows[1].impact, '이유')
  assert.equal(view.rows[0].impact, null)
  assert.equal(view.rows[0].minutes, null)
  const empty = panel.planPanelView(input({ items: [], firstKey: null }, { picking: [] }))
  assert.deepEqual(plain(empty.rows), [])
})

test('새로 들어간 칸만 채워졌다고 한다', () => {
  const make = (rows) => ({ ...panel.planPanelView(input({ items: [], firstKey: null })), rows })
  const row = (id, extra = {}) => ({ key: 't:' + id, n: id, title: 't', impact: null, doneCondition: null, minutes: null, now: false, ...extra })
  const a = make([row(1), row(2, { minutes: 45 })])
  assert.deepEqual(plain(panel.filledKeys(null, a)), [])
  const b = make([row(1, { impact: 'a' }), row(2, { minutes: 60 })])
  assert.deepEqual(plain(panel.filledKeys(a, b)), ['t:1:impact', 't:2:minutes'])
  assert.deepEqual(plain(panel.filledKeys(b, b)), [])
})

test('마무리 시간표는 핀 0, 색종이 420, 끝 2820', () => {
  assert.deepEqual(plain(finale.finaleTimeline(false)), [
    { phase: 'pin', atMs: 0 },
    { phase: 'burst', atMs: 420 },
    { phase: 'done', atMs: 2820 },
  ])
})

test('움직임을 줄이면 바로 끝', () => {
  assert.deepEqual(plain(finale.finaleTimeline(true)), [{ phase: 'done', atMs: 0 }])
})

test('핀 자리는 핀 상자 가운데 75% 높이', () => {
  const origin = finale.pinOrigin({ left: 900, top: 100, width: 48, height: 56 }, { left: 0, top: 20, width: 1280, height: 860 })
  assert.deepEqual(plain(origin), { x: 924, y: 122 })
})

test('번호는 550ms부터 120ms씩', () => {
  assert.deepEqual(plain([0, 1, 2].map(finale.numberDelayMs)), [550, 670, 790])
})

const require = createRequire(import.meta.url)
const PlanPanel = (() => {
  const source = readFileSync(new URL('../src/features/day-opening/components/PlanPanel.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: requireFrom({
      react: require('react'),
      'react/jsx-runtime': require('react/jsx-runtime'),
      '../model/finale': finale,
      '../model/format': load('src/features/day-opening/model/format.ts'),
      '../model/labels': load('src/features/day-opening/model/labels.ts'),
      './plan-panel.css': {},
    }),
  })
  return module.exports.default
})()
const drawPanel = (view, props = {}) =>
  renderToStaticMarkup(
    React.createElement(PlanPanel, { view, open: true, onToggle() {}, filled: [], finale: 'idle', reduced: false, pinRef: { current: null }, ...props }),
  )

test('판은 지금 줄·넘침·접힘을 그린다', () => {
  const draft = { items: [item(1, { impact: '면접 준비', plannedMinutes: 60 }), item(2, { plannedMinutes: 30 })], firstKey: null }
  const view = panel.planPanelView(input(draft, { step: { kind: 'done', key: 't:2' }, remainingMinutes: 200 }))
  const out = drawPanel(view)
  assert.equal(out.match(/<li class="day-opening-panel__row/g).length, 2)
  assert.equal(out.match(/day-opening-panel__row is-now/g).length, 1)
  assert.equal(out.match(/aria-current="step"/g).length, 1, '지금 묻는 줄만 aria-current')
  assert.match(out, /<li class="day-opening-panel__row is-now" aria-current="step">/)
  assert.ok(out.includes('· 2개 · 1시간 30분'))
  assert.ok(out.includes('aria-label="오늘 계획"'))
  assert.ok(out.includes('aria-expanded="true"') && out.includes('접기'))
  assert.ok(out.includes('<em>면접 준비</em>'))
  assert.ok(out.includes('끝 ·'), '빈 칸은 이름과 점')
  assert.ok(!out.includes('day-opening-panel__fill is-over'))

  const over = drawPanel(panel.planPanelView(input(draft, { remainingMinutes: 60 })))
  assert.ok(over.includes('day-opening-panel__fill is-over'))

  const closed = drawPanel(view, { open: false })
  assert.ok(closed.includes('aria-expanded="false"') && closed.includes('펼치기'))
  assert.ok(!closed.includes('day-opening-panel is-open'))

  const filled = drawPanel(view, { filled: ['t:1:impact'] })
  assert.equal(filled.match(/is-filled/g).length, 1)
  assert.ok(filled.includes('<span class="is-filled">왜 <em>면접 준비</em></span>'))

  const empty = drawPanel(panel.planPanelView(input({ items: [], firstKey: null })))
  assert.ok(empty.includes('고른 할 일이 여기에 쌓여요.'))
  assert.ok(!empty.includes('<li'))
})

test('PlanPanel은 꽂힌 판에서 핀을 둔다', () => {
  const draft = { items: [item(1, { plannedMinutes: 60 }), item(2, { plannedMinutes: 30 })], firstKey: null }
  const pinned = panel.planPanelView(input(draft, { step: { kind: 'finish' }, pinned: true }))
  const placed = drawPanel(pinned, { finale: 'idle' })
  assert.ok(placed.includes('class="day-opening-panel__pin is-placed"'))
  assert.ok(placed.includes('aria-hidden="true"'))
  assert.match(placed, /<section class="day-opening-panel[^"]*is-final/)
  assert.doesNotMatch(placed, /<section class="[^"]*is-pinned/, '다시 연 날은 판이 눌리지 않는다')
  assert.equal(placed.match(/day-opening-panel__row is-pinned/g).length, 2)
  assert.ok(placed.includes('--day-opening-n-delay:550ms') && placed.includes('--day-opening-n-delay:670ms'))

  const dropping = drawPanel(pinned, { finale: 'pin', reduced: false })
  assert.ok(dropping.includes('class="day-opening-panel__pin is-dropping"'))
  assert.match(dropping, /<section class="[^"]*is-pinned/)
  assert.ok(drawPanel(pinned, { finale: 'burst', reduced: false }).includes('day-opening-panel__pin is-dropping'))
  assert.ok(drawPanel(pinned, { finale: 'done', reduced: false }).includes('day-opening-panel__pin is-placed'))

  const reduced = drawPanel(pinned, { finale: 'pin', reduced: true })
  assert.ok(reduced.includes('class="day-opening-panel__pin is-placed"'))
  assert.doesNotMatch(reduced, /<section class="[^"]*is-pinned/)

  const open = drawPanel(panel.planPanelView(input(draft, { step: { kind: 'time', key: 't:1' } })))
  assert.ok(!open.includes('day-opening-panel__pin'), '꽂히기 전에는 핀이 없다')
  assert.ok(!open.includes('--day-opening-n-delay'))
})

test('폰의 오늘 계획 줄은 마무리에 들어서면 늘 펼친다', () => {
  const h = hookRunner()
  const source = readFileSync(new URL('../src/features/day-opening/hooks/usePlanOpen.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const module = { exports: {} }
  vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom({ react: h.react }) })
  const { usePlanOpen } = module.exports
  let atFinish = false
  const render = () => h.render(() => usePlanOpen(atFinish))

  assert.equal(render()[0], false, '처음에는 접혀 있다')
  render()[1](true)
  assert.equal(render()[0], true, '사용자가 펼친다')
  render()[1](false)
  assert.equal(render()[0], false)
  atFinish = true
  assert.equal(render()[0], true, '마무리에 들어서면 펼친다')
  render()[1](false)
  assert.equal(render()[0], false, '마무리 안에서는 사용자가 접을 수 있다')
  atFinish = false
  assert.equal(render()[0], false, '마무리를 떠나도 그대로')
  atFinish = true
  assert.equal(render()[0], true, '다시 마무리에 들어서면 또 펼친다')

  // 마친 날을 다시 열면 흐름이 처음부터 마무리일 수 있다.
  const revisit = hookRunner()
  const hook = (() => {
    const m = { exports: {} }
    vm.runInNewContext(outputText, { module: m, exports: m.exports, require: requireFrom({ react: revisit.react }) })
    return m.exports.usePlanOpen
  })()
  assert.equal(revisit.render(() => hook(true))[0], true, '마무리로 열린 날도 펼친다')
})

test('같은 화면에서 마무리를 떠났다 다시 마치면 핀을 처음부터 다시 꽂는다', () => {
  const h = hookRunner()
  const source = readFileSync(new URL('../src/features/day-opening/hooks/useFinale.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 } })
  const timers = new Map()
  let nextId = 1
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    setTimeout: (fn, ms) => {
      timers.set(nextId, { fn, ms })
      return nextId++
    },
    clearTimeout: (id) => timers.delete(id),
    require: requireFrom({
      react: h.react,
      '@shared/motion/tokens': { prefersReducedMotion: () => false },
      '../model/finale': finale,
    }),
  })
  const { useFinale } = module.exports
  const refs = { root: { current: null }, pin: { current: null } }
  let active = true
  const render = () => h.render(() => useFinale(active, refs))
  const runAll = () => {
    const due = [...timers.values()].sort((a, b) => a.ms - b.ms)
    timers.clear()
    due.forEach((timer) => timer.fn())
  }

  assert.equal(render().phase, 'pin', '처음 마치면 바로 핀')
  runAll()
  assert.equal(render().phase, 'done')

  active = false
  assert.equal(render().phase, 'idle', '마무리를 떠나면 처음으로')
  assert.equal(timers.size, 0)

  active = true
  assert.equal(render().phase, 'pin', '다시 마치면 다시 꽂는다')
  assert.ok(timers.size > 0, '시간표를 다시 밟는다')
  runAll()
  assert.equal(render().phase, 'done')
})

test('오늘 가능한가에서 켜 둔 줄은 판에서 빠진다', () => {
  const draft = { items: [1, 2, 3].map((id) => item(id, { plannedMinutes: 60 })), firstKey: 't:2' }
  const plainView = panel.planPanelView(input(draft, { step: { kind: 'budget' } }))
  assert.equal(plainView.selectedMinutes, 180)
  const view = panel.planPanelView(input(draft, { step: { kind: 'budget' }, deferPreview: ['t:2'] }))
  assert.deepEqual(plain(view.rows.map((r) => r.key)), ['t:1', 't:3'])
  assert.equal(view.selectedMinutes, 120)
  assert.deepEqual(plain(view.deferred), [{ key: 't:2', title: 't2' }])
  assert.equal(view.over, false)
  const same = panel.planPanelView(input(draft, { step: { kind: 'budget' }, deferPreview: null }))
  assert.deepEqual(plain(same), plain(plainView))
  const back = panel.planPanelView(
    input({ items: [item(1, { plannedMinutes: 60 }), item(2, { plannedMinutes: 60, deferred: true })], firstKey: null }, { step: { kind: 'budget' }, deferPreview: [] }),
  )
  assert.deepEqual(plain(back.rows.map((r) => r.key)), ['t:1', 't:2'], '끈 줄은 다시 판에 들어온다')
  assert.equal(back.deferred.length, 0)
})

const sched = (id, start, extra = {}) =>
  item(id, {
    key: 's:' + id,
    kind: 'SCHEDULE',
    taskId: null,
    scheduleId: id,
    title: '회의' + id,
    scheduleStart: start,
    defaultMinutes: 30,
    plannedMinutes: null,
    ...extra,
  })
const at = (id, start, extra = {}) => item(id, { plannedStart: start, plannedMinutes: 60, ...extra })

test('판의_줄은_시각_순서이고_시각이_앞에_붙는다', () => {
  const draft = {
    items: [
      at(1, '2026-11-30T14:00:00'),
      sched(2, '2026-11-30T01:00:00Z'), // Asia/Seoul 10:00
      at(3, '2026-11-30T11:30:00'),
    ],
    firstKey: 't:1',
  }
  const view = panel.planPanelView(input(draft))
  assert.deepEqual(plain(view.rows.map((r) => r.key)), ['s:2', 't:3', 't:1'], '첫 순서보다 시각이 먼저')
  assert.deepEqual(plain(view.rows.map((r) => r.time)), ['10:00', '11:30', '14:00'])
  assert.deepEqual(plain(view.rows.map((r) => r.n)), [1, 2, 3])
  assert.equal(view.rows[0].minutes, 30, '일정 줄의 분은 일정의 분')
  const html = drawPanel(view)
  assert.ok(html.includes('10:00 · </span>회의2') || html.includes('10:00</span> · 회의2') || /10:00[^<]*<\/span>[^<]*회의2/.test(html), html)
  assert.ok(html.includes('30분'))
  const step = panel.planPanelView(input(draft, { step: { kind: 'done', key: 't:1' } }))
  assert.equal(step.currentIndex, 2, '지금 줄 위치는 정렬된 차례')
})

test('시각_없는_항목은_시간_정하기_전_묶음', () => {
  const draft = { items: [item(1), at(2, '2026-11-30T09:00:00'), item(3, { plannedMinutes: 30 })], firstKey: 't:3' }
  const view = panel.planPanelView(input(draft))
  assert.deepEqual(plain(view.rows.map((r) => r.key)), ['t:2', 't:3', 't:1'], '시각 있는 줄 다음에 없는 줄(첫 순서 먼저)')
  assert.deepEqual(plain(view.rows.map((r) => r.time)), ['09:00', null, null])
  assert.equal(view.untimedFrom, 1)
  const html = drawPanel(view)
  assert.equal(html.match(/시간 정하기 전/g).length, 1)
  assert.ok(html.indexOf('시간 정하기 전') > html.indexOf('t2') && html.indexOf('시간 정하기 전') < html.indexOf('t3'))
  const none = panel.planPanelView(input({ items: [at(1, '2026-11-30T09:00:00')], firstKey: null }))
  assert.equal(none.untimedFrom, null)
  assert.ok(!drawPanel(none).includes('시간 정하기 전'))
  assert.equal(view.selectedMinutes, 90, '합계는 NEW·MOVE의 분만')
})

test('일정 줄의 분은 합계와 넘침에 들어가지 않고 합계는 budgetOf와 같다', () => {
  const draft = { items: [at(1, '2026-11-30T09:00:00', { plannedMinutes: 45 }), sched(2, '2026-11-30T01:00:00Z', { plannedMinutes: 120 })], firstKey: null }
  const view = panel.planPanelView(input(draft))
  assert.equal(view.selectedMinutes, 45)
  assert.equal(view.selectedMinutes, flow.budgetOf(draft, 200).total)
})

test('폰_요약에_첫_일_시각', () => {
  const draft = { items: [at(1, '2026-11-30T14:00:00'), sched(2, '2026-11-30T01:00:00Z')], firstKey: null }
  const view = panel.planPanelView(input(draft))
  assert.equal(view.firstTime, '10:00')
  assert.equal(load('src/features/day-opening/model/labels.ts').panelSummary(2, 90, '10:00'), '2개 · 1시간 30분 · 첫 일 10:00')
  assert.equal(load('src/features/day-opening/model/labels.ts').panelSummary(3, 240), '3개 · 4시간')
  assert.ok(drawPanel(view).includes('· 2개 · 1시간 · 첫 일 10:00'))
  assert.equal(panel.planPanelView(input({ items: [item(1)], firstKey: null })).firstTime, null)
})

const planRow = (key, n, extra = {}) => ({ key, n, title: key, time: null, impact: null, doneCondition: null, minutes: null, focused: false, ...extra })

test('판은_서버_줄과_합계를_그대로_쓰고_지금_묻는_줄만_now다', () => {
  const rows = [
    planRow('t:1', 1, { time: '09:00', minutes: 120, impact: '왜' }),
    planRow('s:2', 2, { time: '13:00', minutes: 60 }),
    planRow('t:3', 3, { minutes: 420, focused: true }),
  ]
  const plan = {
    panel: { rows, firstTime: '09:00', untimedFrom: 2, focusIndex: 2, deferred: [{ key: 't:4', title: 't4' }] },
    budget: { selectedMinutes: 600, capacityMinutes: 360, overMinutes: 240, fits: false, deferChanged: false, showList: true },
  }
  const view = panel.panelFrom(plan, { askingKey: 't:3', pinned: false })
  assert.deepEqual(plain(view.rows.map((r) => [r.key, r.time, r.minutes])), [['t:1', '09:00', 120], ['s:2', '13:00', 60], ['t:3', null, 420]])
  assert.deepEqual(plain(view.rows.map((r) => r.now)), [false, false, true])
  assert.deepEqual(plain(view.rows.map((r) => r.n)), [1, 2, 3])
  assert.equal(view.rows[0].impact, '왜')
  assert.equal(view.currentIndex, 2)
  assert.equal(view.untimedFrom, 2)
  assert.equal(view.firstTime, '09:00')
  assert.deepEqual(plain(view.deferred), [{ key: 't:4', title: 't4' }])
  assert.equal(view.selectedMinutes, 600)
  assert.equal(view.capacityMinutes, 360)
  assert.equal(view.overMinutes, 240)
  assert.equal(view.over, true)
  assert.deepEqual(plain(view.meter), plain(panel.meterOf(600, 360)))
  assert.equal(view.pinned, false)

  const pinned = panel.panelFrom(plan, { askingKey: 't:3', pinned: true })
  assert.deepEqual(plain(pinned.rows.map((r) => r.now)), [false, false, false])
  assert.equal(pinned.currentIndex, null)
  assert.equal(pinned.pinned, true)
  assert.equal(panel.panelFrom(plan, { askingKey: null, pinned: false }).currentIndex, null)
  const fits = { ...plan, budget: { ...plan.budget, fits: true, overMinutes: 0 } }
  assert.equal(panel.panelFrom(fits, { askingKey: null, pinned: false }).over, false)
})
