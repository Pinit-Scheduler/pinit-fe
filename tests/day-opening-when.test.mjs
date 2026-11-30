import assert from 'node:assert/strict'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const plain = (v) => JSON.parse(JSON.stringify(v))
const when = load('src/features/day-opening/model/when.ts')
const ZONE = 'Asia/Seoul'
const MIN = 60_000
const at = (hhmm) => Date.parse(`2026-11-30T${hhmm}:00+09:00`)
const iso = (hhmm) => `2026-11-30T${hhmm}:00+09:00`
const range = (a, b) => ({ start: at(a), end: at(b) })
const local = (hhmm) => `2026-11-30T${hhmm}:00`
const NOW = at('10:12')

test('가장_이른_칸이_첫_보기다', () => {
  const out = when.whenOptions({ free: [range('10:00', '18:00')], taken: [], minutes: 60, now: NOW, zone: ZONE })
  assert.equal(out[0], local('10:15'))
  assert.ok(out.length >= 3 && out.length <= 4)
})

test('앞_항목이_잡은_칸은_보기에_없다', () => {
  const taken = [{ start: at('10:15'), end: at('11:15') }]
  const out = when.whenOptions({ free: [range('10:00', '18:00')], taken, minutes: 60, now: NOW, zone: ZONE })
  assert.equal(out[0], local('11:15'))
  for (const o of out) {
    const s = Date.parse(o + '+09:00')
    assert.ok(s >= at('11:15') || s + 60 * MIN <= at('10:15'))
  }
})

test('들어갈_칸이_없으면_빈_목록', () => {
  assert.deepEqual(plain(when.whenOptions({ free: [range('10:00', '10:40')], taken: [], minutes: 60, now: NOW, zone: ZONE })), [])
  assert.deepEqual(plain(when.whenOptions({ free: [], taken: [], minutes: 30, now: NOW, zone: ZONE })), [])
})

test('지난_시각은_보기에_없다', () => {
  const out = when.whenOptions({ free: [range('08:00', '18:00')], taken: [], minutes: 30, now: NOW, zone: ZONE })
  assert.ok(out.length > 0)
  for (const o of out) assert.ok(Date.parse(o + '+09:00') >= NOW)
})

test('보기는_5분_단위이고_시간_순서다', () => {
  const out = when.whenOptions({ free: [range('10:00', '12:00'), range('14:00', '20:00')], taken: [], minutes: 45, now: NOW, zone: ZONE })
  const ms = out.map((o) => Date.parse(o + '+09:00'))
  for (const m of ms) assert.equal(m % (5 * MIN), 0)
  assert.deepEqual([...ms].sort((a, b) => a - b), plain(ms))
  assert.equal(new Set(out).size, out.length)
  assert.ok(out.slice(1).every((o) => o.slice(14, 16) === '00' || o.slice(14, 16) === '30'))
  assert.ok(ms.every((m) => {
    const inA = m >= at('10:00') && m + 45 * MIN <= at('12:00')
    const inB = m >= at('14:00') && m + 45 * MIN <= at('20:00')
    return inA || inB
  }))
})

