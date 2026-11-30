import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'
import { hookRunner, settle } from './support/hooks.mjs'
import { loadModules } from './support/mocks.mjs'

const modules = loadModules()
const answers = modules('src/features/day-opening/model/answers.ts')
const labels = modules('src/features/day-opening/model/labels.ts')

const setup = () => {
  const h = hookRunner()
  const calls = []
  let account = 'a'
  let source_ = 'AI'
  const source = readFileSync(new URL('../src/features/day-opening/hooks/useSuggestions.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    setTimeout,
    clearTimeout,
    AbortController,
    require: requireFrom({
      react: h.react,
      '../api/dayOpeningApi': {
        requestSuggestions: async (taskIds, scheduleIds) => {
          calls.push({ account, taskIds, scheduleIds })
          return { source: source_, items: taskIds.map((taskId) => ({ taskId, impacts: [`${account}의 답`], doneConditions: [] })) }
        },
      },
      '../model/answers': answers,
      '../model/labels': labels,
      '@shared/hooks/useRevalidatingQuery': { currentAccountScope: () => account },
    }),
  })
  const use = module.exports.useSuggestions
  return { h, calls, use, as: (next) => (account = next), answer: (next) => (source_ = next) }
}

test('같은 날 같은 고른 목록이면 다시 부르지 않는다', async () => {
  const { h, calls, use } = setup()
  h.render(use).request('2026-11-28', [1, 4])
  await settle()
  h.render(use).request('2026-11-28', [4, 1])
  await settle()
  assert.equal(calls.length, 1)
  assert.equal(h.render(use).suggestions.status, 'ready')
})

test('다른 계정은 앞 계정이 받은 답을 다시 쓰지 않는다', async () => {
  const { h, calls, use, as } = setup()
  h.render(use).request('2026-11-28', [1, 4])
  await settle()
  as('b')
  h.render(use).request('2026-11-28', [1, 4])
  await settle()
  assert.equal(calls.length, 2, '계정이 바뀌면 다시 부른다')
  const state = h.render(use).suggestions
  assert.equal(state.response.items[0].impacts[0], 'b의 답')
})

test('동의 전 받은 지난 답은 기억하지 않아 같은 날 다시 부른다', async () => {
  const history = setup()
  history.answer('HISTORY')
  history.h.render(history.use).request('2026-11-28', [1, 4])
  await settle()
  history.h.render(history.use).request('2026-11-28', [1, 4])
  await settle()
  assert.equal(history.calls.length, 2, 'HISTORY는 모델을 부르지 않았으므로 기억하지 않는다')

  const ai = setup()
  ai.h.render(ai.use).request('2026-11-28', [1, 4])
  await settle()
  ai.h.render(ai.use).request('2026-11-28', [1, 4])
  await settle()
  assert.equal(ai.calls.length, 1, 'AI 답은 기억한다')
})

test('할_일과_일정을_나눠_부르고_일정만이면_빈_taskIds를_보낸다', async () => {
  const { h, calls, use } = setup()
  h.render(use).request('2026-11-28', [1], [30])
  await settle()
  h.render(use).request('2026-11-28', [], [30, 40])
  await settle()
  h.render(use).request('2026-11-28', [1], [30])
  await settle()
  assert.deepEqual(JSON.parse(JSON.stringify(calls.map((c) => [c.taskIds, c.scheduleIds]))), [[[1], [30]], [[], [30, 40]]], '같은 목록은 다시 부르지 않는다')
})
