import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './support/mocks.mjs'

// mock의 작업·일정(db.ts)은 실제 오늘을 기준으로 만들어지므로 지금도 실제 서울 날짜의 09:30으로 둔다.
const SEOUL_TODAY = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
const NOW = Date.parse(`${SEOUL_TODAY}T00:30:00Z`) // 서울 09:30
const CONFLICT = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
const DAY_CHANGED = '날짜가 바뀌었어요. 오늘의 하루 열기를 새로 시작해 주세요.'
const TODAY = '/v2/day-openings/today'

const start = () => {
  const context = setup()
  const dm = context.load('src/mocks/dayOpening.ts')
  dm.mockDayOpeningControls.setNow(NOW)
  dm.mockDayOpeningControls.setSuggestionDelay(0)
  return { ...context, dm, controls: dm.mockDayOpeningControls }
}

const item = (taskId, extra = {}) => ({
  taskId,
  impact: null,
  impactSource: null,
  doneCondition: null,
  doneConditionSource: null,
  plannedMinutes: null,
  deferred: false,
  ...extra,
})

const shiftDate = (date, days) => {
  const [y, m, d] = date.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + days)).toISOString().slice(0, 10)
}

const firstSave = async (api, items = [item(1), item(4)], extra = {}) => {
  const { body } = await api(TODAY)
  const saved = await api(TODAY, 'PUT', { date: body.date, expectedVersion: 0, items, firstTaskId: null, ...extra })
  return { today: body, saved }
}

test('demo의 오늘은 기록 없음, 후보, 연속 12, 어제 빈 결과 하나', async () => {
  const { api } = start()
  const { status, body } = await api(TODAY)
  assert.equal(status, 200)
  assert.equal(body.date, SEOUL_TODAY)
  assert.equal(body.zoneId, 'Asia/Seoul')
  assert.equal(body.opening, null)
  assert.deepEqual(body.streak, { current: 12, todayDone: false })
  assert.equal(body.yesterdayPending.length, 1)
  assert.equal(body.yesterdayPending[0].taskTitle, 'UI 리서치 정리')
  const ids = body.candidates.map((c) => c.taskId)
  assert.equal(ids.includes(3), false)
  assert.ok(body.candidates.length <= 8)
  // 미리 고르기: 오늘 일정이 붙은 할 일은 모두(자리가 남는 만큼), 나머지는 순위대로 셋까지. 일정 후보가 먼저 자리를 채운다.
  const room = 8 - body.scheduleCandidates.length
  const expected = []
  let others = 0
  for (const c of body.candidates) {
    if (expected.filter(Boolean).length >= room) expected.push(false)
    else if (c.kind === 'TODAY_SCHEDULE') expected.push(true)
    else expected.push(others++ < 3)
  }
  assert.deepEqual(body.candidates.map((c) => c.preselected), expected)
  assert.ok(body.scheduleCandidates.every((s) => s.preselected))
  assert.equal(body.suggestions.consent.currentVersion, '2')
  assert.equal(body.suggestions.consent.provider, 'Anthropic')
  assert.equal(body.suggestions.dailyLimit, 10)
  assert.equal(body.candidates.find((c) => c.taskId === 1).defaultMinutes, 60, '같은 할 일의 가장 최근 기록 분')
  assert.equal(body.candidates.find((c) => c.taskId === 5).defaultMinutes, 120, '가장 최근 기록(이틀 전)의 분')
  assert.equal(ids[0], 1, '오늘 가장 먼저 시작하는 내 일정에 연결된 할 일')
  assert.ok(ids.indexOf(2) < ids.indexOf(5), '오늘 일정(14:00)이 있는 할 일이 오늘 마감보다 먼저')
})

test('처음 조회는 행을 만들지 않는다', async () => {
  const { api } = start()
  await api(TODAY)
  assert.equal((await api(TODAY)).body.opening, null)
})

test('처음 저장은 version 1, 다음은 2', async () => {
  const { api } = start()
  const { today, saved } = await firstSave(api, [item(4), item(1)])
  assert.deepEqual([saved.status, saved.body.version], [200, 1])
  assert.deepEqual(saved.body.plan.items.map((i) => i.key), ['t:4', 't:1'], '저장한 초안의 계획을 함께 돌려준다')
  const after = (await api(TODAY)).body.opening
  assert.deepEqual(after.items.map((i) => [i.taskId, i.position]), [[4, 0], [1, 1]])
  assert.equal(after.version, 1)
  assert.equal(after.finishedAt, null)
  const again = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 1, items: [item(4)], firstTaskId: 4 })
  assert.equal(again.body.version, 2)
})

test('어제 날짜의 저장과 마무리는 DAY_CHANGED', async () => {
  const { api, controls } = start()
  const { today } = await firstSave(api)
  const yesterday = shiftDate(today.date, -1)
  for (const [route, method, body] of [
    [TODAY, 'PUT', { date: yesterday, expectedVersion: 1, items: [item(1)], firstTaskId: null }],
    [TODAY + '/finish', 'POST', { date: yesterday, expectedVersion: 1 }],
    [TODAY + '/reopen', 'POST', { date: yesterday, expectedVersion: 1 }],
  ]) {
    const response = await api(route, method, body)
    assert.equal(response.status, 409, route)
    assert.equal(response.body.code, 'DAY_CHANGED')
    assert.equal(response.body.message, DAY_CHANGED)
  }
  controls.setNow(Date.parse(`${SEOUL_TODAY}T15:05:00Z`)) // 다음 날 00:05
  const late = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 1, items: [item(1)], firstTaskId: null })
  assert.equal(late.status, 409)
  assert.equal(late.body.code, 'DAY_CHANGED')
  assert.equal((await api(TODAY)).body.date, shiftDate(SEOUL_TODAY, 1))
})

test('version이 다르면 VERSION_CONFLICT와 지금 version', async () => {
  const { api } = start()
  const { today } = await firstSave(api)
  const response = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 0, items: [item(1)], firstTaskId: null })
  assert.equal(response.status, 409)
  assert.deepEqual(response.body, { code: 'VERSION_CONFLICT', message: CONFLICT, latestVersion: 1 })
})

test('규칙 위반은 항목 위치와 규칙 이름', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const save = (items, firstTaskId = null, expectedVersion = 0) => api(TODAY, 'PUT', { date, expectedVersion, items, firstTaskId })
  const rule = async (items, firstTaskId) => {
    const response = await save(items, firstTaskId)
    assert.equal(response.status, 400)
    assert.equal(response.body.path, 'uri=/v2/day-openings/today')
    assert.equal(response.body.message, response.body.errors[0].reason)
    return response.body.errors.map((e) => [e.field, e.rejectedValue])
  }
  assert.deepEqual(await rule([item(1, { plannedMinutes: 7 })]), [['items[0].plannedMinutes', 'MINUTES_NOT_STEP']])
  assert.deepEqual(await rule([item(1, { plannedMinutes: 4 })]), [['items[0].plannedMinutes', 'MINUTES_OUT_OF_RANGE']])
  assert.deepEqual(await rule([item(1, { impact: '   ', impactSource: 'TYPED' })]), [['items[0].impact', 'TEXT_EMPTY']])
  assert.deepEqual(await rule([item(1, { doneCondition: '가'.repeat(201), doneConditionSource: 'TYPED' })]), [['items[0].doneCondition', 'TEXT_TOO_LONG']])
  assert.equal((await save([item(1, { impact: '😀'.repeat(200), impactSource: 'TYPED' })])).status, 200, '이모지 200개는 200자')
  const { body } = await api(TODAY)
  const v = body.opening.version
  const ruleAt = async (items, firstTaskId) => {
    const response = await save(items, firstTaskId, v)
    assert.equal(response.status, 400)
    return response.body.errors.map((e) => [e.field, e.rejectedValue])
  }
  assert.deepEqual(await ruleAt([item(1, { impactSource: 'AI' })]), [['items[0].impactSource', 'SOURCE_WITHOUT_TEXT']])
  assert.deepEqual(await ruleAt([item(1), item(1)]), [['items[1].taskId', 'DUPLICATE_TASK']])
  assert.deepEqual(await ruleAt([item(3)]), [['items[0].taskId', 'TASK_NOT_PICKABLE']])
  assert.deepEqual(await ruleAt([]), [['items', 'NO_ITEMS']])
  assert.deepEqual(await ruleAt([1, 2, 4, 5, 6, 1, 2, 4, 5].map((id) => item(id))), [['items', 'TOO_MANY_ITEMS']])
  assert.deepEqual(await ruleAt([item(1, { plannedMinutes: 7 }), item(4, { impact: '', impactSource: 'TYPED' })]), [
    ['items[0].plannedMinutes', 'MINUTES_NOT_STEP'],
    ['items[1].impact', 'TEXT_EMPTY'],
  ])
  const texts = (await save([item(1, { plannedMinutes: 7 })], null, v)).body.errors[0].reason
  assert.equal(texts, '예상 시간은 5분 단위로 정해 주세요.')
  const conflictFirst = await save([item(1, { plannedMinutes: 7 })], null, v + 5)
  assert.equal(conflictFirst.status, 409, '충돌이 규칙보다 먼저다')
  const deferredFirst = await save([item(1), item(4, { deferred: true })], 4, v)
  assert.deepEqual([deferredFirst.status, deferredFirst.body.plan.first], [200, null], '미룬 항목을 가리킨 첫 순서는 거절하지 않고 비운다(A1)')
})

