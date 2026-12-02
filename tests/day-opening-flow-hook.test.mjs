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
  firstScheduleId: null,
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
      scheduleId: null,
      // 서울 10:00
      plannedStart: '2026-11-28T01:00:00Z',
      scheduleOrigin: null,
      scheduleState: null,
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
  scheduleCandidates: [],
  // 서울 09:00~21:00
  freeIntervals: [{ start: '2026-11-28T00:00:00Z', end: '2026-11-28T12:00:00Z' }],
  remainingMinutes: 600,
  streak: { current: 3, todayDone: false },
  warmup: null,
  yesterdayPending: [],
  suggestions: { available: false, consent: { currentVersion: '2', consented: false, provider: 'Anthropic' }, dailyLimit: 10, usedToday: 0 },
}
/** 흐름 안의 지금: 서울 09:00. */
const NOW = Date.parse('2026-11-28T00:00:00Z')
class FixedDate extends Date {
  static now() {
    return NOW
  }
}

/** R2·R4를 손으로 답하는 하루 열기 흐름. */
const setup = (overrides = {}, storage = new Map()) => {
  const h = hookRunner()
  const read = { ...today, ...overrides }
  /** 다음 R1 다시 읽기의 답(`serve`로 바꾼다). */
  let served = null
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
  const started = []
  const cached = []
  /** 남이 바꾼 할 일의 지금 version(작업 상세), 지금 일정(일정 상세). */
  const taskVersions = new Map()
  const scheduleDetails = new Map()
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
    '../api/dayOpeningQuery': { refreshToday: async () => served ?? (Object.keys(overrides).length > 0 ? read : today) },
    '@contexts/ScheduleCacheContext': {
      useScheduleCache: () => ({ upsertSchedule: (schedule) => cached.push(schedule), setActiveSchedule: () => {} }),
    },
    '@features/schedules/api/schedules': {
      fetchScheduleDetail: async (id) => scheduleDetails.get(id) ?? { id, state: 'NOT_STARTED', version: 1 },
      startSchedule: async (id, at, expectedVersion) => {
        started.push([id, expectedVersion])
        return { id, state: 'IN_PROGRESS', version: (expectedVersion ?? 0) + 1 }
      },
    },
    '@features/tasks/api/tasks': {
      fetchTaskDetail: async (id) => ({ id, version: taskVersions.get(id) }),
    },
    '@shared/utils/events': { dispatchScheduleChanged: () => {} },
    '../model/answers': model('answers'),
    '../model/consent': model('consent'),
    '../model/flow': model('flow'),
    '../model/format': model('format'),
    '../model/labels': labels,
    '../model/planPanel': model('planPanel'),
    '../model/streak': model('streak'),
    '../model/warmup': model('warmup'),
    '../model/when': model('when'),
    './dayOpeningSaver': saver,
    './useSuggestions': { useSuggestions: () => suggestions },
  }, { Date: FixedDate })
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
  return { render, answer, requests, toasts, storage, asked, started, cached, taskVersions, scheduleDetails, serve: (next) => (served = next) }
}

