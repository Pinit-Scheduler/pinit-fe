import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { apiError, requireFrom } from './support/errors.mjs'
import { loadModules } from './support/mocks.mjs'

const modules = loadModules()
const labels = modules('src/features/day-opening/model/labels.ts')
const saveQueue = modules('src/features/day-opening/model/saveQueue.ts')

const load = (relativePath, dependencies = {}) => {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom(dependencies), URLSearchParams, Promise, AbortController })
  return module.exports
}

const api = load('../src/features/day-opening/api/dayOpeningApi.ts', {
  '@shared/api/config': { buildApiUrl: (path, version) => `https://api.test/${version}${path}` },
  '../model/labels': labels,
  '@shared/api/httpClient': { httpClient: async () => ({}) },
})
const saverModule = load('../src/features/day-opening/hooks/dayOpeningSaver.ts', {
  '../api/dayOpeningApi': api,
  '../model/saveQueue': saveQueue,
})
const { createEvaluator } = load('../src/features/day-opening/hooks/dayOpeningEvaluator.ts', {
  '../api/dayOpeningApi': api,
})

const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const settled = async (promise) => {
  let done = false
  promise.then(() => {
    done = true
  })
  await tick()
  return done
}
/** evaluate 스텁: 부를 때마다 {body, signal, resolve, reject}를 쌓는다. 취소되면 AbortError로 거절한다. */
const stub = () => {
  const calls = []
  const evaluate = (body, signal) =>
    new Promise((resolve, reject) => {
      calls.push({ body, signal, resolve, reject })
      signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })))
    })
  return { calls, evaluate }
}
const body = (taskId) => ({ date: '2026-11-28', items: [{ taskId }], firstTaskId: null, firstScheduleId: null })
const make = ({ saver = () => null } = {}) => {
  const { calls, evaluate } = stub()
  const plans = []
  const failures = []
  const evaluator = createEvaluator({
    saver,
    evaluate,
    onPlan: (plan) => plans.push(plan),
    onFailure: (failure) => failures.push(failure),
  })
  return { calls, plans, failures, evaluator }
}
const answer = (version, plan) => ({ version, plan })

test('새_요청은_앞_요청을_취소하고_마지막_응답만_알린다', async () => {
  const { calls, plans, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  evaluator.request(body(2))
  await tick()
  assert.equal(calls.length, 2)
  assert.equal(calls[0].signal.aborted, true)
  assert.equal(calls[1].signal.aborted, false)
  calls[0].resolve(answer(1, 'PA'))
  calls[1].resolve(answer(1, 'PB'))
  await tick()
  assert.deepEqual(plans, ['PB'])
})

test('저장이_보내는_중이면_끝난_뒤_그_version으로_보낸다', async () => {
  const saveCalls = []
  const save = (request) => new Promise((resolve, reject) => saveCalls.push({ request, resolve, reject }))
  const saver = saverModule.createDayOpeningSaver({ account: '1', date: '2026-11-28', version: 3, save })
  saver.change(body(9))
  assert.equal(saver.state().inFlight !== null, true)
  const { calls, evaluator } = make({ saver: () => saver })
  evaluator.request(body(1))
  await tick()
  assert.equal(calls.length, 0)
  assert.equal(evaluator.pending(), true)
  saveCalls[0].resolve({ version: 4, plan: 'S' })
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.expectedVersion, 4)
})

test('저장을_기다리는_동안_새_요청이_오면_마지막_것만_보낸다', async () => {
  const saveCalls = []
  const save = (request) => new Promise((resolve, reject) => saveCalls.push({ request, resolve, reject }))
  const saver = saverModule.createDayOpeningSaver({ account: '1', date: '2026-11-28', version: 3, save })
  saver.change(body(9))
  const { calls, evaluator } = make({ saver: () => saver })
  evaluator.request(body(1))
  evaluator.request(body(2))
  saveCalls[0].resolve({ version: 4, plan: 'S' })
  await tick()
  assert.equal(calls.length, 1)
  assert.deepEqual(calls[0].body.items, [{ taskId: 2 }])
})

