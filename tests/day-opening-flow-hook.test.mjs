import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { apiError, requireFrom } from './support/errors.mjs'
import { deferred, hookRunner, settle } from './support/hooks.mjs'
import { loadModules } from './support/mocks.mjs'

const modules = loadModules()
const plain = (value) => JSON.parse(JSON.stringify(value))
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
  const asked = []
  const suggestions = { suggestions: { status: 'loading', requestId: 1 }, request: (...args) => asked.push(args) }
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
  return { render, answer, requests, toasts, storage, asked }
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

/** 셋이 각 30분인 기록으로 남은 시간을 줄여 넘치게 한 R1. */
const overToday = (remainingMinutes, deferredIds = []) => {
  const items = [1, 2, 3].map((taskId, index) => ({
    ...opening.items[0],
    id: 10 + taskId,
    taskId,
    position: index,
    taskTitle: `일 ${taskId}`,
    plannedMinutes: 30,
    deferred: deferredIds.includes(taskId),
  }))
  return { opening: { ...opening, items }, remainingMinutes }
}
const puts = (requests) => requests.filter((r) => r.method === 'PUT')

test('넘치는 날 아무것도 켜지 않으면 그대로 해 보기, 둘을 켜면 2개 내일로 미루기이고 계속에서 R2 한 번', async () => {
  const { render, requests } = setup(overToday(50))
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'budget')
  assert.equal(flow.cta.label, '그대로 해 보기')
  assert.equal(flow.budgetView.list, true)
  assert.equal(flow.budgetView.budget.over, 40)
  flow.toggleDeferRow(1)
  flow.toggleDeferRow(2)
  flow = render()
  assert.equal(flow.cta.label, '2개 내일로 미루기')
  assert.equal(flow.budgetView.changed, true)
  assert.equal(flow.budgetView.budget.fits, true, '켠 줄을 뺀 값으로 센다')
  assert.equal(flow.panel.totalMinutes, 30, '판도 켜진 줄을 뺀다')
  const before = puts(requests).length
  flow.cta.run()
  flow = render()
  assert.equal(flow.band.title, labels.LABELS.budget.deferTitle)
  assert.equal(flow.band.body, labels.deferBand(30))
  assert.equal(puts(requests).length, before, '띠를 보이는 동안은 저장하지 않는다')
  flow.cta.run()
  flow = render()
  assert.equal(puts(requests).length, before + 1)
  const body = puts(requests).at(-1).body
  assert.deepEqual(plain(body.items.map((entry) => entry.deferred)), [true, true, false])
  assert.equal(flow.step.kind, 'first')
})

test('다시 넘쳐도 오늘 가능한가를 끼우지 않고 넘친 시간을 띠에 알린다', async () => {
  const { render } = setup(overToday(20))
  render()
  await settle()
  let flow = render()
  flow.toggleDeferRow(1)
  flow = render()
  assert.equal(flow.cta.label, '1개 내일로 미루기')
  flow.cta.run()
  flow = render()
  assert.equal(flow.band.body, labels.deferOverBand(60, 40))
  flow.cta.run()
  assert.equal(render().step.kind, 'first')
})

test('미루기를 확인하고 띠에서 돌아가면 미룬 것을 버리고 저장하지 않는다', async () => {
  const { render, requests } = setup(overToday(50))
  render()
  await settle()
  let flow = render()
  flow.toggleDeferRow(1)
  flow = render()
  const before = puts(requests).length
  flow.cta.run()
  flow = render()
  assert.equal(flow.band.title, labels.LABELS.budget.deferTitle)
  assert.equal(flow.session.draft.items.some((entry) => entry.deferred), false, '띠가 떠 있는 동안 초안은 그대로')
  assert.equal(flow.budgetView.budget.total, 60, '막대는 켠 줄을 뺀 값')
  assert.equal(flow.panel.totalMinutes, 60, '판도 켠 줄을 뺀 값')
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = render()
  assert.equal(flow.band, null)
  assert.notEqual(flow.step.kind, 'budget')
  assert.equal(flow.session.draft.items.some((entry) => entry.deferred), false, '미룬 것은 버린다')
  assert.equal(puts(requests).length, before, 'R2를 보내지 않는다')
})

test('마지막 한 줄은 켜지지 않고 켠 줄을 다시 끄면 그대로 해 보기로 돌아온다', async () => {
  const { render } = setup(overToday(50))
  render()
  await settle()
  let flow = render()
  flow.toggleDeferRow(1)
  flow.toggleDeferRow(2)
  flow.toggleDeferRow(3)
  flow = render()
  assert.deepEqual(plain(flow.selection.defer), [1, 2])
  flow.toggleDeferRow(1)
  flow.toggleDeferRow(2)
  flow = render()
  assert.equal(flow.budgetView.changed, false)
  assert.equal(flow.cta.label, '그대로 해 보기')
})