const chooseFirst = async (flow, render, key) => {
  flow.setSelection((previous) => ({ ...previous, first: key }))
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
  flow = await chooseFirst(flow, render, 't:1')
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

  flow = await chooseFirst(flow, render, 't:1')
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
  flow = await chooseFirst(render(), render, 't:1')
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
  storage.set('pinit.dayOpening.aiDeclined.b', 'b|2')
  const other = setup({ suggestions: { ...today.suggestions, available: true }, opening: null }, storage)
  other.render()
  await settle()
  assert.equal(other.render().session.ctx.askConsent, true, '다른 계정의 거절은 이 계정에 쓰지 않는다')
  storage.set('pinit.dayOpening.aiDeclined.a', 'a|2')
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
  const entry = {
    key: 't:7', kind: 'NEW', taskId: 7, scheduleId: null, taskVersion: 2, scheduleStart: null,
    title: '검색한 일', importance: 5, deadlineDate: '2026-11-29', defaultMinutes: 45, calibrationFactor: null, preselected: false,
  }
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
const overToday = (remainingMinutes, deferredTaskIds = []) => {
  const items = [1, 2, 3].map((taskId, index) => ({
    ...opening.items[0],
    id: 10 + taskId,
    taskId,
    position: index,
    taskTitle: `일 ${taskId}`,
    plannedMinutes: 30,
    deferred: deferredTaskIds.includes(taskId),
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
  flow.toggleDeferRow('t:1')
  flow.toggleDeferRow('t:2')
  flow = render()
  assert.equal(flow.cta.label, '2개 내일로 미루기')
  assert.equal(flow.budgetView.changed, true)
  assert.equal(flow.budgetView.budget.fits, true, '켠 줄을 뺀 값으로 센다')
  assert.equal(flow.panel.selectedMinutes, 30, '판도 켜진 줄을 뺀다')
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
  flow.toggleDeferRow('t:1')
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
  flow.toggleDeferRow('t:1')
  flow = render()
  const before = puts(requests).length
  flow.cta.run()
  flow = render()
  assert.equal(flow.band.title, labels.LABELS.budget.deferTitle)
  assert.equal(flow.session.draft.items.some((entry) => entry.deferred), false, '띠가 떠 있는 동안 초안은 그대로')
  assert.equal(flow.budgetView.budget.total, 60, '막대는 켠 줄을 뺀 값')
  assert.equal(flow.panel.selectedMinutes, 60, '판도 켠 줄을 뺀 값')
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
  flow.toggleDeferRow('t:1')
  flow.toggleDeferRow('t:2')
  flow.toggleDeferRow('t:3')
  flow = render()
  assert.deepEqual(plain(flow.selection.defer), ['t:1', 't:2'])
  flow.toggleDeferRow('t:1')
  flow.toggleDeferRow('t:2')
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
  flow.toggleDeferRow('t:3')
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
  flow.toggleDeferRow('t:1')
  flow = render()
  flow.shrink('t:2')
  flow = render()
  assert.equal(puts(requests).length, before + 1)
  assert.deepEqual(plain(puts(requests).at(-1).body.items.map((entry) => entry.deferred)), [true, false, false])
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:2' })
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
  assert.equal(flow.step.kind, 'when')
  assert.equal(flow.selection.when, '2026-11-28T10:00:00', '저장된 시각을 고른 채')
  flow = answerStep(render, {})
  assert.equal(flow.step.kind, 'why')
  assert.equal(flow.step.key, 't:2')
  const puts = () => requests.filter((r) => r.method === 'PUT').length
  const before = puts()
  const progress = flow.session.flow.shownProgress

  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = render()
  assert.equal(flow.step.kind, 'when')
  assert.equal(flow.selection.when, '2026-11-28T10:00:00')
  assert.ok(flow.session.flow.shownProgress < progress, '막대가 줄어든다')
  flow.goBack()
  flow = render()
  assert.equal(flow.step.kind, 'time')
  assert.equal(flow.step.key, 't:1')
  assert.equal(flow.selection.minutes, 45, '저장된 분을 고른 채')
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
  flow = await chooseFirst(flow, render, 't:1')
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
  flow = await chooseFirst(flow, render, 't:1')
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
  const candidate = {
    taskId: 1, title: '하나', importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
    kind: 'NEW', scheduleId: null, scheduleStart: null, taskVersion: 1,
  }
  const { render, answer } = setup({ opening: null, candidates: [candidate], suggestions: { ...today.suggestions, available: true } })
  render()
  await settle()
  let flow = render()
  assert.equal(flow.step.kind, 'intro')
  assert.equal(flow.hasPreviousStep, false, '첫 단계에는 앞 단계가 없다')
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'pick')
  flow.setSelection((previous) => ({ ...previous, pick: ['t:1'] }))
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
  flow = await answer('PUT', '/consent', { disclosureVersion: '2', consentedAt: '2026-11-28T00:00:00Z' })
  assert.equal(flow.busy, false)
})

/** 후보 하나로 고르기까지 간 AI 동의를 물을 흐름. */
const atConsent = async () => {
  const candidate = {
    taskId: 1, title: '하나', importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
    kind: 'NEW', scheduleId: null, scheduleStart: null, taskVersion: 1,
  }
  const hook = setup({ opening: null, candidates: [candidate], suggestions: { ...today.suggestions, available: true } })
  hook.render()
  await settle()
  let flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  flow.setSelection((previous) => ({ ...previous, pick: ['t:1'] }))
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
  let flow = await accepted.answer('PUT', '/consent', { disclosureVersion: '2', consentedAt: '2026-11-28T00:00:00Z' })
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

/** 할 일 둘(서울 10:00·11:00, 각 30분)을 다 답하고 첫 순서를 정한 기록. 이어 하면 첫 순서 단계다. */
const twoTimed = (extra = {}) => ({
  ...opening,
  firstTaskId: 1,
  items: [
    opening.items[0],
    { ...opening.items[0], id: 11, taskId: 2, position: 1, taskTitle: '디자인 시안 정리', plannedStart: '2026-11-28T02:00:00Z' },
  ],
  ...extra,
})
const finishes = (requests) => requests.filter((r) => r.url.endsWith('/today/finish'))

/** 첫 순서를 확인하고 R2·R4를 보낸 뒤 R4에 `reply`로 답한다. */
const finishWith = async (hook, reply) => {
  hook.render()
  await settle()
  let flow = hook.render()
  assert.equal(flow.step.kind, 'first')
  flow = await chooseFirst(flow, hook.render, 't:1')
  assert.equal(flow.step.kind, 'finish')
  await hook.answer('PUT', '/today', { version: 2 })
  await hook.answer('POST', '/today/finish', reply)
  await settle()
  return hook.render()
}

test('언제_보기를_고르면_시각이_저장된다', async () => {
  const untimed = { ...opening.items[0], plannedStart: null }
  const { render, requests } = setup({ opening: { ...opening, items: [untimed] } })
  render()
  await settle()
  let flow = render()
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  const { options } = flow.whenView
  assert.ok(options.length >= 2 && options.length <= 4)
  assert.equal(options[0].value, '2026-11-28T09:00:00', '가장 이른 칸이 첫 보기')
  assert.equal(options[0].label, labels.whenLabel('09:00', true))
  assert.ok(options.every((option) => option.value >= '2026-11-28T09:00:00'), '지난 시각은 없다')
  assert.equal(flow.cta.enabled, false, '고르기 전에는 확인할 수 없다')
  const chosen = options[1].value
  flow.setSelection((previous) => ({ ...previous, when: chosen }))
  flow = render()
  flow.cta.run()
  flow = render()
  assert.equal(flow.band.tone, 'good')
  assert.equal(flow.session.draft.items[0].plannedStart, null, '계속 전에는 초안에 넣지 않는다')
  const before = requests.filter((r) => r.method === 'PUT').length
  flow.cta.run()
  flow = render()
  const puts = requests.filter((r) => r.method === 'PUT')
  assert.equal(puts.length, before + 1)
  assert.equal(puts.at(-1).body.items[0].plannedStart, chosen)
  assert.equal(flow.session.draft.items[0].plannedStart, chosen)
  assert.equal(flow.step.kind, 'budget')
})

test('칸이_찼다는_409_뒤_그_항목의_언제로_가서_다시_마친다', async () => {
  const hook = setup({ opening: twoTimed() })
  hook.serve({ ...today, opening: twoTimed({ version: 2 }) })
  const message = '정한 시간에 다른 일정이 생겼어요. 시간을 다시 골라 주세요.'
  let flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'SLOT_TAKEN', message, latestVersion: 2, items: [{ itemId: 11, reason: 'NO_FREE_SLOT', message: '그 시간은 비어 있지 않아요.' }] }),
  )
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:2' }, '첫 해당 항목의 언제로')
  assert.equal(flow.rejection, message, '서버 문구를 띠로 보인다')
  assert.equal(flow.session.draft.items[1].plannedStart, null, '그 항목의 시각을 비운다')
  assert.equal(flow.session.draft.items[0].plannedStart, '2026-11-28T10:00:00', '다른 항목은 그대로')
  assert.equal(flow.finish.status, 'idle')
  assert.equal(hook.toasts.length, 0)
  assert.equal(finishes(hook.requests).length, 1, '저절로 다시 보내지 않는다')
  assert.ok(flow.whenView.options.every((option) => option.value !== '2026-11-28T10:00:00'), '앞 항목의 칸은 빠진다')

  const chosen = flow.whenView.options[0].value
  flow.setSelection((previous) => ({ ...previous, when: chosen }))
  flow = hook.render()
  flow.cta.run()
  hook.render().cta.run()
  flow = hook.render()
  assert.equal(flow.rejection, null)
  assert.equal(flow.step.kind, 'budget')
  flow = await hook.answer('PUT', '/today', { version: 3 })
  assert.equal(hook.requests.filter((r) => r.method === 'PUT').at(-1).body.expectedVersion, 2, '새로 읽은 기록의 version')
  flow.cta.run()
  flow = await chooseFirst(hook.render(), hook.render, 't:1')
  assert.equal(flow.step.kind, 'finish')
  await hook.answer('PUT', '/today', { version: 4 })
  flow = await hook.answer('POST', '/today/finish', { version: 5, streak: { current: 4, todayDone: true } })
  assert.equal(flow.finish.status, 'done')
  assert.equal(finishes(hook.requests).length, 2)
  assert.equal(finishes(hook.requests).at(-1).body.expectedVersion, 4)
})