test('저장_줄이_없으면_바로_version_0으로_보낸다', async () => {
  const { calls, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  assert.equal(calls.length, 1)
  assert.equal(calls[0].body.expectedVersion, 0)
})

test('실패는_한_번_알리고_계획은_알리지_않는다', async () => {
  const reason = '모두 미룰 수는 없어요. 한 가지는 오늘 하세요.'
  const { calls, plans, failures, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  calls[0].reject(apiError(reason, 400, { errors: [{ field: 'items', rejectedValue: 'ALL_DEFERRED', reason }] }))
  await tick()
  assert.equal(failures.length, 1)
  assert.equal(failures[0].kind, 'rejected')
  assert.equal(failures[0].message, reason)
  assert.deepEqual(plans, [])
  assert.equal(evaluator.pending(), false)
})

test('취소된_요청의_실패는_알리지_않는다', async () => {
  const { calls, plans, failures, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  evaluator.request(body(2))
  await tick()
  calls[0].reject(Object.assign(new Error('x'), { name: 'AbortError' }))
  await tick()
  assert.deepEqual(failures, [])
  calls[1].resolve(answer(1, 'PB'))
  await tick()
  assert.deepEqual(plans, ['PB'])
})

test('앞_요청의_네트워크_실패도_취소된_뒤에는_알리지_않는다', async () => {
  const { calls, failures, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  evaluator.request(body(2))
  await tick()
  calls[0].reject(apiError('', 503, null))
  await tick()
  assert.deepEqual(failures, [])
})

test('reset_뒤에_온_응답은_버린다', async () => {
  const { calls, plans, failures, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  evaluator.reset()
  assert.equal(calls[0].signal.aborted, true)
  calls[0].resolve(answer(1, 'PA'))
  await tick()
  assert.deepEqual(plans, [])
  assert.deepEqual(failures, [])
  assert.equal(evaluator.pending(), false)
})

test('reset_뒤에_온_실패는_버린다', async () => {
  const { calls, failures, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  evaluator.reset()
  calls[0].reject(apiError('', 503, null))
  await tick()
  assert.deepEqual(failures, [])
})

test('reset은_저장을_기다리는_요청을_보내지_않는다', async () => {
  const saveCalls = []
  const save = (request) => new Promise((resolve, reject) => saveCalls.push({ request, resolve, reject }))
  const saver = saverModule.createDayOpeningSaver({ account: '1', date: '2026-11-28', version: 3, save })
  saver.change(body(9))
  const { calls, evaluator } = make({ saver: () => saver })
  const waiting = evaluator.whenSettled()
  evaluator.request(body(1))
  evaluator.reset()
  assert.equal(await settled(evaluator.whenSettled()), true)
  saveCalls[0].resolve({ version: 4, plan: 'S' })
  await tick()
  assert.equal(calls.length, 0)
  await waiting
})

test('whenSettled는_마지막_요청이_끝나면_풀린다', async () => {
  const { calls, evaluator } = make()
  assert.equal(await settled(evaluator.whenSettled()), true, '요청이 없으면 바로')
  evaluator.request(body(1))
  await tick()
  evaluator.request(body(2))
  await tick()
  const waiting = evaluator.whenSettled()
  calls[0].resolve(answer(1, 'PA'))
  assert.equal(await settled(waiting), false)
  assert.equal(evaluator.pending(), true)
  calls[1].resolve(answer(1, 'PB'))
  assert.equal(await settled(waiting), true)
  assert.equal(evaluator.pending(), false)
})

test('whenSettled는_실패와_취소에도_풀린다', async () => {
  const { calls, evaluator } = make()
  evaluator.request(body(1))
  await tick()
  const failing = evaluator.whenSettled()
  calls[0].reject(apiError('', 503, null))
  assert.equal(await settled(failing), true)
  evaluator.request(body(2))
  await tick()
  const cancelled = evaluator.whenSettled()
  evaluator.reset()
  assert.equal(await settled(cancelled), true)
})
