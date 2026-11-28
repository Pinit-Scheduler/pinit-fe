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
  assert.deepEqual(body.candidates.map((c) => c.preselected), body.candidates.map((_, i) => i < 3))
  assert.equal(body.suggestions.consent.currentVersion, '1')
  assert.equal(body.suggestions.consent.provider, 'Anthropic')
  assert.equal(body.suggestions.dailyLimit, 10)
  assert.equal(body.candidates.find((c) => c.taskId === 1).defaultMinutes, 60, '같은 할 일의 가장 최근 기록 분')
  assert.equal(body.candidates.find((c) => c.taskId === 4).defaultMinutes, 90)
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
  assert.deepEqual(saved, { status: 200, body: { version: 1 } })
  const after = (await api(TODAY)).body.opening
  assert.deepEqual(after.items.map((i) => [i.taskId, i.position]), [[4, 0], [1, 1]])
  assert.equal(after.version, 1)
  assert.equal(after.finishedAt, null)
  const again = await api(TODAY, 'PUT', { date: today.date, expectedVersion: 1, items: [item(4)], firstTaskId: 4 })
  assert.deepEqual(again.body, { version: 2 })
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
  assert.deepEqual(await ruleAt([item(1), item(4, { deferred: true })], 4), [['firstTaskId', 'FIRST_TASK_NOT_PICKED']])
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
})

test('마치면 연속이 오르고 다시 마쳐도 그대로', async () => {
  const { api } = start()
  const { today } = await firstSave(api)
  const date = today.date
  const finish = await api(TODAY + '/finish', 'POST', { date, expectedVersion: 1 })
  assert.deepEqual(finish.body, { version: 2, streak: { current: 13, todayDone: true } })
  assert.deepEqual((await api(TODAY + '/finish', 'POST', { date, expectedVersion: 2 })).body, finish.body)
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
  assert.deepEqual((await api(TODAY, 'PUT', { date, expectedVersion: 3, items: [item(1)], firstTaskId: null })).body, { version: 4 })
  const again = await api(TODAY + '/finish', 'POST', { date, expectedVersion: 4 })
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
  assert.deepEqual(history.items[1], { taskId: 2, impacts: [], doneConditions: [] })
  assert.deepEqual((await suggest([2])).body, { source: 'NONE', items: [{ taskId: 2, impacts: [], doneConditions: [] }] })
  assert.deepEqual((await suggest([3, 1, 1])).body.items.map((i) => i.taskId), [1], '완료한 할 일과 겹침은 뺀다')
  assert.deepEqual((await suggest([1], 2)).body, { source: 'NONE', items: [] }, '남의 할 일은 없다')
  const consent = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '1' })
  assert.equal(consent.status, 200)
  assert.equal(consent.body.disclosureVersion, '1')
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
  await fresh.api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '1' })
  fresh.controls.setAvailable(false)
  assert.notEqual((await fresh.api(TODAY + '/suggestions', 'POST', { taskIds: [1] })).body.source, 'AI')
  assert.equal((await api(TODAY + '/suggestions', 'POST', {})).status, 400)
})

test('동의 안내 버전이 다르면 409', async () => {
  const { api } = start()
  const response = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '0' })
  assert.equal(response.status, 409)
  assert.equal(response.body.code, 'CONSENT_OUTDATED')
  assert.equal(response.body.currentVersion, '1')
  assert.equal(response.body.message, '안내 내용이 바뀌었어요. 새 안내를 확인하고 다시 동의해 주세요.')
  const first = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '1' })
  const second = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '1' })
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
  assert.deepEqual(kept, { status: 200, body: { version: 2 } }, '이미 오늘 기록에 있는 할 일은 고를 수 있는지 보지 않는다')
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
  const consent = await api('/v2/day-openings/consent', 'PUT', { disclosureVersion: '1' })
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
      ['items[1].taskId', null, INVALID],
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
