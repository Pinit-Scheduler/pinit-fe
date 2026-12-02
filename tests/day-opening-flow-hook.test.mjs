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

/** 서버 계획의 항목 하나(`PlanItemView`). 값은 시험이 주는 그대로이고, 주지 않은 칸은 다 답한 할 일이다. */
const itemView = (key, extra = {}) => {
  const id = Number(key.slice(2))
  const schedule = key.startsWith('s:')
  return {
    key,
    itemId: null,
    kind: schedule ? 'SCHEDULE' : 'NEW',
    taskId: schedule ? null : id,
    scheduleId: schedule ? id : null,
    taskVersion: schedule ? null : 1,
    title: `일 ${key}`,
    importance: 5,
    deadlineDate: null,
    impact: '왜',
    impactSource: 'TYPED',
    doneCondition: '끝',
    doneConditionSource: 'TYPED',
    plannedMinutes: schedule ? null : 30,
    defaultMinutes: 30,
    minutes: 30,
    plannedStart: schedule ? null : '2026-11-28T10:00:00',
    scheduleStart: schedule ? '2026-11-28T05:00:00Z' : null,
    deferred: false,
    deferrable: true,
    asks: schedule ? ['WHY', 'DONE'] : ['WHY', 'DONE', 'TIME', 'WHEN'],
    missing: [],
    ...extra,
  }
}
/** 답이 하나도 없는 할 일 항목. */
const blankView = (key, extra = {}) =>
  itemView(key, {
    impact: null,
    impactSource: null,
    doneCondition: null,
    doneConditionSource: null,
    plannedMinutes: null,
    plannedStart: null,
    missing: ['WHY', 'DONE', 'TIME', 'WHEN'],
    ...extra,
  })
const refView = (key) => ({ key, taskId: key.startsWith('t:') ? Number(key.slice(2)) : null, scheduleId: key.startsWith('s:') ? Number(key.slice(2)) : null })
const refOnly = (key) => {
  const { taskId, scheduleId } = refView(key)
  return { taskId, scheduleId }
}

/** 서버 계획(`DayOpeningPlanView`). 판 줄은 미루지 않은 항목을 차례로 옮기고, 합계 등은 시험이 주는 값 그대로다. */
const planOf = (items = [], extra = {}) => ({
  items,
  first: null,
  picked: null,
  panel: {
    rows: items
      .filter((item) => !item.deferred)
      .map((item, index) => ({
        key: item.key,
        n: index + 1,
        title: item.title,
        time: null,
        impact: item.impact,
        doneCondition: item.doneCondition,
        minutes: item.plannedMinutes,
        focused: false,
      })),
    firstTime: null,
    untimedFrom: null,
    focusIndex: null,
    deferred: items.filter((item) => item.deferred).map((item) => ({ key: item.key, title: item.title })),
  },
  budget: { selectedMinutes: 30, capacityMinutes: 600, overMinutes: 0, fits: true, deferChanged: false, showList: false },
  focus: null,
  finish: { ready: true, blocking: [] },
  reask: [],
  resume: null,
  limits: { max: 8, count: items.length, full: items.length >= 8 },
  ...extra,
})
const budgetOf = (extra = {}) => ({ selectedMinutes: 30, capacityMinutes: 600, overMinutes: 0, fits: true, deferChanged: false, showList: false, ...extra })
const timeFocus = (key, extra = {}) => ({ key, step: 'TIME', chips: [30, 45, 60, 90, 120, 150], calibration: null, options: null, selected: null, canDefer: true, ...extra })
const whenFocus = (key, extra = {}) => ({
  key,
  step: 'WHEN',
  chips: null,
  calibration: null,
  options: ['2026-11-28T09:00:00', '2026-11-28T12:00:00', '2026-11-28T15:00:00'],
  selected: null,
  canDefer: true,
  ...extra,
})

/** 기록의 항목 하나(`DayOpeningItemView`). */
const record = (id, taskId, extra = {}) => ({
  id,
  taskId,
  position: 0,
  taskTitle: `일 ${taskId}`,
  taskState: 'ACTIVE',
  impact: '왜',
  impactSource: 'TYPED',
  doneCondition: '끝',
  doneConditionSource: 'TYPED',
  plannedMinutes: 30,
  scheduleId: null,
  plannedStart: '2026-11-28T01:00:00Z',
  scheduleOrigin: null,
  scheduleState: null,
  deferred: false,
  outcome: 'NONE',
  outcomeVia: null,
  actualMinutes: null,
  ...extra,
})
const opening = {
  id: 1,
  date: '2026-11-28',
  startedAt: '2026-11-28T00:10:00Z',
  finishedAt: null,
  firstTaskId: null,
  firstScheduleId: null,
  version: 1,
  items: [record(10, 1)],
}
const suggestions = {
  available: false,
  consent: { currentVersion: '2', consented: false, provider: 'Anthropic', ask: false },
  dailyLimit: 10,
  usedToday: 0,
}
/** R1. 기본은 다 답한 할 일 하나(t:1)를 저장했고 오늘 가능한가부터 이어 하는 날이다. */
const today = {
  date: '2026-11-28',
  zoneId: 'Asia/Seoul',
  opening,
  streak: { current: 3, todayDone: false },
  warmup: null,
  yesterdayPending: [],
  suggestions,
  plan: planOf([itemView('t:1', { itemId: 10 })], { resume: { key: null, step: 'BUDGET' } }),
  pickCatalog: [],
  pickInitial: [],
  autoOpen: { eligible: false },
  card: { state: 'RESUME', rows: [] },
  outcomeTargets: [],
}
/** 고르기 목록의 한 줄(`PickEntryView`). */
const entry = (key, extra = {}) => ({
  key,
  kind: key.startsWith('s:') ? 'SCHEDULE' : 'NEW',
  taskId: key.startsWith('t:') ? Number(key.slice(2)) : null,
  scheduleId: key.startsWith('s:') ? Number(key.slice(2)) : null,
  taskVersion: 1,
  title: `일 ${key}`,
  importance: 5,
  deadlineDate: null,
  defaultMinutes: 30,
  calibrationFactor: null,
  scheduleStart: null,
  preselected: false,
  ...extra,
})
/** 기록이 없는 날: 고르기 목록에 t:1(미리 고름)과 t:2. */
const newDay = (extra = {}) => ({
  opening: null,
  plan: planOf([], { budget: budgetOf({ selectedMinutes: 0 }) }),
  pickCatalog: [entry('t:1', { preselected: true }), entry('t:2')],
  pickInitial: [refView('t:1')],
  card: { state: 'START', rows: [] },
  ...extra,
})

/** 흐름 안의 지금: 서울 09:00. */
const NOW = Date.parse('2026-11-28T00:00:00Z')
class FixedDate extends Date {
  static now() {
    return NOW
  }
}

/** R2·계산·R4를 손으로 답하는 하루 열기 흐름. */
const setup = (overrides = {}, storage = new Map()) => {
  const h = hookRunner()
  const read = { ...today, ...overrides }
  /** 다음 R1 다시 읽기의 답(`serve`로 바꾼다). */
  let served = null
  const requests = []
  /** R1 다시 읽기(`GET /today`)마다 쌓인다. */
  const reads = []
  /** `PUT /today`와 `POST /today/evaluate`를 따로 쌓는다. */
  const puts = []
  const evaluates = []
  const api = transpile('../src/features/day-opening/api/dayOpeningApi.ts', {
    '@shared/api/config': { buildApiUrl: (path, version) => `https://api.test/${version}${path}` },
    '../model/labels': labels,
    '@shared/api/httpClient': {
      httpClient: (url, options = {}) => {
        const call = { url, method: options.method ?? 'GET', body: options.json, signal: options.signal, ...deferred() }
        requests.push(call)
        if (call.method === 'PUT' && url.endsWith('/today')) puts.push(call)
        if (call.method === 'POST' && url.endsWith('/today/evaluate')) evaluates.push(call)
        return call.promise
      },
    },
  })
  const saver = transpile('../src/features/day-opening/hooks/dayOpeningSaver.ts', {
    '../api/dayOpeningApi': api,
    '../model/saveQueue': model('saveQueue'),
  })
  const evaluator = transpile(
    '../src/features/day-opening/hooks/dayOpeningEvaluator.ts',
    { '../api/dayOpeningApi': api },
    { AbortController },
  )
  const toasts = []
  const toast = { addToast: (message, tone) => toasts.push([message, tone]) }
  const asked = []
  const suggestionsHook = { suggestions: { status: 'loading', requestId: 1 }, request: (...args) => asked.push(args) }
  const started = []
  const cached = []
  /** 지금 일정(일정 상세). */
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
    '../api/dayOpeningQuery': {
      refreshToday: async () => {
        reads.push(served ?? read)
        if (served instanceof Error) throw served
        return served ?? read
      },
    },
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
    '@shared/utils/events': { dispatchScheduleChanged: () => {} },
    '../model/answers': model('answers'),
    '../model/consent': model('consent'),
    '../model/format': model('format'),
    '../model/labels': labels,
    '../model/plan': model('plan'),
    '../model/planPanel': model('planPanel'),
    '../model/steps': model('steps'),
    '../model/warmup': model('warmup'),
    '../model/when': model('when'),
    './dayOpeningEvaluator': evaluator,
    './dayOpeningSaver': saver,
    './useSuggestions': { useSuggestions: () => suggestionsHook },
  }, { Date: FixedDate })
  const render = () => h.render(() => useDayOpeningFlow('2026-11-28'))
  const pending = (method, path) =>
    requests.filter((r) => !r.done && !r.signal?.aborted && r.method === method && r.url.endsWith(path))
  /** 아직 답하지 않은 첫 요청(취소된 것은 건너뛴다)에 답한다. */
  const answer = async (method, path, value) => {
    await settle()
    const [call] = pending(method, path)
    assert.ok(call, `${method} ${path} 요청이 있어야 한다`)
    return reply(call, value)
  }
  /** 그 요청에 답한다(취소된 요청의 늦은 응답도). */
  const reply = async (call, value) => {
    call.done = true
    if (value instanceof Error) call.reject(value)
    else call.resolve(value)
    await settle()
    return render()
  }
  /** 마지막 계산 요청에 답한다. */
  const evaluated = async (plan) => {
    await settle()
    const call = evaluates.at(-1)
    assert.ok(call && !call.done, '답할 계산 요청이 있어야 한다')
    return reply(call, plan instanceof Error ? plan : { version: 1, plan })
  }
  const saved = (plan, version = 2) => answer('PUT', '/today', { version, plan })
  /** 오늘 가능한가에 들어설 때의 계산(R12)에 저장된 계획 그대로 답한다. */
  const entered = async () => {
    await settle()
    return evaluated(render().session.saved)
  }
  const start = async () => {
    render()
    await settle()
    return render()
  }
  return {
    render,
    answer,
    reply,
    evaluated,
    saved,
    entered,
    start,
    requests,
    reads,
    puts,
    evaluates,
    toasts,
    storage,
    asked,
    started,
    cached,
    scheduleDetails,
    serve: (next) => (served = next),
  }
}

const withAi = { suggestions: { ...suggestions, available: true, consent: { ...suggestions.consent, ask: true } } }

/** 소개에서 계속해 고르기로 간다. */
const toPick = async (hook) => {
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'intro')
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'pick')
  return flow
}

// ── 고르기와 계산 ──────────────────────────────────────────────

test('고르기에_들어서면_골라_둔_것으로_계산하고_판은_응답으로_바뀐다', async () => {
  const hook = setup(newDay())
  let flow = await toPick(hook)
  await settle()
  assert.equal(hook.evaluates.length, 1)
  assert.deepEqual(plain(hook.evaluates[0].body.picking), [refOnly('t:1')], 'pickInitial의 참조')
  assert.deepEqual(plain(flow.selection.pick), ['t:1'])
  assert.deepEqual(plain(flow.panel.rows), [], '응답 전에는 저장된 판')
  const response = planOf([blankView('t:1')], { picked: [refView('t:1')] })
  flow = await hook.evaluated(response)
  assert.deepEqual(
    flow.panel.rows.map((row) => row.key),
    response.panel.rows.map((row) => row.key),
  )
  assert.equal(hook.puts.length, 0, '계산은 저장하지 않는다')
})

