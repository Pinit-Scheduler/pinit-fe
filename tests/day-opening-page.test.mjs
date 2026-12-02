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
    '@shared/components/common': {
      StatusPanel: ({ variant, title, action }) => React.createElement('div', { 'data-status': variant }, title, action),
    },
    '@shared/components/common/WorkspaceIcon': { default: icon },
    '@shared/motion/tokens': { MOTION_EXIT_MS: 200, prefersReducedMotion: () => false },
    '@shared/motion/useTweenedNumber': { useTweenedNumber: (value) => value },
    '@shared/utils/events': { dispatchScheduleChanged() {} },
    // 고르기의 검색만 이 모듈을 부른다. 화면 시험은 검색하지 않는다.
    [path.join(feature, 'api/dayOpeningApi')]: { searchPickableTasks: async () => ({ entries: [], empty: false }) },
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

/** 서버 계획 항목(`PlanItemView`). */
const item = (id, extra = {}) => ({
  key: `t:${id}`,
  itemId: id,
  kind: 'NEW',
  taskId: id,
  scheduleId: null,
  taskVersion: 1,
  title: `할 일 ${id}`,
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
  asks: ['WHY', 'DONE', 'TIME', 'WHEN'],
  missing: [],
  ...extra,
})

const panelRow = (entry, n) => ({
  key: entry.key, n, title: entry.title, time: null, impact: null, doneCondition: null, minutes: null, focused: false,
})

/** 서버 계획. 다시 연 날: 할 일 1·2·3을 고르고 첫 순서는 3이라 서버 판은 3·1·2 차례다. */
const planOf = (extra = {}) => {
  const items = [item(1), item(2), item(3)]
  return {
    items,
    first: { key: 't:3', taskId: 3, scheduleId: null },
    picked: null,
    panel: { rows: [items[2], items[0], items[1]].map((entry, i) => panelRow(entry, i + 1)), firstTime: null, untimedFrom: 0, focusIndex: null, deferred: [] },
    budget: { selectedMinutes: 180, capacityMinutes: 600, overMinutes: 0, fits: true, deferChanged: false, showList: false },
    focus: null,
    finish: { ready: false, blocking: [] },
    reask: [],
    resume: null,
    limits: { max: 8, count: 3, full: false },
    ...extra,
  }
}

const selectionOf = (extra = {}) => ({
  choice: null, typed: '', minutes: null, bandMinutes: null, when: null, pick: [], first: null, defer: [], yesterday: {}, warmup: null, warmupResult: null,
  ...extra,
})

/** 흐름 스텁: 새 훅 반환값 모양. `plan`은 저장된 계획이자 보이는 계획이다. */
const render = (step, extra = {}) => {
  const { plan = planOf(), catalog = [], today = {}, ...rest } = extra
  const noop = () => {}
  const flow = {
    load: { status: 'ready' },
    reload() {},
    session: {
      today: {
        date: '2026-11-28', zoneId: 'Asia/Seoul', pickCatalog: catalog, streak: { current: 12, todayDone: false },
        suggestions: { consent: { currentVersion: null, provider: null } }, ...today,
      },
      saved: plan,
      view: plan,
      entry: null,
      entryState: 'ready',
      flow: { at: 0 },
      ctx: { preselectedCount: 0 },
      catalog,
      finished: false,
    },
    step,
    item: 'key' in step ? plan.items.find((entry) => entry.key === step.key) : undefined,
    selection: selectionOf(),
    band: null,
    rejection: null,
    saveFailed: false,
    retrySave() {},
    saving: false,
    progress: 50,
    count: { n: 5, m: 11 },
    optionsView: { options: [], loading: false, note: null },
    chips: [30, 60],
    whenView: null,
    entryState: 'ready',
    retryEntry() {},
    choose: { pick: noop, addSearched: noop, minutes: noop, bandMinutes: noop, when: noop, defer: noop, first: noop, choice: noop, typed: noop, yesterday: noop, warmup: noop },
    whenShrink() {},
    whenDefer: null,
    budgetView: null,
    shrink() {},
    canGoBack: false,
    hasPreviousStep: false,
    goBack() {},
    cta: { label: '확인', enabled: false, run() {}, secondary: null },
    begin() {},
    finish: { status: 'idle' },
    reopen() {},
    startFirst: async () => null,
    busy: false,
    ...rest,
  }
  const page = loadPage(flow)
  const pinned = step.kind === 'finish' && flow.finish.status === 'done'
  const askingKey = ['why', 'done', 'time', 'when'].includes(step.kind) ? step.key : null
  flow.panel = page.model('planPanel').panelFrom(flow.session.view, { askingKey, pinned })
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
  const cards = (html) => [...html.matchAll(/<button[^>]*day-opening__opt--pick[^>]*>/g)].map((m) => m[0])
  // 한도는 서버 계산 응답의 `limits.full`이 정한다.
  const pickWith = (n) =>
    render({ kind: 'pick' }, {
      catalog,
      plan: planOf({ limits: { max: 8, count: n, full: n >= 8 } }),
      selection: selectionOf({ pick: catalog.slice(0, n).map((e) => e.key) }),
    })
  const seven = pickWith(7)
  assert.ok(cards(seven).every((tag) => !tag.includes('disabled')), '일곱이면 막지 않는다')
  assert.ok(!seven.includes(LABELS.pick.full))
  const eight = pickWith(8)
  const tags = cards(eight)
  assert.equal(tags.length, 9)
  assert.ok(tags.slice(0, 8).every((tag) => !tag.includes('disabled')), '고른 것은 뺄 수 있다')
  assert.ok(tags[8].includes('disabled'), '아홉째는 막는다')
  assert.ok(eight.includes(LABELS.pick.full), '짧게 알린다')
})