test('마치면 연속이 오르고 다시 마쳐도 그대로', async () => {
  const { api, load } = start()
  // 마무리는 답이 모두 있어야 한다(A1 ANSWER_MISSING). 할 일 4는 협업 스페이스라 version을 보낸다.
  const { today } = await firstSave(api, [timed(4, '11:30', 60)])
  const date = today.date
  const finish = await api(TODAY + '/finish', 'POST', finishBody(load, date, 1, [4]))
  assert.deepEqual(finish.body, { version: 2, streak: { current: 13, todayDone: true }, streakBumped: true })
  assert.deepEqual((await api(TODAY + '/finish', 'POST', { date, expectedVersion: 2 })).body, { ...finish.body, streakBumped: false })
  assert.deepEqual((await api(TODAY + '/finish', 'POST', { date, expectedVersion: 1 })).body, finish.body, '응답을 못 받은 마무리의 재시도(직전 version)도 같은 값')
  assert.equal((await api(TODAY + '/finish', 'POST', { date, expectedVersion: 0 })).body.code, 'VERSION_CONFLICT')
  const saveFinished = await api(TODAY, 'PUT', { date, expectedVersion: 2, items: [item(1)], firstTaskId: null })
  assert.equal(saveFinished.status, 409, '마친 날은 저장하지 않는다')
  assert.deepEqual(saveFinished.body, {
    code: 'DAY_FINISHED',
    message: '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.',
    latestVersion: 2,
  })
  const staleFinished = await api(TODAY, 'PUT', { date, expectedVersion: 0, items: [item(1)], firstTaskId: null })
  assert.equal(staleFinished.body.code, 'DAY_FINISHED', '마친 날은 version 대조보다 먼저다')
  const reopen = await api(TODAY + '/reopen', 'POST', { date, expectedVersion: 2 })
  assert.deepEqual(reopen.body, { version: 3 })
  assert.equal((await api(TODAY)).body.opening.finishedAt, null)
  assert.equal((await api(TODAY, 'PUT', { date, expectedVersion: 3, items: [timed(4, '11:30', 60)], firstTaskId: null })).body.version, 4)
  const again = await api(TODAY + '/finish', 'POST', finishBody(load, date, 4, [4]))
  assert.equal(again.body.streak.current, 13)
})

test('결과는 version을 올리지 않는다', async () => {
  const { api } = start()
  await firstSave(api)
  const opening = (await api(TODAY)).body.opening
  const target = opening.items[0]
  const response = await api(`/v2/day-openings/items/${target.id}/outcome`, 'PUT', { outcome: 'PARTLY', via: 'TODAY_SHARE' })
  assert.equal(response.status, 204)
  const after = (await api(TODAY)).body.opening
  assert.equal(after.version, opening.version)
  assert.equal(after.items[0].outcome, 'PARTLY')
  assert.equal(after.items[0].outcomeVia, 'TODAY_SHARE')
  const other = await api(`/v2/day-openings/items/${target.id}/outcome`, 'PUT', { outcome: 'MET', via: 'TODAY_SHARE' }, { as: 2 })
  assert.equal(other.status, 404)
  assert.equal(other.body.message, '찾는 항목이 없어요. 화면을 새로고침한 뒤 다시 시도해 주세요.')
  assert.equal((await api(`/v2/day-openings/items/${target.id}/outcome`, 'PUT', { outcome: 'NONE', via: 'TODAY_SHARE' })).status, 400)
  assert.equal((await api(`/v2/day-openings/items/${target.id}/outcome`, 'PUT', { outcome: 'MET', via: 'NOPE' })).status, 400)
  const yesterday = (await api(TODAY)).body.yesterdayPending[0]
  assert.equal((await api(`/v2/day-openings/items/${yesterday.id}/outcome`, 'PUT', { outcome: 'MET', via: 'NEXT_MORNING' })).status, 204)
  assert.equal((await api(TODAY)).body.yesterdayPending.length, 0)
})

test('제안은 동의가 있어야 AI다', async () => {
  const { api, controls } = start()
  const suggest = (taskIds, as) => api(TODAY + '/suggestions', 'POST', { taskIds }, as ? { as } : undefined)
  const history = (await suggest([1, 2])).body
  assert.equal(history.source, 'HISTORY')
  assert.deepEqual(history.items.map((i) => i.taskId), [1, 2])
  assert.equal(history.items[0].impacts[0], '다음 스프린트 화면을 근거 있게 정한다')
  assert.deepEqual(history.items[1], { taskId: 2, scheduleId: null, impacts: [], doneConditions: [] })
  assert.deepEqual((await suggest([2])).body, { source: 'NONE', items: [{ taskId: 2, scheduleId: null, impacts: [], doneConditions: [] }] })
  assert.deepEqual((await suggest([3, 1, 1])).body.items.map((i) => i.taskId), [1], '완료한 할 일과 겹침은 뺀다')
  assert.deepEqual((await suggest([1], 2)).body, { source: 'NONE', items: [] }, '남의 할 일은 없다')
  const consent = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '2' })
  assert.equal(consent.status, 200)
  assert.equal(consent.body.disclosureVersion, '2')
  const ai = (await suggest([1, 6])).body
  assert.equal(ai.source, 'AI')
  assert.equal(ai.items[0].impacts[0], '다음 스프린트 화면을 근거 있게 정한다')
  for (const entry of ai.items) {
    for (const line of [...entry.impacts, ...entry.doneConditions]) assert.ok([...line].length <= 40, line)
    assert.ok(entry.impacts.length >= 2 && entry.impacts.length <= 3)
  }
  assert.equal((await api(TODAY)).body.suggestions.usedToday, 1)
  for (let i = 0; i < 9; i += 1) await suggest([1])
  const eleventh = (await suggest([1])).body
  assert.notEqual(eleventh.source, 'AI')
  assert.equal((await api(TODAY)).body.suggestions.usedToday, 10)
  const fresh = start()
  await fresh.api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '2' })
  fresh.controls.setAvailable(false)
  assert.notEqual((await fresh.api(TODAY + '/suggestions', 'POST', { taskIds: [1] })).body.source, 'AI')
  assert.equal((await api(TODAY + '/suggestions', 'POST', {})).status, 400)
})

test('동의 안내 버전이 다르면 409', async () => {
  const { api } = start()
  const response = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '0' })
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'CONSENT_OUTDATED')
  assert.equal(response.body.currentVersion, '2')
  assert.equal(response.body.message, '안내 내용이 바뀌었어요. 새 안내를 확인하고 다시 동의해 주세요.')
  assert.equal((await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '1' })).body.code, 'CONSENT_OUTDATED', '"1"에 동의한 계정은 다시 동의해야 한다')
  const first = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '2' })
  const second = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '2' })
  assert.equal(second.body.consentedAt, first.body.consentedAt)
  assert.equal((await api(TODAY)).body.suggestions.consent.consented, true)
})

