import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { apiError, requireFrom } from './support/errors.mjs'
import { deferred, hookRunner, settle } from './support/hooks.mjs'
import { loadModules } from './support/mocks.mjs'

const modules = loadModules()
const model = (name) => modules(`src/features/day-opening/model/${name}.ts`)
const labels = model('labels')

const transpile = (relativePath, dependencies, globals = {}) => {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom(dependencies), URLSearchParams, Promise, ...globals })
  return module.exports
}

const opening = {
  id: 1,
  date: '2026-11-28',
  startedAt: '2026-11-28T00:10:00Z',
  finishedAt: null,
  firstTaskId: null,
  version: 1,
  items: [
    {
      id: 10,
      taskId: 1,
      position: 0,
      taskTitle: 'UI 리서치 정리',
      taskState: 'ACTIVE',
      impact: '왜',
      impactSource: 'TYPED',
      doneCondition: '끝',
      doneConditionSource: 'TYPED',
      plannedMinutes: 30,
      deferred: false,
      outcome: 'NONE',
      outcomeVia: null,
      actualMinutes: null,
    },
  ],
}
const today = {
  date: '2026-11-28',
  zoneId: 'Asia/Seoul',
  opening,
  candidates: [],
  remainingMinutes: 600,
  streak: { current: 3, todayDone: false },
  warmup: null,
  yesterdayPending: [],
  suggestions: { available: false, consent: { currentVersion: '1', consented: false, provider: 'Anthropic' }, dailyLimit: 10, usedToday: 0 },
}

/** R2·R4를 손으로 답하는 하루 열기 흐름. */
const setup = (overrides = {}, storage = new Map()) => {
  const h = hookRunner()
  const read = { ...today, ...overrides }
  const requests = []
  const api = transpile('../src/features/day-opening/api/dayOpeningApi.ts', {
    '@shared/api/config': { buildApiUrl: (path, version) => `https://api.test/${version}${path}` },
    '../model/labels': labels,
    '@shared/api/httpClient': {
      httpClient: (url, options = {}) => {
        const call = { url, method: options.method ?? 'GET', body: options.json, ...deferred() }
        requests.push(call)
        return call.promise
      },
    },
  })
  const saver = transpile('../src/features/day-opening/hooks/dayOpeningSaver.ts', {
    '../api/dayOpeningApi': api,
    '../model/saveQueue': model('saveQueue'),
  })
  const toasts = []
  const toast = { addToast: (message, tone) => toasts.push([message, tone]) }
  const suggestions = { suggestions: { status: 'loading', requestId: 1 }, request: () => {} }
  const { useDayOpeningFlow } = transpile('../src/features/day-opening/hooks/useDayOpeningFlow.ts', {
    react: h.react,
    '@contexts/ToastContext': { useToast: () => toast },
    '@shared/hooks/useRevalidatingQuery': { currentAccountScope: () => 'a' },
    '@shared/utils/safeStorage': {
      readText: (key) => storage.get(key) ?? null,
      writeText: (key, value) => storage.set(key, value),
      accountStorageKey: (key, account) => `${key}.${account}`,
      STORAGE_KEYS: { dayOpeningAiDeclined: 'pinit.dayOpening.aiDeclined' },
    },
    '../api/dayOpeningApi': api,
    '../api/dayOpeningQuery': { refreshToday: async () => (Object.keys(overrides).length > 0 ? read : today) },
    '../model/answers': model('answers'),
    '../model/consent': model('consent'),
    '../model/flow': model('flow'),
    '../model/labels': labels,
    '../model/planPanel': model('planPanel'),
    '../model/streak': model('streak'),
    '../model/warmup': model('warmup'),
    './dayOpeningSaver': saver,
    './useSuggestions': { useSuggestions: () => suggestions },
  })
  const render = () => h.render(() => useDayOpeningFlow('2026-11-28'))
  const pending = (method, path) => requests.filter((r) => !r.done && r.method === method && r.url.endsWith(path))
  const answer = async (method, path, value) => {
    const [call] = pending(method, path)
    assert.ok(call, `${method} ${path} 요청이 있어야 한다`)
    call.done = true
    if (value instanceof Error) call.reject(value)
    else call.resolve(value)
    await settle()
    return render()
  }
  return { render, answer, requests, toasts, storage }
}

const chooseFirst = async (flow, render, taskId) => {
  flow.setSelection((previous) => ({ ...previous, first: taskId }))
  const next = render()
  assert.equal(next.step.kind, 'first')
  next.cta.run()
  return render()
}

