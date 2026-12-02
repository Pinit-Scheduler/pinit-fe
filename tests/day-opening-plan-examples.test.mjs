import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

// mock 규칙 사본(`src/mocks/dayOpeningPlan.ts`)이 BE 계약 예시(`plan-examples.json`, BE에서 바이트 그대로 복사)를 그대로 내는지 본다.
const plain = (value) => JSON.parse(JSON.stringify(value))
const { planFor } = loadModules()('src/mocks/dayOpeningPlan.ts')
const file = JSON.parse(readFileSync(new URL('./fixtures/day-opening/plan-examples.json', import.meta.url), 'utf8'))

test('예시_파일은_형식_1이고_여덟_예시다', () => {
  assert.equal(file.format, 'pinit.day-opening.plan-examples/1')
  assert.deepEqual(
    file.examples.map((e) => e.name),
    ['schedules-only-day', 'overflow', 'defer', 'reopened-day', 'when-options', 'calibration-chips', 'shrink-reask', 'all-deferred'],
  )
})

for (const example of file.examples) {
  test(`mock이_${example.name}_예시를_그대로_낸다`, () => {
    const outcome = plain(planFor(example.context, example.request))
    assert.deepStrictEqual(outcome, { response: example.response, error: example.error })
  })
}

// 예시 밖이지만 ui-design 흐름이 쓰는 셋(A1 Task 6·8의 사례와 같은 기대). 서울 09:00, 시간창 07:00~23:00, 막힌 곳 없음.
const entry = (id) => ({
  key: `t:${id}`,
  kind: 'NEW',
  taskId: id,
  scheduleId: null,
  taskVersion: 1,
  title: `할 일 ${id}`,
  importance: 3,
  deadlineDate: null,
  defaultMinutes: 60,
  calibrationFactor: null,
  scheduleStart: null,
  preselected: false,
})
const context = (count) => ({
  now: '2026-12-02T00:00:00Z',
  zoneId: 'Asia/Seoul',
  date: '2026-12-02',
  window: { start: '2026-12-01T22:00:00Z', end: '2026-12-02T14:00:00Z' },
  blocked: [],
  ownSlots: [],
  catalog: Array.from({ length: count }, (_, i) => entry(i + 1)),
  saved: null,
})
const item = (taskId, fields = {}) => ({
  taskId,
  scheduleId: null,
  impact: null,
  impactSource: null,
  doneCondition: null,
  doneConditionSource: null,
  plannedMinutes: null,
  plannedStart: null,
  deferred: false,
  ...fields,
})
const answered = (taskId, minutes, start) =>
  item(taskId, {
    impact: '왜',
    impactSource: 'TYPED',
    doneCondition: '끝',
    doneConditionSource: 'TYPED',
    plannedMinutes: minutes,
    plannedStart: `2026-12-02T${start}:00`,
  })
const request = (items, extras = {}) => ({
  date: '2026-12-02',
  expectedVersion: 0,
  items,
  firstTaskId: null,
  firstScheduleId: null,
  picking: null,
  focus: null,
  shrink: null,
  ...extras,
})

test('고르기는_미룬_항목까지_세어_8개까지만_받는다', () => {
  const picking = [3, 4, 5, 6, 7, 8, 9].map((taskId) => ({ taskId, scheduleId: null }))
  const { response, error } = plain(
    planFor(context(9), request([item(1, { deferred: true }), item(2, { deferred: true })], { picking })),
  )
  assert.equal(error, null)
  assert.deepEqual(
    response.plan.picked.map((ref) => ref.key),
    ['t:3', 't:4', 't:5', 't:6', 't:7', 't:8'],
  )
  assert.deepEqual(response.plan.limits, { max: 8, count: 8, full: true })
  assert.deepEqual(
    response.plan.items.map((i) => [i.key, i.deferred]),
    [['t:1', true], ['t:2', true], ['t:3', false], ['t:4', false], ['t:5', false], ['t:6', false], ['t:7', false], ['t:8', false]],
  )
  assert.deepEqual(response.plan.reask, [])
})

test('줄이기는_그_항목의_DONE_TIME_WHEN과_BUDGET을_다시_묻는다', () => {
  const { response } = plain(
    planFor(context(2), request([answered(1, 60, '11:00'), answered(2, 30, '13:00')], { shrink: { taskId: 1, scheduleId: null } })),
  )
  assert.deepEqual(response.plan.reask, [
    { key: 't:1', step: 'DONE' },
    { key: 't:1', step: 'TIME' },
    { key: 't:1', step: 'WHEN' },
    { key: null, step: 'BUDGET' },
  ])
})

test('focus_항목과_겹치는_뒤_할_일의_시작을_비우고_WHEN을_다시_묻는다', () => {
  const { response } = plain(
    planFor(
      context(3),
      request([answered(1, 90, '11:00'), answered(2, 60, '12:00'), answered(3, 30, '13:00')], {
        focus: { taskId: 1, scheduleId: null, step: 'WHEN' },
      }),
    ),
  )
  assert.equal(response.plan.items[1].plannedStart, null)
  assert.deepEqual(response.plan.items[1].missing, ['WHEN'])
  assert.equal(response.plan.items[2].plannedStart, '2026-12-02T13:00:00')
  assert.deepEqual(response.plan.reask, [{ key: 't:2', step: 'WHEN' }])
})