test('남은 시간은 생활 시간과 일정을 뺀다', async () => {
  const { api, controls } = start()
  assert.equal((await api(TODAY, 'GET', undefined, { as: 2 })).body.remainingMinutes, 810)
  const demo = (await api(TODAY)).body.remainingMinutes
  assert.ok(demo < 810, '내 일정이 자리를 뺀다')
  assert.equal(demo % 5, 0)
  controls.setRemainingMinutes(120)
  assert.equal((await api(TODAY, 'GET', undefined, { as: 2 })).body.remainingMinutes, 120)
})

test('몸풀기는 가장 가까운 마감의 D-day', async () => {
  const { api } = start()
  const { warmup, candidates, date } = (await api(TODAY)).body
  assert.equal(warmup.kind, 'NEAREST_DEADLINE_DDAY')
  assert.equal(warmup.choices.length, 3)
  const nearest = candidates
    .filter((c) => c.deadlineDate && c.deadlineDate >= date)
    .reduce((a, b) => (b.deadlineDate < a.deadlineDate ? b : a))
  const n = Math.round((Date.parse(nearest.deadlineDate) - Date.parse(date)) / 86400000)
  assert.equal(warmup.choices[warmup.answerIndex], `D-${n}`)
  assert.ok(warmup.prompt.includes(nearest.title))
})

test('응답을 잃은 저장은 반영되고 503', async () => {
  const { api, controls } = start()
  const { date } = (await api(TODAY)).body
  controls.failNextSave('lost')
  const lost = await api(TODAY, 'PUT', { date, expectedVersion: 0, items: [item(1)], firstTaskId: null })
  assert.equal(lost.status, 503)
  assert.equal((await api(TODAY)).body.opening.version, 1)
  controls.failNextSave('server')
  assert.equal((await api(TODAY, 'PUT', { date, expectedVersion: 1, items: [item(4)], firstTaskId: null })).status, 500)
  assert.equal((await api(TODAY)).body.opening.version, 1, 'server는 반영하지 않는다')
  assert.equal(controls.remoteSave(), 2)
  assert.equal((await api(TODAY, 'PUT', { date, expectedVersion: 1, items: [item(1)], firstTaskId: null })).status, 409)
  controls.resetToday()
  assert.equal((await api(TODAY)).body.opening, null)
})

test('기간 조회는 62일까지', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const ok = await api(`/v2/day-openings?from=${shiftDate(date, -61)}&to=${date}`)
  assert.equal(ok.status, 200)
  const dates = ok.body.openings.map((o) => o.date)
  assert.equal(dates.length, 12)
  assert.deepEqual(dates, [...dates].sort())
  assert.ok(ok.body.openings[0].items.every((i) => 'taskState' in i && 'actualMinutes' in i))
  const tooLong = await api(`/v2/day-openings?from=${shiftDate(date, -62)}&to=${date}`)
  assert.equal(tooLong.status, 400)
  assert.equal(tooLong.body.message, '한 번에 62일까지만 볼 수 있어요. 기간을 줄여 주세요.')
  assert.equal((await api(`/v2/day-openings?from=${date}&to=${shiftDate(date, -1)}`)).status, 400)
  assert.equal((await api(`/v2/day-openings?from=nope&to=${date}`)).status, 400)
})

test('탈퇴·남의 작업·휴지통은 상태로 읽는다', async () => {
  const { api, load } = start()
  await firstSave(api, [item(6)])
  load('src/mocks/trash.ts').moveTaskToTrash(6, false, 1)
  const after = (await api(TODAY)).body.opening.items[0]
  assert.equal(after.taskState, 'TRASHED')
  assert.equal(after.taskTitle, '메일함 정리')
})

const INVALID = '입력한 내용을 다시 확인해 주세요.'
const UNREADABLE = '요청을 처리하지 못했어요. 화면을 새로고침한 뒤 다시 시도해 주세요.'
const shape = (response) => [response.status, response.body.message, response.body.errors.map((e) => [e.field, e.rejectedValue, e.reason])]

test('오늘 고른 할 일은 완료한 뒤에도 남겨 다시 저장할 수 있고 고를 때의 제목을 지킨다', async () => {
  const { api, load } = start()
  const { today } = await firstSave(api, [item(1), item(4)])
  const db = load('src/mocks/db.ts')
  const task = db.mockTasks.find((t) => t.id === 1)
  task.completed = true
  task.isCompleted = true
  task.title = '바뀐 제목'
  const kept = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 1, items: [item(1, { plannedMinutes: 30 }), item(4)], firstTaskId: 1 })
  assert.deepEqual([kept.status, kept.body.version], [200, 2], '이미 오늘 기록에 있는 할 일은 고를 수 있는지 보지 않는다')
  const items = (await api(TODAY)).body.opening.items
  assert.equal(items[0].taskTitle, 'UI 리서치 정리', '남는 항목은 고를 때의 제목')
  assert.equal(items[0].plannedMinutes, 30)
  const fresh = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 2, items: [item(4), item(3)], firstTaskId: null })
  assert.deepEqual(fresh.body.errors.map((e) => [e.field, e.rejectedValue]), [['items[1].taskId', 'TASK_NOT_PICKABLE']], '새로 고른 할 일만 본다')
  const dropped = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 2, items: [item(4)], firstTaskId: null })
  assert.equal(dropped.status, 200)
  const back = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 3, items: [item(4), item(1)], firstTaskId: null })
  assert.deepEqual(back.body.errors.map((e) => e.rejectedValue), ['TASK_NOT_PICKABLE'], '뺀 뒤에는 새로 고른 할 일이다')
})

test('DAY_CHANGED의 latestVersion은 오늘 행의 version(없으면 0)', async () => {
  const { api } = start()
  const yesterday = shiftDate(SEOUL_TODAY, -1)
  const none = await api(TODAY, 'PUT', { date: yesterday, expectedVersion: 0, items: [item(1)], firstTaskId: null })
  assert.deepEqual(none.body, { code: 'DAY_CHANGED', message: DAY_CHANGED, latestVersion: 0 })
  await firstSave(api)
  for (const [route, method, body] of [
    [TODAY, 'PUT', { date: yesterday, expectedVersion: 1, items: [item(1)], firstTaskId: null }],
    [TODAY + '/finish', 'POST', { date: yesterday, expectedVersion: 1 }],
    [TODAY + '/reopen', 'POST', { date: yesterday, expectedVersion: 1 }],
  ]) {
    assert.equal((await api(route, method, body)).body.latestVersion, 1, route)
  }
})

test('탈퇴한 회원의 처음 저장과 AI 동의는 409 MEMBER_WITHDRAWN', async () => {
  const { api, controls } = start()
  const { date } = (await api(TODAY)).body
  controls.setWithdrawn(true)
  const withdrawn = { code: 'MEMBER_WITHDRAWN', message: '탈퇴한 회원의 하루 열기는 쓸 수 없어요.', latestVersion: null }
  const save = await api(TODAY, 'PUT', { date, expectedVersion: 0, items: [item(1)], firstTaskId: null })
  assert.equal(save.status, 409)
  assert.deepEqual(save.body, withdrawn)
  assert.equal((await api(TODAY)).body.opening, null, '행을 만들지 않는다')
  const consent = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '2' })
  assert.deepEqual([consent.status, consent.body], [409, withdrawn])
  assert.equal((await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '0' })).body.code, 'CONSENT_OUTDATED', '옛 안내 버전이 먼저다')
  controls.setWithdrawn(false)
  assert.equal((await api(TODAY, 'PUT', { date, expectedVersion: 0, items: [item(1)], firstTaskId: null })).status, 200)
  controls.setWithdrawn(true)
  assert.equal((await api(TODAY, 'PUT', { date, expectedVersion: 1, items: [item(4)], firstTaskId: null })).status, 200, '이미 있는 행의 저장은 막지 않는다')
})

