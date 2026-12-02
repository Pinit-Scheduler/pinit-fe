import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { apiError, requireFrom } from './support/errors.mjs'
import { loadModules } from './support/mocks.mjs'

const labels = loadModules()('src/features/day-opening/model/labels.ts')

const load = (relativePath, dependencies = {}) => {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom(dependencies), URLSearchParams })
  return module.exports
}

const plain = (value) => JSON.parse(JSON.stringify(value))

const setup = () => {
  const requests = []
  const api = load('../src/features/day-opening/api/dayOpeningApi.ts', {
    '@shared/api/config': { buildApiUrl: (path, version) => `https://api.test/${version}${path}` },
    '../model/labels': labels,
    '@shared/api/httpClient': {
      httpClient: async (url, options = {}) => {
        requests.push({ url, options })
        return {}
      },
    },
  })
  return { api, requests }
}

test('경로, 메서드, 본문', async () => {
  const { api, requests } = setup()
  await api.fetchDayOpeningToday()
  await api.saveDayOpening({ date: '2026-11-28', expectedVersion: 0, items: [], firstTaskId: null, firstScheduleId: null })
  await api.requestSuggestions([1, 4], [9])
  await api.finishDayOpening({ date: '2026-11-28', expectedVersion: 2, taskVersions: [{ taskId: 1, expectedVersion: 3 }] })
  await api.reopenDayOpening({ date: '2026-11-28', expectedVersion: 2 })
  await api.saveOutcome(7, { outcome: 'MET', via: 'TODAY_SHARE' })
  await api.fetchDayOpenings('2026-11-01', '2026-11-28')
  await api.saveDayOpeningConsent('2')
  assert.deepEqual(
    requests.map((r) => [r.url, r.options.method ?? 'GET']),
    [
      ['https://api.test/v2/day-openings/today', 'GET'],
      ['https://api.test/v2/day-openings/today', 'PUT'],
      ['https://api.test/v2/day-openings/today/suggestions', 'POST'],
      ['https://api.test/v2/day-openings/today/finish', 'POST'],
      ['https://api.test/v2/day-openings/today/reopen', 'POST'],
      ['https://api.test/v2/day-openings/items/7/outcome', 'PUT'],
      ['https://api.test/v2/day-openings?from=2026-11-01&to=2026-11-28', 'GET'],
      ['https://api.test/v2/day-openings/consent', 'PUT'],
    ],
  )
  // 받은 그대로 보낸다: 할 일이 붙은 일정의 할 일은 taskIds에, scheduleIds는 할 일 없는 일정만(나누기는 흐름 훅이 한다).
  assert.equal(JSON.stringify(requests[2].options.json), '{"taskIds":[1,4],"scheduleIds":[9]}')
  assert.equal(
    JSON.stringify(requests[3].options.json),
    '{"date":"2026-11-28","expectedVersion":2,"taskVersions":[{"taskId":1,"expectedVersion":3}]}',
  )
  assert.equal(JSON.stringify(requests[4].options.json), '{"date":"2026-11-28","expectedVersion":2}')
  assert.equal(JSON.stringify(requests[5].options.json), '{"outcome":"MET","via":"TODAY_SHARE"}')
  assert.equal(JSON.stringify(requests[7].options.json), '{"disclosureVersion":"2"}')
})

const draftItem = (extra = {}) => ({
  key: 't:4',
  kind: 'NEW',
  taskId: 4,
  scheduleId: null,
  title: 't4',
  importance: 5,
  deadlineDate: null,
  defaultMinutes: 60,
  calibrationFactor: 1.2,
  impact: '왜',
  impactSource: 'AI',
  doneCondition: '끝',
  doneConditionSource: 'TYPED',
  plannedMinutes: 45,
  plannedStart: '2026-11-28T14:00:00',
  deferred: false,
  ...extra,
})