test('카드를_누르면_눌림은_바로_보이고_앞_계산은_취소되고_응답의_picked로_맞춘다', async () => {
  const hook = setup(newDay())
  let flow = await toPick(hook)
  await settle()
  flow.choose.pick('t:9')
  flow = hook.render()
  assert.deepEqual(plain(flow.selection.pick), ['t:1', 't:9'], '눌림은 바로 보인다')
  await settle()
  assert.equal(hook.evaluates[0].signal.aborted, true, '앞 계산은 취소한다')
  assert.deepEqual(plain(hook.evaluates.at(-1).body.picking), [refOnly('t:1'), refOnly('t:9')])
  flow = await hook.evaluated(planOf([blankView('t:1')], { picked: [refView('t:1')] }))
  assert.deepEqual(plain(flow.selection.pick), ['t:1'], '서버가 받은 고르기로 맞춘다')
})

test('고른_것을_모두_빼면_계산하지_않는다', async () => {
  const hook = setup(newDay())
  let flow = await toPick(hook)
  await settle()
  const before = hook.evaluates.length
  flow.choose.pick('t:1')
  flow = hook.render()
  await settle()
  assert.deepEqual(plain(flow.selection.pick), [])
  assert.equal(hook.evaluates.length, before, '고른 것이 없으면 부르지 않는다')
  assert.equal(flow.cta.enabled, false)
})

test('고르기_계속은_저장_응답을_기다린_뒤_서버_asks로_단계를_세운다', async () => {
  const hook = setup(newDay())
  let flow = await toPick(hook)
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'pick', '응답 전에는 다음 단계로 가지 않는다')
  assert.equal(flow.saving, true)
  assert.equal(flow.cta.enabled, false, '기다리는 동안 단추를 막는다')
  assert.equal(flow.canGoBack, false, '기다리는 동안 돌아가지 않는다')
  assert.deepEqual(plain(hook.puts[0].body.picking), [refOnly('t:1')])
  flow = await hook.saved(planOf([blankView('t:1', { itemId: 10, asks: ['WHY', 'DONE'] })]))
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:1' })
  assert.equal(flow.saving, false)
  assert.deepEqual(
    plain(flow.session.flow.steps.slice(flow.session.flow.at).map((step) => step.kind)),
    ['why', 'done', 'budget', 'first', 'finish'],
    '서버 asks와 고정 꼬리',
  )
})

test('AI 동의 거절은 계정마다 기억한다', async () => {
  const hook = setup(newDay(withAi))
  const flow = await hook.start()
  assert.equal(flow.session.ctx.askConsent, true)
  const storage = hook.storage
  storage.set('pinit.dayOpening.aiDeclined.b', 'b|2')
  const other = setup(newDay(withAi), storage)
  assert.equal((await other.start()).session.ctx.askConsent, true, '다른 계정의 거절은 이 계정에 쓰지 않는다')
  storage.set('pinit.dayOpening.aiDeclined.a', 'a|2')
  const declined = setup(newDay(withAi), storage)
  assert.equal((await declined.start()).session.ctx.askConsent, false)
  const unasked = setup(newDay(), new Map())
  assert.equal((await unasked.start()).session.ctx.askConsent, false, '서버가 묻지 않으면 묻지 않는다')
})

const yesterdayPending = [101, 102].map((id) => record(id, id, { taskTitle: `어제 ${id}` }))

test('어제 다짐으로 돌아가면 고른 결과가 보이고 바뀐 것만 다시 보낸다', async () => {
  const { render, start, requests } = setup(newDay({ yesterdayPending }))
  let flow = await start()
  assert.equal(flow.step.kind, 'intro')
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'yesterday')
  assert.equal(flow.canGoBack, true, '첫 단계(소개)로는 돌아간다')
  const outcomes = () => requests.filter((r) => r.method === 'PUT' && r.url.includes('/outcome'))
  flow.choose.yesterday(101, 'DONE')
  flow.choose.yesterday(102, 'PARTIAL')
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
  flow.choose.yesterday(102, 'DONE')
  flow = render()
  flow.cta.run()
  assert.equal(outcomes().length, 3, '바뀐 하나만 다시 보낸다')
})

test('보내지 못한 어제 다짐은 돌아와 같은 결과로 확인하면 다시 보낸다', async () => {
  const { render, start, answer, requests, toasts } = setup(newDay({ yesterdayPending }))
  let flow = await start()
  flow.cta.run()
  flow = render()
  assert.equal(flow.step.kind, 'yesterday')
  const outcomes = () => requests.filter((r) => r.method === 'PUT' && r.url.includes('/outcome'))
  flow.choose.yesterday(101, 'DONE')
  flow.choose.yesterday(102, 'PARTIAL')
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
  flow.choose.yesterday(101, 'DONE')
  flow = render()
  flow.cta.run()
  assert.equal(outcomes().length, 3, '같은 결과라도 보내지 못한 것은 다시 보낸다')
  assert.ok(outcomes().at(-1).url.endsWith('/items/101/outcome'))
})

/** 고르기까지 가서 t:1을 골라 저장한 흐름. 동의를 묻는 날이면 동의 단계다. */
const atConsent = async () => {
  const hook = setup(newDay(withAi))
  let flow = await toPick(hook)
  flow.cta.run()
  flow = await hook.saved(planOf([blankView('t:1', { itemId: 10 })]))
  assert.equal(flow.step.kind, 'consent')
  assert.equal(hook.asked.length, 0, '동의 전에는 AI 선택지를 부르지 않는다')
  return { ...hook, flow }
}

/** 돌아온 고르기에서 다시 계속한다(저장 응답까지). */
const repick = async (hook) => {
  let flow = hook.render()
  assert.equal(flow.step.kind, 'pick')
  flow.cta.run()
  flow = await hook.saved(planOf([blankView('t:1', { itemId: 10 })]), 3)
  return flow
}

test('동의를 저장하는 동안에는 돌아갈 수 없지만 앞 단계는 있다', async () => {
  const hook = await atConsent()
  let flow = hook.render()
  assert.equal(flow.canGoBack, true)
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.busy, true)
  assert.equal(flow.canGoBack, false, '저장 중에는 돌아가지 않는다')
  assert.equal(flow.hasPreviousStep, true, '뒤로 키가 흐름을 떠나지 않도록 앞 단계는 있다')
  flow = await hook.answer('PUT', '/consent', { disclosureVersion: '2', consentedAt: '2026-11-28T00:00:00Z' })
  assert.equal(flow.busy, false)
  const first = setup(newDay())
  flow = await first.start()
  assert.equal(flow.hasPreviousStep, false, '첫 단계에는 앞 단계가 없다')
})

test('답하지 않은 동의에서 고르기로 돌아와 다시 골라도 동의를 다시 묻는다', async () => {
  const hook = await atConsent()
  let flow = hook.render()
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = await repick(hook)
  assert.equal(flow.step.kind, 'consent', '동의를 다시 묻는다')
  assert.equal(flow.session.ctx.askConsent, true)
  assert.equal(hook.asked.length, 0, '다시 골라도 동의 전에는 부르지 않는다')
})

test('답한 동의는 고르기로 돌아와 다시 골라도 다시 묻지 않는다', async () => {
  const accepted = await atConsent()
  accepted.flow.cta.run()
  let flow = await accepted.answer('PUT', '/consent', { disclosureVersion: '2', consentedAt: '2026-11-28T00:00:00Z' })
  assert.equal(flow.step.kind, 'why')
  assert.equal(accepted.asked.length, 1)
  flow.goBack()
  flow = await repick(accepted)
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
  flow = await repick(declined)
  assert.equal(flow.step.kind, 'why', '거절한 동의도 다시 묻지 않는다')
})

test('계산_충돌은_서버_문구를_한_번_알리고_다시_읽는다', async () => {
  const hook = setup(newDay())
  let flow = await toPick(hook)
  const message = '다른 화면에서 하루 열기를 바꿨어요. 최신 내용으로 다시 불러올게요.'
  const latest = { ...today, ...newDay(), opening: { ...opening, version: 5 }, plan: planOf([blankView('t:1', { itemId: 10 })], { resume: { key: 't:1', step: 'WHY' } }) }
  hook.serve(latest)
  flow = await hook.evaluated(apiError(message, 409, { code: 'VERSION_CONFLICT', message, latestVersion: 5 }))
  await settle()
  flow = hook.render()
  assert.deepEqual(hook.toasts, [[message, 'info']])
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:1' }, '다시 읽은 R1로 세운다')
  flow.cta.run()
  assert.equal(hook.puts.length, 0)
})

test('돌아가면_저장하지_않고_판을_저장된_계획으로_되돌린다', async () => {
  const items = [itemView('t:1', { itemId: 10 }), itemView('t:2', { itemId: 11 })]
  const hook = setup({ plan: planOf(items, { resume: { key: null, step: 'FIRST' } }) })
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'first')
  const savedPanel = flow.panel
  flow.choose.first('t:2')
  const reordered = planOf([items[1], items[0]], { first: refView('t:2') })
  flow = await hook.evaluated(reordered)
  assert.deepEqual(flow.panel.rows.map((row) => row.key), ['t:2', 't:1'], '계산 응답으로 판이 바뀐다')
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.step.kind, 'budget')
  assert.deepEqual(plain(flow.panel.rows), plain(savedPanel.rows), '저장된 계획의 판')
  assert.equal(flow.session.view, flow.session.saved)
  assert.equal(hook.puts.length, 0, '저장하지 않는다')
})

// ── 저장 지점과 저장 응답의 단계 ──────────────────────────────────

/** 왜부터 묻는 기록(할 일 둘, 답 없음). */
const blankTwo = () => {
  const items = [blankView('t:1', { itemId: 10 }), blankView('t:2', { itemId: 11 })]
  return { plan: planOf(items, { resume: { key: 't:1', step: 'WHY' } }) }
}

test('확인한 답은 계속 전에 판에만 보이고 저장은 계속에서 한 번 간다', async () => {
  const hook = setup(blankTwo())
  let flow = await hook.start()
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:1' })
  assert.equal(flow.panel.rows[0].impact, null)
  flow.choose.choice({ text: '면접에서 막힘 없이 말한다', source: 'AI' })
  flow = hook.render()
  assert.equal(hook.evaluates.length, 0, '고르기만으로는 계산하지 않는다')
  flow.cta.run()
  flow = hook.render()
  assert.ok(flow.band, '확인하면 띠가 뜬다')
  await settle()
  const body = hook.evaluates.at(-1).body
  assert.equal(body.items[0].impact, '면접에서 막힘 없이 말한다')
  assert.equal(body.items[0].impactSource, 'AI')
  const answered = blankView('t:1', { itemId: 10, impact: '면접에서 막힘 없이 말한다', impactSource: 'AI', missing: ['DONE', 'TIME', 'WHEN'] })
  flow = await hook.evaluated(planOf([answered, blankView('t:2', { itemId: 11 })]))
  assert.equal(flow.panel.rows[0].impact, '면접에서 막힘 없이 말한다', '판에는 계산 응답으로 보인다')
  assert.equal(flow.panel.rows[0].now, true)
  assert.equal(flow.session.saved.items[0].impact, null, '저장된 계획은 그대로')
  assert.equal(hook.puts.length, 0, '확인만으로는 저장하지 않는다')

  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts.length, 1, '계속에서 한 번 저장한다')
  assert.equal(hook.puts[0].body.items[0].impact, '면접에서 막힘 없이 말한다')
  assert.deepEqual(plain(hook.puts[0].body.focus), { taskId: 1, scheduleId: null, step: null })
  flow = await hook.saved(planOf([answered, blankView('t:2', { itemId: 11 })]))
  assert.equal(flow.session.saved.items[0].impact, '면접에서 막힘 없이 말한다')
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:1' })
  assert.equal(flow.panel.rows[0].impact, '면접에서 막힘 없이 말한다')
})

test('직접 쓰기의 글자마다 판을 새로 만들지 않고 확인하면 그 글을 보인다', async () => {
  const hook = setup(blankTwo())
  let flow = await hook.start()
  const before = flow.panel
  for (const typed of ['면', '면접', '면접 준비']) {
    flow.choose.typed(typed)
    flow = hook.render()
    assert.equal(flow.panel, before, `${typed}: 판은 그대로`)
  }
  await settle()
  assert.equal(hook.evaluates.length, 0, '입력 중인 글은 계산하지 않는다')
  flow.cta.run()
  flow = await hook.evaluated(planOf([blankView('t:1', { impact: '면접 준비', impactSource: 'TYPED' })]))
  assert.equal(hook.evaluates.at(-1).body.items[0].impactSource, 'TYPED')
  assert.notEqual(flow.panel, before)
  assert.equal(flow.panel.rows[0].impact, '면접 준비')
})