test('마치지 않은 날의 다시 정하기는 같은 version이고 아무것도 바꾸지 않는다', async () => {
  const { api } = start()
  const { today } = await firstSave(api)
  const reopen = await api(TODAY + '/reopen', 'POST', { date: today.date, expectedVersion: 1 })
  assert.deepEqual(reopen.body, { version: 1 })
  const after = (await api(TODAY)).body.opening
  assert.equal(after.version, 1)
  assert.equal(after.finishedAt, null)
  assert.equal((await api(TODAY + '/reopen', 'POST', { date: today.date, expectedVersion: 0 })).body.code, 'VERSION_CONFLICT')
  const fresh = start()
  const none = await fresh.api(TODAY + '/reopen', 'POST', { date: today.date, expectedVersion: 0 })
  assert.deepEqual([none.status, none.body.code, none.body.latestVersion], [409, 'VERSION_CONFLICT', 0], '행이 없으면 0')
})

test('저장 본문의 모양 오류는 서버의 경로와 일반 문구', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const put = (body) => api(TODAY, 'PUT', body)
  assert.deepEqual(shape(await put({})), [
    400,
    INVALID,
    [
      ['date', null, INVALID],
      ['expectedVersion', null, INVALID],
      ['items', null, INVALID],
    ],
  ])
  assert.deepEqual(shape(await put({ date, expectedVersion: -1, items: [null, { impact: '왜' }], firstTaskId: null })), [
    400,
    INVALID,
    [
      ['expectedVersion', -1, INVALID],
      ['items[0]', null, INVALID],
    ],
  ])
  assert.deepEqual(shape(await put({ date, expectedVersion: 0, items: [item(1), item(4, { impactSource: 'GUESS' })] })), [
    400,
    INVALID,
    [['items[1].impactSource', null, INVALID]],
  ])
  assert.deepEqual(shape(await put({ date: '2026-13-45', expectedVersion: 0, items: [] })), [400, INVALID, [['date', null, INVALID]]])
  const broken = await api(TODAY, 'PUT', 'not json')
  assert.deepEqual(shape(broken), [400, UNREADABLE, []])
  const finish = await api(TODAY + '/finish', 'POST', { date })
  assert.deepEqual(shape(finish), [400, INVALID, [['expectedVersion', null, INVALID]]])
  assert.deepEqual(shape(await api(TODAY + '/suggestions', 'POST', {})), [400, INVALID, [['taskIds', null, INVALID]]])
})

test('결과 입력의 차례: 모양 → NONE → 없는 항목', async () => {
  const { api } = start()
  const outcome = (itemId, body) => api(`/v2/day-openings/items/${itemId}/outcome`, 'PUT', body)
  const missingItem = 999999
  assert.deepEqual(shape(await outcome(missingItem, { via: 'TODAY_SHARE' })), [400, INVALID, [['outcome', null, INVALID]]])
  assert.deepEqual(shape(await outcome(missingItem, {})), [
    400,
    INVALID,
    [
      ['outcome', null, INVALID],
      ['via', null, INVALID],
    ],
  ])
  assert.deepEqual(shape(await outcome(missingItem, { outcome: 'MAYBE', via: 'TODAY_SHARE' })), [400, INVALID, [['outcome', null, INVALID]]])
  const none = '결과는 해냈어요, 일부만 했어요, 못 했어요 가운데에서 골라 주세요.'
  assert.deepEqual(shape(await outcome(missingItem, { outcome: 'NONE', via: 'TODAY_SHARE' })), [400, none, [['outcome', 'OUTCOME_NONE', none]]])
  const notFound = await outcome(missingItem, { outcome: 'MET', via: 'TODAY_SHARE' })
  assert.equal(notFound.status, 404)
  assert.deepEqual(
    { ...notFound.body, timestamp: typeof notFound.body.timestamp },
    {
      timestamp: 'string',
      status: 404,
      error: 'Not Found',
      message: '찾는 항목이 없어요. 화면을 새로고침한 뒤 다시 시도해 주세요.',
      path: `uri=/v2/day-openings/items/${missingItem}/outcome`,
      errors: [],
    },
  )
})

test('기간 조회의 400은 서버의 field와 규칙 이름', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const range = (query) => api(`/v2/day-openings?${query}`)
  const invalid = await range(`from=${date}&to=${shiftDate(date, -1)}`)
  assert.deepEqual(shape(invalid), [400, '시작 날짜가 끝 날짜보다 늦어요. 기간을 다시 골라 주세요.', [['from', 'RANGE_INVALID', '시작 날짜가 끝 날짜보다 늦어요. 기간을 다시 골라 주세요.']]])
  const tooLong = await range(`from=${shiftDate(date, -62)}&to=${date}`)
  assert.deepEqual(shape(tooLong)[2], [['to', 'RANGE_TOO_LONG', '한 번에 62일까지만 볼 수 있어요. 기간을 줄여 주세요.']])
  assert.deepEqual(shape(await range(`from=nope&to=${date}`)), [400, INVALID, []])
  assert.deepEqual(shape(await range(`to=${date}`)), [400, INVALID, []])
})

test('기간 조회의 실제 시간은 그날 완료하고 내 일정이 연결된 항목만, 오늘 조회에는 없다', async () => {
  const { api, load } = start()
  const { today } = await firstSave(api, [item(1), item(4)])
  const db = load('src/mocks/db.ts')
  const state = load('src/mocks/workspaceState.ts')
  const complete = (taskId, at) => {
    const task = db.mockTasks.find((t) => t.id === taskId)
    task.completed = true
    task.isCompleted = true
    state.placementOf('task', taskId).completedAt = at
  }
  const linked = db.mockSchedules.find((s) => s.ownerId === 1 && s.taskId === 1)
  assert.ok(linked, 'fixture: 할 일 1에 내 일정')
  linked.duration = 'PT1H5M'
  complete(1, `${today.date}T10:00:00`)
  complete(4, `${shiftDate(today.date, -1)}T10:00:00`)
  const opening = (await api(`/v2/day-openings?from=${today.date}&to=${today.date}`)).body.openings[0]
  const actual = Object.fromEntries(opening.items.map((i) => [i.taskId, i.actualMinutes]))
  assert.deepEqual(actual, { 1: 65, 4: null }, '할 일 4는 다른 날 완료')
  assert.ok((await api(TODAY)).body.opening.items.every((i) => i.actualMinutes === null))
  const past = (await api(`/v2/day-openings?from=${shiftDate(today.date, -12)}&to=${shiftDate(today.date, -1)}`)).body.openings
  assert.ok(past.flatMap((o) => o.items).every((i) => i.actualMinutes === null), '그날 완료하지 않은 할 일')
})

test('오늘 시작하는 완료한 일정은 후보 순서를 앞당기지 않는다', async () => {
  const { api, load } = start()
  const before = (await api(TODAY)).body.candidates.map((c) => c.taskId)
  assert.equal(before[0], 1)
  const db = load('src/mocks/db.ts')
  for (const schedule of db.mockSchedules.filter((s) => s.ownerId === 1 && s.taskId === 1)) schedule.state = 'COMPLETED'
  const after = (await api(TODAY)).body.candidates.map((c) => c.taskId)
  assert.notEqual(after[0], 1)
})


// ---- ADR-0039: 일정 기준 계약 ----
// 지금은 서울 09:30. 이 날의 일정: 09:00-10:00(실행 중, 할 일 1), 10:00-10:30 회의(할 일 없음), 10:30-11:30 노트 초안,
// 13:30-14:10, 14:00-14:45, 15:00-15:30, 16:30-17:00 ... 그래서 11:30-13:30은 비어 있다.

