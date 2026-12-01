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
  assert.match(html, /<p class="plan-page__eyebrow">하루 계획<\/p>/)
  assert.match(html, /<h1 class="plan-page__title">오늘 일정 자동 배치<\/h1>/)
  assert.match(html, /오늘 시작 전 일정을 지금부터 빈 시간으로 앞당겨 다시 놓아요\. 시각 고정이 켜진 일정은 그대로예요\./)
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
  assert.match(html, /최근 90일의 유효한 실행 기록이 5개 이상/)
  assert.match(html, /입력한 예상 시간 자체는 바꾸지 않습니다/)
  assert.match(html, /plan-calibration-description/)
  assert.match(html, /다음 미리보기부터 반영돼요/)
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
    // A string that names the route, not a comment that mentions it (types/plan.ts goes with the mocks later).
    assert.doesNotMatch(text, /[`'"](?:\/v2)?\/plans\/apply/, path)
    assert.doesNotMatch(text, /buildApiUrl\(\s*[`'"]\/plans[`'"?]/, path)
    assert.doesNotMatch(text, /[?&]horizonDays=|searchParams\.set\(\s*['"]horizonDays/, path)
  }
})
