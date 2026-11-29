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
  taskId: id,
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
const draft = { items: [item(1), item(2), item(3)], firstTaskId: 3 }

const render = (step, extra = {}) => {
  const flow = {
    load: { status: 'ready' },
    reload() {},
    session: {
      draft,
      flow: { at: 0 },
      catalog: [],
      ctx: { preselectedCount: 0 },
      finished: false,
      today: { date: '2026-11-28', zoneId: 'Asia/Seoul', remainingMinutes: 600, candidates: [], streak: { current: 12, todayDone: false } },
    },
    setSession() {},
    step,
    item: 'taskId' in step ? draft.items.find((entry) => entry.taskId === step.taskId) : undefined,
    selection: { choice: null, typed: '', minutes: null, bandMinutes: null, pick: [], first: null, defer: [], yesterday: {}, warmup: null, warmupResult: null },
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
    budgetView: null,
    toggleDeferRow() {},
    shrink() {},
    begin() {},
    enter() {},
    finish: { status: 'idle' },
    busy: false,
    reopen() {},
    ...extra,
  }
  const page = loadPage(flow)
  const pinned = step.kind === 'finish' && flow.finish.status === 'done'
  flow.panel = page.model('planPanel').planPanelView({ draft, step, pending: null, picking: null, remainingMinutes: 600, pinned })
  return renderToStaticMarkup(React.createElement(page.Page))
}

const ordinal = (html) => Number(html.match(/day-opening__taskline-meta">(\d+)번째 할 일</)?.[1])
const highlighted = (html) => Number(html.match(/day-opening-panel__row is-now" aria-current="step"><span class="day-opening-panel__n">(\d+)</)?.[1])

test('다시 연 날에도 질문의 몇 번째 할 일은 판에서 밝힌 줄의 번호와 같다', () => {
  for (const [step, expected] of [
    [{ kind: 'why', taskId: 1 }, 2],
    [{ kind: 'done', taskId: 2 }, 3],
    [{ kind: 'time', taskId: 3 }, 1],
  ]) {
    const html = render(step)
    assert.equal(highlighted(html), expected, `${step.kind} ${step.taskId}: 판에서 밝힌 줄`)
    assert.equal(ordinal(html), expected, `${step.kind} ${step.taskId}: 질문의 몇 번째`)
  }
})

test('처음 마친 마무리 글은 올라갈 연속 일수를 바로 보인다', () => {
  const html = render({ kind: 'finish' }, { finish: { status: 'done', version: 3, celebrate: true, from: 12, to: 13, bumped: true } })
  assert.ok(html.includes('연속 13일째예요.'), '마무리 글은 13')
  assert.ok(!html.includes('연속 12일째'), '옛 값을 먼저 보이지 않는다')
})