const at = (hhmm) => `${SEOUL_TODAY}T${hhmm}:00`
const instant = (hhmm) => Date.parse(`${SEOUL_TODAY}T${hhmm}:00+09:00`)
/** 답을 모두 채운 시각 있는 할 일 항목(A1 마무리는 미루지 않은 항목의 왜·끝·분·시작이 모두 있어야 한다). */
const answers = { impact: '왜', impactSource: 'TYPED', doneCondition: '끝', doneConditionSource: 'TYPED' }
const timed = (taskId, hhmm, minutes) => item(taskId, { ...answers, plannedMinutes: minutes, plannedStart: at(hhmm) })
const scheduleItem = (scheduleId, extra = {}) => ({
  scheduleId,
  impact: null,
  impactSource: null,
  doneCondition: null,
  doneConditionSource: null,
  deferred: false,
  ...extra,
})
const MEETING = '주간 팀 회의'
const CARRY = '디자인 시안 정리'

/** 마무리가 대조하는 할 일 version(협업 스페이스의 할 일은 꼭 보낸다). */
const versionsOf = (load, ids) => {
  const { placementOf } = load('src/mocks/workspaceState.ts')
  return ids.map((taskId) => ({ taskId, expectedVersion: placementOf('task', taskId).version }))
}
const finishBody = (load, date, expectedVersion, ids = []) => ({ date, expectedVersion, taskVersions: versionsOf(load, ids) })

const found = async (api) => {
  const { body } = await api(TODAY)
  const meeting = body.scheduleCandidates.find((s) => s.title === MEETING)
  const carry = body.candidates.find((c) => c.kind === 'MOVE')
  return { body, meeting, carry }
}

test('후보에 kind와 오늘 일정 후보와 빈 칸이 있다', async () => {
  const { api } = start()
  const { body, meeting, carry } = await found(api)
  const byTask = Object.fromEntries(body.candidates.map((c) => [c.taskId, c]))
  assert.equal(byTask[1].kind, 'TODAY_SCHEDULE', '실행 중인 일정')
  assert.equal(byTask[1].scheduleId, 1)
  assert.equal(byTask[1].scheduleStart, new Date(instant('09:00')).toISOString())
  assert.equal(byTask[2].kind, 'TODAY_SCHEDULE')
  assert.equal(carry.title, CARRY, '어제 시작 전 일정이 붙은 할 일')
  assert.equal(carry.scheduleStart, new Date(Date.parse(`${shiftDate(SEOUL_TODAY, -1)}T15:00:00+09:00`)).toISOString())
  assert.equal(carry.defaultMinutes, 30, '옮길 할 일의 분은 그 일정의 길이')
  assert.equal(byTask[5].kind, 'NEW')
  assert.equal(byTask[5].scheduleId, null)
  assert.equal(byTask[5].scheduleStart, null)
  assert.ok(body.candidates.every((c) => Number.isInteger(c.taskVersion)))
  assert.equal(byTask[3], undefined, '완료한 할 일')
  assert.deepEqual(meeting, {
    scheduleId: meeting.scheduleId,
    title: MEETING,
    start: new Date(instant('10:00')).toISOString(),
    plannedMinutes: 30,
    state: 'NOT_STARTED',
    preselected: true,
  })
  assert.ok(body.scheduleCandidates.every((s) => s.scheduleId !== 3), '완료한 일정')
  assert.ok(body.scheduleCandidates.every((s, i, all) => i === 0 || all[i - 1].start <= s.start), '시작 순서')
  const free = body.freeIntervals.map((i) => [Date.parse(i.start), Date.parse(i.end)])
  assert.ok(free.length > 0)
  assert.ok(free.every(([s, e], i) => s < e && (i === 0 || free[i - 1][1] <= s)), '정렬되고 겹치지 않는다')
  assert.ok(free.every(([s, e]) => e <= instant('10:00') || s >= instant('10:30')), '회의 칸은 비어 있지 않다')
  assert.ok(free.some(([s, e]) => s <= instant('11:30') && e >= instant('13:30')), '11:30-13:30은 비어 있다')
  const total = free.reduce((sum, [s, e]) => sum + (e - s) / 60000, 0)
  assert.equal(body.remainingMinutes, total - (total % 5), '남은 시간은 빈 칸의 합을 5분 단위로 내린 값')
})

test('시각을 정한 할 일을 마치면 mock 일정이 생긴다', async () => {
  const { api, load } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  // 시각 없는 할 일 항목은 이제 마칠 수 없으므로(ANSWER_MISSING) 미룬 항목으로 둔다.
  const { today } = await firstSave(api, [timed(4, '11:30', 60), item(5, { deferred: true })])
  const before = mockSchedules.length
  const done = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4]))
  assert.equal(done.status, 200)
  assert.equal(mockSchedules.length, before + 1, '미룬 시각 없는 항목은 일정을 만들지 않는다')
  const made = mockSchedules.find((s) => s.taskId === 4 && s.ownerId === 1)
  assert.deepEqual([made.date.dateTime, made.plannedDuration, made.state], [at('11:30'), 'PT1H', 'NOT_STARTED'])
  const opening = (await api(TODAY)).body
  const [first, second] = opening.opening.items
  assert.deepEqual(
    [first.scheduleId, first.scheduleOrigin, first.plannedStart, first.plannedMinutes, first.scheduleState],
    [made.id, 'CREATED', new Date(instant('11:30')).toISOString(), 60, 'NOT_STARTED'],
  )
  assert.deepEqual([second.scheduleId, second.scheduleOrigin, second.scheduleState], [null, null, null])
  assert.equal(opening.candidates.find((c) => c.taskId === 4)?.kind ?? 'TODAY_SCHEDULE', 'TODAY_SCHEDULE', '이제 오늘 일정이 붙었다')
  const again = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4]))
  assert.equal(again.status, 200)
  assert.equal(mockSchedules.length, before + 1, '이미 마친 날을 다시 마쳐도 일정을 더 만들지 않는다')
  made.date = { ...made.date, dateTime: at('13:15') }
  made.plannedDuration = 'PT50M'
  const live = (await api(TODAY)).body.opening.items[0]
  assert.deepEqual([live.plannedStart, live.plannedMinutes], [new Date(instant('13:15')).toISOString(), 50], '달력에서 바꾼 값을 보인다')
})

test('MOVE 할 일을 마치면 mock 일정이 오늘로 옮겨진다', async () => {
  const { api, load } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  const { carry } = await found(api)
  const yesterday = mockSchedules.find((s) => s.id === carry.scheduleId)
  assert.ok(yesterday.date.dateTime.startsWith(shiftDate(SEOUL_TODAY, -1)))
  const before = mockSchedules.length
  const { today } = await firstSave(api, [timed(carry.taskId, '12:30', 30)])
  const done = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [carry.taskId]))
  assert.equal(done.status, 200)
  assert.equal(mockSchedules.length, before, '새로 만들지 않고 옮긴다')
  assert.deepEqual([yesterday.date.dateTime, yesterday.plannedDuration], [at('12:30'), 'PT30M'])
  const [moved] = (await api(TODAY)).body.opening.items
  assert.deepEqual([moved.scheduleId, moved.scheduleOrigin, moved.plannedStart], [yesterday.id, 'MOVED', new Date(instant('12:30')).toISOString()])
})