test('이전 단계는 저장하지 않고 저장된 답을 고른 채 들어간다', async () => {
  const hook = setup(blankTwo())
  let flow = await hook.start()
  assert.equal(flow.canGoBack, flow.session.flow.at > 0)
  let one = blankView('t:1', { itemId: 10 })
  const two = blankView('t:2', { itemId: 11 })
  /** 확인 → (계산 응답) → 띠의 계속 → 저장 응답까지. */
  const answerStep = async (edit, changed, focus = null) => {
    edit(hook.render())
    hook.render().cta.run()
    one = { ...one, ...changed }
    await settle()
    const sent = hook.evaluates.at(-1)
    if (sent && !sent.done) await hook.evaluated(planOf([one, two], { focus: sent.body.focus?.step === 'TIME' ? timeFocus('t:1') : null }))
    hook.render().cta.run()
    return hook.saved(planOf([one, two], { focus }))
  }
  flow = await answerStep((f) => f.choose.choice({ text: '첫째 왜', source: 'TYPED' }), { impact: '첫째 왜', impactSource: 'TYPED' })
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:1' })
  flow = await answerStep(
    (f) => f.choose.choice({ text: '첫째 조건', source: 'TYPED' }),
    { doneCondition: '첫째 조건', doneConditionSource: 'TYPED' },
    timeFocus('t:1'),
  )
  assert.deepEqual(plain(flow.step), { kind: 'time', key: 't:1' })
  assert.equal(flow.entryState, 'ready', '저장 응답의 focus로 칩을 받는다')
  flow = await answerStep((f) => f.choose.minutes(45), { plannedMinutes: 45, minutes: 45 }, whenFocus('t:1', { selected: '2026-11-28T10:00:00' }))
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  assert.equal(flow.selection.when, '2026-11-28T10:00:00', '서버가 고른 저장된 시각을 고른 채')
  flow = await answerStep(() => {}, { plannedStart: '2026-11-28T10:00:00' })
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:2' })
  const puts = hook.puts.length
  const progress = flow.session.flow.shownProgress

  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = hook.render()
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  assert.ok(flow.session.flow.shownProgress < progress, '막대가 줄어든다')
  assert.equal(flow.entryState, 'loading', '돌아온 언제는 보기를 계산한다')
  flow = await hook.evaluated(planOf([one, two], { focus: whenFocus('t:1', { selected: '2026-11-28T10:00:00' }) }))
  assert.equal(flow.selection.when, '2026-11-28T10:00:00')
  flow.goBack()
  flow = hook.render()
  assert.deepEqual(plain(flow.step), { kind: 'time', key: 't:1' })
  assert.equal(flow.selection.minutes, 45, '저장된 분을 고른 채')
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.step.kind, 'done')
  assert.equal(flow.selection.choice.text, '첫째 조건')
  assert.equal(hook.puts.length, puts, '돌아가기만으로는 저장하지 않는다')
})

test('띠가 떠 있는 동안 돌아가면 띠를 걷고 초안의 답은 그대로', async () => {
  const hook = setup(blankTwo())
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'why')
  flow.choose.choice({ text: '임시 왜', source: 'TYPED' })
  flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  assert.ok(flow.band)
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.band, null)
  assert.notEqual(flow.step.kind, 'why')
  assert.equal(flow.session.saved.items[0].impact, null, '저장된 답은 그대로')
  assert.equal(hook.puts.length, 0)
})

/** 첫 순서를 누르고 확인해 저장을 보낸다(응답은 부른 쪽이 준다). */
const chooseFirst = async (hook, key) => {
  let flow = hook.render()
  assert.equal(flow.step.kind, 'first')
  flow.choose.first(key)
  flow = hook.render()
  flow.cta.run()
  return hook.render()
}

test('거절 문구가 떠 있으면 돌아갈 때 지운다', async () => {
  const hook = setup()
  let flow = await hook.start()
  flow = await hook.entered()
  flow.cta.run()
  flow = await chooseFirst(hook, 't:1')
  const reason = '가장 먼저 할 일은 오늘 하기로 고른 할 일이어야 해요. 다시 골라 주세요.'
  flow = await hook.answer('PUT', '/today', apiError(reason, 400, { errors: [{ field: 'firstTaskId', rejectedValue: 'FIRST_TASK_NOT_PICKED', reason }] }))
  assert.equal(flow.rejection, reason)
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.rejection, null)
})

test('오늘_일정에_붙은_할_일은_taskIds로_선택지를_받는다', async () => {
  const items = [
    itemView('s:30', { itemId: 10, taskId: 3, impact: null, impactSource: null }),
    itemView('s:40', { itemId: 11, impact: null, impactSource: null }),
    itemView('t:1', { itemId: 12 }),
    itemView('t:5', { itemId: 13, deferred: true }),
  ]
  const hook = setup({ plan: planOf(items, { resume: { key: 's:30', step: 'WHY' } }) })
  const flow = await hook.start()
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 's:30' })
  assert.deepEqual(plain(hook.asked), [['2026-11-28', [3, 1], [40]]], '할 일이 붙은 일정은 할 일 id로, 할 일 없는 일정만 일정 id로, 미룬 것은 빼고')
})

// ── 얼마나·언제 ──────────────────────────────────────────────

/** 얼마나(t:1, 50분)부터 이어 하는 기록. 뒤 항목 t:2는 12:00에 시작한다. */
const atTime = (extra = {}) => {
  const items = [
    itemView('t:1', { itemId: 10, plannedMinutes: 50, minutes: 50, plannedStart: null, missing: ['TIME', 'WHEN'] }),
    itemView('t:2', { itemId: 11, plannedStart: '2026-11-28T12:00:00' }),
  ]
  return { plan: planOf(items, { resume: { key: 't:1', step: 'TIME' } }), ...extra }
}
const entryChips = [30, 45, 50, 60, 90, 120, 150]

/** 얼마나에 들어서 들어설 때의 칩을 받은 흐름. */
const enteredTime = async (hook) => {
  let flow = await hook.start()
  assert.deepEqual(plain(flow.step), { kind: 'time', key: 't:1' })
  flow = await hook.evaluated(planOf(atTime().plan.items, { focus: timeFocus('t:1', { chips: entryChips }) }))
  assert.equal(flow.entryState, 'ready')
  return flow
}

test('칩을_누르면_판은_응답에서_바뀌고_칩_목록은_들어설_때의_것이다', async () => {
  const hook = setup(atTime())
  let flow = await enteredTime(hook)
  assert.deepEqual(plain(flow.chips), entryChips)
  assert.equal(flow.selection.minutes, 50, '저장된 분을 고른 채')
  flow.choose.minutes(45)
  flow = hook.render()
  assert.equal(flow.selection.minutes, 45, '눌림은 바로 보인다')
  await settle()
  const body = hook.evaluates.at(-1).body
  assert.equal(body.items[0].plannedMinutes, 45)
  assert.equal(body.focus.step, 'TIME')
  const [one, two] = atTime().plan.items
  flow = await hook.evaluated(
    planOf([{ ...one, plannedMinutes: 45, minutes: 45 }, two], { focus: timeFocus('t:1', { chips: [30, 45, 60, 90, 120, 150] }) }),
  )
  assert.deepEqual(plain(flow.chips), entryChips, '들어설 때의 칩(50 포함)을 둔다')
  assert.equal(flow.panel.rows[0].minutes, 45)
})

test('칩을_눌렀다_되돌려도_뒤_항목의_시작은_저장된_값이다', async () => {
  const hook = setup(atTime())
  let flow = await enteredTime(hook)
  const [one, two] = atTime().plan.items
  flow.choose.minutes(45)
  flow = await hook.evaluated(
    planOf([{ ...one, plannedMinutes: 45, minutes: 45 }, { ...two, plannedStart: null, missing: ['WHEN'] }], {
      focus: timeFocus('t:1'),
      reask: [{ key: 't:2', step: 'WHEN' }],
    }),
  )
  flow.choose.minutes(50)
  flow = hook.render()
  await settle()
  assert.equal(hook.evaluates.at(-1).body.items[1].plannedStart, '2026-11-28T12:00:00', '계산이 비운 시작이 아니라 저장된 시작')
  flow = await hook.evaluated(planOf([one, two], { focus: timeFocus('t:1') }))
  flow.cta.run()
  flow = hook.render()
  flow.cta.run()
  assert.equal(hook.puts[0].body.items[1].plannedStart, '2026-11-28T12:00:00', '저장도 저장된 시작을 에코한다')
  assert.equal(hook.puts[0].body.items[0].plannedMinutes, 50)
})

test('얼마나_확인은_계산이_끝난_뒤_서버_보정으로_띠를_만든다', async () => {
  const [one, two] = atTime().plan.items
  for (const offer of [true, false]) {
    const hook = setup(atTime())
    let flow = await enteredTime(hook)
    flow.choose.minutes(45)
    flow = hook.render()
    flow.cta.run()
    flow = hook.render()
    assert.equal(flow.band, null, '계산이 끝나기 전에는 띠가 없다')
    flow = await hook.evaluated(
      planOf([{ ...one, plannedMinutes: 45, minutes: 45 }, two], {
        focus: timeFocus('t:1', { calibration: { factor: 1.3, suggestedMinutes: 60, offer } }),
      }),
    )
    assert.equal(flow.band.title, labels.timeBand(45))
    if (offer) {
      assert.deepEqual(plain(flow.band.chips.values), [60, 45], '서버가 권한 분과 고른 분')
      assert.equal(flow.band.body, labels.calibrationLine(1.3))
      assert.equal(flow.selection.bandMinutes, 60)
    } else {
      assert.equal(flow.band.chips, undefined, '서버가 권하지 않으면 보정 칩이 없다')
    }
  }
  const failed = setup(atTime())
  let flow = await enteredTime(failed)
  flow.choose.minutes(45)
  flow = failed.render()
  flow.cta.run()
  flow = await failed.evaluated(apiError('Local QA fixture transport failed.', 503, {}))
  assert.equal(flow.band.title, labels.timeBand(45), '계산이 실패해도 띠는 뜬다')
  assert.equal(flow.band.chips, undefined, '보정 칩 없이')
})

test('얼마나_확인을_기다리는_사이_다른_칩을_누르면_띠와_저장은_지금_고른_칩을_따른다', async () => {
  const [one, two] = atTime().plan.items
  const hook = setup(atTime())
  let flow = await enteredTime(hook)
  flow.choose.minutes(45)
  hook.render().cta.run()
  hook.render().choose.minutes(60)
  flow = await hook.evaluated(planOf([{ ...one, plannedMinutes: 60, minutes: 60 }, two], { focus: timeFocus('t:1') }))
  assert.equal(flow.selection.minutes, 60)
  assert.equal(flow.band.title, labels.timeBand(60), '띠는 눌려 있는 칩의 분')
  assert.equal(flow.selection.bandMinutes, 60)
  flow.cta.run()
  await settle()
  assert.equal(hook.puts.length, 1)
  assert.equal(hook.puts[0].body.items.find((item) => item.taskId === 1).plannedMinutes, 60, '저장도 눌려 있는 칩의 분')
})

test('얼마나_계속은_다음_언제의_보기를_저장_응답에서_받는다', async () => {
  const hook = setup(atTime())
  let flow = await enteredTime(hook)
  flow.cta.run()
  flow = hook.render()
  assert.ok(flow.band)
  flow.cta.run()
  flow = hook.render()
  assert.deepEqual(plain(hook.puts[0].body.focus), { taskId: 1, scheduleId: null, step: 'WHEN' })
  const evaluates = hook.evaluates.length
  const options = ['2026-11-28T09:00:00', '2026-11-28T10:30:00', '2026-11-28T13:00:00']
  flow = await hook.saved(planOf(atTime().plan.items, { focus: whenFocus('t:1', { options }) }))
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  assert.equal(flow.entryState, 'ready')
  assert.deepEqual(plain(flow.whenView.options.map((option) => option.value)), options)
  assert.equal(flow.whenView.options[0].label, labels.whenLabel('09:00', true), '지금 시작이면 지금이 붙는다')
  await settle()
  assert.equal(hook.evaluates.length, evaluates, '새 계산 없음')
})

