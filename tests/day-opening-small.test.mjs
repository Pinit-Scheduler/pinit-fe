import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const warmup = load('src/features/day-opening/model/warmup.ts')
const streak = load('src/features/day-opening/model/streak.ts')
const consent = load('src/features/day-opening/model/consent.ts')
const keys = load('src/features/day-opening/model/keys.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

const question = {
  kind: 'NEAREST_DEADLINE_DDAY',
  prompt: '"발표 자료 만들기" 마감까지 며칠 남았을까요?',
  choices: ['D-1', 'D-2', 'D-3'],
  answerIndex: 1,
  explanation: '마감은 11월 30일 월요일이에요.',
}

test('맞히면 초록 띠와 맥락', () => {
  assert.deepEqual(plain(warmup.gradeWarmup(question, 1)), {
    correct: true,
    answerIndex: 1,
    chosenIndex: 1,
    tone: 'good',
    title: '맞아요!',
    body: question.explanation,
  })
})

test('틀리면 주황 띠와 정답', () => {
  assert.deepEqual(plain(warmup.gradeWarmup(question, 2)), {
    correct: false,
    answerIndex: 1,
    chosenIndex: 2,
    tone: 'miss',
    title: '정답은 이거예요',
    body: 'D-2 · ' + question.explanation,
  })
})

test('연속은 오늘 처음 마칠 때만 오른다', () => {
  const t = (before, after) => plain(streak.streakTransition(before, after))
  assert.deepEqual(t({ current: 12, todayDone: false }, { current: 13, todayDone: true }), { from: 12, to: 13, bumped: true })
  assert.deepEqual(t({ current: 0, todayDone: false }, { current: 1, todayDone: true }), { from: 0, to: 1, bumped: true })
  assert.deepEqual(t({ current: 13, todayDone: true }, { current: 13, todayDone: true }), { from: 13, to: 13, bumped: false })
  assert.deepEqual(t({ current: 5, todayDone: true }, { current: 5, todayDone: true }), { from: 5, to: 5, bumped: false })
})

test('동의는 쓸 수 있고 아직 안 했고 아는 버전이고 거절하지 않았을 때만 묻는다', () => {
  const base = { available: true, consent: { currentVersion: '1', consented: false, provider: 'Anthropic' }, dailyLimit: 10, usedToday: 0 }
  const ask = (availability, declined) => consent.shouldAskConsent(availability, declined, '7', '1')
  assert.equal(ask(base, null), true)
  assert.equal(ask({ ...base, available: false }, null), false)
  assert.equal(ask({ ...base, consent: { ...base.consent, consented: true } }, null), false)
  assert.equal(ask({ ...base, consent: { ...base.consent, currentVersion: '2' } }, null), false)
  assert.equal(ask(base, '7|1'), false)
  assert.equal(ask(base, '8|1'), true)
  assert.equal(ask(base, '7|0'), true)
  assert.equal(consent.declinedValue('7', '1'), '7|1')
})

test('Enter는 켜진 단추를 누르고 조합 중에는 아무것도 하지 않는다', () => {
  assert.equal(keys.keyIntent({ key: 'Enter' }, true), 'confirm')
  assert.equal(keys.keyIntent({ key: 'Enter' }, false), null)
  assert.equal(keys.keyIntent({ key: 'Enter', isComposing: true }, true), null)
  assert.equal(keys.keyIntent({ key: 'Enter', keyCode: 229 }, true), null)
  assert.equal(keys.keyIntent({ key: 'Escape' }, true), 'close')
  assert.equal(keys.keyIntent({ key: 'Escape', isComposing: true }, true), null)
  assert.equal(keys.keyIntent({ key: 'a' }, true), null)
})
