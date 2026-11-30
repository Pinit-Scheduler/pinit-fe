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
const BudgetStep = load('components/steps/BudgetStep.tsx', {
  './StepHeading': { default: () => null },
  '../../model/format': modules('src/features/day-opening/model/format.ts'),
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

const budgetRows = [
  { key: 't:1', kind: 'NEW', title: '가', minutes: 60, scheduleStart: null, deferred: false, locked: false },
  { key: 't:2', kind: 'NEW', title: '나', minutes: 60, scheduleStart: null, deferred: true, locked: false },
  { key: 't:3', kind: 'MOVE', title: '다', minutes: 30, scheduleStart: null, deferred: false, locked: true },
]
const budgetProps = (view, extra = {}) => ({ view, locked: false, onToggle() {}, onShrink() {}, ...extra })
const count = (out, part) => out.split(part).length - 1

test('넘치면 줄마다 내일로·줄이기를 그린다', () => {
  const view = { budget: { total: 150, remaining: 120, over: 30, fits: false }, rows: budgetRows, list: true, changed: false }
  const out = html(BudgetStep, budgetProps(view))
  assert.equal(count(out, 'class="day-opening__opt"'), 3)
  assert.equal(count(out, 'aria-pressed="true"'), 1)
  assert.equal(count(out, 'day-opening__src'), 1)
  assert.ok(out.includes('>내일로<'))
  assert.equal(count(out, 'aria-disabled="true"'), 1)
  assert.equal(count(out, 'day-opening__shrink'), 2)
  assert.ok(out.includes('aria-label="가 줄이기"') && out.includes('aria-label="다 줄이기"'), '줄이기는 어느 일인지 읽힌다')
  assert.equal(count(out, '>줄이기</button>'), 2, '보이는 글은 줄이기 그대로')
  assert.ok(out.includes('내일로 미룰 일을 눌러 고르세요.'))
  assert.ok(out.includes('day-opening__budget-min'))
  const fits = html(BudgetStep, budgetProps({ ...view, budget: { total: 90, remaining: 120, over: 0, fits: true } }))
  assert.ok(fits.includes('미룬 일을 다시 넣으려면 눌러서 끄세요.'))
  assert.equal(count(fits, 'class="day-opening__opt"'), 3)
})

test('목록이 없으면 시간 안이라고만 하고 줄을 그리지 않는다', () => {
  const view = { budget: { total: 60, remaining: 120, over: 0, fits: true }, rows: budgetRows.slice(0, 1), list: false, changed: false }
  const out = html(BudgetStep, budgetProps(view))
  assert.ok(out.includes('좋아요. 이대로 해 봐요.'))
  assert.ok(!out.includes('day-opening__opt'))
  assert.ok(!out.includes('day-opening__shrink'))
})

test('띠가 떠 있으면 줄과 줄이기를 누를 수 없다', () => {
  const view = { budget: { total: 150, remaining: 120, over: 30, fits: false }, rows: budgetRows, list: true, changed: false }
  const out = html(BudgetStep, budgetProps(view, { locked: true }))
  assert.equal(count(out, 'disabled=""'), 5)
})

test('위 막대는 돌아갈 곳이 있을 때만 ←를 그린다', () => {
  const props = { progress: 40, count: { n: 2, m: 5 }, streak: 3, onClose() {}, saveFailed: false, onRetry() {} }
  const withBack = renderToStaticMarkup(React.createElement(FlowTopBar, { ...props, onBack() {} }))
  const back = withBack.indexOf(`aria-label="${labels.LABELS.topBar.back}"`)
  assert.ok(back >= 0 && back < withBack.indexOf(`aria-label="${labels.LABELS.topBar.close}"`), '←가 그만하기보다 앞에 온다')
  assert.match(withBack, /data-icon="back"/)
  const without = renderToStaticMarkup(React.createElement(FlowTopBar, { ...props, onBack: null }))
  assert.equal(without.includes(labels.LABELS.topBar.back), false)
})

test('일정_줄은_시각을_보이고_줄이지_않으며_미루면_달력에_그대로라고_한다', () => {
  const rows = [
    { key: 't:1', kind: 'NEW', title: '가', minutes: 60, scheduleStart: null, deferred: false, locked: false },
    // 서울 10:00
    { key: 's:40', kind: 'SCHEDULE', title: '주간 팀 회의', minutes: 30, scheduleStart: '2026-11-28T01:00:00Z', deferred: true, locked: false },
  ]
  const view = { budget: { total: 60, remaining: 120, over: 0, fits: true }, rows, list: true, changed: true, notes: { 't:1': '이미 다른 날에 일정이 있어요.' } }
  const out = html(BudgetStep, budgetProps(view, { zone: 'Asia/Seoul' }))
  assert.ok(out.includes('<span class="day-opening__budget-min">10:00</span>'), '일정 줄은 분 대신 시각')
  assert.equal(count(out, 'day-opening__shrink'), 1, '일정 줄은 줄이지 않는다')
  assert.ok(out.includes(labels.LABELS.budget.calendarStays))
  assert.ok(out.includes('이미 다른 날에 일정이 있어요.'), '서버 문구는 그 줄 아래에 그대로')
})

const WhenStep = load('components/steps/WhenStep.tsx', {
  '../NoteLine': { default: NoteLine },
  './StepHeading': { default: () => null },
  './TaskLine': { default: () => null },
})

test('언제_보기는_분_칩과_같은_선택_행이고_칸이_없으면_줄이기와_미루기', () => {
  const props = { title: 't', deadlineDate: null, minutes: 60, position: 1, today: '2026-11-28', chosen: '2026-11-28T14:30:00', locked: false, onChoose() {}, onShrink() {}, onDefer() {} }
  const options = [{ value: '2026-11-28T09:00:00', label: '지금 09:00' }, { value: '2026-11-28T14:30:00', label: '14:30' }]
  const out = html(WhenStep, { ...props, options })
  assert.equal(count(out, 'day-opening__opt day-opening__opt--chip'), 2)
  assert.equal(count(out, 'aria-pressed="true"'), 1)
  assert.ok(out.includes('지금 09:00'))
  const empty = html(WhenStep, { ...props, options: [] })
  assert.ok(empty.includes(labels.LABELS.when.empty))
  assert.ok(empty.includes(`>${labels.LABELS.when.shrink}<`) && empty.includes(`>${labels.LABELS.when.defer}<`))
  const last = html(WhenStep, { ...props, options: [], onDefer: null })
  assert.ok(!last.includes(labels.LABELS.when.defer), '남은 항목이 하나면 미루지 않는다')
})
