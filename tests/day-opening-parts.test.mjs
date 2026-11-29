import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'
import { loadModules } from './support/mocks.mjs'

const require = createRequire(import.meta.url)
const modules = loadModules()
const labels = modules('src/features/day-opening/model/labels.ts')
const root = new URL('../src/features/day-opening/', import.meta.url)

const icon = ({ name }) => React.createElement('svg', { 'data-icon': name })
const load = (file, extra = {}) => {
  const source = readFileSync(new URL(file, root), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: requireFrom({
      'react/jsx-runtime': require('react/jsx-runtime'),
      '@shared/components/common/WorkspaceIcon': { default: icon },
      '../model/labels': labels,
      '../../model/labels': labels,
      ...extra,
    }),
  })
  return module.exports.default
}

const NoteLine = load('components/NoteLine.tsx')
const StreakPill = load('components/StreakPill.tsx')
const FlowTopBar = load('components/FlowTopBar.tsx', { './StreakPill': { default: StreakPill } })
const FeedbackFooter = load('components/FeedbackFooter.tsx', { './NoteLine': { default: NoteLine } })
const ChoiceStep = load('components/steps/ChoiceStep.tsx', {
  '../NoteLine': { default: NoteLine },
  './StepHeading': { default: () => null },
  './TaskLine': { default: () => null },
})
const html = (component, props) => renderToStaticMarkup(React.createElement(component, props))

test('위 막대는 하루 열기와 N / M, 달력 체크 연속을 그린다', () => {
  const out = html(FlowTopBar, { progress: 30, count: { n: 3, m: 11 }, streak: 12, onClose() {}, saveFailed: false, onRetry() {} })
  assert.ok(out.includes('하루 열기'))
  assert.ok(out.includes('3 / 11'))
  assert.ok(out.includes('data-icon="calendarCheck"'))
  assert.ok(out.includes('12일 연속'.replace('12', '<b class="day-opening-streak__n">12</b>')))
  assert.ok(out.includes('aria-valuenow="30"'))
  assert.ok(out.includes('width:30%'))
  assert.ok(!out.includes('M8 1.5c'))
})

const footer = (props) =>
  html(FeedbackFooter, { ctaLabel: '계속', ctaEnabled: true, onCta() {}, ...props })

test('잘 답하면 초록 띠와 초록 계속, 틀리면 차분한 안내 줄', () => {
  const good = footer({ tone: 'good', title: '맞아요!' })
  assert.ok(good.includes('day-opening__foot--good'))
  assert.ok(good.includes('workspace-button--primary'))
  const miss = footer({ tone: 'miss', title: '정답은 이거예요', body: '설명' })
  assert.ok(miss.includes('day-opening-note--warn'))
  assert.ok(miss.includes('data-icon="warning"'))
  assert.ok(miss.includes('정답은 이거예요'))
  const error = footer({ tone: 'none', error: '서버 문구' })
  assert.ok(error.includes('role="alert"'))
  assert.ok(error.includes('day-opening__foot-error'))
  assert.ok(error.includes('서버 문구'))
})

test('선택 행은 체크 원과 출처를 그린다', () => {
  const props = {
    field: 'impact', title: 't', deadlineDate: null, today: '2026-11-29', chosen: null, typed: '', locked: false,
    onChoose() {}, onType() {},
  }
  const options = [{ text: '가', source: 'AI' }, { text: '나', source: 'HISTORY' }, { text: '다', source: 'TYPED' }]
  const out = html(ChoiceStep, { ...props, view: { options, loading: false, note: null } })
  assert.equal(out.split('day-opening__mark').length - 1, 3)
  assert.equal(out.split('AI 제안').length - 1, 1)
  assert.equal(out.split('지난 답').length - 1, 1)
  assert.equal(out.split('day-opening__src').length - 1, 2)
  const noted = html(ChoiceStep, { ...props, view: { options, loading: false, note: 'history' } })
  assert.ok(noted.includes('day-opening-note--info'))
})

test('부품 CSS에 눌리는 두꺼운 단추와 흔들림이 없다', () => {
  const css = readFileSync(new URL('day-opening.css', root), 'utf8')
  for (const gone of ['border-bottom: 5px', 'border-bottom-width: 5px', 'day-opening-shake', 'translateY(3px) scale(var(--motion-press-scale))'])
    assert.ok(!css.includes(gone), gone)
  const rule = (selector) => css.slice(css.indexOf(`\n${selector} {`))
  assert.ok(rule('.day-opening__opt').split('}')[0].includes('border: 1px solid var(--c-slate-200)'))
  assert.ok(rule('.day-opening__opt').split('}')[0].includes('border-radius: 10px'))
  assert.ok(rule('.day-opening__progress').split('}')[0].includes('height: 12px'))
  assert.ok(rule('.day-opening__progress i::after').split('}')[0].includes('rgb(255 255 255 / .35)'))
  const chip = css.slice(css.indexOf(".day-opening__opt--chip[aria-pressed='true']"))
  assert.ok(chip.split('}')[0].includes("[aria-pressed='true']:disabled"))
  assert.ok(chip.split('}')[0].includes('color: var(--workspace-blue)'))
  const wrong = css.slice(css.indexOf(".day-opening__opt.is-wrong[aria-pressed='true'] .day-opening__mark"))
  assert.ok(wrong.split('}')[0].includes('background: transparent'))
})