test('일정_항목은_scheduleId와_글만_싣는다', () => {
  const { api } = setup()
  const request = api.toSaveRequest(
    {
      items: [draftItem({ key: 's:9', kind: 'TODAY_SCHEDULE', taskId: 4, scheduleId: 9 }), draftItem({ key: 's:11', kind: 'SCHEDULE', taskId: null, scheduleId: 11, deferred: true, impact: null, impactSource: null })],
      firstKey: null,
    },
    '2026-11-28',
    3,
  )
  assert.equal(
    JSON.stringify(request.items),
    '[{"scheduleId":9,"impact":"왜","impactSource":"AI","doneCondition":"끝","doneConditionSource":"TYPED","deferred":false},' +
      '{"scheduleId":11,"impact":null,"impactSource":null,"doneCondition":"끝","doneConditionSource":"TYPED","deferred":true}]',
  )
})

test('할_일_항목은_시각과_분을_싣는다', () => {
  const { api } = setup()
  const request = api.toSaveRequest(
    { items: [draftItem(), draftItem({ key: 't:1', kind: 'MOVE', taskId: 1, plannedMinutes: null, plannedStart: null, deferred: true })], firstKey: null },
    '2026-11-28',
    3,
  )
  assert.equal(
    JSON.stringify(request),
    '{"date":"2026-11-28","expectedVersion":3,"items":[' +
      '{"taskId":4,"impact":"왜","impactSource":"AI","doneCondition":"끝","doneConditionSource":"TYPED","plannedMinutes":45,"plannedStart":"2026-11-28T14:00:00","deferred":false},' +
      '{"taskId":1,"impact":"왜","impactSource":"AI","doneCondition":"끝","doneConditionSource":"TYPED","plannedMinutes":null,"plannedStart":null,"deferred":true}' +
      '],"firstTaskId":null,"firstScheduleId":null}',
  )
})

test('첫_순서는_키로_firstTaskId나_firstScheduleId가_된다', () => {
  const { api } = setup()
  const items = [draftItem(), draftItem({ key: 's:9', kind: 'TODAY_SCHEDULE', scheduleId: 9 })]
  const byTask = api.toSaveRequest({ items, firstKey: 't:4' }, '2026-11-28', 1)
  assert.equal(byTask.firstTaskId, 4)
  assert.equal(byTask.firstScheduleId, null)
  const bySchedule = api.toSaveRequest({ items, firstKey: 's:9' }, '2026-11-28', 1)
  assert.equal(bySchedule.firstTaskId, null)
  assert.equal(bySchedule.firstScheduleId, 9)
  const none = api.toSaveRequest({ items, firstKey: null }, '2026-11-28', 1)
  assert.equal(none.firstTaskId, null)
  assert.equal(none.firstScheduleId, null)
})

test('마무리_409_세_코드는_schedule_실패로_가른다', () => {
  const { api } = setup()
  const detail = [{ itemId: 3, reason: 'SLOT_TAKEN', message: '그 시각은 찼어요.' }]
  for (const code of ['SLOT_TAKEN', 'TASK_CHANGED', 'NOT_SCHEDULABLE']) {
    assert.deepEqual(
      plain(api.classifyFinishError(apiError('서버 문구', 409, { code, message: '서버 문구', latestVersion: 6, items: detail }))),
      { kind: 'schedule', code, message: '서버 문구', items: detail },
    )
  }
  assert.deepEqual(plain(api.classifyFinishError(apiError('서버 문구', 409, { code: 'SLOT_TAKEN', message: '서버 문구' }))).items, [])
  assert.deepEqual(
    plain(api.classifyFinishError(apiError('먼저 바뀜', 409, { code: 'VERSION_CONFLICT', message: '먼저 바뀜', latestVersion: 4 }))),
    plain(api.classifySaveError(apiError('먼저 바뀜', 409, { code: 'VERSION_CONFLICT', message: '먼저 바뀜', latestVersion: 4 }))),
  )
  assert.equal(api.classifyFinishError(new Error('끊김')).kind, 'lost')
})

test('동의_안내는_2판이다', () => {
  assert.equal(labels.DAY_OPENING_DISCLOSURE_VERSION, '2')
  assert.equal(labels.disclosureFor('1', 'Anthropic'), null)
  const disclosure = labels.disclosureFor('2', 'Anthropic')
  assert.ok(disclosure.sends.includes('할 일과 일정의 제목·설명·시작·길이'))
  assert.ok(disclosure.lead.includes('외부 AI 제공자(Anthropic)'))
})

