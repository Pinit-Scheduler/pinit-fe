import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const fresh = () => loadModules()('src/features/day-opening/completionCheckStore.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))

test('요청 하나를 기억하고 새 요청이 대신한다', () => {
  const store = fresh()
  assert.equal(store.currentCompletionCheck(), null)
  store.requestCompletionCheck({ taskId: 4, scheduleId: null, via: 'COMPLETION' })
  assert.deepEqual(plain(store.currentCompletionCheck()), { taskId: 4, scheduleId: null, via: 'COMPLETION' })
  store.requestCompletionCheck({ taskId: 5, scheduleId: null, via: 'TODAY_SHARE' })
  assert.deepEqual(plain(store.currentCompletionCheck()), { taskId: 5, scheduleId: null, via: 'TODAY_SHARE' })
})

test('구독자는 바뀔 때마다 한 번 듣는다', () => {
  const store = fresh()
  let heard = 0
  const stop = store.subscribeCompletionCheck(() => {
    heard += 1
  })
  store.requestCompletionCheck({ taskId: 4, scheduleId: null, via: 'COMPLETION' })
  store.requestCompletionCheck({ taskId: 5, scheduleId: null, via: 'COMPLETION' })
  store.clearCompletionCheck()
  assert.equal(heard, 3)
  stop()
  store.requestCompletionCheck({ taskId: 6, scheduleId: null, via: 'COMPLETION' })
  assert.equal(heard, 3, '그만 들은 뒤에는 듣지 않는다')
})

test('비우면 없다', () => {
  const store = fresh()
  store.requestCompletionCheck({ taskId: 4, scheduleId: null, via: 'COMPLETION' })
  store.clearCompletionCheck()
  assert.equal(store.currentCompletionCheck(), null)
})