test('일정 항목에 시각을 보내면 400', async () => {
  const { api } = start()
  const { body, meeting } = await found(api)
  const { date } = body
  const rule = async (items, extra = {}) => {
    const response = await api(TODAY, 'PUT', { date, expectedVersion: 0, items, firstTaskId: null, ...extra })
    assert.equal(response.status, 400)
    return response.body.errors.map((e) => [e.field, e.rejectedValue])
  }
  const m = meeting.scheduleId
  assert.deepEqual(await rule([scheduleItem(m, { plannedStart: at('11:30') })]), [['items[0].plannedStart', 'START_NOT_ALLOWED']])
  assert.deepEqual(await rule([{ ...scheduleItem(m), taskId: 4 }]), [['items[0].scheduleId', 'ITEM_REF_INVALID']])
  assert.deepEqual(await rule([item(undefined)]), [['items[0].taskId', 'ITEM_REF_INVALID']])
  assert.deepEqual(await rule([scheduleItem(m), scheduleItem(m)]), [['items[1].scheduleId', 'DUPLICATE_SCHEDULE']])
  assert.deepEqual(await rule([scheduleItem(1), item(1)]), [['items[1].taskId', 'DUPLICATE_SCHEDULE']], '같은 할 일을 일정과 할 일로 둘 다 고를 수 없다')
  assert.deepEqual(await rule([scheduleItem(3)]), [['items[0].scheduleId', 'SCHEDULE_NOT_PICKABLE']])
  assert.deepEqual(await rule([timed(4, '11:32', 60)]), [['items[0].plannedStart', 'START_NOT_STEP']])
  assert.deepEqual(await rule([item(4, { plannedStart: at('11:30') })]), [['items[0].plannedMinutes', 'MINUTES_REQUIRED_WITH_START']])
  assert.deepEqual(await rule([timed(1, '11:30', 60)]), [['items[0].taskId', 'TASK_NOT_PICKABLE']], '오늘 일정이 붙은 할 일은 시각과 함께 못 보낸다')
  assert.deepEqual(
    await rule([{ ...timed(4, '11:30', 60), plannedStart: `${shiftDate(SEOUL_TODAY, 1)}T11:30:00` }]),
    [['items[0].plannedStart', 'START_NOT_TODAY']],
  )
  assert.deepEqual(await rule([scheduleItem(m)], { firstTaskId: 4, firstScheduleId: m }), [['firstScheduleId', 'FIRST_REF_INVALID']])
  const notPicked = await api(TODAY + '/evaluate', 'POST', { date, expectedVersion: 0, items: [scheduleItem(m)], firstTaskId: null, firstScheduleId: 2 })
  assert.deepEqual([notPicked.status, notPicked.body.plan.first], [200, null], '고르지 않은 일정을 가리킨 첫 순서는 비운다(A1)')
  const ok = await api(TODAY, 'PUT', { date, expectedVersion: 0, items: [scheduleItem(m), scheduleItem(1)], firstTaskId: null, firstScheduleId: m })
  assert.deepEqual([ok.status, ok.body.version, ok.body.plan.first], [200, 1, { key: `s:${m}`, taskId: null, scheduleId: m }])
  const opening = (await api(TODAY)).body.opening
  assert.equal(opening.firstScheduleId, m)
  assert.deepEqual(
    opening.items.map((i) => [i.scheduleId, i.taskId, i.scheduleOrigin, i.taskState]),
    [[m, null, 'EXISTING', null], [1, 1, 'EXISTING', 'ACTIVE']],
  )
})

test('slotTakenOnce면 다음 마무리 한 번이 409', async () => {
  const { api, controls, load } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  const { today } = await firstSave(api, [item(5, { deferred: true }), timed(4, '11:30', 60)])
  const before = mockSchedules.length
  controls.slotTakenOnce(true)
  const finish = () => api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4]))
  const first = await finish()
  const opening = (await api(TODAY)).body.opening
  assert.equal(first.status, 409)
  assert.deepEqual(first.body, {
    code: 'SLOT_TAKEN',
    message: '정한 시각이 더는 비어 있지 않아요. 일정은 하나도 바꾸지 않았으니 표시된 일의 시각을 다시 골라 주세요.',
    latestVersion: 1,
    items: [
      { itemId: opening.items[1].id, reason: 'NO_FREE_SLOT', message: '정한 시각에 다른 일정이나 생활 시간이 있어요. 시각을 다시 골라 주세요.' },
    ],
  })
  assert.equal(opening.finishedAt, null)
  assert.equal(mockSchedules.length, before)
  assert.equal((await finish()).status, 200, '한 번뿐이다')
  assert.equal(mockSchedules.length, before + 1)
})

test('정한 칸이 차 있으면 마무리가 SLOT_TAKEN이고 아무것도 만들지 않는다', async () => {
  const { api, load } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  const { today } = await firstSave(api, [timed(4, '11:30', 60), timed(5, '10:15', 30), timed(6, '12:00', 30)])
  const before = mockSchedules.length
  const response = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4, 5, 6]))
  const ids = (await api(TODAY)).body.opening.items.map((i) => i.id)
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'SLOT_TAKEN')
  assert.deepEqual(response.body.items.map((i) => [i.itemId, i.reason]), [[ids[1], 'NO_FREE_SLOT'], [ids[2], 'NO_FREE_SLOT']], '회의와 겹치고, 앞 항목과 겹친다')
  assert.equal(mockSchedules.length, before)
  assert.equal((await api(TODAY)).body.opening.finishedAt, null)
})

test('지난 시작은 지금으로 당기고 협업 스페이스 할 일 version이 다르면 TASK_CHANGED', async () => {
  const { api, load, controls } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  controls.setNow(instant('11:40'))
  const { today } = await firstSave(api, [timed(4, '11:00', 30)])
  const missing = await api(TODAY + '/finish', 'POST', { date: today.date, expectedVersion: 1, taskVersions: [] })
  assert.equal(missing.status, 409, '협업 스페이스의 할 일은 version을 꼭 보낸다')
  const stale = await api(TODAY + '/finish', 'POST', { date: today.date, expectedVersion: 1, taskVersions: [{ taskId: 4, expectedVersion: 99 }] })
  assert.equal(stale.status, 409)
  assert.equal(stale.body.code, 'TASK_CHANGED')
  assert.equal(stale.body.items[0].reason, 'VERSION_CONFLICT')
  assert.equal(mockSchedules.some((s) => s.taskId === 4 && s.ownerId === 1), false)
  const done = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4]))
  assert.equal(done.status, 200)
  assert.equal(mockSchedules.find((s) => s.taskId === 4 && s.ownerId === 1).date.dateTime, at('11:40'), '11:40(지금)으로 당긴다')
})

test('이미 일정이 있는 할 일을 시각과 함께 마치면 NOT_SCHEDULABLE', async () => {
  const { api, load } = start()
  const { today } = await firstSave(api, [timed(5, '12:00', 30)])
  const { mockSchedules, nextScheduleId } = load('src/mocks/db.ts')
  mockSchedules.push({ id: nextScheduleId(), ownerId: 1, title: '다른 곳에서 잡음', description: '', date: { dateTime: at('18:00'), zoneId: 'Asia/Seoul' }, scheduleType: 'QUICK_TASK', state: 'NOT_STARTED', taskId: 5, plannedDuration: 'PT30M', duration: 'PT0S' })
  const response = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [5]))
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'NOT_SCHEDULABLE')
  assert.deepEqual(response.body.items.map((i) => i.reason), ['TASK_ALREADY_SCHEDULED'])
})

test('다시 정한 날의 마무리는 만든 일정을 따라 옮기고, 뺀 항목의 일정은 지운다', async () => {
  const { api, load } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  const { today } = await firstSave(api, [timed(4, '11:30', 60), timed(5, '12:30', 30)])
  await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4, 5]))
  const reopened = await api(TODAY + '/reopen', 'POST', { date: today.date, expectedVersion: 2 })
  assert.deepEqual(reopened.body, { version: 3 })
  const [a, b] = (await api(TODAY)).body.opening.items
  const save = (list) => api(TODAY, 'PUT', { date: today.date, expectedVersion: 3, items: list, firstTaskId: null })
  const asShown = { taskId: a.taskId, ...answers, plannedMinutes: a.plannedMinutes, deferred: false }
  assert.equal((await save([{ ...asShown, plannedStart: at('12:00') }])).status, 200, '두 번째 항목을 뺐고 첫 항목의 시각을 바꿨다')
  const hidden = (await api(TODAY)).body.opening
  assert.deepEqual(hidden.items.map((i) => i.taskId), [4], '뺀 항목은 보이지 않는다')
  const finish = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 4, [4, 5]))
  assert.equal(finish.status, 200)
  assert.equal(mockSchedules.find((s) => s.id === a.scheduleId).date.dateTime, at('12:00'), '바꾼 시각을 따라 옮긴다')
  assert.equal(mockSchedules.some((s) => s.id === b.scheduleId), false, '뺀 항목의 만든 일정은 지운다')
  const view = (await api(TODAY)).body.opening
  assert.deepEqual([view.items.length, view.items[0].scheduleOrigin, view.items[0].plannedStart], [1, 'CREATED', new Date(instant('12:00')).toISOString()])
  const reopened2 = await api(TODAY + '/reopen', 'POST', { date: today.date, expectedVersion: 5 })
  const saveAgain = await api(TODAY, 'PUT', {
    date: today.date,
    expectedVersion: reopened2.body.version,
    items: [{ ...asShown, plannedMinutes: view.items[0].plannedMinutes, plannedStart: at('12:00') }],
    firstTaskId: null,
  })
  assert.equal(saveAgain.status, 200)
  const count = mockSchedules.length
  assert.equal((await api(TODAY + '/finish', 'POST', finishBody(load, today.date, reopened2.body.version + 1, [4]))).status, 200)
  assert.equal(mockSchedules.length, count, '보인 값을 그대로 다시 저장하면 옮기지도 만들지도 않는다')
})

