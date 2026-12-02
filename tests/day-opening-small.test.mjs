import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const warmup = load('src/features/day-opening/model/warmup.ts')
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

test('동의는 서버가 묻고 아는 버전이고 이 기기에서 거절하지 않았을 때만 묻는다', () => {
  const ask = (serverAsks, version, declined) => consent.askConsentHere(serverAsks, version, declined, '7', '1')
  assert.equal(ask(true, '1', null), true)
  assert.equal(ask(false, '1', null), false, '서버가 묻지 않으면 묻지 않는다')
  assert.equal(ask(true, '2', null), false, '모르는 버전')
  assert.equal(ask(true, '1', '7|1'), false, '이 기기에서 거절했다')
  assert.equal(ask(true, '1', '8|1'), true, '다른 계정의 거절')
  assert.equal(ask(true, '1', '7|0'), true, '다른 버전의 거절')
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