test('다시_정하기에서_내가_만든_칸은_비어_있는_것으로_본다', () => {
  const today = { freeIntervals: [{ start: iso('10:00'), end: iso('11:00') }, { start: iso('14:00'), end: iso('15:00') }] }
  const row = (extra) => ({ scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED', plannedStart: iso('11:00'), plannedMinutes: 60, ...extra })
  const opening = {
    items: [
      row({}),
      row({ taskId: 2, scheduleOrigin: 'MOVED', plannedStart: iso('15:00'), plannedMinutes: 35 }),
      row({ scheduleState: 'IN_PROGRESS', plannedStart: iso('16:00') }),
      row({ scheduleOrigin: 'EXISTING', plannedStart: iso('17:00') }),
      row({ plannedStart: iso('09:00') }),
    ],
  }
  // 옮긴(MOVED) 칸은 그 할 일을 고른 채일 때 되돌린다.
  const { free, remaining } = when.freeOf(today, opening, NOW, new Set(['t:2']))
  assert.deepEqual(plain(free), [range('10:00', '12:00'), range('14:00', '15:35')])
  assert.equal(remaining, 120 + 95)
  const none = when.freeOf(today, null, NOW, new Set())
  assert.equal(none.free.length, 2)
  assert.equal(none.remaining, 120)
  assert.equal(when.freeOf({ freeIntervals: [{ start: iso('10:00'), end: iso('10:07') }] }, null, NOW, new Set()).remaining, 5)
})

test('시간대_경계에서_로컬_시각을_돌려준다', () => {
  // 서울 자정 직전: UTC로는 전날 15:xx
  const now = Date.parse('2026-11-30T23:00:00+09:00')
  const out = when.whenOptions({
    free: [{ start: now, end: Date.parse('2026-12-01T00:00:00+09:00') }],
    taken: [],
    minutes: 30,
    now,
    zone: ZONE,
  })
  assert.equal(out[0], '2026-11-30T23:00:00')
  assert.ok(out.every((o) => o.startsWith('2026-11-30T')))
  const takenDraft = {
    firstKey: null,
    items: [
      { key: 't:1', kind: 'NEW', taskId: 1, plannedStart: '2026-11-30T09:00:00', plannedMinutes: 60, defaultMinutes: 30, deferred: false },
      { key: 's:2', kind: 'SCHEDULE', taskId: null, plannedStart: null, plannedMinutes: null, defaultMinutes: 30, deferred: false },
      { key: 't:3', kind: 'NEW', taskId: 3, plannedStart: '2026-11-30T10:00:00', plannedMinutes: 30, defaultMinutes: 30, deferred: true },
      { key: 't:4', kind: 'NEW', taskId: 4, plannedStart: '2026-11-30T12:00:00', plannedMinutes: 30, defaultMinutes: 30, deferred: false },
      { key: 't:5', kind: 'NEW', taskId: 5, plannedStart: null, plannedMinutes: null, defaultMinutes: 30, deferred: false },
    ],
  }
  // 앞 항목의 시작이 아직 오지 않은 때(08:00): 정한 칸 그대로.
  assert.deepEqual(plain(when.takenBefore(takenDraft, 't:5', ZONE, at('08:00'))), [range('09:00', '10:00'), range('12:00', '12:30')])
  assert.deepEqual(plain(when.takenBefore(takenDraft, 't:1', ZONE, at('08:00'))), [])
})

test('보기_이름은_지금_시작이면_지금이_붙는다', () => {
  assert.equal(when.formatWhen('2026-11-30T10:20:00', '2026-11-30T10:17:30'), '지금 10:20')
  assert.equal(when.formatWhen('2026-11-30T10:20:00', '2026-11-30T10:20:00'), '지금 10:20')
  assert.equal(when.formatWhen('2026-11-30T10:25:00', '2026-11-30T10:17:30'), '10:25')
  assert.equal(when.formatWhen('2026-11-30T14:30:00', '2026-11-30T10:17:30'), '14:30')
  assert.equal(when.formatWhen('2026-11-30T14:30:00'), '14:30')
})

test('저장된_시각은_지나지_않고_빈_칸_안이고_앞_칸과_겹치지_않을_때만_들어간다', () => {
  const base = { free: [range('10:00', '12:00')], taken: [range('11:00', '11:30')], minutes: 30, now: NOW, zone: ZONE }
  assert.equal(when.startFits({ ...base, start: local('10:20') }), true)
  assert.equal(when.startFits({ ...base, start: local('10:13') }), true, '5분 단위가 아니어도 보인 값 그대로 받는다')
  assert.equal(when.startFits({ ...base, start: local('10:00') }), false, '지난 시각')
  assert.equal(when.startFits({ ...base, start: local('10:45') }), false, '앞 칸과 겹친다')
  assert.equal(when.startFits({ ...base, start: local('11:40') }), false, '빈 칸을 넘는다')
})

test('다시_정하기의_남은_시간은_내가_만든_칸을_더한다', () => {
  const free = [{ start: iso('10:00'), end: iso('11:00') }]
  const made = { scheduleOrigin: 'CREATED', scheduleState: 'NOT_STARTED', plannedStart: iso('14:00'), plannedMinutes: 45 }
  const today = (opening) => ({ freeIntervals: free, remainingMinutes: 50, opening })
  assert.equal(when.remainingOf(today(null), NOW, new Set()), 50, '기록이 없으면 서버 값 그대로')
  assert.equal(when.remainingOf(today({ items: [made] }), NOW, new Set()), 95)
  assert.equal(when.remainingOf(today({ items: [{ ...made, scheduleState: 'IN_PROGRESS' }] }), NOW, new Set()), 50)
})

test('미루거나_뺀_옮긴_일정의_칸은_비우지_않는다', () => {
  // 서버는 다시 정하기 뒤 마무리에서 뺀(미룬) MOVED 일정을 그 자리에 둔다. 지우는 것은 CREATED뿐이다.
  const free = [{ start: iso('10:00'), end: iso('11:00') }]
  const row = (taskId, extra) => ({ taskId, scheduleOrigin: 'MOVED', scheduleState: 'NOT_STARTED', plannedMinutes: 60, ...extra })
  const opening = {
    items: [
      row(7, { plannedStart: iso('14:00') }),
      row(8, { plannedStart: iso('16:00'), plannedMinutes: 30 }),
      row(9, { scheduleOrigin: 'CREATED', plannedStart: iso('18:00'), plannedMinutes: 30 }),
    ],
  }
  const active = new Set(['t:7'])
  assert.deepEqual(plain(when.freeOf({ freeIntervals: free }, opening, NOW, active).free), [
    range('10:00', '11:00'),
    range('14:00', '15:00'),
    range('18:00', '18:30'),
  ], '고른 MOVED와 CREATED만 되돌린다')
  assert.equal(when.remainingOf({ freeIntervals: free, remainingMinutes: 50, opening }, NOW, active), 50 + 60 + 30)
  assert.equal(when.remainingOf({ freeIntervals: free, remainingMinutes: 50, opening }, NOW, new Set(['t:7', 't:8'])), 50 + 60 + 30 + 30)
})

test('지난_시작의_앞_항목은_지금으로_당긴_칸을_차지한다', () => {
  // 서버는 마무리에서 지난 시작을 지금(5분 올림)으로 당겨 같은 길이로 만든다. 지금 10:12 → 10:15.
  const draft = {
    firstKey: null,
    items: [
      { key: 't:1', kind: 'NEW', taskId: 1, plannedStart: '2026-11-30T09:00:00', plannedMinutes: 60, defaultMinutes: 30, deferred: false },
      { key: 't:2', kind: 'NEW', taskId: 2, plannedStart: '2026-11-30T13:00:00', plannedMinutes: 30, defaultMinutes: 30, deferred: false },
      { key: 't:3', kind: 'NEW', taskId: 3, plannedStart: null, plannedMinutes: null, defaultMinutes: 30, deferred: false },
    ],
  }
  assert.deepEqual(plain(when.takenBefore(draft, 't:3', ZONE, NOW)), [range('10:15', '11:15'), range('13:00', '13:30')])
  const out = when.whenOptions({ free: [range('10:00', '18:00')], taken: when.takenBefore(draft, 't:3', ZONE, NOW), minutes: 30, now: NOW, zone: ZONE })
  assert.equal(out[0], local('11:15'), '당긴 칸 뒤가 첫 보기')
})
