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
  await api.saveDayOpening({ date: '2026-11-28', expectedVersion: 0, items: [], firstTaskId: null })
  await api.requestSuggestions([1, 4])
  await api.finishDayOpening({ date: '2026-11-28', expectedVersion: 2 })
  await api.reopenDayOpening({ date: '2026-11-28', expectedVersion: 2 })
  await api.saveOutcome(7, { outcome: 'MET', via: 'TODAY_SHARE' })
  await api.fetchDayOpenings('2026-11-01', '2026-11-28')
  await api.saveDayOpeningConsent('1')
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
  assert.equal(JSON.stringify(requests[2].options.json), '{"taskIds":[1,4]}')
  assert.equal(JSON.stringify(requests[3].options.json), '{"date":"2026-11-28","expectedVersion":2}')
  assert.equal(JSON.stringify(requests[4].options.json), '{"date":"2026-11-28","expectedVersion":2}')
  assert.equal(JSON.stringify(requests[5].options.json), '{"outcome":"MET","via":"TODAY_SHARE"}')
  assert.equal(JSON.stringify(requests[7].options.json), '{"disclosureVersion":"1"}')
})

test('초안을 저장 요청으로', () => {
  const { api } = setup()
  const item = (taskId, extra = {}) => ({
    taskId,
    title: 't' + taskId,
    importance: 5,
    deadlineDate: null,
    defaultMinutes: 60,
    calibrationFactor: 1.2,
    impact: '왜',
    impactSource: 'AI',
    doneCondition: '끝',
    doneConditionSource: 'TYPED',
    plannedMinutes: 45,
    deferred: false,
    ...extra,
  })
  const request = api.toSaveRequest({ items: [item(4), item(1, { deferred: true, impact: null, impactSource: null })], firstTaskId: 4 }, '2026-11-28', 3)
  assert.equal(
    JSON.stringify(request),
    '{"date":"2026-11-28","expectedVersion":3,"items":[' +
      '{"taskId":4,"impact":"왜","impactSource":"AI","doneCondition":"끝","doneConditionSource":"TYPED","plannedMinutes":45,"deferred":false},' +
      '{"taskId":1,"impact":null,"impactSource":null,"doneCondition":"끝","doneConditionSource":"TYPED","plannedMinutes":45,"deferred":true}' +
      '],"firstTaskId":4}',
  )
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