test('제안_요청은_taskIds와_scheduleIds를_함께_보낸다', async () => {
  const { api, requests } = setup()
  await api.requestSuggestions([], [5, 6])
  await api.requestSuggestions([1], [])
  assert.equal(JSON.stringify(requests[0].options.json), '{"taskIds":[],"scheduleIds":[5,6]}')
  assert.equal(JSON.stringify(requests[1].options.json), '{"taskIds":[1],"scheduleIds":[]}')
})

test('저장 실패를 넷으로 가른다', () => {
  const { api } = setup()
  assert.deepEqual(plain(api.classifySaveError(apiError('먼저 바뀌었어요.', 409, { code: 'VERSION_CONFLICT', message: '먼저 바뀌었어요.', latestVersion: 4 }))), {
    kind: 'conflict',
    latestVersion: 4,
    message: '먼저 바뀌었어요.',
  })
  const finished = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
  assert.deepEqual(
    plain(api.classifySaveError(apiError(finished, 409, { code: 'DAY_FINISHED', message: finished, latestVersion: 5 }))),
    { kind: 'conflict', latestVersion: 5, message: finished },
    '마친 날은 충돌처럼 한 번 알리고 최신 기록으로 간다(다시 시도하지 않는다)',
  )
  assert.deepEqual(plain(api.classifySaveError(apiError('날짜가 바뀜', 409, { code: 'DAY_CHANGED', message: '날짜가 바뀜', latestVersion: null }))), {
    kind: 'day-changed',
    message: '날짜가 바뀜',
  })
  const rejected = api.classifySaveError(
    apiError('5분 단위', 400, { errors: [{ field: 'items[0].plannedMinutes', rejectedValue: 'MINUTES_NOT_STEP', reason: '5분 단위' }] }),
  )
  assert.equal(rejected.kind, 'rejected')
  assert.equal(rejected.message, '5분 단위')
  assert.deepEqual(plain(rejected.violations[0]), { field: 'items[0].plannedMinutes', rule: 'MINUTES_NOT_STEP', reason: '5분 단위' })
  for (const error of [
    apiError('탈퇴', 409, { code: 'MEMBER_WITHDRAWN' }),
    apiError('', 503, null),
    apiError('', 0, null),
    Object.assign(new Error('aborted'), { name: 'AbortError' }),
  ]) {
    assert.equal(api.classifySaveError(error).kind, 'lost')
  }
  assert.equal(api.classifySaveError(apiError('', 503, null)).message, '하루 열기를 저장하지 못했어요. 잠시 후 다시 시도해 주세요.')
})

test('동의 안내가 바뀐 거절을 안다', () => {
  const { api } = setup()
  assert.equal(api.isConsentOutdated(apiError('바뀜', 409, { code: 'CONSENT_OUTDATED', currentVersion: '2' })), true)
  assert.equal(api.isConsentOutdated(apiError('탈퇴', 409, { code: 'MEMBER_WITHDRAWN' })), false)
  assert.equal(api.isConsentOutdated(apiError('', 400, {})), false)
  assert.equal(api.isConsentOutdated(new Error('x')), false)
})

const planView = { items: [], first: null, picked: null }

test('계산은_POST_today_evaluate로_저장과_같은_본문과_signal을_보낸다', async () => {
  const { api, requests } = setup()
  const body = { date: '2026-12-02', expectedVersion: 3, items: [], firstTaskId: null, firstScheduleId: null }
  const controller = new AbortController()
  await api.evaluateDayOpening(body, controller.signal)
  assert.equal(requests[0].url, 'https://api.test/v2/day-openings/today/evaluate')
  assert.equal(requests[0].options.method, 'POST')
  assert.equal(requests[0].options.json, body)
  assert.equal(requests[0].options.signal, controller.signal)
})

test('저장_응답은_version과_plan이다', async () => {
  const requests = []
  const response = { version: 2, plan: planView }
  const api = load('../src/features/day-opening/api/dayOpeningApi.ts', {
    '@shared/api/config': { buildApiUrl: (path, version) => `https://api.test/${version}${path}` },
    '../model/labels': labels,
    '@shared/api/httpClient': {
      httpClient: async (url, options = {}) => {
        requests.push({ url, options })
        return response
      },
    },
  })
  const body = { date: '2026-12-02', expectedVersion: 1, items: [], firstTaskId: null, firstScheduleId: null }
  const saved = await api.saveDayOpening(body)
  assert.equal(requests[0].options.method, 'PUT')
  assert.equal(requests[0].options.json, body)
  assert.deepEqual(plain(saved), { version: 2, plan: planView })
})

