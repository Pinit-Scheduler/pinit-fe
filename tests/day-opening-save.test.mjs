import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const save = load('src/features/day-opening/model/saveQueue.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

/** 차례로 적용하고 마지막 상태와 effect들을 돌려준다. */
const run = (state, ...actions) => {
  const effects = []
  for (const action of actions) {
    const result = action(state)
    state = result.state
    effects.push(plain(result.effect))
  }
  return { state, effects }
}
const change = (draft) => (s) => save.changed(s, draft)
const ok = (version, plan = null) => (s) => save.succeeded(s, version, plan)
const fail = (failure) => (s) => save.failed(s, failure)
const retry = () => (s) => save.retried(s)

test('처음 저장은 version 0으로 간다', () => {
  const { state, effects } = run(save.initialSave(0), change(1))
  assert.deepEqual(effects, [{ type: 'send', draft: 1, expectedVersion: 0 }])
  assert.equal(state.status, 'saving')
  assert.equal(save.idle(state), false)
})

test('성공한_저장은_응답의_계획을_남긴다', () => {
  const plan = { items: [] }
  const sending = save.changed(save.initialSave(1), 1).state
  assert.equal(sending.plan, null)
  const done = save.succeeded(sending, 2, plan)
  assert.equal(done.state.plan, plan)
  assert.equal(done.state.version, 2)
  const queued = save.succeeded(save.changed(sending, 2).state, 2, plan)
  assert.equal(queued.state.plan, plan, '이어 보내는 동안에도 마지막 계획을 남긴다')
})

test('보내는 중에 바뀐 것은 응답 뒤 마지막 것 하나만 보낸다', () => {
  const { state, effects } = run(save.initialSave(0), change(1), change(2), change(3), ok(1), ok(2))
  assert.deepEqual(effects, [{ type: 'send', draft: 1, expectedVersion: 0 }, null, null, { type: 'send', draft: 3, expectedVersion: 1 }, null])
  assert.equal(state.status, 'saved')
  assert.equal(state.version, 2)
  assert.equal(save.idle(state), true)
})

test('충돌은 쌓인 것을 버리고 다시 읽는다', () => {
  const { state, effects } = run(
    save.initialSave(0),
    change(1),
    change(2),
    fail({ kind: 'conflict', latestVersion: 4, message: '먼저 바뀌었어요.' }),
    change(5),
  )
  assert.deepEqual(effects.slice(2), [{ type: 'reload', message: '먼저 바뀌었어요.' }, null])
  assert.equal(state.queued, null)
  assert.equal(state.stopped, true)
})

test('날짜가 바뀌면 다시 보내지 않고 새로 시작한다', () => {
  const { state, effects } = run(
    save.initialSave(2),
    change(1),
    change(2),
    fail({ kind: 'day-changed', message: '날짜가 바뀜' }),
    change(3),
    retry(),
  )
  assert.deepEqual(effects.slice(2), [{ type: 'restart', message: '날짜가 바뀜' }, null, null])
  assert.equal(state.queued, null)
  assert.equal(state.inFlight, null)
})

test('규칙 위반은 그대로 두고 다음 변경을 보낸다', () => {
  const violations = [{ field: 'items[0].impact', rule: 'TEXT_TOO_LONG', reason: '길어요' }]
  const { state, effects } = run(save.initialSave(1), change(1), fail({ kind: 'rejected', message: '길어요', violations }))
  assert.deepEqual(effects[1], null)
  assert.equal(state.status, 'failed')
  assert.deepEqual(plain(state.failure.violations), violations)
  assert.deepEqual(plain(save.retried(state).effect), null, '규칙 위반은 다시 시도로 보내지 않는다')
  const next = save.changed(state, 2)
  assert.deepEqual(plain(next.effect), { type: 'send', draft: 2, expectedVersion: 1 })
  assert.equal(next.state.failure, null)
})

test('응답 없음은 다시 시도로 같은 version에 보낸다', () => {
  const lost = { kind: 'lost', message: '저장하지 못했어요.' }
  const once = run(save.initialSave(3), change(1), fail(lost), retry())
  assert.deepEqual(once.effects, [{ type: 'send', draft: 1, expectedVersion: 3 }, null, { type: 'send', draft: 1, expectedVersion: 3 }])
  assert.equal(once.state.status, 'saving')
  const queued = run(save.initialSave(3), change(1), change(2), fail(lost), retry())
  assert.deepEqual(queued.effects.at(-1), { type: 'send', draft: 2, expectedVersion: 3 })
  assert.equal(save.idle(run(save.initialSave(3), change(1), fail(lost)).state), true, '실패한 뒤에는 기다릴 것이 없다')
})

test('쌓인 것이 있는 채 실패하면 기다릴 것이 없다(다시 시도는 쌓인 것을 보낸다)', () => {
  for (const failure of [
    { kind: 'lost', message: '저장하지 못했어요.' },
    { kind: 'rejected', message: '길어요', violations: [] },
  ]) {
    const { state } = run(save.initialSave(1), change(1), change(2), fail(failure))
    assert.equal(state.queued, 2)
    assert.equal(save.idle(state), true, failure.kind)
  }
  const lost = run(save.initialSave(1), change(1), change(2), fail({ kind: 'lost', message: '저장하지 못했어요.' }), retry())
  assert.deepEqual(lost.effects.at(-1), { type: 'send', draft: 2, expectedVersion: 1 })
  assert.equal(save.idle(lost.state), false)
})

test('버린 줄은 쌓인 것을 보내지 않는다', () => {
  const { state, effects } = run(save.initialSave(0), change(1), change(2), (s) => save.abandoned(s), ok(1), change(3))
  assert.deepEqual(effects.slice(2), [null, null, null])
  assert.equal(state.queued, null)
  assert.equal(save.idle(state), true)
})