test('바꾸지 않고 넘치면 그대로 해 보기 띠를 거쳐 저장 없이 넘어간다', async () => {
  const { render, requests } = setup(overToday(50))
  render()
  await settle()
  let flow = render()
  const before = puts(requests).length
  flow.cta.run()
  flow = render()
  assert.equal(flow.band.title, labels.LABELS.budget.keepTitle)
  flow.cta.run()
  assert.equal(render().step.kind, 'first')
  assert.equal(puts(requests).length, before)
})

test('이미 미룬 일이 있고 시간 안이면 목록을 보이고 계속, 다시 넣으면 확인', async () => {
  const { render, requests } = setup(overToday(100, [3]))
  render()
  await settle()
  let flow = render()
  assert.equal(flow.budgetView.list, true)
  assert.equal(flow.budgetView.budget.fits, true)
  assert.equal(flow.cta.label, '계속')
  const before = puts(requests).length
  flow.cta.run()
  assert.equal(render().step.kind, 'first', '띠 없이 넘어간다')
  assert.equal(puts(requests).length, before)

  const again = setup(overToday(100, [3]))
  again.render()
  await settle()
  flow = again.render()
  flow.toggleDeferRow(3)
  flow = again.render()
  assert.equal(flow.cta.label, labels.LABELS.common.confirm)
  flow.cta.run()
  flow = again.render()
  assert.equal(flow.band.title, labels.LABELS.budget.undeferTitle)
  flow.cta.run()
  assert.deepEqual(plain(puts(again.requests).at(-1).body.items.map((entry) => entry.deferred)), [false, false, false])
})

test('줄이기는 켜 둔 미루기를 저장하고 그 일의 어디까지로 간다', async () => {
  const { render, requests } = setup(overToday(50))
  render()
  await settle()
  let flow = render()
  const before = puts(requests).length
  flow.toggleDeferRow(1)
  flow = render()
  flow.shrink(2)
  flow = render()
  assert.equal(puts(requests).length, before + 1)
  assert.deepEqual(plain(puts(requests).at(-1).body.items.map((entry) => entry.deferred)), [true, false, false])
  assert.deepEqual(plain(flow.step), { kind: 'done', taskId: 2 })
  assert.equal(flow.band, null, '띠 없이 들어간다')
})

test('시간 안이고 미룬 일이 없으면 목록 없이 계속, budgetView는 그 단계에서만 있다', async () => {
  const { render } = setup(overToday(100))
  render()
  await settle()
  let flow = render()
  assert.equal(flow.budgetView.list, false)
  assert.equal(flow.cta.label, '계속')
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'first')
  assert.equal(flow.budgetView, null)
})

/** 선택을 넣고 확인 → 띠의 계속까지 한 단계를 답한다. */
const answerStep = (render, patch) => {
  let flow = render()
  flow.setSelection((previous) => ({ ...previous, ...patch }))
  flow = render()
  flow.cta.run()
  flow = render()
  flow.cta.run()
  return render()
}

test('이전 단계는 저장하지 않고 저장된 답을 고른 채 들어간다', async () => {
  const blank = (id, title) => ({ ...opening.items[0], id: id * 10, taskId: id, position: id - 1, taskTitle: title, impact: null, impactSource: null, doneCondition: null, doneConditionSource: null, plannedMinutes: null })
  const { render, requests } = setup({ opening: { ...opening, items: [blank(1, '하나'), blank(2, '둘')] } })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'why')
  assert.equal(flow.canGoBack, flow.session.flow.at > 0)
  flow = answerStep(render, { choice: { text: '첫째 왜', source: 'TYPED' } })
  assert.equal(flow.step.kind, 'done')
  flow = answerStep(render, { choice: { text: '첫째 조건', source: 'TYPED' } })
  assert.equal(flow.step.kind, 'time')
  flow = answerStep(render, { minutes: 45 })
  assert.equal(flow.step.kind, 'why')
  assert.equal(flow.step.taskId, 2)
  const puts = () => requests.filter((r) => r.method === 'PUT').length
  const before = puts()
  const progress = flow.session.flow.shownProgress

  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = render()
  assert.equal(flow.step.kind, 'time')
  assert.equal(flow.step.taskId, 1)
  assert.equal(flow.selection.minutes, 45, '저장된 분을 고른 채')
  assert.ok(flow.session.flow.shownProgress < progress, '막대가 줄어든다')
  flow.goBack()
  flow = render()
  assert.equal(flow.step.kind, 'done')
  assert.equal(flow.selection.choice.text, '첫째 조건')
  assert.equal(puts(), before, '돌아가기만으로는 저장하지 않는다')
})

