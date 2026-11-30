import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'

const require = createRequire(import.meta.url)
const feature = fileURLToPath(new URL('../src/features/day-opening/', import.meta.url))

/** 하루 열기 화면 전체를 서버 렌더로 그린다. 흐름 훅만 바꿔 끼우고 화면·판·단계 부품은 실제 것을 쓴다. */
const loadPage = (flow) => {
  const icon = () => React.createElement('svg')
  const stubs = {
    react: React,
    'react/jsx-runtime': require('react/jsx-runtime'),
    'react-router-dom': { useLocation: () => ({ state: null }), useNavigate: () => () => {}, useNavigationType: () => 'PUSH' },
    '@contexts/ScheduleCacheContext': { useScheduleCache: () => ({ upsertSchedule() {}, setActiveSchedule() {} }) },
    '@contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
    '@features/schedules/api/schedules': { fetchSchedules: async () => [], startSchedule: async () => ({}) },
    '@features/tasks/api/tasks': { searchTasks: async () => [] },
    '@shared/components/common': { StatusPanel: () => null },
    '@shared/components/common/WorkspaceIcon': { default: icon },
    '@shared/motion/tokens': { MOTION_EXIT_MS: 200, prefersReducedMotion: () => false },
    '@shared/motion/useTweenedNumber': { useTweenedNumber: (value) => value },
    '@shared/utils/events': { dispatchScheduleChanged() {} },
    [path.join(feature, 'hooks/useDayOpeningToday')]: { useDayKey: () => '2026-11-28' },
    [path.join(feature, 'hooks/useDayOpeningFlow')]: { useDayOpeningFlow: () => flow },
  }
  const cache = new Map()
  const load = (file) => {
    if (cache.has(file)) return cache.get(file).exports
    const module = { exports: {} }
    cache.set(file, module)
    const { outputText } = ts.transpileModule(readFileSync(file, 'utf8'), {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
    })
    const dependencies = new Proxy(
      {},
      {
        has: (_, name) => typeof name === 'string' && (name in stubs || name.startsWith('.')),
        get: (_, name) => {
          if (name in stubs) return stubs[name]
          const resolved = path.resolve(path.dirname(file), name)
          if (resolved in stubs) return stubs[resolved]
          if (resolved.endsWith('.css')) return {}
          const found = ['.tsx', '.ts'].map((ext) => resolved + ext).find(existsSync)
          assert.ok(found, `${name} (${file})`)
          return load(found)
        },
      },
    )
    vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom(dependencies), window: {} })
    return module.exports
  }
  return { Page: load(path.join(feature, 'pages/DayOpeningPage.tsx')).default, model: (name) => load(path.join(feature, `model/${name}.ts`)) }
}