/** 언제(t:1)부터 이어 하는 기록. `GET /today`의 계획에는 focus가 없다. */
const atWhen = () => {
  const items = [itemView('t:1', { itemId: 10, plannedStart: null, missing: ['WHEN'] }), itemView('t:2', { itemId: 11, plannedStart: '2026-11-28T12:00:00' })]
  return { plan: planOf(items, { resume: { key: 't:1', step: 'WHEN' } }) }
}

test('이어_하기로_언제에_들어서면_보기를_계산으로_받고_그동안_기다린다', async () => {
  const hook = setup(atWhen())
  let flow = await hook.start()
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  assert.equal(flow.entryState, 'loading')
  assert.equal(flow.whenView, null)
  assert.equal(flow.cta.enabled, false, '보기를 기다리는 동안 확인은 꺼져 있다')
  await settle()
  assert.deepEqual(plain(hook.evaluates.at(-1).body.focus), { taskId: 1, scheduleId: null, step: 'WHEN' })
  flow = await hook.evaluated(planOf(atWhen().plan.items, { focus: whenFocus('t:1') }))
  assert.equal(flow.entryState, 'ready')
  assert.equal(flow.whenView.options.length, 3)
  flow.choose.when('2026-11-28T15:00:00')
  assert.equal(hook.render().cta.enabled, true)
})

test('보기_계산이_실패하면_다시_시도로_다시_부른다', async () => {
  const hook = setup(atWhen())
  let flow = await hook.start()
  flow = await hook.evaluated(apiError('Local QA fixture transport failed.', 503, {}))
  assert.equal(flow.entryState, 'failed')
  assert.equal(flow.whenView, null)
  assert.equal(flow.cta.enabled, false)
  const before = hook.evaluates.length
  flow.retryEntry()
  flow = hook.render()
  assert.equal(flow.entryState, 'loading')
  await settle()
  assert.equal(hook.evaluates.length, before + 1)
  assert.deepEqual(plain(hook.evaluates.at(-1).body.focus), { taskId: 1, scheduleId: null, step: 'WHEN' })
  flow = await hook.evaluated(planOf(atWhen().plan.items, { focus: whenFocus('t:1') }))
  assert.equal(flow.entryState, 'ready')
})

test('언제_계속의_다시_묻기는_지금_뒤에_끼우고_그_항목의_보기를_계산한다', async () => {
  // t:2가 초안 앞이라 그 단계는 지금(언제 t:1)보다 앞에 있다.
  const items = [itemView('t:2', { itemId: 11, plannedStart: '2026-11-28T09:00:00' }), itemView('t:1', { itemId: 10, plannedStart: null, missing: ['WHEN'] })]
  const hook = setup({ plan: planOf(items, { resume: { key: 't:1', step: 'WHEN' } }) })
  let flow = await hook.start()
  flow = await hook.evaluated(planOf(items, { focus: whenFocus('t:1') }))
  flow.choose.when('2026-11-28T09:00:00')
  flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  flow.cta.run()
  assert.equal(hook.puts[0].body.items[1].plannedStart, '2026-11-28T09:00:00')
  const after = [{ ...items[0], plannedStart: null, missing: ['WHEN'] }, { ...items[1], plannedStart: '2026-11-28T09:00:00', missing: [] }]
  flow = await hook.saved(planOf(after, { reask: [{ key: 't:2', step: 'WHEN' }] }))
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:2' })
  assert.deepEqual(plain(flow.session.flow.steps[flow.session.flow.at + 1]), { kind: 'budget' })
  await settle()
  assert.deepEqual(plain(hook.evaluates.at(-1).body.focus), { taskId: 2, scheduleId: null, step: 'WHEN' })
})

test('단계가_바뀐_뒤_온_앞_단계의_계산_응답은_버린다', async () => {
  // 얼마나 "확인"은 보낸 계산을 기다리므로(판단 7), 계속을 누를 때 남아 있을 수 있는 앞 단계 계산은 띠의 보정 칩 누름이다.
  const hook = setup(atTime())
  let flow = await enteredTime(hook)
  const [one, two] = atTime().plan.items
  flow.choose.minutes(45)
  flow = hook.render()
  flow.cta.run()
  flow = await hook.evaluated(
    planOf([{ ...one, plannedMinutes: 45, minutes: 45 }, two], {
      focus: timeFocus('t:1', { calibration: { factor: 1.3, suggestedMinutes: 60, offer: true } }),
    }),
  )
  flow.choose.bandMinutes(45)
  flow = hook.render()
  await settle()
  const late = hook.evaluates.at(-1)
  assert.equal(late.body.items[0].plannedMinutes, 45)
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts[0].body.items[0].plannedMinutes, 45)
  flow = await hook.saved(planOf([{ ...one, plannedMinutes: 45, minutes: 45 }, two], { focus: whenFocus('t:1') }))
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:1' })
  const panel = plain(flow.panel)
  const whenView = plain(flow.whenView)
  assert.equal(late.signal.aborted, true, '단계가 바뀌면 앞 계산을 취소한다')
  flow = await hook.reply(late, {
    version: 1,
    plan: planOf([{ ...one, plannedMinutes: 999, minutes: 999 }, two], { focus: timeFocus('t:1', { chips: [999] }) }),
  })
  assert.deepEqual(plain(flow.panel), panel, '판은 그대로')
  assert.deepEqual(plain(flow.whenView), whenView, '보기는 그대로')
})

test('언제_보기를_고르면_시각이_저장된다', async () => {
  const hook = setup(atWhen())
  let flow = await hook.start()
  flow = await hook.evaluated(planOf(atWhen().plan.items, { focus: whenFocus('t:1') }))
  const { options } = flow.whenView
  assert.equal(options[0].label, labels.whenLabel('09:00', true))
  assert.equal(options[1].label, labels.whenLabel('12:00', false))
  assert.equal(flow.cta.enabled, false, '고르기 전에는 확인할 수 없다')
  const chosen = options[1].value
  flow.choose.when(chosen)
  flow = hook.render()
  await settle()
  assert.equal(hook.evaluates.at(-1).body.items[0].plannedStart, chosen, '누른 시각으로 계산한다')
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.band.tone, 'good')
  assert.equal(flow.band.title, labels.whenBand(options[1].label))
  assert.equal(flow.session.saved.items[0].plannedStart, null, '계속 전에는 저장된 계획에 넣지 않는다')
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts.length, 1)
  assert.equal(hook.puts[0].body.items[0].plannedStart, chosen)
  const [one, two] = atWhen().plan.items
  flow = await hook.saved(planOf([{ ...one, plannedStart: chosen, missing: [] }, two]))
  assert.equal(flow.session.saved.items[0].plannedStart, chosen)
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:2' })
})

test('들어갈_칸이_없으면_얼마나로_가거나_내일로_미룬다', async () => {
  const items = [1, 2].map((id) => itemView(`t:${id}`, { itemId: 10 + id, plannedStart: null, missing: ['WHEN'] }))
  const full = { plan: planOf(items, { resume: { key: 't:1', step: 'WHEN' } }) }
  const noRoom = planOf(items, { focus: whenFocus('t:1', { options: [] }) })
  const shrinking = setup(full)
  await shrinking.start()
  let flow = await shrinking.evaluated(noRoom)
  assert.deepEqual(plain(flow.whenView), { options: [], canDefer: true })
  flow.whenShrink()
  flow = shrinking.render()
  assert.deepEqual(plain(flow.step), { kind: 'time', key: 't:1' }, '그 항목의 얼마나로')
  assert.equal(shrinking.puts.length, 0, '줄이기로 가는 것은 저장하지 않는다')

  const deferring = setup(full)
  await deferring.start()
  flow = await deferring.evaluated(noRoom)
  flow.whenDefer()
  flow = deferring.render()
  assert.deepEqual(plain(deferring.puts[0].body.items.map((entry) => entry.deferred)), [true, false])
  flow = await deferring.saved(planOf([{ ...items[0], deferred: true }, items[1]]))
  assert.equal(flow.session.saved.items[0].deferred, true)
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:2' }, '다음 항목으로')

  const last = setup(full)
  await last.start()
  flow = await last.evaluated(planOf(items, { focus: whenFocus('t:1', { options: [], canDefer: false }) }))
  assert.equal(flow.whenDefer, null, '서버가 미룰 수 없다고 하면 미루기가 없다')
})

// ── 오늘 가능한가 ──────────────────────────────────────────────

/** 할 일 셋(각 30분)을 다 답하고 오늘 가능한가부터 이어 하는 기록. */
const atBudget = (budget = {}, deferredKeys = []) => {
  const items = [1, 2, 3].map((id) => itemView(`t:${id}`, { itemId: 10 + id, deferred: deferredKeys.includes(`t:${id}`) }))
  return { plan: planOf(items, { resume: { key: null, step: 'BUDGET' }, budget: budgetOf(budget) }) }
}
const over = { selectedMinutes: 90, capacityMinutes: 50, overMinutes: 40, fits: false, showList: true }

test('오늘_가능한가의_켠_줄은_계산으로_막대를_바꾸고_띠의_계속에서_한_번_저장한다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'budget')
  flow.choose.defer('t:2')
  flow = hook.render()
  assert.deepEqual(plain(flow.selection.defer), ['t:2'])
  await settle()
  assert.deepEqual(plain(hook.evaluates.at(-1).body.items.map((entry) => entry.deferred)), [false, true, false])
  assert.equal(hook.evaluates.at(-1).body.focus, undefined, '항목 없는 단계는 focus를 싣지 않는다')
  const items = atBudget().plan.items
  const after = budgetOf({ selectedMinutes: 60, capacityMinutes: 50, overMinutes: 10, fits: false, deferChanged: true, showList: true })
  flow = await hook.evaluated(planOf([items[0], { ...items[1], deferred: true }, items[2]], { budget: after }))
  assert.deepEqual(plain(flow.budgetView.budget), after)
  assert.equal(flow.cta.label, '1개 내일로 미루기')
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.band.title, labels.LABELS.budget.deferTitle)
  assert.equal(flow.band.body, labels.deferOverBand(60, 10), '띠 글은 응답의 selectedMinutes·overMinutes')
  assert.equal(hook.puts.length, 0, '띠를 보이는 동안은 저장하지 않는다')
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts.length, 1)
  assert.deepEqual(plain(hook.puts[0].body.items.map((entry) => entry.deferred)), [false, true, false])
  flow = await hook.saved(planOf([items[0], { ...items[1], deferred: true }, { ...items[2], plannedStart: null }], { reask: [{ key: 't:3', step: 'WHEN' }] }))
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:3' }, '응답의 다시 묻기를 끼우고 간다')
  assert.equal(hook.puts.length, 1)
})

test('서버가_미룰_수_없다고_한_줄은_켜지지_않는다', async () => {
  const items = [itemView('t:1', { itemId: 11, deferrable: false }), itemView('t:2', { itemId: 12, deferred: true })]
  const hook = setup({ plan: planOf(items, { resume: { key: null, step: 'BUDGET' } }) })
  let flow = await hook.start()
  flow = await hook.entered()
  assert.equal(flow.budgetView.rows[0].locked, true)
  flow.choose.defer('t:1')
  flow = hook.render()
  await settle()
  assert.deepEqual(plain(flow.selection.defer), ['t:2'])
  assert.equal(hook.evaluates.length, 1, '들어설 때의 계산뿐')
})

