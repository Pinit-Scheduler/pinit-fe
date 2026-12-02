import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'
import { hookRunner, settle } from './support/hooks.mjs'
import { loadModules } from './support/mocks.mjs'

const require = createRequire(import.meta.url)
const modules = loadModules()
const labels = modules('src/features/day-opening/model/labels.ts')
const root = new URL('../src/features/day-opening/', import.meta.url)

const icon = ({ name }) => React.createElement('svg', { 'data-icon': name })
const load = (file, extra = {}, context = {}) => {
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
    ...context,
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
const format = modules('src/features/day-opening/model/format.ts')
/** 머리 글을 보는 시험이 있어 제목만 그린다. */
const Heading = ({ title }) => React.createElement('h1', null, title)
const BudgetStep = load('components/steps/BudgetStep.tsx', {
  './StepHeading': { default: Heading },
  '../../model/format': format,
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
  { key: 't:1', kind: 'NEW', title: '가', minutes: 60, scheduleStart: null, deferred: false, locked: false, shrinkable: true },
  { key: 't:2', kind: 'NEW', title: '나', minutes: 60, scheduleStart: null, deferred: true, locked: false, shrinkable: false },
  { key: 't:3', kind: 'MOVE', title: '다', minutes: 30, scheduleStart: null, deferred: false, locked: true, shrinkable: true },
]
/** 서버 막대(`plan.budget`). */
const planBudget = (selectedMinutes, capacityMinutes, extra = {}) => ({
  selectedMinutes,
  capacityMinutes,
  overMinutes: Math.max(0, selectedMinutes - capacityMinutes),
  fits: selectedMinutes <= capacityMinutes,
  deferChanged: false,
  showList: true,
  ...extra,
})
const budgetProps = (view, extra = {}) => ({ view, locked: false, onToggle() {}, onShrink() {}, ...extra })
const count = (out, part) => out.split(part).length - 1

test('넘치면 줄마다 내일로·줄이기를 그린다', () => {
  const view = { budget: planBudget(150, 120), rows: budgetRows, list: true, changed: false }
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
  const fits = html(BudgetStep, budgetProps({ ...view, budget: planBudget(90, 120) }))
  assert.ok(fits.includes('미룬 일을 다시 넣으려면 눌러서 끄세요.'))
  assert.equal(count(fits, 'class="day-opening__opt"'), 3)
})

test('목록이 없으면 시간 안이라고만 하고 줄을 그리지 않는다', () => {
  const view = { budget: planBudget(60, 120), rows: budgetRows.slice(0, 1), list: false, changed: false }
  const out = html(BudgetStep, budgetProps(view))
  assert.ok(out.includes('좋아요. 이대로 해 봐요.'))
  assert.ok(!out.includes('day-opening__opt'))
  assert.ok(!out.includes('day-opening__shrink'))
})

test('띠가 떠 있으면 줄과 줄이기를 누를 수 없다', () => {
  const view = { budget: planBudget(150, 120), rows: budgetRows, list: true, changed: false }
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
    { key: 't:1', kind: 'NEW', title: '가', minutes: 60, scheduleStart: null, deferred: false, locked: false, shrinkable: true },
    // 서울 10:00
    { key: 's:40', kind: 'SCHEDULE', title: '주간 팀 회의', minutes: 30, scheduleStart: '2026-11-28T01:00:00Z', deferred: true, locked: false, shrinkable: false },
  ]
  const view = { budget: planBudget(60, 120), rows, list: true, changed: true, notes: { 't:1': '이미 다른 날에 일정이 있어요.' } }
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
  const props = { title: 't', deadlineDate: null, minutes: 60, position: 1, today: '2026-11-28', chosen: '2026-11-28T14:30:00', locked: false, failed: false, onRetry() {}, onChoose() {}, onShrink() {}, onDefer() {} }
  const options = [{ value: '2026-11-28T09:00:00', label: '지금 09:00' }, { value: '2026-11-28T14:30:00', label: '14:30' }]
  const out = html(WhenStep, { ...props, options })
  assert.equal(count(out, 'day-opening__opt day-opening__opt--chip'), 2)
  assert.equal(count(out, 'aria-pressed="true"'), 1)
  assert.ok(out.includes('지금 09:00'))
  const empty = html(WhenStep, { ...props, options: [] })
  assert.ok(empty.includes(labels.LABELS.when.empty))
  assert.ok(empty.includes(`>${labels.LABELS.when.shrink}<`) && empty.includes(`>${labels.LABELS.when.defer}<`))
  const last = html(WhenStep, { ...props, options: [], onDefer: null })
  assert.ok(!last.includes(labels.LABELS.when.defer), '서버가 미룰 수 없다고 하면 미루지 않는다')
})

const taskLineStub = { default: () => null }
/** 요소 나무에서 조건에 맞는 요소(부품 함수는 펼치지 않는다). */
const findAll = (node, match, found = []) => {
  if (Array.isArray(node)) node.forEach((child) => findAll(child, match, found))
  else if (node && typeof node === 'object' && 'props' in node) {
    if (match(node)) found.push(node)
    findAll(node.props.children, match, found)
  }
  return found
}
const buttonWith = (tree, text) =>
  findAll(tree, (node) => node.type === 'button' && [].concat(node.props.children).includes(text))[0]

test('언제는_보기가_없으면_줄이기와_서버가_허락할_때만_미루기', () => {
  const { LABELS } = labels
  const props = {
    title: 't', deadlineDate: null, minutes: 60, position: 1, today: '2026-11-28', chosen: null, locked: false,
    failed: false, onRetry() {}, onChoose() {}, onShrink() {}, onDefer: null,
  }
  const none = html(WhenStep, { ...props, options: [] })
  assert.ok(none.includes(LABELS.when.empty))
  assert.ok(none.includes(`>${LABELS.when.shrink}<`), '줄이기는 늘 있다')
  assert.ok(!none.includes(LABELS.when.defer), '서버가 canDefer를 주지 않으면 미루기가 없다')
  const deferrable = html(WhenStep, { ...props, options: [], onDefer() {} })
  assert.ok(deferrable.includes(`>${LABELS.when.defer}<`), '서버가 허락하면 미루기')
  const waiting = html(WhenStep, { ...props, options: null })
  assert.ok(waiting.includes(LABELS.options.loading), '보기가 오기 전에는 기다림')
  assert.ok(!waiting.includes(LABELS.when.empty) && !waiting.includes(LABELS.when.shrink), '기다리는 동안 칸이 없다고 하지 않는다')
  let retried = 0
  const failedProps = { ...props, options: null, failed: true, onRetry: () => (retried += 1) }
  const failed = html(WhenStep, failedProps)
  assert.ok(failed.includes(LABELS.todayCard.failed))
  assert.ok(failed.includes(`>${LABELS.common.retry}</button>`))
  assert.ok(!failed.includes(LABELS.options.loading))
  buttonWith(WhenStep(failedProps), LABELS.common.retry).props.onClick()
  assert.equal(retried, 1, '다시 시도는 onRetry')
})

const TimeStep = load('components/steps/TimeStep.tsx', {
  '../NoteLine': { default: NoteLine },
  './StepHeading': { default: () => null },
  './TaskLine': taskLineStub,
  '../../model/format': format,
})

test('얼마나는_칩이_오기_전에는_기다림을_실패면_다시_시도를_보인다', () => {
  const { LABELS } = labels
  const props = { title: 't', deadlineDate: null, position: 1, today: '2026-11-28', chosen: 60, locked: false, failed: false, onRetry() {}, onChoose() {} }
  const ready = html(TimeStep, { ...props, chips: [30, 60, 90] })
  assert.equal(count(ready, 'day-opening__opt day-opening__opt--chip'), 3)
  assert.equal(count(ready, 'aria-pressed="true"'), 1)
  assert.ok(ready.includes('>1시간<'))
  assert.ok(!ready.includes(LABELS.options.loading))
  const waiting = html(TimeStep, { ...props, chips: null })
  assert.ok(waiting.includes(LABELS.options.loading))
  assert.equal(count(waiting, 'day-opening__opt--chip'), 0)
  let retried = 0
  const failedProps = { ...props, chips: null, failed: true, onRetry: () => (retried += 1) }
  const failed = html(TimeStep, failedProps)
  assert.ok(failed.includes(LABELS.todayCard.failed))
  assert.ok(failed.includes(`>${LABELS.common.retry}</button>`))
  assert.ok(!failed.includes(LABELS.options.loading))
  assert.equal(count(failed, 'day-opening__opt--chip'), 0)
  buttonWith(TimeStep(failedProps), LABELS.common.retry).props.onClick()
  assert.equal(retried, 1)
})

test('오늘_가능한가는_서버_막대와_줄을_그리고_줄이기는_얼마나를_묻는_줄에만', () => {
  const rows = [
    { key: 't:1', kind: 'NEW', title: '보고서', minutes: 600, scheduleStart: null, deferred: false, locked: false, shrinkable: true },
    // 서울 10:00. 서버가 얼마나를 묻지 않는 줄
    { key: 's:2', kind: 'SCHEDULE', title: '회의', minutes: 30, scheduleStart: '2026-11-28T01:00:00Z', deferred: false, locked: false, shrinkable: false },
    // 할 일이어도 서버가 얼마나를 묻지 않으면 줄이지 않는다
    { key: 't:3', kind: 'NEW', title: '정리', minutes: 0, scheduleStart: null, deferred: false, locked: false, shrinkable: false },
  ]
  const view = { budget: planBudget(600, 360), rows, list: true, changed: false }
  const out = html(BudgetStep, budgetProps(view, { zone: 'Asia/Seoul' }))
  assert.equal(count(out, '>줄이기</button>'), 1)
  assert.ok(out.includes('aria-label="보고서 줄이기"'))
  assert.ok(!out.includes('aria-label="회의 줄이기"') && !out.includes('aria-label="정리 줄이기"'))
  assert.ok(out.includes('<span>고른 일 10시간</span>'))
  assert.ok(out.includes('<span>쓸 수 있는 시간 6시간</span>'))
  assert.ok(out.includes('<h1>쓸 수 있는 시간보다 많아요</h1>'))
  assert.ok(out.includes('4시간이 넘쳐요.'), '넘친 분은 서버 overMinutes')
  const fits = html(BudgetStep, budgetProps({ ...view, budget: planBudget(300, 360) }, { zone: 'Asia/Seoul' }))
  assert.ok(fits.includes(`<h1>${labels.LABELS.budget.fitsTitle}</h1>`))
  assert.ok(!fits.includes('day-opening__fill is-over'))
})

const IntroStep = load('components/steps/IntroStep.tsx', { '../../model/format': format })

test('시작_화면은_고르기_목록_수와_쓸_수_있는_시간을_보인다', () => {
  const out = html(IntroStep, { date: '2026-11-28', candidateCount: 7, capacityMinutes: 370, streak: 3 })
  assert.ok(out.includes(`<dt>${labels.LABELS.intro.candidates}</dt><dd>7</dd>`))
  assert.ok(out.includes('<dt>쓸 수 있는 시간</dt><dd>6시간 10분</dd>'))
  assert.ok(out.includes('<dd>3일</dd>'))
})

const FirstStep = load('components/steps/FirstStep.tsx', { '../../model/format': format, './StepHeading': { default: () => null } })

/** 서버 계획 항목. */
const planItem = (key, extra = {}) => ({
  key, itemId: null, kind: 'NEW', taskId: Number(key.slice(2)), scheduleId: null, taskVersion: 1, title: key, importance: 5,
  deadlineDate: null, impact: null, impactSource: null, doneCondition: null, doneConditionSource: null, plannedMinutes: null,
  defaultMinutes: 60, minutes: 60, plannedStart: null, scheduleStart: null, deferred: false, deferrable: true, asks: [], missing: [],
  ...extra,
})

test('첫_순서_줄은_서버의_시각과_분을_보인다', () => {
  const items = [
    planItem('t:1', { title: '보고서', plannedStart: '2026-11-28T09:30:00', plannedMinutes: 45, minutes: 45 }),
    // 서울 10:00
    planItem('s:2', { kind: 'SCHEDULE', taskId: null, scheduleId: 2, title: '회의', scheduleStart: '2026-11-28T01:00:00Z', minutes: 30 }),
    planItem('t:3', { title: '정리', minutes: 90 }),
  ]
  const out = html(FirstStep, { items, chosen: 's:2', zone: 'Asia/Seoul', locked: false, onChoose() {} })
  assert.equal(count(out, 'class="day-opening__opt"'), 3)
  assert.ok(out.includes('<span class="day-opening__pick-time">09:30</span><b>보고서</b>'))
  assert.ok(out.includes('예상 45분'), '할 일은 서버 분을 예상으로')
  assert.ok(out.includes('<span class="day-opening__pick-time">10:00</span><b>회의</b>'))
  assert.ok(out.includes('<span class="day-opening__meta">30분</span>'), '일정은 서버 분 그대로')
  assert.ok(out.includes('<b>정리</b>') && !out.includes('</span><b>정리</b>'), '시각 없는 할 일은 시각을 붙이지 않는다')
  assert.ok(out.includes('예상 1시간 30분'))
  assert.equal(count(out, 'aria-pressed="true"'), 1)
  const at = out.indexOf('aria-pressed="true"')
  assert.ok(at > out.indexOf('보고서') && at < out.indexOf('회의'), '고른 줄은 일정 줄')
})

/** 고르기 목록 항목(`PickEntryView`). */
const pickEntry = (key, extra = {}) => ({
  key, kind: 'NEW', taskId: Number(key.slice(2)), scheduleId: null, taskVersion: 1, title: key, importance: 5, deadlineDate: null,
  defaultMinutes: 30, calibrationFactor: null, scheduleStart: null, preselected: false, ...extra,
})

/** 고르기 부품을 훅 하네스로 불러온다. 검색 API와 타이머는 시험이 쥔다. */
const pickStep = (search) => {
  const h = hookRunner()
  const timers = []
  const Pick = load(
    'components/steps/PickStep.tsx',
    {
      react: h.react,
      './StepHeading': { default: Heading },
      '../../model/format': format,
      '../../api/dayOpeningApi': { searchPickableTasks: search },
    },
    {
      AbortController,
      setTimeout: (fn, ms) => timers.push({ fn, ms, live: true }) - 1,
      clearTimeout: (id) => {
        if (timers[id]) timers[id].live = false
      },
    },
  )
  return { h, timers, Pick }
}

test('고르기는_서버_목록을_묶음대로_그리고_가득_차면_고르지_않은_카드를_막는다', () => {
  const { LABELS } = labels
  const { h, Pick } = pickStep(async () => assert.fail('검색하지 않는다'))
  const entries = [
    // 서울 10:00
    pickEntry('s:40', { kind: 'SCHEDULE', taskId: null, scheduleId: 40, title: '주간 팀 회의', scheduleStart: '2026-11-28T01:00:00Z' }),
    pickEntry('t:5', { kind: 'MOVE', title: '디자인 시안 정리' }),
    pickEntry('t:6', { title: '리서치 정리' }),
  ]
  const props = { entries, picked: ['t:5'], today: '2026-11-28', zone: 'Asia/Seoul', preselectedCount: 1, onToggle() {}, onAdd() {} }
  const cards = (out) => [...out.matchAll(/<button[^>]*day-opening__opt--pick[^>]*>/g)].map((m) => m[0])
  const open = renderToStaticMarkup(h.render(() => Pick({ ...props, full: false })))
  assert.ok(cards(open).every((tag) => !tag.includes('disabled')))
  assert.ok(!open.includes(LABELS.pick.full))
  const at = (text) => open.indexOf(text)
  assert.ok(at(LABELS.pick.schedulesHeader) < at('주간 팀 회의') && at('주간 팀 회의') < at(LABELS.pick.tasksHeader))
  assert.ok(at(LABELS.pick.tasksHeader) < at('디자인 시안 정리') && at('디자인 시안 정리') < at('리서치 정리'), '서버 차례 그대로')
  assert.ok(open.includes('<span class="day-opening__pick-time">10:00</span><b>주간 팀 회의</b>'))
  const full = renderToStaticMarkup(h.render(() => Pick({ ...props, full: true })))
  const tags = cards(full)
  assert.equal(tags.length, 3)
  assert.ok(!tags[1].includes('disabled'), '고른 카드는 뺄 수 있다')
  assert.ok(tags[0].includes('disabled') && tags[2].includes('disabled'), '고르지 않은 카드는 막는다')
  assert.ok(full.includes(LABELS.pick.full))
})

test('찾기는_서버_검색을_부르고_이미_있는_키는_빼고_비었다는_말은_서버_empty일_때만', async () => {
  const { LABELS } = labels
  const calls = []
  const answers = []
  const { h, timers, Pick } = pickStep((...args) => {
    calls.push(args)
    return Promise.resolve(answers.shift())
  })
  const added = []
  const entries = [pickEntry('s:5', { kind: 'SCHEDULE', taskId: 9, scheduleId: 5, title: '이미 있는 일정', scheduleStart: '2026-11-28T01:00:00Z' })]
  const props = { entries, picked: [], today: '2026-11-28', zone: 'Asia/Seoul', preselectedCount: 0, full: false, onToggle() {}, onAdd: (entry) => added.push(entry) }
  const draw = () => h.render(() => Pick(props))
  const type = async (text, answer) => {
    answers.push(answer)
    findAll(draw(), (node) => node.type === 'input')[0].props.onChange({ target: { value: text } })
    draw()
    const timer = timers.at(-1)
    assert.equal(timer.ms, 300, '300ms 뒤에 찾는다')
    timer.fn()
    await settle()
    return draw()
  }
  buttonWith(draw(), LABELS.pick.search).props.onClick()
  draw()

  const found = { query: '보고', entries: [pickEntry('s:5', { kind: 'SCHEDULE', taskId: 9, scheduleId: 5, title: '이미 있는 일정' }), pickEntry('t:7', { title: '주간 보고' })], empty: false }
  const tree = await type(' 보고 ', found)
  assert.equal(calls.length, 1)
  assert.equal(calls[0][0], '보고')
  assert.equal(calls[0][1], 10)
  assert.ok(calls[0][2] instanceof AbortSignal, '바뀌면 앞 검색을 끊는 signal')
  const out = renderToStaticMarkup(tree)
  const search = out.slice(out.indexOf('day-opening__search'))
  assert.ok(search.includes('주간 보고'))
  assert.ok(!search.includes('이미 있는 일정'), '이미 목록에 있는 키는 뺀다')
  assert.ok(!out.includes(LABELS.pick.searchEmpty))
  findAll(tree, (node) => node.props.entry?.key === 't:7')[0].props.onClick()
  assert.deepEqual(added.map((entry) => entry.key), ['t:7'], '찾은 카드는 서버 항목 그대로 더한다')

  const onlyKnown = await type('일정', { query: '일정', entries: [found.entries[0]], empty: false })
  assert.ok(!renderToStaticMarkup(onlyKnown).includes(LABELS.pick.searchEmpty), '다 빠져도 서버가 empty가 아니면 말하지 않는다')
  const nothing = await type('없음', { query: '없음', entries: [], empty: false })
  assert.ok(!renderToStaticMarkup(nothing).includes(LABELS.pick.searchEmpty), '결과 0이어도 서버 empty가 아니면 말하지 않는다')
  const empty = await type('정말 없음', { query: '정말 없음', entries: [], empty: true })
  assert.ok(renderToStaticMarkup(empty).includes(LABELS.pick.searchEmpty), '서버가 empty라고 하면 말한다')
  assert.deepEqual(calls.map((args) => args[0]), ['보고', '일정', '없음', '정말 없음'])
})
