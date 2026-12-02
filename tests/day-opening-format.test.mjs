import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const format = load('src/features/day-opening/model/format.ts')
const labels = load('src/features/day-opening/model/labels.ts')
const when = load('src/features/day-opening/model/when.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

test('분을 시간과 분으로 쓴다', () => {
  assert.deepEqual(
    [0, 5, 45, 60, 90, 150, 220, 720].map(format.formatMinutes),
    ['0분', '5분', '45분', '1시간', '1시간 30분', '2시간 30분', '3시간 40분', '12시간'],
  )
})

test('마감 표시', () => {
  const today = '2026-11-28'
  assert.deepEqual(plain(format.deadlineLabel('2026-11-30', today)), { text: 'D-2', urgent: false })
  assert.deepEqual(plain(format.deadlineLabel('2026-11-29', today)), { text: 'D-1', urgent: true })
  assert.deepEqual(plain(format.deadlineLabel(today, today)), { text: '오늘 마감', urgent: true })
  assert.deepEqual(plain(format.deadlineLabel('2026-11-26', today)), { text: '마감 2일 지남', urgent: true })
  assert.deepEqual(plain(format.deadlineLabel(null, today)), { text: '마감 없음', urgent: false })
  assert.equal(format.daysBetween('2026-12-31', '2027-01-01'), 1)
  assert.equal(format.daysBetween('2026-11-30', '2026-12-01'), 1)
  assert.deepEqual(plain(format.deadlineLabel('2027-01-01', '2026-12-31')), { text: 'D-1', urgent: true })
})

test('날짜 머리', () => {
  assert.equal(format.dateKicker('2026-11-28'), '11월 28일 토요일')
  assert.equal(format.dateKicker('2026-11-30'), '11월 30일 월요일')
  assert.equal(format.shortDate('2026-11-03'), '11/3')
  assert.deepEqual([1.25, 1.2, 1].map(format.formatFactor), ['1.25', '1.2', '1'])
})

test('조사는 받침에 맞춘다', () => {
  assert.equal(labels.timeBand(90), '1시간 30분으로 잡았어요')
  assert.equal(labels.budgetOverLead(30), '30분이 넘쳐요. 내일로 미룰 일을 눌러 고르세요.')
  assert.ok(labels.deferBand(150).endsWith('이제 2시간 30분이에요.'))
  assert.deepEqual(plain(labels.calibrationChips(110, 90, 1.2)), ['1시간 50분으로 늘리기', '1시간 30분 그대로'])
  assert.equal(labels.calibrationChips(60, 75, 0.8)[0], '1시간으로 줄이기')
})

test('미루기 고르기 문구', () => {
  assert.equal(labels.deferCta(2), '2개 내일로 미루기')
  assert.ok(labels.deferOverBand(120, 30).includes('이제 2시간, 아직 30분이 넘쳐요'))
  assert.equal(labels.LABELS.topBar.back, '이전 단계')
  assert.equal(labels.LABELS.budget.deferredTag, '내일로')
  assert.equal(labels.LABELS.budget.shrinkRow, '줄이기')
  assert.equal(labels.LABELS.budget.fitsDeferredLead, '미룬 일을 다시 넣으려면 눌러서 끄세요.')
  assert.equal(labels.LABELS.budget.undeferTitle, '오늘 목록에 다시 넣었어요')
})

test('보정 문장', () => {
  assert.equal(labels.calibrationLine(1.2), '최근 기록을 보면 비슷한 일은 예상보다 1.2배 걸렸어요.')
  assert.ok(labels.calibrationLine(0.8).endsWith('예상의 0.8배면 끝났어요.'))
})

test('고르기 단추', () => {
  assert.equal(labels.pickCta(3), '3개로 시작')
  assert.equal(labels.pickCta(0), '하나 이상 골라 주세요')
  assert.equal(labels.pickLead(0), '마감이 가까운 순서로 보여 드려요.')
  assert.equal(labels.pickLead(3), '마감과 중요도를 보고 3개를 먼저 골라 뒀어요.')
})

test('막대_오른쪽과_넘침_머리는_쓸_수_있는_시간이다', () => {
  assert.deepEqual(plain(labels.budgetBar(150, 120)), { selected: '고른 일 2시간 30분', capacity: '쓸 수 있는 시간 2시간' })
  assert.equal(labels.LABELS.budget.overTitle, '쓸 수 있는 시간보다 많아요')
  assert.equal(labels.LABELS.intro.remaining, '쓸 수 있는 시간')
})

test('인자가 있는 문구', () => {
  assert.equal(labels.finishSummary(3, 210, 13), '3개 · 3시간 30분 · 연속 13일')
  assert.equal(labels.streakDays(12), '12일')
  assert.equal(labels.stepCount(3, 11), '3 / 11')
  assert.equal(labels.streakPill(12), '12일 연속')
  assert.equal(labels.panelSummary(3, 240), '3개 · 4시간')
  assert.equal(labels.sourceLabel('AI'), 'AI 제안')
  assert.equal(labels.sourceLabel('HISTORY'), '지난 답')
  assert.equal(labels.sourceLabel('TYPED'), null)
  assert.equal(labels.reviewOpenedDays(5), '하루를 연 날 5/7일')
  assert.equal(labels.reviewMeasured(2, 150, 165), '실제 시간을 아는 2개: 예상 2시간 30분 · 실제 2시간 45분')
  assert.equal(labels.DAY_OPENING_DISCLOSURE_VERSION, '2')
  assert.equal(labels.CONFETTI_MS, 2400)
  assert.equal(labels.CONFETTI_PIECES, 110)
  assert.equal(labels.SUGGESTION_TIMEOUT_MS, 8000)
  assert.deepEqual(plain(labels.TIME_CHIPS), [30, 45, 60, 90, 120, 150])
})

test('동의 안내는 아는 버전만', () => {
  const disclosure = labels.disclosureFor('2', 'Anthropic')
  assert.equal(disclosure.title, '선택지를 AI가 제안해도 될까요?')
  assert.ok(disclosure.lead.includes('외부 AI 제공자(Anthropic)'))
  assert.ok(disclosure.sends.startsWith('고른 할 일과 일정의 제목·설명·시작·길이'))
  assert.equal(labels.disclosureFor('1', 'Anthropic'), null)
})

test('서버 문구 둘을 상수로 두지 않는다', () => {
  const source = readFileSync(new URL('../src/features/day-opening/model/labels.ts', import.meta.url), 'utf8')
  assert.equal(source.includes('날짜가 바뀌었어요'), false)
  assert.equal(source.includes('먼저 바뀌었어요'), false)
})

test('해요체', () => {
  const leaves = []
  const walk = (value) => {
    if (typeof value === 'string') leaves.push(value)
    else if (value && typeof value === 'object') Object.values(value).forEach(walk)
  }
  walk(labels.LABELS)
  assert.ok(leaves.length > 50, '문구를 모두 모았다')
  const sentences = leaves.filter((text) => /[.?!]$/.test(text))
  assert.deepEqual(sentences.filter((text) => !/요[.?!]$/.test(text)), [])
})

test('보기_이름은_지금_시작이면_지금이_붙는다', () => {
  assert.equal(when.formatWhen('2026-11-30T10:20:00', '2026-11-30T10:17:30'), '지금 10:20')
  assert.equal(when.formatWhen('2026-11-30T10:20:00', '2026-11-30T10:20:00'), '지금 10:20')
  assert.equal(when.formatWhen('2026-11-30T10:25:00', '2026-11-30T10:17:30'), '10:25')
  assert.equal(when.formatWhen('2026-11-30T14:30:00', '2026-11-30T10:17:30'), '14:30')
  assert.equal(when.formatWhen('2026-11-30T14:30:00'), '14:30')
})