test('빠르게_켜_모두_미루면_서버_문구를_보이고_다시_끌_수_있다', async () => {
  const items = [itemView('t:1', { itemId: 11 }), itemView('t:2', { itemId: 12 })]
  const hook = setup({ plan: planOf(items, { resume: { key: null, step: 'BUDGET' }, budget: budgetOf(over) }) })
  let flow = await hook.start()
  const before = plain(flow.budgetView.budget)
  flow.choose.defer('t:1')
  await settle()
  flow.choose.defer('t:2')
  flow = hook.render()
  await settle()
  assert.equal(hook.evaluates[0].signal.aborted, true)
  const reason = '모두 미룰 수는 없어요. 오늘 할 일을 하나 이상 남겨 주세요.'
  flow = await hook.evaluated(apiError(reason, 400, { errors: [{ field: 'items', rejectedValue: 'ALL_DEFERRED', reason }] }))
  assert.equal(flow.rejection, reason)
  assert.deepEqual(plain(flow.budgetView.budget), before, '앞 값을 둔다')
  assert.deepEqual(plain(flow.selection.defer), ['t:1', 't:2'])
  const count = hook.evaluates.length
  flow.choose.defer('t:2')
  flow = hook.render()
  assert.deepEqual(plain(flow.selection.defer), ['t:1'], '다시 끌 수 있다')
  await settle()
  assert.equal(hook.evaluates.length, count + 1)
  flow = await hook.evaluated(planOf([{ ...items[0], deferred: true }, { ...items[1], deferrable: false }], { budget: budgetOf({ deferChanged: true, showList: true }) }))
  assert.equal(flow.rejection, null, '다음 계산이 되면 문구를 걷는다')
})

test('저장이_거절한_문구도_고친_뒤_다음_계산이_되면_걷는다', async () => {
  const items = [itemView('t:1', { itemId: 11 }), itemView('t:2', { itemId: 12 })]
  const hook = setup({ plan: planOf(items, { resume: { key: null, step: 'BUDGET' }, budget: budgetOf(over) }) })
  let flow = await hook.start()
  flow = await hook.entered()
  flow.choose.defer('t:1')
  hook.render().choose.defer('t:2')
  const reason = '모두 미룰 수는 없어요. 오늘 할 일을 하나 이상 남겨 주세요.'
  const rejected = () => apiError(reason, 400, { errors: [{ field: 'items', rejectedValue: 'ALL_DEFERRED', reason }] })
  await hook.evaluated(rejected())
  hook.render().cta.run()
  await settle()
  flow = hook.render()
  assert.ok(flow.band, '띠를 거쳐')
  assert.equal(hook.puts.length, 0)
  flow.cta.run()
  await settle()
  assert.equal(hook.puts.length, 1)
  flow = await hook.answer('PUT', '/today', rejected())
  assert.equal(flow.rejection, reason, '저장의 거절 문구')
  assert.equal(flow.step.kind, 'budget')
  flow.choose.defer('t:2')
  flow = await hook.evaluated(planOf([{ ...items[0], deferred: true }, { ...items[1], deferrable: false }], { budget: budgetOf({ deferChanged: true, showList: true }) }))
  assert.equal(flow.rejection, null, '다음 계산이 되면 저장의 문구도 걷는다')
})

test('줄이기는_shrink를_실어_저장하고_다시_묻기의_첫_단계로_간다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  assert.equal(flow.budgetView.rows[0].shrinkable, true)
  flow.shrink('t:1')
  flow = hook.render()
  assert.equal(flow.saving, true)
  assert.deepEqual(plain(hook.puts[0].body.shrink), { taskId: 1, scheduleId: null })
  const reask = [
    { key: 't:1', step: 'DONE' },
    { key: 't:1', step: 'TIME' },
    { key: 't:1', step: 'WHEN' },
    { key: null, step: 'BUDGET' },
  ]
  flow = await hook.saved(planOf(atBudget().plan.items, { reask }))
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:1' })
  assert.equal(flow.band, null, '띠 없이 들어간다')
})

test('넘치는 날 아무것도 켜지 않으면 그대로 해 보기, 둘을 켜면 2개 내일로 미루기이고 계속에서 R2 한 번', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'budget')
  assert.equal(flow.cta.label, '그대로 해 보기')
  assert.equal(flow.budgetView.list, true)
  assert.equal(flow.budgetView.budget.overMinutes, 40)
  flow.choose.defer('t:1')
  flow.choose.defer('t:2')
  const items = atBudget().plan.items
  flow = await hook.evaluated(
    planOf([{ ...items[0], deferred: true }, { ...items[1], deferred: true }, { ...items[2], deferrable: false }], {
      budget: budgetOf({ selectedMinutes: 30, capacityMinutes: 50, deferChanged: true, showList: true }),
    }),
  )
  assert.equal(flow.cta.label, '2개 내일로 미루기')
  assert.equal(flow.budgetView.changed, true)
  assert.equal(flow.budgetView.budget.fits, true, '켠 줄을 뺀 서버 값')
  assert.equal(flow.panel.selectedMinutes, 30, '판도 계산 응답')
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.band.title, labels.LABELS.budget.deferTitle)
  assert.equal(flow.band.body, labels.deferBand(30))
  assert.equal(hook.puts.length, 0, '띠를 보이는 동안은 저장하지 않는다')
  flow.cta.run()
  assert.equal(hook.puts.length, 1)
  assert.deepEqual(plain(hook.puts[0].body.items.map((entry) => entry.deferred)), [true, true, false])
  flow = await hook.saved(planOf([{ ...items[0], deferred: true }, { ...items[1], deferred: true }, items[2]]))
  assert.equal(flow.step.kind, 'first')
})

test('미루기를 확인하고 띠에서 돌아가면 미룬 것을 버리고 저장하지 않는다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  flow.choose.defer('t:1')
  const items = atBudget().plan.items
  flow = await hook.evaluated(planOf([{ ...items[0], deferred: true }, items[1], items[2]], { budget: budgetOf({ selectedMinutes: 60, deferChanged: true, showList: true }) }))
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.band.title, labels.LABELS.budget.deferTitle)
  assert.equal(flow.session.saved.items.some((item) => item.deferred), false, '띠가 떠 있는 동안 저장된 계획은 그대로')
  assert.equal(flow.budgetView.budget.selectedMinutes, 60, '막대는 켠 줄을 뺀 값')
  assert.equal(flow.panel.selectedMinutes, 60, '판도 켠 줄을 뺀 값')
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.band, null)
  assert.notEqual(flow.step.kind, 'budget')
  assert.equal(flow.session.saved.items.some((item) => item.deferred), false, '미룬 것은 버린다')
  assert.equal(flow.panel.selectedMinutes, 90, '판은 저장된 계획으로')
  assert.equal(hook.puts.length, 0, 'R2를 보내지 않는다')
})

test('바꾸지 않고 넘치면 그대로 해 보기 띠를 거쳐 저장 없이 넘어간다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  flow = await hook.entered()
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.band.title, labels.LABELS.budget.keepTitle)
  flow.cta.run()
  assert.equal(hook.render().step.kind, 'first')
  assert.equal(hook.puts.length, 0)
})

test('이미 미룬 일이 있고 시간 안이면 목록을 보이고 계속, 다시 넣으면 확인', async () => {
  const fitted = { selectedMinutes: 60, capacityMinutes: 100, showList: true }
  const hook = setup(atBudget(fitted, ['t:3']))
  let flow = await hook.start()
  flow = await hook.entered()
  assert.equal(flow.budgetView.list, true)
  assert.equal(flow.budgetView.budget.fits, true)
  assert.deepEqual(plain(flow.selection.defer), ['t:3'], '저장된 미룸을 켠 채')
  assert.equal(flow.cta.label, '계속')
  flow.cta.run()
  assert.equal(hook.render().step.kind, 'first', '띠 없이 넘어간다')
  assert.equal(hook.puts.length, 0)

  const again = setup(atBudget(fitted, ['t:3']))
  flow = await again.start()
  flow.choose.defer('t:3')
  flow = await again.evaluated(planOf(atBudget().plan.items, { budget: budgetOf({ selectedMinutes: 90, capacityMinutes: 100, deferChanged: true, showList: true }) }))
  assert.equal(flow.cta.label, labels.LABELS.common.confirm)
  flow.cta.run()
  flow = again.render()
  assert.equal(flow.band.title, labels.LABELS.budget.undeferTitle)
  flow.cta.run()
  assert.deepEqual(plain(again.puts.at(-1).body.items.map((entry) => entry.deferred)), [false, false, false])
})

test('줄이기는 켜 둔 미루기를 저장하고 그 일의 어디까지로 간다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  flow.choose.defer('t:1')
  const items = atBudget().plan.items
  flow = await hook.evaluated(planOf([{ ...items[0], deferred: true }, items[1], items[2]], { budget: budgetOf({ deferChanged: true, showList: true }) }))
  assert.equal(flow.budgetView.rows[0].shrinkable, false, '켠 줄은 줄이지 않는다')
  flow.shrink('t:1')
  assert.equal(hook.puts.length, 0)
  flow.shrink('t:2')
  assert.equal(hook.puts.length, 1)
  assert.deepEqual(plain(hook.puts[0].body.items.map((entry) => entry.deferred)), [true, false, false])
  const reask = [{ key: 't:2', step: 'DONE' }, { key: 't:2', step: 'TIME' }, { key: 't:2', step: 'WHEN' }, { key: null, step: 'BUDGET' }]
  flow = await hook.saved(planOf([{ ...items[0], deferred: true }, items[1], items[2]], { reask }))
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:2' })
  assert.equal(flow.band, null, '띠 없이 들어간다')
})

test('시간 안이고 미룬 일이 없으면 목록 없이 계속, budgetView는 그 단계에서만 있다', async () => {
  const hook = setup(atBudget())
  let flow = await hook.start()
  flow = await hook.entered()
  assert.equal(flow.budgetView.list, false)
  assert.equal(flow.cta.label, '계속')
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'first')
  assert.equal(flow.budgetView, null)
})

// R12: 저장 응답의 막대(`deferChanged`·`showList`)는 저장 전 초안과 견준 값이다(BE `DayOpeningPlanner`). 오늘 가능한가에 들어설 때는
// 편집 없는 계산으로 저장된 초안과 견준 막대를 받는다.

test('오늘_가능한가에_들어서면_저장된_계획을_편집_없이_한_번_계산하고_saved는_그대로다', async () => {
  const start = atBudget(over)
  const hook = setup(start)
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'budget')
  await settle()
  assert.equal(hook.evaluates.length, 1, '들어설 때 계산 한 번')
  const body = hook.evaluates[0].body
  assert.deepEqual(plain(body.items.map((entry) => [entry.taskId, entry.deferred])), [[1, false], [2, false], [3, false]], '저장된 계획 그대로')
  assert.equal(body.picking, undefined)
  assert.equal(body.focus, undefined)
  assert.equal(body.shrink, undefined)
  const answered = budgetOf({ ...over, selectedMinutes: 95, overMinutes: 45 })
  flow = await hook.evaluated(planOf(start.plan.items, { budget: answered }))
  assert.deepEqual(plain(flow.budgetView.budget), answered, '막대는 응답')
  assert.deepEqual(plain(flow.session.saved), plain(start.plan), 'saved는 바꾸지 않는다')
})

test('둘을_미뤄_저장한_뒤_첫_순서에서_돌아오면_들어설_때의_계산으로_계속이다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  const items = atBudget().plan.items
  flow = await hook.evaluated(planOf(items, { budget: budgetOf(over) }))
  flow.choose.defer('t:1')
  flow.choose.defer('t:2')
  const deferredItems = [{ ...items[0], deferred: true }, { ...items[1], deferred: true }, { ...items[2], deferrable: false }]
  flow = await hook.evaluated(planOf(deferredItems, { budget: budgetOf({ selectedMinutes: 30, capacityMinutes: 50, deferChanged: true, showList: true }) }))
  flow.cta.run()
  flow = hook.render()
  flow.cta.run()
  // 저장 응답의 deferChanged는 저장 전 초안과 견준 값이라 참이다.
  flow = await hook.saved(planOf(deferredItems, { budget: budgetOf({ selectedMinutes: 30, capacityMinutes: 50, deferChanged: true, showList: true }) }))
  assert.equal(flow.step.kind, 'first')
  const before = hook.evaluates.length
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.step.kind, 'budget')
  await settle()
  assert.equal(hook.evaluates.length, before + 1, '돌아와 들어설 때 계산한다')
  assert.deepEqual(plain(hook.evaluates.at(-1).body.items.map((entry) => entry.deferred)), [true, true, false], '저장된 미룸 그대로')
  flow = await hook.evaluated(planOf(deferredItems, { budget: budgetOf({ selectedMinutes: 30, capacityMinutes: 50, deferChanged: false, showList: true }) }))
  assert.equal(flow.cta.label, '계속', '바뀐 것이 없다')
})

