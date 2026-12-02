import assert from 'node:assert/strict'
import { existsSync, readFileSync, readdirSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'

const require = createRequire(import.meta.url)
const dayjs = require('dayjs')
const source = readFileSync(
  new URL('../src/features/planner/pages/PlanPage.tsx', import.meta.url),
  'utf8',
)
const { outputText } = ts.transpileModule(source, {
  compilerOptions: {
    module: ts.ModuleKind.CommonJS,
    target: ts.ScriptTarget.ES2022,
    esModuleInterop: true,
    jsx: ts.JsxEmit.ReactJSX,
  },
})
const panels = []
const links = []
// The page is today's arrangement only. It reads no URL parameter, so the router stub has no
// `useSearchParams` and calling it would throw.
const dependencies = {
  react: React,
  'react/jsx-runtime': require('react/jsx-runtime'),
  'react-router-dom': {
    Link: ({ to, children }) => {
      links.push(to)
      return React.createElement('a', { href: to }, children)
    },
  },
  '@shared/components/common/WorkspaceIcon': () => null,
  '@shared/utils/datetime': { getTodayWithOffset: () => dayjs('2026-11-03') },
  '@shared/utils/events': { dispatchScheduleChanged() {} },
  '@shared/utils/safeStorage': { NUDGE_KEYS: {}, readFlag: () => false, writeFlag() {} },
  '@shared/routing/viewTransitionNavigation': { tabLinkClick: () => () => {} },
  '@shared/motion/usePresence': {
    usePresence: (value) => ({ mounted: Boolean(value), closing: false, value: value || undefined }),
  },
  '@contexts/TimePreferencesContext': {
    useTimePreferences: () => ({ zoneId: 'UTC', offsetMinutes: 0 }),
  },
  '@contexts/ToastContext': { useToast: () => ({ addToast: () => {} }) },
  '@contexts/ScheduleCacheContext': {
    useScheduleCache: () => ({ invalidateSchedules: () => {} }),
  },
  '@features/routines/api/routines': { fetchRoutines: () => new Promise(() => {}) },
  '@features/calibration/api/calibration': {
    fetchTimeCalibration: () => new Promise(() => {}),
    updateTimeCalibration() {},
  },
  '@features/calibration/utils/calibrationView': { hasUsableFactor: () => false },
  '../components/DayReplanningPanel': (props) => {
    panels.push(props)
    return React.createElement('div', { 'data-panel': props.date })
  },
  './PlanPage.css': {},
}
const module = { exports: {} }
vm.runInNewContext(outputText, {
  module,
  exports: module.exports,
  console,
  require: requireFrom(dependencies),
})
const render = () =>
  renderToStaticMarkup(React.createElement(module.exports.default))

test('the plan page is today’s automatic arrangement with its calibration card and onboarding anchor', () => {
  panels.length = 0
  links.length = 0
  const html = render()
  assert.doesNotMatch(html, /plan-page__eyebrow|하루 계획/, 'the top bar already names the tab')
  assert.match(html, /<h1 class="plan-page__title">오늘 일정 자동 배치<\/h1>/)
  assert.match(html, /<p class="plan-page__description">시작 전 일정을 지금부터 빈 시간으로 앞당겨요<\/p>/)
  assert.match(html, /<a href="\/app\/deadline-risk">마감 위험 예보 보기 <span aria-hidden="true">→<\/span><\/a>/)
  for (const gone of ['다시 제안받기', '마감 범위', '제안 블록', '하루 목표', '배치하지 못한 작업', '계획일', '선택한 블록으로 일정 만들기', '하루 열기에서 고른'])
    assert.ok(!html.includes(gone), gone)
  assert.match(html, /data-onboarding-anchor="plan.controls"/)
  assert.match(html, /기록 기반 보정/)
  assert.ok(links.includes('/app/deadline-risk'), 'the deadline forecast link stays')
  // The panel gets today, in the member's zone, and the anchor wraps it.
  assert.equal(panels.length, 1)
  assert.equal(panels[0].date, '2026-11-03')
  assert.equal(panels[0].zoneId, 'UTC')
  assert.match(html, /data-onboarding-anchor="plan.controls"[^>]*><div data-panel="2026-11-03">/)
})

test('calibration option remains visible with no usable history and never opts in automatically', () => {
  const html = render()
  assert.match(html, /기록 기반 보정/)
  assert.match(html, /id="plan-calibration-enabled"/)
  assert.match(html, /설정 확인 중/)
  assert.match(html, /type="checkbox" disabled=""/)
  assert.doesNotMatch(html, /type="checkbox"[^>]*checked=""/)
  assert.match(html, /최근 90일 실행 기록이 5개 이상이면 작업 일정 길이를 기록에 맞춰요\. 예상 시간은 바꾸지 않아요\./)
  assert.match(html, /plan-calibration-description/)
  for (const gone of ['설정을 바꾸면 화면의 미리보기를 지워요', '바꾸지 않습니다', '보정합니다', '기본값'])
    assert.ok(!html.includes(gone), gone)
})

const srcDir = fileURLToPath(new URL('../src/', import.meta.url))
const sourceFiles = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return path === join(srcDir, 'mocks') ? [] : sourceFiles(path)
    return /\.tsx?$/.test(entry.name) ? [path] : []
  })