test('검색은_query와_size를_싣는다', async () => {
  const { api, requests } = setup()
  const controller = new AbortController()
  await api.searchPickableTasks('보고', 10, controller.signal)
  assert.equal(requests[0].url, 'https://api.test/v2/day-openings/today/pickable-tasks?query=%EB%B3%B4%EA%B3%A0&size=10')
  assert.equal(requests[0].options.method ?? 'GET', 'GET')
  assert.equal(requests[0].options.signal, controller.signal)
})

const planItem = (extra) => ({
  key: 't:201', itemId: null, kind: 'NEW', taskId: 201, scheduleId: null, taskVersion: 1, title: '제목', importance: 5,
  deadlineDate: null, impact: null, impactSource: null, doneCondition: null, doneConditionSource: null,
  plannedMinutes: null, defaultMinutes: 60, minutes: 60, plannedStart: null, scheduleStart: null, deferred: false,
  deferrable: true, asks: ['WHY', 'DONE', 'TIME', 'WHEN'], missing: [], ...extra,
})

test('에코는_일정_항목에_scheduleId만_할_일_항목에_taskId만_싣는다', () => {
  const { api } = setup()
  const items = [
    planItem({ key: 's:101', kind: 'SCHEDULE', taskId: 7, scheduleId: 101, impact: '왜', impactSource: 'TYPED' }),
    planItem({ plannedMinutes: 60, plannedStart: '2026-12-02T11:00:00', deferred: true }),
  ]
  const body = api.toPlanRequest({ items, first: { key: 's:101', taskId: null, scheduleId: 101 } }, '2026-12-02')
  assert.deepEqual(plain(body.items[0]), {
    taskId: null, scheduleId: 101, impact: '왜', impactSource: 'TYPED', doneCondition: null,
    doneConditionSource: null, plannedMinutes: null, plannedStart: null, deferred: false,
  })
  assert.equal(body.items[1].taskId, 201)
  assert.equal(body.items[1].scheduleId, null)
  assert.equal(body.items[1].plannedStart, '2026-12-02T11:00:00')
  assert.equal(body.items[1].deferred, true)
  assert.deepEqual([body.firstTaskId, body.firstScheduleId, 'expectedVersion' in body], [null, 101, false])
  assert.equal('picking' in body || 'focus' in body || 'shrink' in body, false)
})

test('extras는_준_칸만_싣는다', () => {
  const { api } = setup()
  const focus = { taskId: 201, scheduleId: null, step: 'WHEN' }
  const body = api.toPlanRequest({ items: [planItem()], first: null }, '2026-12-02', { focus })
  assert.deepEqual(plain(body.focus), focus)
  assert.equal('picking' in body, false)
  assert.equal('shrink' in body, false)
  assert.deepEqual([body.firstTaskId, body.firstScheduleId], [null, null])
})

test('마무리_409_ANSWER_MISSING은_answer_missing으로_가른다', () => {
  const { api } = setup()
  const message = '아직 답하지 않은 질문이 있어요. 표시된 일의 답을 채운 뒤 다시 마쳐 주세요.'
  const body = {
    code: 'ANSWER_MISSING', message, latestVersion: 3,
    items: [{ itemId: 9001, key: 't:201', steps: ['WHY', 'WHEN'] }, 'x', { key: 't:1', steps: ['WHY'] }],
  }
  assert.deepEqual(plain(api.classifyFinishError(apiError(message, 409, body))), {
    kind: 'answer-missing', message, latestVersion: 3, items: [{ itemId: 9001, key: 't:201', steps: ['WHY', 'WHEN'] }],
  })
  const empty = plain(api.classifyFinishError(apiError(message, 409, { code: 'ANSWER_MISSING', message, items: [] })))
  assert.deepEqual([empty.kind, empty.latestVersion, empty.items], ['answer-missing', null, []])
})