test('미룸을_풀어_저장하고_다시_묻는_오늘_가능한가는_그대로_해_보기다', async () => {
  const hook = setup(atBudget({ selectedMinutes: 60, capacityMinutes: 70, showList: true }, ['t:3']))
  let flow = await hook.start()
  const items = atBudget().plan.items
  flow = await hook.evaluated(planOf([items[0], items[1], { ...items[2], deferred: true }], { budget: budgetOf({ selectedMinutes: 60, capacityMinutes: 70, showList: true }) }))
  flow.choose.defer('t:3')
  const undeferred = budgetOf({ selectedMinutes: 90, capacityMinutes: 70, overMinutes: 20, fits: false, deferChanged: true, showList: true })
  flow = await hook.evaluated(planOf(items, { budget: undeferred }))
  assert.equal(flow.cta.label, labels.LABELS.common.confirm)
  flow.cta.run()
  flow = hook.render()
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts.length, 1)
  flow = await hook.saved(planOf(items, { budget: undeferred, reask: [{ key: null, step: 'BUDGET' }] }))
  assert.equal(flow.step.kind, 'budget', '서버가 오늘 가능한가를 다시 묻는다')
  await settle()
  assert.deepEqual(plain(hook.evaluates.at(-1).body.items.map((entry) => entry.deferred)), [false, false, false])
  flow = await hook.evaluated(planOf(items, { budget: { ...undeferred, deferChanged: false } }))
  assert.equal(flow.cta.label, '그대로 해 보기')
})

test('오늘_가능한가에_들어설_때의_계산이_실패해도_단계는_쓸_수_있다', async () => {
  const hook = setup(atBudget(over))
  let flow = await hook.start()
  flow = await hook.evaluated(apiError('Local QA fixture transport failed.', 503, {}))
  assert.equal(flow.entryState, 'ready')
  assert.equal(flow.cta.enabled, true)
  assert.equal(flow.cta.label, '그대로 해 보기', '저장된 막대로 그린다')
  flow.choose.defer('t:1')
  await settle()
  assert.deepEqual(plain(hook.evaluates.at(-1).body.items.map((entry) => entry.deferred)), [true, false, false], '줄을 켜면 다시 계산한다')
  const items = atBudget().plan.items
  flow = await hook.evaluated(planOf([{ ...items[0], deferred: true }, items[1], items[2]], { budget: budgetOf({ selectedMinutes: 60, capacityMinutes: 50, overMinutes: 10, fits: false, deferChanged: true, showList: true }) }))
  assert.equal(flow.cta.label, '1개 내일로 미루기')

  const keep = setup(atBudget(over))
  flow = await keep.start()
  flow = await keep.evaluated(apiError('Local QA fixture transport failed.', 503, {}))
  flow.cta.run()
  flow = keep.render()
  assert.equal(flow.band.title, labels.LABELS.budget.keepTitle, '실패한 계산 뒤에도 단추가 움직인다')
})

// ── 첫 순서·마무리·복구 ─────────────────────────────────────────

/** 할 일 둘(10:00·11:00, 각 30분)을 다 답한 기록. 이어 하면 첫 순서 단계다. */
const twoTimed = (extra = {}) => ({
  ...opening,
  firstTaskId: 1,
  items: [record(10, 1), record(11, 2, { position: 1, taskTitle: '디자인 시안 정리', plannedStart: '2026-11-28T02:00:00Z' })],
  ...extra,
})
const twoItems = () => [itemView('t:1', { itemId: 10 }), itemView('t:2', { itemId: 11, plannedStart: '2026-11-28T11:00:00' })]
const twoPlan = (extra = {}) => planOf(twoItems(), { first: refView('t:1'), resume: { key: null, step: 'FIRST' }, ...extra })
const twoToday = (extra = {}) => ({ ...today, opening: twoTimed(extra.opening ?? {}), plan: twoPlan(extra.plan ?? {}) })
const finishes = (requests) => requests.filter((r) => r.url.endsWith('/today/finish'))

/** 첫 순서를 확인하고 R2·R4를 보낸 뒤 R4에 `reply`로 답한다. */
const finishWith = async (hook, reply, savedPlan = twoPlan(), reread = null) => {
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'first')
  if (reread) hook.serve(reread)
  flow = await chooseFirst(hook, 't:1')
  flow = await hook.saved(savedPlan)
  assert.equal(flow.step.kind, 'finish')
  await hook.answer('POST', '/today/finish', reply)
  await settle()
  return hook.render()
}

test('첫_순서를_누르면_판이_응답으로_바뀌고_확인에서_저장한다', async () => {
  const items = [itemView('t:1', { itemId: 10 }), itemView('s:2', { itemId: 11 })]
  const hook = setup({ plan: planOf(items, { resume: { key: null, step: 'FIRST' } }) })
  let flow = await hook.start()
  assert.equal(flow.selection.first, null)
  flow.choose.first('s:2')
  flow = hook.render()
  assert.equal(flow.selection.first, 's:2')
  await settle()
  assert.equal(hook.evaluates.at(-1).body.firstScheduleId, 2)
  assert.equal(hook.evaluates.at(-1).body.firstTaskId, null)
  flow = await hook.evaluated(planOf([items[1], items[0]], { first: refView('s:2') }))
  assert.deepEqual(flow.panel.rows.map((row) => row.key), ['s:2', 't:1'])
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts[0].body.firstScheduleId, 2)
  assert.equal(flow.step.kind, 'first', '응답 전에는 그대로')
  flow = await hook.saved(planOf(items, { first: refView('s:2') }))
  assert.equal(flow.step.kind, 'finish')
})

test('마무리에_들어설_때_서버가_준비되지_않았다고_하면_이어_할_단계로_간다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  const notReady = twoPlan({ finish: { ready: false, blocking: [{ itemId: 10, key: 't:1', steps: ['DONE'] }] }, resume: { key: 't:1', step: 'DONE' } })
  let flow = await hook.start()
  flow = await chooseFirst(hook, 't:1')
  flow = await hook.saved(notReady)
  await settle()
  flow = hook.render()
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:1' })
  assert.equal(finishes(hook.requests).length, 0, '마무리를 보내지 않는다')
  assert.equal(flow.finish.status, 'idle')
})

test('마무리_409_ANSWER_MISSING은_다시_읽어_이어_할_단계로_가고_서버_문구를_보인다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  const reread = twoPlan({ finish: { ready: false, blocking: [{ itemId: 11, key: 't:2', steps: ['WHEN'] }] }, resume: { key: 't:2', step: 'WHEN' } })
  const message = '아직 답하지 않은 단계가 있어요.'
  const flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'ANSWER_MISSING', message, latestVersion: 2, items: [{ itemId: 11, key: 't:2', steps: ['WHEN'] }] }),
    twoPlan(),
    { ...today, opening: twoTimed({ version: 2 }), plan: reread },
  )
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:2' }, '다시 읽은 계획의 이어 할 단계')
  assert.equal(flow.rejection, message)
  assert.equal(flow.finish.status, 'idle')
  assert.equal(hook.toasts.length, 0)
})

test('연속_오름은_streakBumped를_따른다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  const flow = await finishWith(hook, { version: 3, streak: { current: 4, todayDone: true }, streakBumped: false })
  assert.equal(flow.finish.status, 'done')
  assert.equal(flow.finish.celebrate, true)
  assert.equal(flow.finish.from, 3)
  assert.equal(flow.finish.to, 4)
  assert.equal(flow.finish.bumped, false)
  const bumped = setup({ opening: twoTimed(), plan: twoPlan() })
  assert.equal((await finishWith(bumped, { version: 3, streak: { current: 4, todayDone: true }, streakBumped: true })).finish.bumped, true)
})

test('칸이_찼다는_409_뒤_그_항목의_언제로_가서_보기를_계산한다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  const items = [itemView('t:1', { itemId: 9001 }), itemView('t:2', { itemId: 9002, plannedStart: '2026-11-28T11:00:00' })]
  const reread = { ...today, opening: twoTimed({ version: 2 }), plan: planOf(items, { first: refView('t:1'), resume: { key: null, step: 'FIRST' } }) }
  const message = '정한 시간에 다른 일정이 생겼어요. 시간을 다시 골라 주세요.'
  let flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'SLOT_TAKEN', message, latestVersion: 2, items: [{ itemId: 9002, reason: 'NO_FREE_SLOT', message: '그 시간은 비어 있지 않아요.' }] }),
    twoPlan(),
    reread,
  )
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:2' }, '다시 읽은 plan.items의 itemId로 찾은 항목의 언제로')
  assert.equal(flow.rejection, message, '서버 문구를 띠로 보인다')
  assert.equal(flow.session.saved.items[1].plannedStart, '2026-11-28T11:00:00', 'FE가 시작을 비우지 않는다')
  assert.equal(flow.finish.status, 'idle')
  assert.equal(hook.toasts.length, 0)
  assert.equal(finishes(hook.requests).length, 1, '저절로 다시 보내지 않는다')
  assert.equal(flow.entryState, 'loading')
  await settle()
  assert.deepEqual(plain(hook.evaluates.at(-1).body.focus), { taskId: 2, scheduleId: null, step: 'WHEN' })
  flow = await hook.evaluated(planOf(items, { focus: whenFocus('t:2') }))
  assert.equal(flow.selection.when, null, '서버가 selected를 내지 않으면 고르지 않은 채')
})

test('마무리에_미루지_않은_NEW와_MOVE의_taskVersions만_싣는다', async () => {
  const items = [
    itemView('t:1', { itemId: 10, taskVersion: 5 }),
    itemView('t:2', { itemId: 11, kind: 'MOVE', taskVersion: 6, deferred: true }),
    itemView('s:3', { itemId: 12, taskId: 7, taskVersion: 9 }),
    itemView('t:4', { itemId: 13, taskVersion: null }),
  ]
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  await finishWith(hook, { version: 3, streak: { current: 4, todayDone: true }, streakBumped: true }, planOf(items, { first: refView('t:1') }))
  const body = finishes(hook.requests)[0].body
  assert.deepEqual(plain(body.taskVersions), [{ taskId: 1, expectedVersion: 5 }])
  assert.equal(body.expectedVersion, 2)
})

test('마지막 저장이 거절돼 돌아가면 마무리를 처음부터 다시 한다', async () => {
  const hook = setup()
  let flow = await hook.start()
  assert.equal(flow.step.kind, 'budget')
  flow = await hook.entered()
  flow.cta.run()
  flow = await chooseFirst(hook, 't:1')
  assert.equal(flow.step.kind, 'first', '저장 응답을 기다린다')
  const reason = '가장 먼저 할 일은 오늘 하기로 고른 할 일이어야 해요. 다시 골라 주세요.'
  flow = await hook.answer('PUT', '/today', apiError(reason, 400, { errors: [{ field: 'firstTaskId', rejectedValue: 'FIRST_TASK_NOT_PICKED', reason }] }))
  assert.equal(flow.step.kind, 'first', '거절한 저장의 단계에 남는다')
  assert.equal(flow.rejection, reason)
  assert.equal(flow.finish.status, 'idle', '옛 마무리 실패를 들고 있지 않는다')
  assert.equal(flow.saving, false)
  assert.equal(finishes(hook.requests).length, 0)

  flow = await chooseFirst(hook, 't:1')
  flow = await hook.saved(planOf([itemView('t:1', { itemId: 10 })], { first: refView('t:1') }))
  assert.equal(flow.step.kind, 'finish')
  flow = await hook.answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true }, streakBumped: true })
  assert.equal(flow.finish.status, 'done')
  assert.notEqual(flow.cta.label, labels.LABELS.common.retry)
  assert.equal(finishes(hook.requests)[0].body.expectedVersion, 2)
})

test('마무리를 기다리는 중 다른 화면이 마치면 서버 문구를 한 번 알리고 마친 화면으로', async () => {
  const hook = setup()
  let flow = await hook.start()
  flow = await hook.entered()
  flow.cta.run()
  flow = await chooseFirst(hook, 't:1')
  const message = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
  hook.serve({ ...today, opening: { ...opening, finishedAt: '2026-11-28T00:20:00Z', version: 2 } })
  flow = await hook.answer('PUT', '/today', apiError(message, 409, { code: 'DAY_FINISHED', message, latestVersion: 2 }))
  await settle()
  flow = hook.render()
  assert.deepEqual(hook.toasts, [[message, 'info']])
  assert.equal(flow.session.finished, true)
  assert.equal(flow.finish.status, 'done')
  assert.equal(flow.saveFailed, false, '다시 시도를 내밀지 않는다')
  assert.equal(flow.saving, false)
  assert.equal(hook.puts.length, 1, '같은 저장을 다시 보내지 않는다')
  assert.equal(finishes(hook.requests).length, 0)
})