test('R3는 scheduleIds도 받는다', async () => {
  const { api } = start()
  const { meeting } = await found(api)
  const m = meeting.scheduleId
  const response = await api(TODAY + '/suggestions', 'POST', { taskIds: [], scheduleIds: [m] })
  assert.equal(response.status, 200)
  assert.deepEqual(response.body, { source: 'NONE', items: [{ taskId: null, scheduleId: m, impacts: [], doneConditions: [] }] })
  const both = await api(TODAY + '/suggestions', 'POST', { taskIds: [4], scheduleIds: [m] })
  assert.deepEqual(both.body.items.map((i) => [i.taskId, i.scheduleId]), [[4, null], [null, m]])
  assert.equal((await api(TODAY + '/suggestions', 'POST', { taskIds: [], scheduleIds: [3, 999999] })).body.items.length, 0, '고를 수 없는 일정은 없다')
  const carrying = (await found(api)).body.candidates.find((c) => c.kind === 'TODAY_SCHEDULE' && c.scheduleId !== null)
  assert.ok(carrying, '할 일이 붙은 오늘 일정')
  const asSchedule = await api(TODAY + '/suggestions', 'POST', { taskIds: [], scheduleIds: [carrying.scheduleId] })
  assert.equal(asSchedule.body.items.length, 0, '할 일이 붙은 일정은 scheduleIds에서 빠진다(서버의 할 일 없는 일정만)')
  const asTask = await api(TODAY + '/suggestions', 'POST', { taskIds: [carrying.taskId], scheduleIds: [] })
  assert.deepEqual(asTask.body.items.map((i) => [i.taskId, i.scheduleId]), [[carrying.taskId, null]], '그 할 일은 taskIds로 받는다')
  assert.equal((await api(TODAY + '/suggestions', 'POST', { taskIds: [], scheduleIds: 'x' })).status, 400)
})

test('마무리가 남의 일정이 붙은 할 일에 내 일정을 만들면 그 연결을 끊고 담당자를 나로 바꾼다', async () => {
  const { api, load } = start()
  const { mockSchedules } = load('src/mocks/db.ts')
  const { placementOf } = load('src/mocks/workspaceState.ts')
  const { today } = await firstSave(api, [timed(4, '11:30', 60)])
  const other = { ...mockSchedules[0], id: 9001, ownerId: 2, taskId: 4, state: 'NOT_STARTED' }
  mockSchedules.push(other)
  placementOf('task', 4).assigneeId = 2
  const done = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4]))
  assert.equal(done.status, 200)
  assert.equal(other.taskId, undefined, '다른 회원 일정은 할 일과의 연결이 끊긴다')
  assert.equal(placementOf('task', 4).assigneeId, 1, '담당자는 마무리한 나')
  const made = mockSchedules.find((s) => s.taskId === 4 && s.ownerId === 1)
  assert.deepEqual([made.date.dateTime, made.plannedDuration], [at('11:30'), 'PT1H'])
})

// ---- ADR-0041: 서버가 계산한 계획(A1 계약). mock은 `dayOpeningPlan.ts`의 규칙 사본으로 서버처럼 답한다 ----

const EVALUATE = TODAY + '/evaluate'
const SEARCH = TODAY + '/pickable-tasks'
const ALL_DEFERRED = '모두 미룰 수는 없어요. 오늘 할 일을 하나 이상 남겨 주세요.'
const ANSWER_MISSING = '아직 답하지 않은 질문이 있어요. 표시된 일의 답을 채운 뒤 다시 마쳐 주세요.'
const TASK_STEPS = ['WHY', 'DONE', 'TIME', 'WHEN']
const planBody = (date, extra = {}) => ({ date, expectedVersion: 0, items: [], firstTaskId: null, firstScheduleId: null, ...extra })
const refs = (...taskIds) => taskIds.map((taskId) => ({ taskId, scheduleId: null }))

test('오늘_조회는_계획과_고르기_목록과_카드를_싣는다', async () => {
  const { api } = start()
  const { body } = await api(TODAY)
  assert.deepEqual(body.plan.items, [])
  assert.equal(body.plan.budget.capacityMinutes, body.remainingMinutes)
  assert.deepEqual(body.plan.reask, [])
  assert.deepEqual(
    body.pickInitial.map((ref) => ref.key),
    body.pickCatalog.filter((entry) => entry.preselected).map((entry) => entry.key),
  )
  assert.equal(body.autoOpen.eligible, true)
  assert.deepEqual(body.card, { state: 'START', rows: [] })
  assert.deepEqual(body.outcomeTargets, [])
  assert.equal(body.suggestions.consent.ask, true)
  // 고르기 목록: 일정 묶음(시작 순) 뒤에 할 일 후보 차례. 처음 여는 날은 두 후보 묶음과 같은 수다.
  assert.equal(body.pickCatalog.length, body.candidates.length + body.scheduleCandidates.length)
  const schedules = body.pickCatalog.filter((entry) => entry.kind === 'SCHEDULE')
  assert.deepEqual(body.pickCatalog.slice(0, schedules.length), schedules, '일정이 먼저')
  assert.ok(schedules.every((s, i) => i === 0 || Date.parse(schedules[i - 1].scheduleStart) <= Date.parse(s.scheduleStart)))
  const taskKeys = body.candidates.filter((c) => c.kind !== 'TODAY_SCHEDULE').map((c) => `t:${c.taskId}`)
  assert.deepEqual(body.pickCatalog.slice(schedules.length).map((entry) => entry.key), taskKeys, '그다음 할 일 후보 차례')
  for (const key of ['candidates', 'scheduleCandidates', 'freeIntervals', 'remainingMinutes']) assert.ok(key in body, `옛 칸 ${key}`)
})

test('계산은_저장하지_않고_받은_고르기를_picked로_돌려준다', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const response = await api(EVALUATE, 'POST', planBody(date, { picking: refs(1, 4) }))
  assert.equal(response.status, 200)
  assert.equal(response.body.version, 0)
  assert.deepEqual(response.body.plan.picked.map((ref) => ref.key), ['t:1', 't:4'])
  assert.deepEqual(response.body.plan.items[0].asks, TASK_STEPS)
  assert.ok(response.body.plan.items.every((i) => i.itemId === null), '아직 저장하지 않은 항목')
  assert.equal((await api(TODAY)).body.opening, null)
})