test('the FE no longer asks for a day plan or applies one (GET /v2/plans, POST /v2/plans/apply)', () => {
  for (const removed of ['api/plans.ts', 'hooks/useDayPlan.ts', 'utils/planMapping.ts', 'utils/planMotion.ts'])
    assert.equal(existsSync(join(srcDir, 'features/planner', removed)), false, removed)
  for (const path of sourceFiles(srcDir)) {
    const text = readFileSync(path, 'utf8')
    // A string that names the route, not a comment that mentions it.
    assert.doesNotMatch(text, /[`'"](?:\/v2)?\/plans\/apply/, path)
    assert.doesNotMatch(text, /buildApiUrl\(\s*[`'"]\/plans[`'"?]/, path)
    assert.doesNotMatch(text, /[?&]horizonDays=|searchParams\.set\(\s*['"]horizonDays/, path)
  }
})

/* A small stateful React for one component: state, refs, memos and effects, no DOM. */
const statefulPage = (overrides) => {
  const slots = []
  const pending = []
  let cursor = 0
  const same = (a, b) => a && b && a.length === b.length && a.every((v, i) => Object.is(v, b[i]))
  const react = {
    useState: (initial) => {
      const i = cursor++
      if (!(i in slots)) slots[i] = { value: typeof initial === 'function' ? initial() : initial }
      const slot = slots[i]
      return [slot.value, (next) => { slot.value = typeof next === 'function' ? next(slot.value) : next }]
    },
    useRef: (initial) => {
      const i = cursor++
      if (!(i in slots)) slots[i] = { current: initial }
      return slots[i]
    },
    useMemo: (fn, deps) => {
      const i = cursor++
      if (!slots[i] || !same(slots[i].deps, deps)) slots[i] = { deps, value: fn() }
      return slots[i].value
    },
    useEffect: (fn, deps) => {
      const i = cursor++
      const old = slots[i]
      if (old && deps && same(old.deps, deps)) return
      slots[i] = { deps }
      pending.push(() => { old?.cleanup?.(); slots[i].cleanup = fn() })
    },
  }
  const jsx = (type, props, key) => ({ type, props, key })
  const Panel = () => null
  const page = { exports: {} }
  vm.runInNewContext(outputText, {
    module: page,
    exports: page.exports,
    console,
    require: requireFrom({
      ...dependencies,
      react,
      'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'fragment' },
      '../components/DayReplanningPanel': Panel,
      ...overrides,
    }),
  })
  const find = (node, match) => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) {
      for (const child of node) { const hit = find(child, match); if (hit) return hit }
      return null
    }
    if (match(node)) return node
    return find(node.props?.children, match)
  }
  let tree
  const render = () => {
    cursor = 0
    tree = page.exports.default()
    while (pending.length) pending.shift()()
    return tree
  }
  return {
    render,
    panel: () => find(render(), (node) => node.type === Panel),
    checkbox: () => find(render(), (node) => node.props?.id === 'plan-calibration-enabled'),
  }
}
const settle = async () => {
  for (let i = 0; i < 10; i++) await Promise.resolve()
}
const calibrationOf = (enabled) => ({ enabled, windowDays: 90, minSamples: 5, factors: [] })

test('a saved calibration change drops the preview on screen so it cannot be applied with the old setting', async () => {
  let saved = calibrationOf(false)
  let fail = false
  const host = statefulPage({
    '@features/calibration/api/calibration': {
      fetchTimeCalibration: async () => calibrationOf(true),
      updateTimeCalibration: async (enabled) => {
        if (fail) throw new Error('저장 실패')
        return (saved = calibrationOf(enabled))
      },
    },
  })
  const first = host.panel().key
  await settle()
  assert.equal(host.checkbox().props.checked, true)
  assert.equal(host.panel().key, first, 'loading the setting keeps the panel and its preview')

  // A failed save changes nothing on screen.
  fail = true
  host.checkbox().props.onChange({ target: { checked: false } })
  await settle()
  assert.equal(host.panel().key, first)

  // A saved change remounts the panel: its preview (made with the old setting) is gone.
  fail = false
  host.checkbox().props.onChange({ target: { checked: false } })
  await settle()
  assert.equal(saved.enabled, false)
  assert.equal(host.checkbox().props.checked, false)
  const second = host.panel().key
  assert.notEqual(second, first)
  assert.equal(host.panel().props.date, '2026-11-03')
})

test('a calibration change remounts the panel but keeps the "시작까지 여유" the member typed', async () => {
  const host = statefulPage({
    '@features/calibration/api/calibration': {
      fetchTimeCalibration: async () => calibrationOf(true),
      updateTimeCalibration: async (enabled) => calibrationOf(enabled),
    },
  })
  assert.equal(host.panel().props.initialDelay, '0', 'the default is 0')
  const first = host.panel().key
  await settle()
  host.panel().props.onDelayChange('45')
  host.checkbox().props.onChange({ target: { checked: false } })
  await settle()
  assert.notEqual(host.panel().key, first, 'the old preview is gone')
  assert.equal(host.panel().props.initialDelay, '45', 'the new panel starts from the same delay')
})

test('while the panel saves an apply or a pin, the calibration setting cannot change', async () => {
  const updates = []
  const host = statefulPage({
    '@features/calibration/api/calibration': {
      fetchTimeCalibration: async () => calibrationOf(false),
      updateTimeCalibration: async (enabled) => { updates.push(enabled); return calibrationOf(enabled) },
    },
  })
  host.render()
  await settle()
  assert.equal(host.checkbox().props.disabled, false)
  host.panel().props.onBusyChange(true)
  assert.equal(host.checkbox().props.disabled, true, 'the checkbox is off while saving')
  host.checkbox().props.onChange({ target: { checked: true } })
  await settle()
  assert.deepEqual(updates, [], 'nothing is saved meanwhile')
  host.panel().props.onBusyChange(false)
  assert.equal(host.checkbox().props.disabled, false)
  host.checkbox().props.onChange({ target: { checked: true } })
  await settle()
  assert.deepEqual(updates, [true])
})

test('the page refreshes what the panel changed and announces each schedule once with the panel’s reason', () => {
  const invalidated = [], events = []
  const host = statefulPage({
    '@contexts/ScheduleCacheContext': { useScheduleCache: () => ({ invalidateSchedules: (ids) => invalidated.push([...ids]) }) },
    '@shared/utils/events': { dispatchScheduleChanged: (detail) => events.push({ ...detail }) },
  })
  host.panel().props.onApplied([101, 102], 'day-replanned')
  assert.deepEqual(invalidated, [[101, 102]])
  assert.deepEqual(events, [{ scheduleId: 101, reason: 'day-replanned' }, { scheduleId: 102, reason: 'day-replanned' }])
  host.panel().props.onApplied([103], 'time-pinned')
  assert.deepEqual(invalidated, [[101, 102], [103]])
  assert.deepEqual(events.slice(2), [{ scheduleId: 103, reason: 'time-pinned' }])
})