test('띠가 떠 있는 동안 돌아가면 띠를 걷고 초안의 답은 그대로', async () => {
  const sample = { ...opening.items[0], impact: null, impactSource: null }
  const { render, requests } = setup({ opening: { ...opening, items: [sample] } })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'why')
  flow.setSelection((previous) => ({ ...previous, choice: { text: '임시 왜', source: 'TYPED' } }))
  flow = render()
  flow.cta.run()
  flow = render()
  assert.ok(flow.band)
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = render()
  assert.equal(flow.band, null)
  assert.notEqual(flow.step.kind, 'why')
  assert.equal(flow.session.draft.items[0].impact, null, '초안의 답은 그대로')
  assert.equal(requests.filter((r) => r.method === 'PUT').length, 0)
})

test('어제 다짐으로 돌아가면 고른 결과가 보이고 바뀐 것만 다시 보낸다', async () => {
  const pending = (id) => ({ ...opening.items[0], id, taskId: id, taskTitle: `어제 ${id}`, outcome: 'NONE' })
  const { render, requests } = setup({ opening: null, yesterdayPending: [pending(101), pending(102)] })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'intro')
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'yesterday')
  assert.equal(flow.canGoBack, true, '첫 단계(소개)로는 돌아간다')
  const outcomes = () => requests.filter((r) => r.method === 'PUT' && r.url.includes('/outcome'))
  flow.setSelection((previous) => ({ ...previous, yesterday: { 101: 'DONE', 102: 'PARTIAL' } }))
  flow = render()
  flow.cta.run()
  flow = render()
  assert.equal(outcomes().length, 2)
  flow.cta.run()
  flow = render()
  assert.notEqual(flow.step.kind, 'yesterday')
  flow.goBack()
  flow = render()
  assert.equal(flow.step.kind, 'yesterday')
  assert.deepEqual(plain(flow.selection.yesterday), { 101: 'DONE', 102: 'PARTIAL' })
  flow.setSelection((previous) => ({ ...previous, yesterday: { ...previous.yesterday, 102: 'DONE' } }))
  flow = render()
  flow.cta.run()
  assert.equal(outcomes().length, 3, '바뀐 하나만 다시 보낸다')
})

test('보내지 못한 어제 다짐은 돌아와 같은 결과로 확인하면 다시 보낸다', async () => {
  const pending = (id) => ({ ...opening.items[0], id, taskId: id, taskTitle: `어제 ${id}`, outcome: 'NONE' })
  const { render, answer, requests, toasts } = setup({ opening: null, yesterdayPending: [pending(101), pending(102)] })
  render()
  await settle()
  let flow = render()
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'yesterday')
  const outcomes = () => requests.filter((r) => r.method === 'PUT' && r.url.includes('/outcome'))
  flow.setSelection((previous) => ({ ...previous, yesterday: { 101: 'DONE', 102: 'PARTIAL' } }))
  flow = render()
  flow.cta.run()
  flow = render()
  assert.equal(outcomes().length, 2)
  await answer('PUT', '/items/101/outcome', apiError('Local QA fixture transport failed.', 503, {}))
  await answer('PUT', '/items/102/outcome', undefined)
  flow = render()
  assert.equal(toasts.length, 1, '실패를 알린다')
  assert.deepEqual(plain(flow.session.yesterdayAnswers), { 102: 'PARTIAL' }, '보내지 못한 것은 확인한 것으로 남기지 않는다')
  flow.cta.run()
  flow = render()
  flow.goBack()
  flow = render()
  assert.equal(flow.step.kind, 'yesterday')
  flow.setSelection((previous) => ({ ...previous, yesterday: { 101: 'DONE', 102: 'PARTIAL' } }))
  flow = render()
  flow.cta.run()
  assert.equal(outcomes().length, 3, '같은 결과라도 보내지 못한 것은 다시 보낸다')
  assert.ok(outcomes().at(-1).url.endsWith('/items/101/outcome'))
})