test('시각이_없는_할_일이_있으면_마치지_않고_그_언제로_간다', async () => {
  const hook = setup({ opening: twoTimed() })
  hook.render()
  await settle()
  let flow = hook.render()
  assert.equal(flow.step.kind, 'first')
  // 마무리 단계까지 왔는데 둘째 항목의 시각이 비어 있는 초안(줄이기로 지워진 경우).
  const items = flow.session.draft.items.map((item) => (item.key === 't:2' ? { ...item, plannedStart: null } : item))
  const steps = flow.session.flow.steps
  flow.setSession({ ...flow.session, draft: { ...flow.session.draft, items }, flow: { ...flow.session.flow, at: steps.length - 1 } })
  flow = hook.render()
  await settle()
  flow = hook.render()
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:2' }, '그 항목의 언제로')
  assert.equal(finishes(hook.requests).length, 0, '마무리를 보내지 않는다')
  assert.equal(flow.finish.status, 'idle')
})

test('일정을_만들_수_없다는_409는_확인_단계의_그_줄에_보인다', async () => {
  const hook = setup({ opening: twoTimed() })
  hook.serve({ ...today, opening: twoTimed({ version: 2 }) })
  const message = '일정을 만들 수 없는 할 일이 있어요.'
  const reason = '이미 다른 날에 일정이 있는 할 일이에요.'
  const flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'NOT_SCHEDULABLE', message, latestVersion: 2, items: [{ itemId: 11, reason: 'TASK_ALREADY_SCHEDULED', message: reason }] }),
  )
  assert.equal(flow.step.kind, 'budget', '확인 단계로')
  assert.equal(flow.budgetView.list, true, '줄을 보인다')
  assert.deepEqual(plain(flow.budgetView.notes), { 't:2': reason }, '그 줄 아래에 서버 문구 그대로')
  assert.equal(flow.rejection, message)
  assert.equal(finishes(hook.requests).length, 1)

  const changed = setup({ opening: twoTimed() })
  const candidates = [1, 2].map((taskId) => ({
    taskId, title: `할 일 ${taskId}`, importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
    kind: 'NEW', scheduleId: null, scheduleStart: null, taskVersion: taskId === 2 ? 8 : 1,
  }))
  changed.serve({ ...today, candidates, opening: twoTimed({ version: 2 }) })
  const conflict = '다른 사람이 할 일을 바꿨어요. 최신 내용을 확인해 주세요.'
  const after = await finishWith(
    changed,
    apiError(conflict, 409, { code: 'TASK_CHANGED', message: conflict, latestVersion: 2, items: [{ itemId: 11, reason: 'VERSION_CONFLICT', message: '바뀐 할 일' }] }),
  )
  assert.deepEqual(changed.toasts, [[conflict, 'info']], '토스트 한 번')
  assert.equal(after.step.kind, 'budget', '최신 후보로 다시 세워 확인 단계로')
  assert.equal(after.session.draft.items[1].taskVersion, 8, '최신 후보의 version')
  assert.equal(after.rejection, null, '띠는 겹쳐 보이지 않는다')
  assert.equal(finishes(changed.requests).length, 1)
})