test('마지막 저장이 거절돼 돌아가면 마무리를 처음부터 다시 한다', async () => {
  const { render, answer, requests } = setup()
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'budget')
  flow.cta.run()
  flow = render()
  flow = await chooseFirst(flow, render, 1)
  assert.equal(flow.step.kind, 'finish')
  flow = render()
  assert.equal(flow.finish.status, 'finishing')

  const reason = '가장 먼저 할 일은 오늘 하기로 고른 할 일이어야 해요. 다시 골라 주세요.'
  flow = await answer('PUT', '/today', apiError(reason, 400, { errors: [{ field: 'firstTaskId', rejectedValue: 'FIRST_TASK_NOT_PICKED', reason }] }))
  flow = render()
  assert.equal(flow.step.kind, 'first', '거절한 저장의 단계로 돌아간다')
  assert.equal(flow.rejection, reason)
  assert.equal(flow.finish.status, 'idle', '옛 마무리 실패를 들고 있지 않는다')
  assert.equal(requests.filter((r) => r.url.endsWith('/finish')).length, 0)

  flow = await chooseFirst(flow, render, 1)
  flow = render()
  assert.equal(flow.step.kind, 'finish')
  flow = await answer('PUT', '/today', { version: 2 })
  flow = await answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true } })
  assert.equal(flow.finish.status, 'done')
  assert.notEqual(flow.cta.label, labels.LABELS.common.retry)
  assert.equal(requests.find((r) => r.url.endsWith('/finish')).body.expectedVersion, 2)
})

test('마무리를 기다리는 중 다른 화면이 마치면 서버 문구를 한 번 알리고 마친 화면으로', async () => {
  const { render, answer, requests, toasts } = setup()
  render()
  await settle()
  let flow = render()
  flow.cta.run()
  flow = await chooseFirst(render(), render, 1)
  render()
  const message = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
  today.opening = { ...opening, finishedAt: '2026-11-28T00:20:00Z', version: 2 }
  try {
    flow = await answer('PUT', '/today', apiError(message, 409, { code: 'DAY_FINISHED', message, latestVersion: 2 }))
    await settle()
    flow = render()
    assert.deepEqual(toasts, [[message, 'info']])
    assert.equal(flow.session.finished, true)
    assert.equal(flow.finish.status, 'done')
    assert.equal(flow.saveFailed, false, '다시 시도를 내밀지 않는다')
    assert.equal(requests.filter((r) => r.method === 'PUT').length, 1, '같은 저장을 다시 보내지 않는다')
    assert.equal(requests.filter((r) => r.url.endsWith('/finish')).length, 0)
  } finally {
    today.opening = opening
  }
})

test('AI 동의 거절은 계정마다 기억한다', async () => {
  const { render, storage } = setup({ suggestions: { ...today.suggestions, available: true }, opening: null, candidates: [] })
  render()
  await settle()
  const flow = render()
  assert.equal(flow.session.ctx.askConsent, true)
  storage.set('pinit.dayOpening.aiDeclined.b', 'b|1')
  const other = setup({ suggestions: { ...today.suggestions, available: true }, opening: null }, storage)
  other.render()
  await settle()
  assert.equal(other.render().session.ctx.askConsent, true, '다른 계정의 거절은 이 계정에 쓰지 않는다')
  storage.set('pinit.dayOpening.aiDeclined.a', 'a|1')
  const declined = setup({ suggestions: { ...today.suggestions, available: true }, opening: null }, storage)
  declined.render()
  await settle()
  assert.equal(declined.render().session.ctx.askConsent, false)
})

/** 마친 날을 열어 다시 정하기(R4b)까지 한 흐름. 이 뒤의 저장 실패도 처음 연 흐름과 같이 알려야 한다. */
const reopened = async () => {
  const finished = { ...opening, finishedAt: '2026-11-28T00:20:00Z', firstTaskId: 1, version: 2 }
  const hook = setup({ opening: finished })
  hook.render()
  await settle()
  let flow = hook.render()
  assert.equal(flow.finish.status, 'done')
  const reopening = flow.reopen()
  await hook.answer('POST', '/today/reopen', { version: 3 })
  await reopening
  flow = hook.render()
  assert.equal(flow.session.finished, false)
  assert.equal(flow.step.kind, 'pick')
  flow.cta.run()
  return { ...hook, flow: hook.render() }
}