test('거절 문구가 떠 있으면 돌아갈 때 지운다', async () => {
  const { render, answer } = setup()
  render()
  await settle()
  let flow = render()
  flow.cta.run()
  flow = render()
  flow = await chooseFirst(flow, render, 1)
  const reason = '가장 먼저 할 일은 오늘 하기로 고른 할 일이어야 해요. 다시 골라 주세요.'
  flow = await answer('PUT', '/today', apiError(reason, 400, { errors: [{ field: 'firstTaskId', rejectedValue: 'FIRST_TASK_NOT_PICKED', reason }] }))
  flow = render()
  assert.equal(flow.rejection, reason)
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = render()
  assert.equal(flow.rejection, null)
})

test('마무리를 보내는 중과 마무리에서는 돌아갈 수 없다', async () => {
  const { render, answer } = setup()
  render()
  await settle()
  let flow = render()
  flow.cta.run()
  flow = render()
  flow = await chooseFirst(flow, render, 1)
  assert.equal(flow.step.kind, 'finish')
  flow = render()
  assert.equal(flow.finish.status, 'finishing')
  assert.equal(flow.canGoBack, false)
  flow = await answer('PUT', '/today', { version: 2 })
  flow = await answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true } })
  assert.equal(flow.finish.status, 'done')
  assert.equal(flow.canGoBack, false)
})

test('동의를 저장하는 동안에는 돌아갈 수 없지만 앞 단계는 있다', async () => {
  const candidate = { taskId: 1, title: '하나', importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false }
  const { render, answer } = setup({ opening: null, candidates: [candidate], suggestions: { ...today.suggestions, available: true } })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'intro')
  assert.equal(flow.hasPreviousStep, false, '첫 단계에는 앞 단계가 없다')
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'pick')
  flow.setSelection((previous) => ({ ...previous, pick: [1] }))
  flow = render()
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'consent')
  assert.equal(flow.canGoBack, true)
  flow.cta.run()
  flow = render()
  assert.equal(flow.busy, true)
  assert.equal(flow.canGoBack, false, '저장 중에는 돌아가지 않는다')
  assert.equal(flow.hasPreviousStep, true, '뒤로 키가 흐름을 떠나지 않도록 앞 단계는 있다')
  flow = await answer('PUT', '/consent', { disclosureVersion: '1', consentedAt: '2026-11-28T00:00:00Z' })
  assert.equal(flow.busy, false)
})

/** 후보 하나로 고르기까지 간 AI 동의를 물을 흐름. */
const atConsent = async () => {
  const candidate = { taskId: 1, title: '하나', importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false }
  const hook = setup({ opening: null, candidates: [candidate], suggestions: { ...today.suggestions, available: true } })
  hook.render()
  await settle()
  let flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  flow.setSelection((previous) => ({ ...previous, pick: [1] }))
  flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'consent')
  assert.equal(hook.asked.length, 0, '동의 전에는 AI 선택지를 부르지 않는다')
  return { ...hook, flow }
}

const repick = (render) => {
  let flow = render()
  assert.equal(flow.step.kind, 'pick')
  flow.cta.run()
  return render()
}

test('답하지 않은 동의에서 고르기로 돌아와 다시 골라도 동의를 다시 묻는다', async () => {
  const { render, asked } = await atConsent()
  let flow = render()
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = repick(render)
  assert.equal(flow.step.kind, 'consent', '동의를 다시 묻는다')
  assert.equal(flow.session.ctx.askConsent, true)
  assert.equal(asked.length, 0, '다시 골라도 동의 전에는 부르지 않는다')
})

test('답한 동의는 고르기로 돌아와 다시 골라도 다시 묻지 않는다', async () => {
  const accepted = await atConsent()
  accepted.flow.cta.run()
  let flow = await accepted.answer('PUT', '/consent', { disclosureVersion: '1', consentedAt: '2026-11-28T00:00:00Z' })
  flow = accepted.render()
  assert.equal(flow.step.kind, 'why')
  assert.equal(accepted.asked.length, 1)
  flow.goBack()
  flow = repick(accepted.render)
  assert.equal(flow.step.kind, 'why', '받아들인 동의는 다시 묻지 않는다')
  assert.equal(accepted.asked.length, 2, '다시 고르면 바로 부른다')

  const declined = await atConsent()
  declined.flow.cta.secondary.onClick()
  flow = declined.render()
  assert.equal(flow.band.title, labels.LABELS.consent.declinedTitle)
  assert.equal(flow.session.ctx.askConsent, false)
  flow.goBack()
  flow = declined.render()
  assert.equal(flow.band, null)
  flow = repick(declined.render)
  assert.equal(flow.step.kind, 'why', '거절한 동의도 다시 묻지 않는다')
})