test('마무리에_NEW와_MOVE의_taskVersions만_싣는다', async () => {
  const candidate = (taskId, extra) => ({
    taskId, title: `할 일 ${taskId}`, importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: true,
    scheduleId: null, scheduleStart: null, ...extra,
  })
  const record = (id, extra) => ({ ...opening.items[0], id, position: id - 10, ...extra })
  const hook = setup({
    candidates: [
      candidate(1, { kind: 'NEW', taskVersion: 3 }),
      candidate(2, { kind: 'MOVE', scheduleId: 20, scheduleStart: '2026-11-27T05:00:00Z', taskVersion: 5 }),
      candidate(3, { kind: 'TODAY_SCHEDULE', scheduleId: 30, scheduleStart: '2026-11-28T05:00:00Z', taskVersion: 7 }),
      candidate(4, { kind: 'NEW', taskVersion: 9 }),
    ],
    scheduleCandidates: [{ scheduleId: 40, title: '주간 팀 회의', start: '2026-11-28T06:00:00Z', plannedMinutes: 30, state: 'NOT_STARTED', preselected: true }],
    opening: {
      ...opening,
      firstTaskId: 1,
      items: [
        record(10, { taskId: 1 }),
        record(11, { taskId: 2, plannedStart: '2026-11-28T02:00:00Z' }),
        record(12, { taskId: 3, scheduleId: 30, plannedStart: '2026-11-28T05:00:00Z', plannedMinutes: 60, scheduleOrigin: 'EXISTING', scheduleState: 'NOT_STARTED' }),
        record(13, { taskId: null, taskTitle: '주간 팀 회의', scheduleId: 40, plannedStart: '2026-11-28T06:00:00Z', scheduleOrigin: 'EXISTING', scheduleState: 'NOT_STARTED' }),
        record(14, { taskId: 4, deferred: true, plannedStart: '2026-11-28T03:00:00Z' }),
      ],
    },
  })
  await finishWith(hook, { version: 3, streak: { current: 4, todayDone: true } })
  const body = finishes(hook.requests)[0].body
  assert.deepEqual(plain(body.taskVersions), [
    { taskId: 1, expectedVersion: 3 },
    { taskId: 2, expectedVersion: 5 },
  ], '일정 항목과 미룬 항목은 싣지 않는다')
  assert.equal(body.expectedVersion, 2)
})