test('고른_것을_모두_빼면_저장된_초안이_가득이어도_고르기를_막지_않고_다시_고르면_서버_답이_정한다', () => {
  const { LABELS } = loadPage({}).model('labels')
  const catalog = Array.from({ length: 9 }, (_, i) => ({
    key: `t:${i + 1}`, kind: 'NEW', taskId: i + 1, scheduleId: null, taskVersion: 1, scheduleStart: null, title: `고를 일 ${i + 1}`,
    importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
  }))
  const cards = (html) => [...html.matchAll(/<button[^>]*day-opening__opt--pick[^>]*>/g)].map((m) => m[0])
  // 이어 하거나 다시 연 흐름의 고르기: 저장된 초안이 여덟 개라 판(`view = saved`)은 가득이다.
  const eightActive = Array.from({ length: 8 }, (_, i) => item(i + 1))
  const sevenAndDeferred = [...eightActive.slice(0, 7), item(8, { deferred: true })]
  for (const items of [eightActive, sevenAndDeferred]) {
    const plan = planOf({ items, limits: { max: 8, count: 8, full: true } })
    const cleared = render({ kind: 'pick' }, { catalog, plan, selection: selectionOf({ pick: [] }) })
    assert.ok(cards(cleared).every((tag) => !tag.includes('disabled')), '아무것도 고르지 않았으면 모든 카드를 고를 수 있다')
    assert.ok(!cleared.includes(LABELS.pick.full), '가득 찼다고 알리지 않는다')
    // 하나를 누르면 서버 답의 `limits.full`이 다시 정한다.
    const tapped = render({ kind: 'pick' }, { catalog, plan, selection: selectionOf({ pick: ['t:9'] }) })
    const tags = cards(tapped)
    assert.ok(!tags[8].includes('disabled'), '고른 것은 뺄 수 있다')
    assert.ok(tags.slice(0, 8).every((tag) => tag.includes('disabled')), '서버가 가득이라 하면 고르지 않은 것은 막는다')
    assert.ok(tapped.includes(LABELS.pick.full))
  }
})

test('시작_화면은_서버의_고르기_목록_수와_쓸_수_있는_시간을_그린다', () => {
  const catalog = Array.from({ length: 5 }, (_, i) => ({ key: `t:${i + 1}`, kind: 'NEW', title: `${i}` }))
  const plan = planOf({ budget: { ...planOf().budget, capacityMinutes: 370 } })
  const html = render({ kind: 'intro' }, { catalog, plan })
  assert.ok(html.includes('<dt>오늘 후보</dt><dd>5</dd>'), '후보 수는 pickCatalog.length')
  assert.ok(html.includes('<dt>쓸 수 있는 시간</dt><dd>6시간 10분</dd>'), '시간은 saved.budget.capacityMinutes')
  assert.ok(html.includes('<dd>12일</dd>'))
})

test('다시_정하기_뒤_다시_읽기가_실패하면_옛_마친_화면_대신_불러오기_실패_화면을_보인다', () => {
  const { LABELS } = loadPage({}).model('labels')
  const done = { status: 'done', version: 3, celebrate: false, from: 12, to: 12, bumped: false }
  const finished = render({ kind: 'finish' }, { finish: done })
  assert.ok(finished.includes(LABELS.finish.title), '시험 전제: 마친 화면을 그린다')
  const html = render({ kind: 'finish' }, { finish: done, load: { status: 'error', message: '서버가 답하지 않아요.' } })
  assert.ok(html.includes('data-status="error"'), '불러오기 실패 화면')
  assert.ok(html.includes('서버가 답하지 않아요.'), '실패 문구')
  assert.ok(html.includes(`>${LABELS.todayCard.retry}</button>`), '다시 불러오기 단추')
  assert.ok(!html.includes(LABELS.finish.title), '옛 계획의 마친 화면을 그리지 않는다')
  assert.ok(!html.includes(LABELS.panel.title), '판도 그리지 않는다')
})
