import assert from 'node:assert/strict'
import test from 'node:test'
import { setup } from './support/mocks.mjs'

test('할 일을 끌어와 일정을 만드는 옛 하루 계획 API는 목업에 처리기가 없다', async () => {
  const { call } = setup()
  for (const [route, method, body] of [
    ['/v2/plans?date=2099-01-01&zoneId=Asia/Seoul', 'GET'],
    ['/v2/plans?date=2099-01-01&zoneId=Asia/Seoul&taskIds=4&minutes=45', 'GET'],
    ['/v2/plans/apply', 'POST', { date: '2099-01-01', zoneId: 'Asia/Seoul', blocks: [] }],
  ]) {
    const response = await call(route, method, body)
    assert.ok(response === null || response === undefined || response.status === 404, `${method} ${route}`)
  }
})

test('주간 리뷰가 다짐을 센다', async () => {
  const { api, load } = setup()
  // 기록은 이 mock의 지금으로 처음 쓸 때 채운다: 2026-11-28(토) 서울 09:30이면 이번 주는 11/23~11/29.
  load('src/mocks/dayOpening.ts').mockDayOpeningControls.setNow(Date.parse('2026-11-28T00:30:00Z'))
  const { body } = await api('/v2/statistics/weekly-review?weekStart=2026-11-23')
  const { misses, ...counts } = body.commitments
  assert.deepEqual(counts, {
    openedDays: 5,
    longestStreak: 5,
    items: 9,
    met: 4,
    partly: 2,
    notMet: 1,
    unknown: 2,
    deferred: 1,
    plannedMinutes: 305,
    actualMinutes: 335,
    actualUnknown: 4,
  })
  assert.deepEqual(misses.map((m) => [m.date, m.taskId, m.outcome]), [
    ['2026-11-24', 1, 'PARTLY'],
    ['2026-11-25', 4, 'NOT_MET'],
    ['2026-11-26', 5, 'PARTLY'],
  ])
  assert.equal(misses[0].doneCondition, '결론 3줄을 팀 문서에 올린다')
  assert.equal(misses[0].taskTitle, 'UI 리서치 정리')
  const other = (await api('/v2/statistics/weekly-review?weekStart=2026-11-23', 'GET', undefined, { as: 2 })).body.commitments
  assert.equal(other.openedDays, 0)
  assert.equal(other.items, 0)
  assert.deepEqual(other.misses, [])
})

test('주간 리뷰의 commitments 키는 BE WeeklyReviewResponse와 같다', async () => {
  const { api, load } = setup()
  load('src/mocks/dayOpening.ts').mockDayOpeningControls.setNow(Date.parse('2026-11-28T00:30:00Z'))
  const { body } = await api('/v2/statistics/weekly-review?weekStart=2026-11-23')
  assert.deepEqual(
    Object.keys(body.commitments).sort(),
    [
      'openedDays', 'longestStreak', 'items', 'met', 'partly', 'notMet', 'unknown', 'deferred',
      'plannedMinutes', 'actualMinutes', 'actualUnknown', 'misses',
    ].sort(),
  )
  assert.ok(body.commitments.misses.length > 0)
  for (const miss of body.commitments.misses) {
    assert.deepEqual(Object.keys(miss).sort(), ['date', 'doneCondition', 'outcome', 'plannedStart', 'scheduleId', 'taskId', 'taskTitle'])
  }
  assert.match(body.commitments.misses[0].date, /^\d{4}-\d{2}-\d{2}$/)
})