test('첫_일_시작하기는_첫_항목의_일정을_시작한다', async () => {
  const hook = setup({ opening: twoTimed({ firstTaskId: 2 }) })
  const made = (item, scheduleId) => ({ ...item, scheduleId, scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' })
  const finished = twoTimed({ firstTaskId: 2, finishedAt: '2026-11-28T00:05:00Z', version: 3 })
  finished.items = [made(finished.items[0], 501), made(finished.items[1], 502)]
  hook.render()
  await settle()
  hook.serve({ ...today, opening: finished })
  let flow = hook.render()
  flow = await chooseFirst(flow, hook.render, 't:2')
  await hook.answer('PUT', '/today', { version: 2 })
  flow = await hook.answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true } })
  assert.equal(flow.finish.status, 'done')
  assert.equal(flow.cta.label, labels.LABELS.finish.startFirst)
  assert.equal(flow.cta.secondary ?? null, null, '하루 계획으로 넘기지 않는다')
  // 마무리가 옮기거나 만든 일정은 version이 바뀌었으니 시작 전에 새로 읽은 version을 쓴다.
  hook.scheduleDetails.set(502, { id: 502, state: 'NOT_STARTED', version: 9 })
  const target = await hook.render().startFirst()
  assert.deepEqual(plain(hook.started), [[502, 9]], '첫 항목(할 일 2)이 마무리에서 얻은 일정을 새 version으로 시작한다')
  assert.deepEqual(plain(target), { to: 'today' })
  assert.equal(hook.cached.length, 1)
})

