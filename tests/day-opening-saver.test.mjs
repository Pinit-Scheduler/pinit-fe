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
  vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom(dependencies), URLSearchParams, Promise })
  return module.exports
}

const api = load('../src/features/day-opening/api/dayOpeningApi.ts', {
  '@shared/api/config': { buildApiUrl: (path, version) => `https://api.test/${version}${path}` },
  '../model/labels': labels,
  '@shared/api/httpClient': { httpClient: async () => ({}) },
})
const saverModule = () => load('../src/features/day-opening/hooks/dayOpeningSaver.ts', {
  '../api/dayOpeningApi': api,
  '../model/saveQueue': saveQueue,
})

/** 손으로 답하는 R2. `answer(i, value)`로 i번째 요청에 답하고 `refuse(i, error)`로 실패시킨다. */
const manualSave = () => {
  const calls = []
  const save = (request) =>
    new Promise((resolve, reject) => {
      calls.push({ request, resolve, reject })
    })
  return { calls, save }
}
const tick = () => new Promise((resolve) => setTimeout(resolve, 0))
const draft = (taskId) => ({ date: '2026-11-28', items: [{ taskId }], firstTaskId: null })
const settled = async (promise) => {
  let done = false
  promise.then(() => {
    done = true
  })
  await tick()
  return done
}

const FINISHED = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'

test('다른 화면이 마친 날의 저장은 한 번 알리고 다시 읽는다(다시 보내지 않는다)', async () => {
  const { createDayOpeningSaver } = saverModule()
  const { calls, save } = manualSave()
  const saver = createDayOpeningSaver({ account: '1', date: '2026-11-28', version: 2, save })
  const effects = []
  saver.setOnEffect((effect) => effects.push(effect))
  saver.change(draft(1))
  saver.change(draft(4))
  calls[0].reject(apiError(FINISHED, 409, { code: 'DAY_FINISHED', message: FINISHED, latestVersion: 3 }))
  await tick()
  assert.deepEqual(JSON.parse(JSON.stringify(effects)), [{ type: 'reload', message: FINISHED }])
  saver.retry()
  saver.change(draft(5))
  await tick()
  assert.equal(calls.length, 1, '같은 저장을 다시 보내지 않는다')
  assert.equal(saver.state().stopped, true)
  assert.equal(await settled(saver.whenIdle()), true)
})

test('저장_응답의_plan을_state에_남긴다', async () => {
  const { createDayOpeningSaver } = saverModule()
  const { calls, save } = manualSave()
  const saver = createDayOpeningSaver({ account: '1', date: '2026-11-28', version: 0, save })
  assert.equal(saver.state().plan, null)
  saver.change(draft(1))
  const plan = { items: [], marker: 'P' }
  calls[0].resolve({ version: 1, plan })
  await tick()
  assert.equal(saver.state().plan, plan)
  assert.equal(saver.state().version, 1)
})

test('쌓인 저장이 있는 채 실패해도 기다림이 풀린다', async () => {
  for (const error of [apiError('', 503, null), apiError('5분 단위', 400, { errors: [{ field: 'items[0].plannedMinutes', rejectedValue: 'MINUTES_NOT_STEP', reason: '5분 단위' }] })]) {
    const { createDayOpeningSaver } = saverModule()
    const { calls, save } = manualSave()
    const saver = createDayOpeningSaver({ account: '1', date: '2026-11-28', version: 0, save })
    saver.change(draft(1))
    saver.change(draft(4))
    const waiting = saver.whenIdle()
    calls[0].reject(error)
    assert.equal(await settled(waiting), true, `실패(${error.status}) 뒤에는 기다릴 것이 없다`)
    assert.equal(await settled(saver.whenIdle()), true)
    assert.equal(saver.state().queued.items[0].taskId, 4, '다시 시도할 것은 남긴다')
  }
})

test('다시 연 화면은 다른 계정의 저장 줄을 쓰지 않는다', async () => {
  const saver = saverModule()
  const { calls, save } = manualSave()
  const first = saver.startSaver({ account: 'a', date: '2026-11-28', version: 0, save })
  first.change(draft(1))
  assert.equal(saver.currentSaver('a'), first)
  assert.equal(saver.currentSaver('b'), null, '계정 b는 a가 남긴 저장 줄을 기다리지 않는다')
  assert.equal(calls.length, 1)
})

test('계정이 바뀐 뒤에는 쌓인 저장을 보내지 않는다', async () => {
  const { createDayOpeningSaver } = saverModule()
  const { calls, save } = manualSave()
  let account = 'a'
  const saver = createDayOpeningSaver({ account: 'a', date: '2026-11-28', version: 0, save, accountNow: () => account })
  saver.change(draft(1))
  saver.change(draft(4))
  account = 'b'
  calls[0].resolve({ version: 1 })
  await tick()
  assert.equal(calls.length, 1, '새 계정의 로그인으로 a의 초안을 보내지 않는다')
  assert.equal(saver.state().queued, null)
  assert.equal(saver.state().stopped, true)
  assert.equal(await settled(saver.whenIdle()), true)
})