test('계산의_검사_차례와_409는_저장과_같다', async () => {
  const { api, controls, load } = start()
  const { date } = (await api(TODAY)).body
  const yesterday = shiftDate(date, -1)
  assert.deepEqual((await api(EVALUATE, 'POST', planBody(yesterday))).body, { code: 'DAY_CHANGED', message: DAY_CHANGED, latestVersion: 0 })
  assert.equal((await api(EVALUATE, 'POST', planBody(date, { expectedVersion: 1 }))).body.code, 'VERSION_CONFLICT')
  const refInvalid = await api(EVALUATE, 'POST', planBody(date, { picking: [{ taskId: 1, scheduleId: 1 }, null], focus: { taskId: null, scheduleId: null, step: 'BUDGET' } }))
  assert.deepEqual(shape(refInvalid), [
    400,
    INVALID,
    [
      ['picking[0]', 'ITEM_REF_INVALID', '할 일이나 일정 가운데 하나만 담아야 하는 항목이 있어요. 화면을 새로고침한 뒤 다시 시도해 주세요.'],
      ['picking[1]', null, INVALID],
      ['focus', 'ITEM_REF_INVALID', '할 일이나 일정 가운데 하나만 담아야 하는 항목이 있어요. 화면을 새로고침한 뒤 다시 시도해 주세요.'],
      ['focus.step', 'BUDGET', INVALID],
    ],
  ])
  const notPickable = await api(EVALUATE, 'POST', planBody(date, { picking: refs(4, 3) }))
  assert.deepEqual(notPickable.body.errors.map((e) => [e.field, e.rejectedValue]), [['picking[1]', 'TASK_NOT_PICKABLE']])
  controls.setWithdrawn(true)
  assert.equal((await api(EVALUATE, 'POST', planBody(date, { picking: refs(4) }))).status, 200, '계산은 탈퇴 표시를 보지 않는다')
  controls.setWithdrawn(false)
  await firstSave(api, [timed(4, '11:30', 60)])
  assert.equal((await api(TODAY + '/finish', 'POST', finishBody(load, date, 1, [4]))).status, 200)
  const finished = await api(EVALUATE, 'POST', planBody(date, { expectedVersion: 0, items: [timed(4, '11:30', 60)] }))
  assert.deepEqual(finished.body, { code: 'DAY_FINISHED', message: '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.', latestVersion: 2 }, '마친 날은 version 대조보다 먼저다')
})

test('저장은_고르기를_적용해_저장하고_version과_plan을_돌려준다', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const saved = await api(TODAY, 'PUT', planBody(date, { picking: refs(4, 5) }))
  assert.equal(saved.status, 200)
  assert.equal(saved.body.version, 1)
  assert.deepEqual(saved.body.plan.items.map((i) => i.key), ['t:4', 't:5'])
  assert.ok(saved.body.plan.items.every((i) => typeof i.itemId === 'number'), '저장한 항목 id')
  const opening = (await api(TODAY)).body.opening
  assert.deepEqual(opening.items.map((i) => [i.id, i.taskId]), saved.body.plan.items.map((i) => [i.itemId, i.taskId]))
  assert.deepEqual(saved.body.plan.finish.blocking.map((b) => b.itemId), saved.body.plan.items.map((i) => i.itemId))
  const empty = await api(TODAY, 'PUT', planBody(date, { expectedVersion: 1, picking: [] }))
  assert.deepEqual(empty.body.errors.map((e) => [e.field, e.rejectedValue]), [['items', 'NO_ITEMS']], '고르기를 적용한 뒤의 수로 센다')
})

test('모두_미루면_계산도_저장도_400_ALL_DEFERRED', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  for (const route of [[EVALUATE, 'POST'], [TODAY, 'PUT']]) {
    const response = await api(route[0], route[1], planBody(date, { items: [item(1, { deferred: true }), item(4, { deferred: true })] }))
    assert.equal(response.status, 400, route[0])
    assert.equal(response.body.message, ALL_DEFERRED)
    assert.deepEqual(response.body.errors[0], { field: 'items', rejectedValue: 'ALL_DEFERRED', reason: ALL_DEFERRED })
  }
  assert.equal((await api(TODAY)).body.opening, null)
})

test('미룬_첫_순서는_거절하지_않고_비운다', async () => {
  const { api } = start()
  const { date } = (await api(TODAY)).body
  const response = await api(TODAY, 'PUT', planBody(date, { items: [item(1), item(4, { deferred: true })], firstTaskId: 4 }))
  assert.equal(response.status, 200)
  assert.equal(response.body.plan.first, null)
  assert.equal((await api(TODAY)).body.opening.firstTaskId, null)
})

test('답이_빠진_기록의_마무리는_409_ANSWER_MISSING이고_아무것도_바꾸지_않는다', async () => {
  // 할 일 1은 오늘 일정이 붙어 되살릴 때 일정 항목(s:1)이 되므로, 일정 없는 할 일 4로 본다.
  const { api, load } = start()
  const { today } = await firstSave(api, [item(4), timed(5, '12:30', 30)])
  const opening = (await api(TODAY)).body.opening
  const response = await api(TODAY + '/finish', 'POST', finishBody(load, today.date, 1, [4, 5]))
  assert.equal(response.status, 409)
  assert.deepEqual(response.body, {
    code: 'ANSWER_MISSING',
    message: ANSWER_MISSING,
    latestVersion: 1,
    items: [{ itemId: opening.items[0].id, key: 't:4', steps: TASK_STEPS }],
  })
  const after = (await api(TODAY)).body
  assert.equal(after.opening.finishedAt, null)
  assert.equal(after.opening.version, 1)
  assert.equal(after.card.state, 'RESUME')
})

test('처음_마치면_streakBumped이고_본_결과로_다시_보내면_아니다', async () => {
  const { api, load } = start()
  const { today } = await firstSave(api, [timed(4, '11:30', 60)])
  const date = today.date
  const first = await api(TODAY + '/finish', 'POST', finishBody(load, date, 1, [4]))
  assert.deepEqual(first.body, { version: 2, streak: { current: 13, todayDone: true }, streakBumped: true })
  assert.equal((await api(TODAY + '/finish', 'POST', { date, expectedVersion: 2 })).body.streakBumped, false)
  assert.equal((await api(TODAY + '/finish', 'POST', { date, expectedVersion: 1 })).body.streakBumped, true, '응답을 못 받은 마무리의 재시도')
  const { card, outcomeTargets, autoOpen, opening } = (await api(TODAY)).body
  assert.equal(autoOpen.eligible, false)
  assert.equal(card.state, 'DONE')
  assert.deepEqual(card.rows.map((r) => [r.itemId, r.taskId, r.time, r.plannedMinutes, r.available, r.outcome]), [
    [opening.items[0].id, 4, '11:30', 60, true, 'NONE'],
  ])
  assert.deepEqual(outcomeTargets, [{ itemId: opening.items[0].id, taskId: 4, scheduleId: opening.items[0].scheduleId, title: '발표 자료 만들기', doneCondition: '끝' }])
})

test('검색은_고를_수_있는_할_일을_종류와_기본_분으로_내고_고르기_목록의_키는_뺀다', async () => {
  const { api, load } = start()
  const db = load('src/mocks/db.ts')
  for (let n = 0; n < 12; n += 1) {
    db.mockTasks.push({ id: db.nextTaskId(), title: `검색꾼 묶음 ${n}`, description: '', dueDate: null, importance: 1, difficulty: 1, expectedDuration: 'PT25M', isCompleted: false, completed: false, inboundDependencyCount: 0 })
  }
  const { pickCatalog } = (await api(TODAY)).body
  const inCatalog = new Set(pickCatalog.map((entry) => entry.key))
  const found = await api(`${SEARCH}?query=${encodeURIComponent('  검색꾼  ')}`)
  assert.equal(found.status, 200)
  assert.equal(found.body.query, '검색꾼')
  assert.equal(found.body.empty, false)
  assert.equal(found.body.entries.length, 10, 'size를 빼면 10개')
  assert.ok(found.body.entries.every((entry) => !inCatalog.has(entry.key)), '고르기 목록의 키는 뺀다')
  assert.ok(found.body.entries.every((entry) => entry.kind === 'NEW' && entry.defaultMinutes === 25 && entry.preselected === false))
  assert.equal((await api(`${SEARCH}?query=${encodeURIComponent('검색꾼')}&size=3`)).body.entries.length, 3)
  const done = await api(`${SEARCH}?query=QA`)
  assert.deepEqual(done.body, { query: 'QA', entries: [], empty: true }, '완료한 할 일은 없다')
  assert.equal((await api(`${SEARCH}?query=${encodeURIComponent('리서치')}`)).body.empty, false, '목록에 있어 빠져도 맞은 것은 있다')
  assert.deepEqual(shape(await api(`${SEARCH}?query=${encodeURIComponent('   ')}`)), [400, INVALID, [['query', '   ', INVALID]]])
  assert.deepEqual(shape(await api(`${SEARCH}?query=${encodeURIComponent('검색꾼')}&size=21`)), [400, INVALID, [['size', 21, INVALID]]])
})
