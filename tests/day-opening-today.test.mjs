import assert from 'node:assert/strict'
import test from 'node:test'
import { readFileSync } from 'node:fs'
import vm from 'node:vm'
import ts from 'typescript'
import { errorMessage } from './support/errors.mjs'
import { hookRunner, settle } from './support/hooks.mjs'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const today = load('src/features/day-opening/model/today.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const cardRow = (itemId, extra = {}) => ({
  itemId,
  taskId: itemId,
  scheduleId: null,
  time: null,
  title: '할 일 ' + itemId,
  doneCondition: '조건 ' + itemId,
  plannedMinutes: 30,
  available: true,
  outcome: 'NONE',
  taskState: 'ACTIVE',
  ...extra,
})
const served = (state, rows = []) => ({ streak: { current: 12, todayDone: false }, card: { state, rows } })

test('카드는_서버_state대로_처음_중간_마친_뒤', () => {
  assert.deepEqual(plain(today.cardFrom(served('START'))), { kind: 'start', streak: 12, rows: [] })
  assert.deepEqual(plain(today.cardFrom(served('RESUME'))), { kind: 'resume', streak: 12, rows: [] })
  const done = plain(today.cardFrom(served('DONE', [cardRow(1, { taskId: 4, time: '09:00' })])))
  assert.equal(done.kind, 'commitments')
  assert.equal(done.streak, 12)
  assert.deepEqual(done.rows, [
    {
      itemId: 1,
      taskId: 4,
      scheduleId: null,
      time: '09:00',
      title: '할 일 1',
      doneCondition: '조건 1',
      plannedMinutes: 30,
      action: 'share',
      outcome: null,
      taskState: 'ACTIVE',
    },
  ])
})

test('마친_날의_줄은_서버_차례이고_가능하지_않은_줄은_unavailable', () => {
  const rows = [
    cardRow(1, { time: '11:00', available: false, taskState: 'TRASHED' }),
    cardRow(2, { time: '13:00', outcome: 'MET' }),
    cardRow(3, { time: null, outcome: 'NONE' }),
  ]
  const done = plain(today.cardFrom(served('DONE', rows)))
  assert.deepEqual(done.rows.map((r) => r.action), ['unavailable', 'outcome', 'share'])
  assert.deepEqual(done.rows.map((r) => r.itemId), [1, 2, 3], '서버 차례 그대로(다시 정렬하지 않는다)')
  assert.deepEqual(done.rows.map((r) => r.outcome), [null, 'MET', null])
})

test('자동_열기는_서버_eligible과_이_기기의_설정·셸·오늘_연_기록을_본다', () => {
  const input = (extra = {}) => ({ eligible: true, enabled: true, nativeShell: false, openedOn: null, account: 'a', date: '2026-11-28', ...extra })
  assert.equal(today.autoOpenNow(input({ eligible: false })), false)
  assert.equal(today.autoOpenNow(input()), true)
  assert.equal(today.autoOpenNow(input({ openedOn: today.openedOnValue('a', '2026-11-28') })), false)
  assert.equal(today.autoOpenNow(input({ openedOn: today.openedOnValue('a', '2026-11-27') })), true)
  assert.equal(today.autoOpenNow(input({ openedOn: today.openedOnValue('b', '2026-11-28') })), true)
  assert.equal(today.autoOpenNow(input({ enabled: false })), false)
  assert.equal(today.autoOpenNow(input({ nativeShell: true })), false)
  assert.equal(today.openedOnValue('a', '2026-11-28'), 'a|2026-11-28')
})

test('완료_확인은_outcomeTargets에서_일정_id_먼저_찾는다', () => {
  const target = (itemId, taskId, scheduleId, extra = {}) => ({ itemId, taskId, scheduleId, title: '일 ' + itemId, doneCondition: null, ...extra })
  const served = { outcomeTargets: [target(70, 7, 700, { doneCondition: '조건' }), target(71, 7, 701), target(80, null, 800)] }
  assert.deepEqual(plain(today.outcomeTargetFor(served, { taskId: 7, scheduleId: 701 })), { itemId: 71, title: '일 71', doneCondition: null })
  assert.equal(today.outcomeTargetFor(served, { taskId: 7, scheduleId: 700 }).itemId, 70)
  assert.equal(today.outcomeTargetFor(served, { taskId: 7, scheduleId: 999 }).itemId, 70, '일정 항목이 없으면 할 일 id로')
  assert.equal(today.outcomeTargetFor(served, { taskId: 7, scheduleId: null }).itemId, 70)
  assert.equal(today.outcomeTargetFor(served, { taskId: null, scheduleId: 800 }).itemId, 80, '할 일 없는 일정')
  assert.equal(today.outcomeTargetFor(served, { taskId: null, scheduleId: 999 }), null)
  assert.equal(today.outcomeTargetFor(served, { taskId: 99, scheduleId: null }), null)
  assert.equal(today.outcomeTargetFor({ outcomeTargets: [] }, { taskId: 7, scheduleId: null }), null)
  assert.equal(today.outcomeTargetFor(undefined, { taskId: 7, scheduleId: null }), null)
})