test('마무리를 보내는 중과 마무리에서는 돌아갈 수 없다', async () => {
  const hook = setup()
  let flow = await hook.start()
  flow = await hook.entered()
  flow.cta.run()
  flow = await chooseFirst(hook, 't:1')
  await hook.saved(planOf([itemView('t:1', { itemId: 10 })], { first: refView('t:1') }))
  flow = hook.render()
  assert.equal(flow.step.kind, 'finish')
  assert.equal(flow.finish.status, 'finishing')
  assert.equal(flow.canGoBack, false)
  flow = await hook.answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true }, streakBumped: true })
  assert.equal(flow.finish.status, 'done')
  assert.equal(flow.canGoBack, false)
})

/** 마친 날을 열어 다시 정하기(R4b)까지 한 흐름. 이 뒤의 저장 실패도 처음 연 흐름과 같이 알려야 한다. */
const reopened = async () => {
  const finished = { ...opening, finishedAt: '2026-11-28T00:20:00Z', firstTaskId: 1, version: 2 }
  const hook = setup({ opening: finished, plan: planOf([itemView('t:1', { itemId: 10 })], { first: refView('t:1') }) })
  let flow = await hook.start()
  assert.equal(flow.finish.status, 'done')
  assert.equal(flow.finish.celebrate, false)
  // 다시 정하기 뒤에는 서버가 달력에 맞춘 기록을 다시 읽는다. 그 뒤의 다시 읽기는 처음 기록(마친 날)으로 돌아간다.
  hook.serve({ ...today, opening: { ...finished, finishedAt: null, version: 3 }, plan: planOf([itemView('t:1', { itemId: 10 })], { first: refView('t:1') }) })
  const reopening = flow.reopen()
  await hook.answer('POST', '/today/reopen', { version: 3 })
  await reopening
  hook.serve(null)
  flow = hook.render()
  assert.equal(flow.session.finished, false)
  assert.equal(flow.step.kind, 'pick')
  assert.deepEqual(plain(flow.selection.pick), ['t:1'], '저장된 계획의 미루지 않은 항목을 고른 채')
  flow.cta.run()
  return { ...hook, flow: hook.render() }
}

test('다시 정하기 뒤의 저장이 마친 날로 거절되면 서버 문구를 한 번 알리고 마친 화면으로 간다', async () => {
  const { answer, render, toasts, puts } = await reopened()
  const message = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
  assert.equal(puts[0].body.expectedVersion, 3, '다시 정하기 응답의 version')
  await answer('PUT', '/today', apiError(message, 409, { code: 'DAY_FINISHED', message, latestVersion: 4 }))
  await settle()
  const flow = render()
  assert.deepEqual(toasts, [[message, 'info']])
  assert.equal(flow.session.finished, true)
  assert.equal(puts.length, 1)
})

test('다시 정하기 뒤의 저장이 규칙에 어긋나면 그 단계로 돌아가 서버 문구를 보인다', async () => {
  const { answer, render } = await reopened()
  const reason = '글은 200자까지 적을 수 있어요. 글을 줄여 주세요.'
  await answer('PUT', '/today', apiError(reason, 400, { errors: [{ field: 'items[0].impact', rejectedValue: 'TEXT_TOO_LONG', reason }] }))
  const flow = render()
  assert.equal(flow.rejection, reason)
  assert.equal(flow.step.kind, 'pick')
})

test('다시 정하기 뒤에 응답을 잃은 저장은 다시 시도를 내민다', async () => {
  const { answer, render, puts, saved } = await reopened()
  await answer('PUT', '/today', apiError('Local QA fixture transport failed.', 503, {}))
  let flow = render()
  assert.equal(flow.saveFailed, true)
  assert.equal(flow.step.kind, 'pick')
  flow.retrySave()
  flow = render()
  assert.equal(puts.length, 2, '같은 것을 다시 보낸다')
  assert.equal(flow.saving, true)
  flow = await saved(planOf([itemView('t:1', { itemId: 10 })]), 4)
  assert.equal(flow.saveFailed, false)
  assert.notEqual(flow.step.kind, 'pick', '다시 보낸 저장이 되면 다음 단계로 간다')
})

/** 마친 기록: 마무리가 두 할 일에 일정 501·502를 만들었다. */
const finishedTwo = () => {
  const finished = twoTimed({ firstTaskId: 2, finishedAt: '2026-11-28T00:05:00Z', version: 3 })
  const made = (item, scheduleId) => ({ ...item, scheduleId, scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED' })
  finished.items = [made(finished.items[0], 501), made(finished.items[1], 502)]
  return finished
}

test('첫_일_시작하기는_첫_항목의_일정을_시작한다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  let flow = await hook.start()
  hook.serve({ ...today, opening: finishedTwo() })
  flow = await chooseFirst(hook, 't:2')
  await hook.saved(twoPlan({ first: refView('t:2') }))
  flow = await hook.answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true }, streakBumped: true })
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

test('첫_일_시작하기를_두_번_눌러도_한_번만_시작한다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  let flow = await hook.start()
  hook.serve({ ...today, opening: finishedTwo() })
  flow = await chooseFirst(hook, 't:2')
  await hook.saved(twoPlan({ first: refView('t:2') }))
  flow = await hook.answer('POST', '/today/finish', { version: 3, streak: { current: 4, todayDone: true }, streakBumped: true })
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

test('일정을_만들_수_없다는_409는_확인_단계의_그_줄에_보인다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  const message = '일정을 만들 수 없는 할 일이 있어요.'
  const reason = '이미 다른 날에 일정이 있는 할 일이에요.'
  const flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'NOT_SCHEDULABLE', message, latestVersion: 2, items: [{ itemId: 11, reason: 'TASK_ALREADY_SCHEDULED', message: reason }] }),
    twoPlan(),
    twoToday({ opening: { version: 2 } }),
  )
  assert.equal(flow.step.kind, 'budget', '확인 단계로')
  assert.equal(flow.budgetView.list, true, '줄을 보인다')
  assert.deepEqual(plain(flow.budgetView.notes), { 't:2': reason }, '그 줄 아래에 서버 문구 그대로')
  assert.equal(flow.rejection, message)
  assert.equal(finishes(hook.requests).length, 1)

  const changed = setup({ opening: twoTimed(), plan: twoPlan() })
  const latest = twoItems()
  latest[1] = { ...latest[1], taskVersion: 8 }
  const conflict = '다른 사람이 할 일을 바꿨어요. 최신 내용을 확인해 주세요.'
  const after = await finishWith(
    changed,
    apiError(conflict, 409, { code: 'TASK_CHANGED', message: conflict, latestVersion: 2, items: [{ itemId: 11, reason: 'VERSION_CONFLICT', message: '바뀐 할 일' }] }),
    twoPlan(),
    { ...today, opening: twoTimed({ version: 2 }), plan: planOf(latest, { first: refView('t:1'), resume: { key: null, step: 'FIRST' } }) },
  )
  assert.deepEqual(changed.toasts, [[conflict, 'info']], '토스트 한 번')
  assert.equal(after.step.kind, 'budget', '최신 계획으로 다시 세워 확인 단계로')
  assert.equal(after.session.saved.items[1].taskVersion, 8, '최신 계획의 version')
  assert.equal(after.rejection, null, '띠는 겹쳐 보이지 않는다')
  assert.equal(finishes(changed.requests).length, 1)
})

test('확인_단계를_떠나면_마무리_거절_문구를_지운다', async () => {
  const hook = setup({ opening: twoTimed(), plan: twoPlan() })
  const message = '일정을 만들 수 없는 할 일이 있어요.'
  let flow = await finishWith(
    hook,
    apiError(message, 409, { code: 'NOT_SCHEDULABLE', message, latestVersion: 2, items: [{ itemId: 11, reason: 'TASK_ALREADY_SCHEDULED', message: '이미 일정이 있어요.' }] }),
    twoPlan(),
    twoToday({ opening: { version: 2 } }),
  )
  assert.equal(flow.step.kind, 'budget')
  assert.equal(flow.rejection, message)
  flow = await hook.entered()
  flow.cta.run()
  flow = hook.render()
  assert.equal(flow.step.kind, 'first')
  assert.equal(flow.rejection, null, '다음 단계로 문구를 가져가지 않는다')
})

/** 마친 날: t:1이 11:00부터 60분. */
const finishedDay = () => ({
  opening: { ...opening, finishedAt: '2026-11-28T00:20:00Z', firstTaskId: 1, version: 2 },
  plan: planOf([itemView('t:1', { itemId: 10, plannedStart: '2026-11-28T11:00:00', plannedMinutes: 60, minutes: 60 })], { first: refView('t:1') }),
})

test('다시_정하기는_오늘을_다시_읽어_달력에_맞춘_계획으로_잇는다', async () => {
  const hook = setup(finishedDay())
  let flow = await hook.start()
  assert.equal(flow.finish.status, 'done')
  const aligned = planOf([itemView('t:1', { itemId: 10, plannedStart: '2026-11-28T14:00:00', plannedMinutes: 90, minutes: 90 })], { first: refView('t:1') })
  const reread = { ...today, opening: { ...opening, firstTaskId: 1, version: 7 }, plan: aligned }
  hook.serve(reread)
  const before = hook.reads.length
  const reopening = flow.reopen()
  assert.equal(hook.render().busy, true)
  await hook.answer('POST', '/today/reopen', { version: 3 })
  await reopening
  flow = hook.render()
  assert.equal(hook.reads.length, before + 1, '다시 정하기 뒤 R1을 한 번 다시 읽는다')
  assert.equal(flow.busy, false)
  assert.equal(flow.session.finished, false)
  assert.equal(flow.session.saved, aligned, '다시 읽은 계획')
  assert.equal(flow.session.view, aligned)
  assert.equal(flow.session.ctx.askConsent, false)
  assert.equal(flow.step.kind, 'pick')
  flow.cta.run()
  const body = hook.puts[0].body
  assert.equal(body.expectedVersion, 7, '다시 읽은 기록의 version')
  assert.equal(body.items[0].plannedStart, '2026-11-28T14:00:00', '달력에 맞춘 시작을 에코한다')
  assert.equal(body.items[0].plannedMinutes, 90)
})

test('다시_정하기_뒤_다시_읽기가_실패하면_옛_계획으로_잇지_않는다', async () => {
  const hook = setup(finishedDay())
  let flow = await hook.start()
  const stale = flow.session.saved
  hook.serve(apiError('Local QA fixture transport failed.', 503, {}))
  const reopening = flow.reopen()
  await hook.answer('POST', '/today/reopen', { version: 3 })
  await reopening
  await settle()
  flow = hook.render()
  assert.equal(flow.load.status, 'error', '불러오기 실패 화면으로(다시 시도는 R1을 새로 읽어 이어 하기로 세운다)')
  assert.equal(flow.busy, false)
  assert.notEqual(flow.step.kind, 'pick', '옛 계획으로 흐름을 세우지 않는다')
  assert.equal(flow.session.saved, stale)
  assert.equal(hook.puts.length, 0)
  hook.serve({ ...today, opening: { ...opening, firstTaskId: 1, version: 3 }, plan: planOf([itemView('t:1', { itemId: 10 })], { first: refView('t:1'), resume: { key: null, step: 'FIRST' } }) })
  await flow.reload()
  flow = hook.render()
  assert.equal(flow.load.status, 'ready')
  assert.equal(flow.session.finished, false, '다시 시도하면 다시 연 기록으로 이어 한다')
  assert.equal(flow.step.kind, 'first')
})