test('들어갈_칸이_없으면_얼마나로_가거나_내일로_미룬다', async () => {
  const items = [1, 2].map((taskId, index) => ({ ...opening.items[0], id: 10 + taskId, taskId, position: index, plannedStart: null }))
  const full = { opening: { ...opening, items }, freeIntervals: [] }
  const shrinking = setup(full)
  shrinking.render()
  await settle()
  let flow = shrinking.render()
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  assert.deepEqual(plain(flow.whenView), { options: [], canDefer: true })
  flow.whenShrink()
  flow = shrinking.render()
  assert.deepEqual(plain(flow.step), { kind: 'time', key: 't:1' }, '그 항목의 얼마나로')

  const deferring = setup(full)
  deferring.render()
  await settle()
  flow = deferring.render()
  flow.whenDefer()
  flow = deferring.render()
  const body = deferring.requests.filter((r) => r.method === 'PUT').at(-1).body
  assert.deepEqual(plain(body.items.map((entry) => entry.deferred)), [true, false])
  assert.equal(flow.session.draft.items[0].deferred, true)
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:2' }, '다음 항목으로')
})

test('검색으로_더한_할_일이_남에게_바뀌면_새_version으로_다시_마친다', async () => {
  const searchedRecord = { ...opening.items[0], id: 11, taskId: 7, position: 1, taskTitle: '검색한 일', plannedStart: '2026-11-28T02:00:00Z' }
  const record = { ...opening, firstTaskId: 1, items: [opening.items[0], searchedRecord] }
  const hook = setup({ opening: record })
  hook.render()
  await settle()
  let flow = hook.render()
  const entry = {
    key: 't:7', kind: 'NEW', taskId: 7, scheduleId: null, taskVersion: 2, scheduleStart: null,
    title: '검색한 일', importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
  }
  flow.setSession({ ...flow.session, catalog: [...flow.session.catalog, entry] })
  await flow.reload()
  await settle()
  flow = hook.render()
  assert.equal(flow.session.draft.items[1].taskVersion, 2, '검색할 때의 version')
  flow = await chooseFirst(flow, hook.render, 't:1')
  await hook.answer('PUT', '/today', { version: 2 })
  hook.serve({ ...today, opening: { ...record, version: 2 } })
  hook.taskVersions.set(7, 6)
  const conflict = '다른 사람이 할 일을 바꿨어요. 최신 내용을 확인해 주세요.'
  await hook.answer('POST', '/today/finish', apiError(conflict, 409, { code: 'TASK_CHANGED', message: conflict, latestVersion: 2, items: [{ itemId: 11, reason: 'VERSION_CONFLICT', message: '바뀐 할 일' }] }))
  await settle()
  flow = hook.render()
  assert.deepEqual(plain(finishes(hook.requests)[0].body.taskVersions), [{ taskId: 7, expectedVersion: 2 }])
  assert.equal(flow.step.kind, 'budget')
  assert.equal(flow.session.draft.items[1].taskVersion, 6, '후보가 아닌 할 일은 작업 상세의 지금 version')
  flow.cta.run()
  flow = await chooseFirst(hook.render(), hook.render, 't:1')
  await hook.answer('PUT', '/today', { version: 3 })
  flow = await hook.answer('POST', '/today/finish', { version: 4, streak: { current: 4, todayDone: true } })
  assert.equal(flow.finish.status, 'done')
  assert.deepEqual(plain(finishes(hook.requests)[1].body.taskVersions), [{ taskId: 7, expectedVersion: 6 }], '같은 실패를 되풀이하지 않는다')
})

test('확인_단계를_떠나면_마무리_거절_문구를_지운다', async () => {
  const hook = setup({ opening: twoTimed() })
  hook.serve({ ...today, opening: twoTimed({ version: 2 }) })
  const message = '일정을 만들 수 없는 할 일이 있어요.'
  let flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'NOT_SCHEDULABLE', message, latestVersion: 2, items: [{ itemId: 11, reason: 'TASK_ALREADY_SCHEDULED', message: '이미 일정이 있어요.' }] }),
  )
  assert.equal(flow.step.kind, 'budget')
  assert.equal(flow.rejection, message)
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'first')
  assert.equal(flow.rejection, null, '다음 단계로 문구를 가져가지 않는다')
})