test('결과를_남기면_오늘을_다시_읽는다', async () => {
  const source = readFileSync(new URL('../src/features/day-opening/components/CompletionCheckHost.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName: 'CompletionCheckHost.tsx',
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const runner = hookRunner()
  const saved = []
  const refreshed = []
  const remembered = []
  const toasts = []
  const store = loadModules()('src/features/day-opening/completionCheckStore.ts')
  const servedToday = { outcomeTargets: [{ itemId: 70, taskId: 7, scheduleId: null, title: '할 일 7', doneCondition: '조건 7' }] }
  const element = (type, props) => ({ type, props })
  const dependencies = {
    react: { ...runner.react, useId: () => 'id' },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'fragment' },
    'react-dom': { createPortal: (children) => children },
    '@contexts/ToastContext': { useToast: () => ({ addToast: (message, tone) => toasts.push([message, tone]) }) },
    '@shared/components/common/Modal': { default: 'Modal' },
    '@shared/motion/usePresence': { usePresence: (value) => ({ value: value ?? undefined, mounted: Boolean(value), closing: false }) },
    '../api/dayOpeningApi': { saveOutcome: async (itemId, body) => saved.push([itemId, body]) },
    '../api/dayOpeningQuery': {
      refreshToday: async (dayKey) => {
        refreshed.push(dayKey)
        return servedToday
      },
      rememberToday: (...args) => remembered.push(args),
    },
    '../completionCheckStore': store,
    '../hooks/useDayOpeningToday': { useDayKey: () => '2026-11-28@0' },
    '../model/labels': loadModules()('src/features/day-opening/model/labels.ts'),
    '../model/today': today,
    './day-opening-card.css': {},
  }
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: (name) => {
      if (name === '@shared/api/errorMessage') return errorMessage
      assert.ok(name in dependencies, `Unexpected dependency ${name}`)
      return dependencies[name]
    },
    document: { querySelector: () => null, body: 'body' },
    Promise,
  })
  const Host = module.exports.default
  const buttons = (node, found = []) => {
    if (Array.isArray(node)) node.forEach((child) => buttons(child, found))
    else if (node && typeof node === 'object') {
      if (node.type === 'button') found.push(node)
      buttons(node.props?.children, found)
    }
    return found
  }
  runner.render(Host)
  store.requestCompletionCheck({ taskId: 7, scheduleId: null, via: 'COMPLETION' })
  runner.render(Host)
  await settle()
  const shown = runner.render(Host)
  assert.deepEqual(plain(refreshed), ['2026-11-28@0'], '요청을 받으면 오늘을 읽어 대상을 찾는다')
  const met = buttons(shown).find((button) => button.props.children === dependencies['../model/labels'].LABELS.completionSheet.met)
  assert.ok(met, '시트에 결과 단추가 있다')
  met.props.onClick()
  await settle()
  assert.deepEqual(plain(saved), [[70, { outcome: 'MET', via: 'COMPLETION' }]])
  assert.equal(refreshed.length, 2, '결과를 남긴 뒤 오늘을 한 번 더 읽는다')
  assert.deepEqual(plain(remembered), [], '기억한 기록을 손으로 고치지 않는다')
  assert.deepEqual(plain(toasts.map(([, tone]) => tone)), ['success'])
  runner.unmount()
})

test('닫기는 오늘에서 연 것만 뒤로', () => {
  assert.deepEqual(plain(today.closeAction({ from: 'today' }, 3)), { back: true })
  assert.deepEqual(plain(today.closeAction({ from: 'today' }, 0)), { back: false, to: '/app/today' })
  assert.deepEqual(plain(today.closeAction(null, 3)), { back: false, to: '/app/today' })
  assert.deepEqual(plain(today.closeAction({ from: 'today' }, undefined)), { back: false, to: '/app/today' })
})

test('회고의_할_일_없는_항목', () => {
  const task = { date: '2026-11-24', taskId: 4, scheduleId: null }
  const meetingA = { date: '2026-11-24', taskId: null, scheduleId: 50 }
  const meetingB = { date: '2026-11-24', taskId: null, scheduleId: 51 }
  const keys = [task, meetingA, meetingB].map((miss) => today.missKey(miss))
  assert.equal(new Set(keys).size, 3, '같은 날 할 일 없는 항목도 서로 다른 키')
})