test('충돌_뒤_다시_읽기가_실패하면_불러오기_실패_화면으로_가고_다시_시도는_흐름으로_잇는다', async () => {
  const message = '다른 화면에서 하루 열기를 바꿨어요. 최신 내용으로 다시 불러올게요.'
  const conflict = () => apiError(message, 409, { code: 'VERSION_CONFLICT', message, latestVersion: 5 })
  const down = apiError('Local QA fixture transport failed.', 503, {})
  const latest = { ...today, ...blankTwo(), opening: { ...opening, version: 5 } }

  // 저장 충돌 → 저장 줄의 다시 읽기.
  const hook = setup(blankTwo())
  let flow = await hook.start()
  flow.choose.choice({ text: '왜', source: 'TYPED' })
  hook.render().cta.run()
  await hook.evaluated(planOf(blankTwo().plan.items))
  hook.render().cta.run()
  hook.serve(down)
  await hook.answer('PUT', '/today', conflict())
  await settle()
  flow = hook.render()
  assert.equal(flow.load.status, 'error', '죽은 계속 대신 불러오기 실패 화면')
  assert.deepEqual(hook.toasts, [[message, 'info']])
  hook.serve(latest)
  await flow.reload()
  flow = hook.render()
  assert.equal(flow.load.status, 'ready')
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:1' }, '다시 읽은 R1로 흐름을 세운다')
  assert.equal(flow.session.saved, flow.session.view)
  flow.choose.choice({ text: '왜', source: 'TYPED' })
  hook.render().cta.run()
  await hook.evaluated(planOf(latest.plan.items))
  const puts = hook.puts.length
  hook.render().cta.run()
  await settle()
  assert.equal(hook.puts.length, puts + 1, '계속이 다시 저장한다')
  assert.equal(hook.puts.at(-1).body.expectedVersion, 5)

  // 계산 충돌 → 다시 읽기(restartFrom).
  const evaluating = setup(newDay())
  await toPick(evaluating)
  evaluating.serve(down)
  await evaluating.evaluated(conflict())
  await settle()
  flow = evaluating.render()
  assert.equal(flow.load.status, 'error')
  assert.deepEqual(evaluating.toasts, [[message, 'info']])
  evaluating.serve(latest)
  await flow.reload()
  flow = evaluating.render()
  assert.equal(flow.load.status, 'ready')
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:1' })
})

test('계산이_거절된_뒤의_계속도_켠_줄을_그대로_보내고_서버_거절을_보인다', async () => {
  const items = [itemView('t:1', { itemId: 11 }), itemView('t:2', { itemId: 12 })]
  const hook = setup({ plan: planOf(items, { resume: { key: null, step: 'BUDGET' }, budget: budgetOf(over) }) })
  let flow = await hook.start()
  flow.choose.defer('t:1')
  await settle()
  flow.choose.defer('t:2')
  const reason = '모두 미룰 수는 없어요. 오늘 할 일을 하나 이상 남겨 주세요.'
  const allDeferred = () => apiError(reason, 400, { errors: [{ field: 'items', rejectedValue: 'ALL_DEFERRED', reason }] })
  flow = await hook.evaluated(allDeferred())
  assert.equal(flow.rejection, reason)
  // 단추 모양은 서버 막대(바뀌지 않음·넘침 → 그대로 해 보기 띠)이고, 띠의 계속이 켠 줄을 그대로 저장한다.
  flow.cta.run()
  flow = hook.render()
  assert.ok(flow.band)
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts.length, 1)
  assert.deepEqual(plain(hook.puts[0].body.items.map((entry) => entry.deferred)), [true, true], '켠 줄을 그대로 보낸다')
  flow = await hook.answer('PUT', '/today', allDeferred())
  assert.equal(flow.step.kind, 'budget', '단계는 그대로')
  assert.equal(flow.rejection, reason, '서버 문구')
  assert.equal(flow.saving, false)
  assert.deepEqual(plain(flow.selection.defer), ['t:1', 't:2'], '켠 줄을 두어 다시 끌 수 있다')
  flow.choose.defer('t:2')
  assert.deepEqual(plain(hook.render().selection.defer), ['t:1'])
})

test('계산_응답을_잃어도_계속은_켠_줄을_보낸다', async () => {
  const hook = setup(atBudget())
  let flow = await hook.start()
  flow.choose.defer('t:1')
  flow = await hook.evaluated(apiError('Local QA fixture transport failed.', 503, {}))
  assert.equal(flow.cta.label, labels.LABELS.common.next, '단추 모양은 앞 서버 막대')
  flow.cta.run()
  flow = hook.render()
  assert.equal(hook.puts.length, 1)
  assert.deepEqual(plain(hook.puts[0].body.items.map((entry) => entry.deferred)), [true, false, false])
  const items = atBudget().plan.items
  flow = await hook.saved(planOf([{ ...items[0], deferred: true }, items[1], items[2]], { reask: [{ key: 't:2', step: 'WHEN' }] }))
  assert.deepEqual(plain(flow.step), { kind: 'when', key: 't:2' }, '응답대로 간다')
})

// ── 저장과 계산이 겹칠 때, 다시 읽기의 실패, 돌아간 뒤의 다시 시도 ─────────────

test('보내는_중인_계산은_계속의_저장이_버려_자기_저장의_충돌로_다시_읽지_않는다', async () => {
  const conflict = '다른 화면에서 하루 열기를 바꿨어요. 최신 내용으로 다시 불러올게요.'
  const answered = blankView('t:1', { itemId: 10, impact: '왜', impactSource: 'TYPED', missing: ['DONE', 'TIME', 'WHEN'] })
  // 왜의 확인이 보낸 계산이 남은 채 띠의 계속을 누른다.
  const hook = setup(blankTwo())
  let flow = await hook.start()
  flow.choose.choice({ text: '왜', source: 'TYPED' })
  hook.render().cta.run()
  await settle()
  const inFlight = hook.evaluates.at(-1)
  assert.ok(inFlight && !inFlight.done)
  hook.render().cta.run()
  assert.equal(hook.puts.length, 1)
  const reads = hook.reads.length
  await hook.reply(inFlight, apiError(conflict, 409, { code: 'VERSION_CONFLICT', message: conflict, latestVersion: 2 }))
  await settle()
  assert.deepEqual(hook.toasts, [], '자기 저장 때문에 난 충돌은 알리지 않는다')
  assert.equal(hook.reads.length, reads, '다시 읽지 않는다')
  flow = await hook.saved(planOf([answered, blankView('t:2', { itemId: 11 })]))
  assert.deepEqual(plain(flow.step), { kind: 'done', key: 't:1' }, '저장 응답으로 다음 단계로 간다')

  // 고르기 카드를 누르고 바로 계속.
  const picking = setup(newDay())
  flow = await toPick(picking)
  flow.choose.pick('t:2')
  await settle()
  const card = picking.evaluates.at(-1)
  picking.render().cta.run()
  await picking.reply(card, apiError(conflict, 409, { code: 'VERSION_CONFLICT', message: conflict, latestVersion: 1 }))
  await settle()
  assert.deepEqual(picking.toasts, [])
  flow = await picking.saved(planOf([blankView('t:1', { itemId: 10 }), blankView('t:2', { itemId: 11 })]))
  assert.deepEqual(plain(flow.step), { kind: 'why', key: 't:1' })
})

/** 이 시험 동안 난 처리되지 않은 거절을 모은다. */
const watchUnhandled = () => {
  const seen = []
  const listener = (reason) => seen.push(reason)
  process.on('unhandledRejection', listener)
  return { seen, stop: () => process.off('unhandledRejection', listener) }
}
const unsound = () => ({ ...today, opening: { ...opening, version: 5 }, plan: planOf([itemView('x:1')], { resume: { key: null, step: 'BUDGET' } }) })

test('다시_읽은_계획을_그릴_수_없으면_알리고_처리되지_않은_거절을_남기지_않는다', async () => {
  const watch = watchUnhandled()
  try {
    // 계산 충돌 → 다시 읽기(restartFrom).
    const hook = setup(newDay())
    await toPick(hook)
    const message = '다른 화면에서 하루 열기를 바꿨어요. 최신 내용으로 다시 불러올게요.'
    hook.serve(unsound())
    await hook.evaluated(apiError(message, 409, { code: 'VERSION_CONFLICT', message, latestVersion: 5 }))
    await settle()
    assert.deepEqual(hook.toasts, [[message, 'info']])
    assert.deepEqual(plain(hook.render().load), { status: 'error', message: labels.LABELS.todayCard.failed }, '불러오기 실패 화면으로 알린다')

    // 저장 충돌 → 저장 줄의 다시 읽기.
    const saving = setup()
    let flow = await saving.start()
    flow = await saving.entered()
    flow.cta.run()
    await chooseFirst(saving, 't:1')
    saving.serve(unsound())
    await saving.answer('PUT', '/today', apiError(message, 409, { code: 'VERSION_CONFLICT', message, latestVersion: 5 }))
    await settle()
    assert.deepEqual(saving.toasts, [[message, 'info']])
    assert.deepEqual(plain(saving.render().load), { status: 'error', message: labels.LABELS.todayCard.failed })

    // 마무리 ANSWER_MISSING → 다시 읽기(recoverAnswer).
    const missing = setup({ opening: twoTimed(), plan: twoPlan() })
    const reason = '아직 답하지 않은 단계가 있어요.'
    flow = await finishWith(
      missing,
      apiError(reason, 409, { code: 'ANSWER_MISSING', message: reason, latestVersion: 2, items: [] }),
      twoPlan(),
      unsound(),
    )
    assert.equal(flow.finish.status, 'failed')
    assert.equal(flow.finish.message, labels.LABELS.todayCard.failed)

    // 마무리 SLOT_TAKEN → 다시 읽기(recoverFinish).
    const slot = setup({ opening: twoTimed(), plan: twoPlan() })
    flow = await finishWith(
      slot,
      apiError(reason, 409, { code: 'SLOT_TAKEN', message: reason, latestVersion: 2, items: [{ itemId: 11, reason: 'NO_FREE_SLOT', message: '' }] }),
      twoPlan(),
      unsound(),
    )
    assert.equal(flow.finish.status, 'failed')
    assert.equal(flow.finish.message, labels.LABELS.todayCard.failed)
    await settle()
    assert.deepEqual(watch.seen, [], '처리되지 않은 거절이 없다')
  } finally {
    watch.stop()
  }
})

test('돌아간_뒤_다시_시도한_저장은_저장된_계획이_되고_그_자리에_머문다', async () => {
  const hook = setup(blankTwo())
  let flow = await hook.start()
  flow.choose.choice({ text: '첫째 왜', source: 'TYPED' })
  hook.render().cta.run()
  await hook.evaluated(planOf(blankTwo().plan.items))
  hook.render().cta.run()
  flow = await hook.answer('PUT', '/today', apiError('Local QA fixture transport failed.', 503, {}))
  assert.equal(flow.saveFailed, true)
  assert.equal(flow.canGoBack, true)
  flow.goBack()
  flow = hook.render()
  assert.equal(flow.step.kind, 'pick')
  assert.equal(flow.saveFailed, true, '다시 시도 줄은 남는다')
  await settle()
  const picking = hook.evaluates.at(-1)
  assert.ok(picking && !picking.done, '돌아간 고르기의 계산이 보내는 중')
  flow.retrySave()
  assert.equal(hook.puts.length, 2)
  assert.equal(picking.signal.aborted, true, '다시 보내는 저장도 보내는 중인 계산을 버린다')
  const conflict = '다른 화면에서 하루 열기를 바꿨어요. 최신 내용으로 다시 불러올게요.'
  await hook.reply(picking, apiError(conflict, 409, { code: 'VERSION_CONFLICT', message: conflict, latestVersion: 4 }))
  assert.deepEqual(hook.toasts, [], '자기 저장과의 충돌을 알리지 않는다')
  const landed = planOf(
    [blankView('t:1', { itemId: 10, impact: '첫째 왜', impactSource: 'TYPED', missing: ['DONE', 'TIME', 'WHEN'] }), blankView('t:2', { itemId: 11 })],
    { resume: { key: 't:1', step: 'DONE' } },
  )
  flow = await hook.saved(landed, 4)
  assert.equal(flow.session.saved, landed, '다시 시도한 저장의 응답이 저장된 계획이 된다')
  assert.equal(flow.session.view, landed)
  assert.equal(flow.step.kind, 'pick', '돌아간 단계에 머문다')
  assert.equal(flow.saveFailed, false)
  flow.cta.run()
  assert.equal(hook.puts.length, 3)
  assert.equal(hook.puts[2].body.items[0].impact, '첫째 왜', '다음 저장은 새 저장된 계획을 에코한다')
  assert.equal(hook.puts[2].body.expectedVersion, 4)
})