test('다시 정하기 뒤의 저장이 마친 날로 거절되면 서버 문구를 한 번 알리고 마친 화면으로 간다', async () => {
  const { answer, render, toasts, requests } = await reopened()
  const message = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
  await answer('PUT', '/today', apiError(message, 409, { code: 'DAY_FINISHED', message, latestVersion: 4 }))
  await settle()
  const flow = render()
  assert.deepEqual(toasts, [[message, 'info']])
  assert.equal(flow.session.finished, true)
  assert.equal(requests.filter((r) => r.method === 'PUT').length, 1)
})

test('다시 정하기 뒤의 저장이 규칙에 어긋나면 그 단계로 돌아가 서버 문구를 보인다', async () => {
  const { answer, render } = await reopened()
  const reason = '글은 200자까지 적을 수 있어요. 글을 줄여 주세요.'
  await answer('PUT', '/today', apiError(reason, 400, { errors: [{ field: 'items[0].impact', rejectedValue: 'TEXT_TOO_LONG', reason }] }))
  assert.equal(render().rejection, reason)
})

test('다시 정하기 뒤에 응답을 잃은 저장은 다시 시도를 내민다', async () => {
  const { answer, render } = await reopened()
  await answer('PUT', '/today', apiError('Local QA fixture transport failed.', 503, {}))
  assert.equal(render().saveFailed, true)
})

test('검색으로 더한 할 일은 충돌 뒤 다시 읽어도 예상 시간을 기본 분으로 쓴다', async () => {
  const searched = { ...opening.items[0], id: 11, taskId: 7, position: 1, taskTitle: '검색한 일', impact: null, impactSource: null, doneCondition: null, doneConditionSource: null, plannedMinutes: null }
  const hook = setup({ opening: { ...opening, items: [opening.items[0], searched] } })
  hook.render()
  await settle()
  let flow = hook.render()
  assert.equal(flow.session.draft.items.find((item) => item.taskId === 7).defaultMinutes, 60, '기억이 없으면 60분')
  const entry = { taskId: 7, title: '검색한 일', importance: 5, deadlineDate: '2026-11-29', defaultMinutes: 45, calibrationFactor: null }
  flow.setSession({ ...flow.session, catalog: [...flow.session.catalog, entry] })
  await flow.reload()
  await settle()
  flow = hook.render()
  const item = flow.session.draft.items.find((candidate) => candidate.taskId === 7)
  assert.equal(item.defaultMinutes, 45)
  assert.equal(item.importance, 5)
})

test('확인한 답은 계속 전에 판에만 보이고 저장은 계속에서 한 번 간다', async () => {
  const unanswered = { ...opening.items[0], impact: null, impactSource: null }
  const { render, requests } = setup({ opening: { ...opening, items: [unanswered] } })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'why')
  assert.equal(flow.panel.rows[0].impact, null)
  const puts = () => requests.filter((r) => r.method === 'PUT' && r.url.endsWith('/today')).length
  const before = puts()

  flow.setSelection((previous) => ({ ...previous, choice: { text: '면접에서 막힘 없이 말한다', source: 'AI' } }))
  flow = render()
  flow.cta.run()
  flow = render()
  assert.ok(flow.band, '확인하면 띠가 뜬다')
  assert.equal(flow.panel.rows[0].impact, '면접에서 막힘 없이 말한다', '판에는 바로 보인다')
  assert.equal(flow.panel.rows[0].now, true)
  assert.equal(flow.session.draft.items[0].impact, null, '초안에는 아직 넣지 않는다')
  assert.equal(puts(), before, '확인만으로는 저장하지 않는다')

  flow.cta.run()
  flow = render()
  assert.equal(puts(), before + 1, '계속에서 한 번 저장한다')
  assert.equal(flow.session.draft.items[0].impact, '면접에서 막힘 없이 말한다')
  assert.equal(flow.step.kind, 'done')
  assert.equal(flow.panel.rows[0].impact, '면접에서 막힘 없이 말한다')
})

test('직접 쓰기의 글자마다 판을 새로 만들지 않고 확인하면 그 글을 보인다', async () => {
  const unanswered = { ...opening.items[0], impact: null, impactSource: null }
  const { render } = setup({ opening: { ...opening, items: [unanswered] } })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'why')
  const before = flow.panel
  for (const typed of ['면', '면접', '면접 준비']) {
    flow.setSelection((previous) => ({ ...previous, typed }))
    flow = render()
    assert.equal(flow.panel, before, `${typed}: 판은 그대로`)
  }
  flow.cta.run()
  flow = render()
  assert.notEqual(flow.panel, before)
  assert.equal(flow.panel.rows[0].impact, '면접 준비')
})