const item = (id, extra = {}) => ({
  key: `t:${id}`,
  kind: 'NEW',
  taskId: id,
  scheduleId: null,
  taskVersion: 1,
  scheduleStart: null,
  plannedStart: null,
  origin: null,
  scheduleState: null,
  title: `할 일 ${id}`,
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

/** 다시 연 날: 할 일 1·2·3을 고르고 첫 순서는 3이다. */
const draft = { items: [item(1), item(2), item(3)], firstKey: 't:3' }

const render = (step, extra = {}) => {
  const flow = {
    load: { status: 'ready' },
    reload() {},
    session: {
      draft,
      flow: { at: 0 },
      catalog: extra.catalog ?? [],
      ctx: { preselectedCount: 0 },
      finished: false,
      today: { date: '2026-11-28', zoneId: 'Asia/Seoul', remainingMinutes: 600, candidates: [], streak: { current: 12, todayDone: false } },
    },
    setSession() {},
    step,
    item: 'key' in step ? draft.items.find((entry) => entry.key === step.key) : undefined,
    selection: { choice: null, typed: '', minutes: null, bandMinutes: null, when: null, pick: [], first: null, defer: [], yesterday: {}, warmup: null, warmupResult: null },
    setSelection() {},
    band: null,
    rejection: null,
    saveFailed: false,
    retrySave() {},
    saver: { current: null },
    canGoBack: false,
    hasPreviousStep: false,
    goBack() {},
    progress: 50,
    count: { n: 5, m: 11 },
    cta: { label: '확인', enabled: false, run() {}, secondary: null },
    optionsView: { options: [], loading: false, note: null },
    timeChips: [30, 60],
    whenView: null,
    budgetView: null,
    toggleDeferRow() {},
    shrink() {},
    begin() {},
    enter() {},
    finish: { status: 'idle' },
    busy: false,
    reopen() {},
    startFirst: async () => null,
    whenDefer: null,
    whenShrink() {},
    ...extra,
  }
  const page = loadPage(flow)
  const pinned = step.kind === 'finish' && flow.finish.status === 'done'
  flow.panel = page.model('planPanel').planPanelView({ zone: 'Asia/Seoul', draft, step, pending: null, picking: null, remainingMinutes: 600, pinned })
  return renderToStaticMarkup(React.createElement(page.Page))
}

const ordinal = (html) => Number(html.match(/day-opening__taskline-meta">(\d+)번째 할 일</)?.[1])
const highlighted = (html) => Number(html.match(/day-opening-panel__row is-now" aria-current="step"><span class="day-opening-panel__n">(\d+)</)?.[1])

test('다시 연 날에도 질문의 몇 번째 할 일은 판에서 밝힌 줄의 번호와 같다', () => {
  for (const [step, expected] of [
    [{ kind: 'why', key: 't:1' }, 2],
    [{ kind: 'done', key: 't:2' }, 3],
    [{ kind: 'time', key: 't:3' }, 1],
  ]) {
    const html = render(step)
    assert.equal(highlighted(html), expected, `${step.kind} ${step.key}: 판에서 밝힌 줄`)
    assert.equal(ordinal(html), expected, `${step.kind} ${step.key}: 질문의 몇 번째`)
  }
})

test('처음 마친 마무리 글은 올라갈 연속 일수를 바로 보인다', () => {
  const html = render({ kind: 'finish' }, { finish: { status: 'done', version: 3, celebrate: true, from: 12, to: 13, bumped: true } })
  assert.ok(html.includes('연속 13일째예요.'), '마무리 글은 13')
  assert.ok(!html.includes('연속 12일째'), '옛 값을 먼저 보이지 않는다')
})

test('회의는_오늘_일정_묶음에_시작_시각과_보인다', () => {
  const entry = (extra) => ({
    taskId: null, scheduleId: null, taskVersion: null, scheduleStart: null, importance: 5, deadlineDate: null,
    defaultMinutes: 30, calibrationFactor: null, preselected: false, ...extra,
  })
  const catalog = [
    // 서울 10:00
    entry({ key: 's:40', kind: 'SCHEDULE', scheduleId: 40, scheduleStart: '2026-11-28T01:00:00Z', title: '주간 팀 회의' }),
    entry({ key: 't:5', kind: 'MOVE', taskId: 5, title: '디자인 시안 정리' }),
    entry({ key: 't:6', kind: 'NEW', taskId: 6, title: '리서치 정리' }),
  ]
  const html = render({ kind: 'pick' }, { catalog })
  const { LABELS } = loadPage({}).model('labels')
  const at = (text) => html.indexOf(text)
  const schedules = at(`>${LABELS.pick.schedulesHeader}</h2>`)
  const tasks = at(`>${LABELS.pick.tasksHeader}</h2>`)
  assert.ok(schedules >= 0, '오늘 일정 묶음')
  assert.ok(tasks > schedules, '할 일 묶음은 아래')
  assert.ok(schedules < at('주간 팀 회의') && at('주간 팀 회의') < tasks, '회의는 오늘 일정 묶음에')
  assert.match(html, /10:00<\/[a-z]+>\s*<b>주간 팀 회의<\/b>|10:00[^<]*<\/span><b>주간 팀 회의/, '시작 시각이 제목 앞에')
  assert.equal(html.split(LABELS.pick.moveTag).length - 1, 1, '어제 일정 이어서는 MOVE 하나에만')
  assert.ok(at(LABELS.pick.moveTag) > at('디자인 시안 정리') && at(LABELS.pick.moveTag) < at('리서치 정리'))
})

test('첫_일_시작하기를_보내는_동안_단추는_막혀_있다', () => {
  const { LABELS } = loadPage({}).model('labels')
  const done = { status: 'done', version: 3, celebrate: false, from: 12, to: 12, bumped: false }
  const cta = (enabled) => ({ label: LABELS.finish.startFirst, enabled, run() {}, secondary: null })
  const button = (html) => html.match(/<button[^>]*data-cta=""[^>]*>/)?.[0] ?? ''
  assert.ok(!button(render({ kind: 'finish' }, { finish: done, cta: cta(true) })).includes('disabled'))
  assert.ok(button(render({ kind: 'finish' }, { finish: done, cta: cta(false) })).includes('disabled'), '흐름이 보내는 중이면 막는다')
})

test('고르기는_여덟_개까지_고르고_더는_막고_알린다', () => {
  const { LABELS } = loadPage({}).model('labels')
  const catalog = Array.from({ length: 9 }, (_, i) => ({
    key: `t:${i + 1}`, kind: 'NEW', taskId: i + 1, scheduleId: null, taskVersion: 1, scheduleStart: null, title: `고를 일 ${i + 1}`,
    importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
  }))
  const selection = (pick) => ({ choice: null, typed: '', minutes: null, bandMinutes: null, when: null, pick, first: null, defer: [], yesterday: {}, warmup: null, warmupResult: null })
  const cards = (html) => [...html.matchAll(/<button[^>]*day-opening__opt--pick[^>]*>/g)].map((m) => m[0])
  const seven = render({ kind: 'pick' }, { catalog, selection: selection(catalog.slice(0, 7).map((e) => e.key)) })
  assert.ok(cards(seven).every((tag) => !tag.includes('disabled')), '일곱이면 막지 않는다')
  assert.ok(!seven.includes(LABELS.pick.full))
  const eight = render({ kind: 'pick' }, { catalog, selection: selection(catalog.slice(0, 8).map((e) => e.key)) })
  const tags = cards(eight)
  assert.equal(tags.length, 9)
  assert.ok(tags.slice(0, 8).every((tag) => !tag.includes('disabled')), '고른 것은 뺄 수 있다')
  assert.ok(tags[8].includes('disabled'), '아홉째는 막는다')
  assert.ok(eight.includes(LABELS.pick.full), '짧게 알린다')
})