test('오늘_일정에_붙은_할_일은_taskIds로_선택지를_받는다', async () => {
  const record = (id, extra) => ({ ...opening.items[0], id, position: id - 10, impact: null, impactSource: null, ...extra })
  const hook = setup({
    candidates: [
      {
        taskId: 3, title: '할 일 3', importance: 5, deadlineDate: null, defaultMinutes: 60, calibrationFactor: null, preselected: true,
        kind: 'TODAY_SCHEDULE', scheduleId: 30, scheduleStart: '2026-11-28T05:00:00Z', taskVersion: 7,
      },
    ],
    scheduleCandidates: [{ scheduleId: 40, title: '주간 팀 회의', start: '2026-11-28T06:00:00Z', plannedMinutes: 30, state: 'NOT_STARTED', preselected: true }],
    opening: {
      ...opening,
      items: [
        record(10, { taskId: 3, scheduleId: 30, plannedStart: '2026-11-28T05:00:00Z', plannedMinutes: null, scheduleOrigin: 'EXISTING', scheduleState: 'NOT_STARTED' }),
        record(11, { taskId: null, taskTitle: '주간 팀 회의', scheduleId: 40, plannedStart: '2026-11-28T06:00:00Z', plannedMinutes: null, scheduleOrigin: 'EXISTING', scheduleState: 'NOT_STARTED' }),
        record(12, { taskId: 1 }),
      ],
    },
  })
  hook.render()
  await settle()
  const flow = hook.render()
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 's:30' })
  assert.deepEqual(plain(hook.asked), [['2026-11-28', [3, 1], [40]]], '할 일이 붙은 일정은 할 일 id로, 할 일 없는 일정만 일정 id로')
})

test('첫_일_시작하기를_두_번_눌러도_한_번만_시작한다', async () => {
  const hook = setup({ opening: twoTimed({ firstTaskId: 2 }) })
  const made = (item, scheduleId) => ({ ...item, scheduleId, scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' })
  const finished = twoTimed({ firstTaskId: 2, finishedAt: '2026-11-28T00:05:00Z', version: 3 })
  finished.items = [made(finished.items[0], 501), made(finished.items[1], 502)]
  hook.render()
  await settle()
  hook.serve({ ...today, opening: finished })
  let flow = hook.render()
  flow = await chooseFirst(flow, hook.render, 't:2')
  await hook.answer('PUT', '/today', { version: 2 })
  flow = await hook.answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true } })
  assert.equal(flow.cta.enabled, true)
  const first = flow.startFirst()
  const second = hook.render().startFirst()
  assert.equal(hook.render().cta.enabled, false, '시작하는 동안 단추를 막는다')
  const [target, again] = await Promise.all([first, second])
  await settle()
  assert.deepEqual(plain(target), { to: 'today' })
  assert.equal(again, null, '두 번째 누름은 아무것도 하지 않는다')
  assert.deepEqual(plain(hook.started), [[502, 1]], '한 번만 시작한다')
  assert.deepEqual(hook.toasts, [], '실패 토스트가 없다')
})

test('고르기는_여덟_개를_넘으면_시작하지_않는다', async () => {
  const candidates = Array.from({ length: 9 }, (_, i) => ({
    taskId: i + 1, title: `할 일 ${i + 1}`, importance: 5, deadlineDate: null, defaultMinutes: 30, calibrationFactor: null, preselected: false,
    kind: 'NEW', scheduleId: null, scheduleStart: null, taskVersion: 1,
  }))
  const hook = setup({ opening: null, candidates })
  hook.render()
  await settle()
  let flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'pick')
  flow.setSelection((previous) => ({ ...previous, pick: candidates.slice(0, 8).map((c) => `t:${c.taskId}`) }))
  assert.equal(hook.render().cta.enabled, true, '여덟은 된다')
  flow.setSelection((previous) => ({ ...previous, pick: candidates.map((c) => `t:${c.taskId}`) }))
  assert.equal(hook.render().cta.enabled, false, '아홉은 R2가 거절하니 보내지 않는다')
})
