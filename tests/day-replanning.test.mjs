import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'

const require = createRequire(import.meta.url)
const load = (file, dependencies = {}, globals = {}) => {
  const source = readFileSync(new URL(file, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, { compilerOptions: {
    module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022,
    esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX,
  } })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module, exports: module.exports, console, AbortController, Error, Set, Date, queueMicrotask,
    require: requireFrom(dependencies), ...globals,
  })
  return module.exports
}
const utils = load('../src/features/planner/utils/replanning.ts')
const relations = (taskId, taskTitle, predecessorTaskIds = [], successorTaskIds = []) =>
  ({ taskId, taskTitle, predecessorTaskIds, successorTaskIds })
const preview = () => ({
  spaceId: null, projectId: null,
  date: '2026-11-09', zoneId: 'Asia/Seoul', delayMinutes: 0,
  plannedAt: '2026-11-09T00:00:00Z', snapshotToken: 'server-snapshot',
  windowStart: '2026-11-09T00:00:00Z', windowEnd: '2026-11-09T14:00:00Z',
  changes: [101, 102].map((scheduleId, index) => ({
    scheduleId, ...(index === 0 ? relations(1, '기획서', [], [2]) : relations(2, '검토', [1], [])),
    title: `일정 ${index + 1}`, expectedVersion: 7,
    beforeStart: `2026-11-09T0${index + 1}:00:00Z`, beforeEnd: `2026-11-09T0${index + 1}:30:00Z`,
    afterStart: `2026-11-09T0${index + 1}:30:00Z`, afterEnd: `2026-11-09T0${index + 2}:00:00Z`,
    calibrationApplied: index === 0,
  })),
  protectedSchedules: [{ scheduleId: 103, ...relations(null, null), title: '점심 약속', start: '2026-11-09T03:00:00Z', end: '2026-11-09T04:00:00Z', reason: 'TIME_PINNED' }],
  unplaced: [{ scheduleId: 104, ...relations(4, '마감 작업'), title: '마감 일정', reason: 'DEADLINE_PASSED' }],
})
const plain = (value) => JSON.parse(JSON.stringify(value))
const deferred = () => {
  let resolve, reject
  const promise = new Promise((yes, no) => { resolve = yes; reject = no })
  return { promise, resolve, reject }
}
class ApiError extends Error {
  constructor(message, status) { super(message); this.status = status }
}
const harness = ({ previewApi = async () => preview(), applyApi = async () => ({ appliedScheduleIds: [101] }), pinApi = async () => ({}), onApplied = () => {}, options } = {}) => {
  const state = []
  let cursor = 0
  let effectSetup = false
  let cleanup
  let subject = 'member-A'
  const events = new EventTarget()
  let resourceRevision = 0
  const evicted = []
  const emit = (name, detail) => events.dispatchEvent(new CustomEvent(name, { detail }))
  const react = {
    useState(initial) {
      const index = cursor++
      if (!(index in state)) state[index] = typeof initial === 'function' ? initial() : initial
      return [state[index], (next) => { state[index] = typeof next === 'function' ? next(state[index]) : next }]
    },
    useRef(initial) {
      const index = cursor++
      if (!(index in state)) state[index] = { current: initial }
      return state[index]
    },
    useEffect(setup) {
      if (!effectSetup) { effectSetup = true; cleanup = setup() }
    },
  }
  const hook = load('../src/features/planner/hooks/useDayReplan.ts', {
    react,
    '@shared/api/httpClient': { ApiError },
    '@shared/api/authTokens': { getAccessToken: () => subject, getTokenSubject: (token) => token },
    '@features/spaces/metadata': {
      getResourceRevision: () => resourceRevision,
      evictWorkspaceResource: (_kind, id) => {
        evicted.push(id)
        ++resourceRevision
        emit('workspace:resources-evicted', { scheduleIds: [id], taskIds: [] })
      },
    },
    '../api/replanning': { previewDayReplan: previewApi, applyDayReplan: applyApi, setScheduleTimePinned: pinApi },
    '../utils/replanning': utils,
  }, { window: events }).default
  return {
    render() { cursor = 0; return hook('2026-11-09', 'Asia/Seoul', onApplied, options) },
    unmount() { cleanup?.() },
    switchActor(value) { subject = value; events.dispatchEvent(new Event('auth:changed')) },
    // 공간 선택·권한이 바뀌었다는 이벤트. 자동 배치는 공간과 상관없어서 미리보기를 지우지 않는다.
    changeSpaces() {
      emit('task:changed', { reason: 'space-scope' })
      emit('schedule:changed', { reason: 'space-scope' })
      emit('workspace:access-changed', { spaceIds: [10] })
    },
    evictSchedule(id) { ++resourceRevision; emit('workspace:resources-evicted', { scheduleIds: [id], taskIds: [] }) },
    advanceRevision() { ++resourceRevision },
    evicted,
  }
}

test('delay input validates bounded integers before contacting the API', async () => {
  let calls = 0
  const host = harness({ previewApi: async () => { ++calls; return preview() } })
  for (const invalid of ['', '-1', '1.5', '241', 'Infinity']) {
    host.render().changeDelay(invalid)
    await host.render().loadPreview()
    assert.match(host.render().error, /0~240분/)
  }
  assert.equal(calls, 0)
  for (const valid of ['0', '30', '240']) assert.equal(utils.validateReplanDelay(valid), null)
})

test('selected apply retains existing IDs and the exact server snapshot; no edited times or foreign IDs', () => {
  const payload = plain(utils.buildReplanApplyRequest(preview(), [999, 102, 102, 101]))
  assert.deepEqual(payload, {
    date: '2026-11-09', zoneId: 'Asia/Seoul', delayMinutes: 0,
    plannedAt: '2026-11-09T00:00:00Z', snapshotToken: 'server-snapshot', selectedScheduleIds: [101, 102],
  })
})

test('changing delay cancels old preview and ignores its late response', async () => {
  const pending = deferred()
  let signal
  const host = harness({ previewApi: (_body, nextSignal) => { signal = nextSignal; return pending.promise } })
  const loading = host.render().loadPreview()
  host.render().changeDelay('60')
  assert.equal(signal.aborted, true)
  pending.resolve(preview())
  await loading
  assert.equal(host.render().preview, null)
  assert.equal(host.render().delay, '60')
  assert.equal(host.render().phase, 'idle')
})

test('unmount and account change each suppress late previews', async () => {
  for (const action of ['unmount', 'switchActor']) {
    const pending = deferred()
    const host = harness({ previewApi: () => pending.promise })
    const loading = host.render().loadPreview()
    host[action]('member-B')
    pending.resolve(preview())
    await loading
    assert.equal(host.render().preview, null)
  }
})

test('account change removes an already loaded preview and selection', async () => {
  const host = harness()
  await host.render().loadPreview()
  assert.equal(host.render().preview.snapshotToken, 'server-snapshot')
  host.switchActor('member-B')
  assert.equal(host.render().preview, null)
  assert.deepEqual(plain(host.render().selectedIds), [])
  assert.equal(host.render().requiresPreview, true)
})

test('double click sends one apply request and only selected Schedule IDs', async () => {
  const pending = deferred(), sent = [], refreshed = []
  const host = harness({ applyApi: (payload) => { sent.push(plain(payload)); return pending.promise }, onApplied: (ids) => refreshed.push(plain(ids)) })
  await host.render().loadPreview()
  host.render().toggle(102, false)
  const first = host.render().applySelection()
  await host.render().applySelection()
  assert.equal(sent.length, 1)
  assert.deepEqual(sent[0].selectedScheduleIds, [101])
  pending.resolve({ appliedScheduleIds: [101] })
  await first
  assert.deepEqual(host.evicted, [101])
  assert.deepEqual(refreshed, [[101]])
  assert.equal(host.render().appliedCount, 1)
  assert.equal(host.render().preview, null)
  await host.render().applySelection()
  assert.equal(sent.length, 1)
})

test('409 selection conflict retains preview and checkbox selection for correction', async () => {
  const host = harness({ applyApi: async () => { throw new ApiError(utils.REPLAN_OVERLAP_MESSAGE, 409) } })
  await host.render().loadPreview()
  host.render().toggle(102, false)
  await host.render().applySelection()
  assert.equal(host.render().preview.snapshotToken, 'server-snapshot')
  assert.deepEqual(plain(host.render().selectedIds), [101])
  // 고르지 않은 일정(일정 2)의 원래 구간이 고른 일정의 새 구간과 10분 안이라 함께 골라야 한다고 알려 준다.
  assert.equal(host.render().error, `${utils.REPLAN_OVERLAP_MESSAGE} 함께 골라야 하는 일정: 일정 2`)
  assert.equal(host.render().requiresPreview, false)
})

test('409 without a server message tells the member what to check', async () => {
  const host = harness({ applyApi: async () => { throw new ApiError('', 409) } })
  await host.render().loadPreview()
  await host.render().applySelection()
  assert.equal(host.render().error, '현재 상태에서는 이 동작을 할 수 없어요. 선택하지 않은 일정과 선행 작업을 확인하거나 새 미리보기를 받아 주세요.')
})

test('unknown apply outcome cannot be retried until a fresh preview succeeds', async () => {
  let applies = 0, previewFails = false
  const host = harness({
    applyApi: async () => { ++applies; throw new ApiError('응답을 받지 못했습니다.', 0) },
    previewApi: async () => { if (previewFails) throw new Error('조회 실패'); return preview() },
  })
  await host.render().loadPreview()
  await host.render().applySelection()
  assert.equal(host.render().error, '적용 결과를 확인하지 못했어요. 일정을 확인하고 새 미리보기를 받아 주세요.')
  await host.render().applySelection()
  assert.equal(applies, 1)
  previewFails = true
  await host.render().loadPreview()
  await host.render().applySelection()
  assert.equal(applies, 1)
  previewFails = false
  await host.render().loadPreview()
  await host.render().applySelection()
  assert.equal(applies, 2)
})

test('follow-up refresh failure cannot label a committed apply as failed or restore an applicable preview', async () => {
  const host = harness({ onApplied: async () => { throw new Error('follow-up refresh failed') } })
  await host.render().loadPreview()
  await host.render().applySelection()
  assert.equal(host.render().appliedCount, 1)
  assert.match(host.render().error, /일정 변경은 저장됐어요/)
  assert.equal(host.render().preview, null)
  assert.equal(host.render().requiresPreview, true)
})

test('snapshot expires at 15 minutes and malformed timestamp is never actionable', () => {
  const generated = Date.parse(preview().plannedAt)
  assert.equal(utils.isReplanExpired(preview().plannedAt, generated + 899_999), false)
  assert.equal(utils.isReplanExpired(preview().plannedAt, generated + 900_000), true)
  assert.equal(utils.isReplanExpired('invalid', generated), true)
})

test('API contract uses authenticated v2 POST routes and returns server response unchanged', async () => {
  const calls = []
  const api = load('../src/features/planner/api/replanning.ts', {
    '@shared/api/config': { buildApiUrl: (path, version) => `/${version}${path}` },
    '@shared/api/httpClient': { httpClient: async (url, options) => { calls.push({ url, options }); return preview() } },
  })
  const signal = new AbortController().signal
  const body = { date: '2026-11-09', zoneId: 'Asia/Seoul', delayMinutes: 0 }
  assert.equal((await api.previewDayReplan(body, signal)).snapshotToken, 'server-snapshot')
  await api.applyDayReplan(utils.buildReplanApplyRequest(preview(), [102]))
  assert.equal(calls[0].url, '/v2/plans/replan')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.signal, signal)
  assert.deepEqual(calls[0].options.json, body)
  assert.equal(calls[1].url, '/v2/plans/replan/apply')
  assert.deepEqual(plain(calls[1].options.json.selectedScheduleIds), [102])
  assert.ok(!('spaceId' in calls[1].options.json) && !('projectId' in calls[1].options.json))
})

test('the request carries no space or project, the default delay is 0, and space events leave the preview alone', async () => {
  const sent = []
  const host = harness({ previewApi: async (body) => { sent.push(plain(body)); return preview() } })
  assert.equal(host.render().delay, '0')
  await host.render().loadPreview()
  assert.deepEqual(sent, [{ date: '2026-11-09', zoneId: 'Asia/Seoul', delayMinutes: 0 }])
  assert.ok(!('spaceId' in sent[0]) && !('projectId' in sent[0]))
  host.changeSpaces()
  assert.equal(host.render().preview.snapshotToken, 'server-snapshot')
  assert.deepEqual(plain(host.render().selectedIds), [101, 102])
  assert.equal(host.render().requiresPreview, false)
  assert.equal(host.render().accessDenied, false)
})

test('resource eviction erases independent preview copies immediately', async () => {
  const host = harness()
  await host.render().loadPreview()
  host.evictSchedule(101)
  assert.equal(host.render().preview, null)
  assert.deepEqual(plain(host.render().selectedIds), [])
  assert.equal(host.render().requiresPreview, true)
  assert.equal(host.render().accessDenied, false)
})

test('metadata revision prevents stale preview and apply responses even when no event was delivered', async () => {
  const pendingPreview = deferred()
  const host = harness({ previewApi: () => pendingPreview.promise })
  const loading = host.render().loadPreview()
  host.advanceRevision()
  pendingPreview.resolve(preview())
  await loading
  assert.equal(host.render().preview, null)
  const pendingApply = deferred(), published = []
  const host2 = harness({ applyApi: () => pendingApply.promise, onApplied: (ids) => published.push(ids) })
  await host2.render().loadPreview()
  const applying = host2.render().applySelection()
  host2.advanceRevision()
  pendingApply.resolve({ appliedScheduleIds: [101] })
  await applying
  assert.equal(host2.render().appliedCount, null)
  assert.deepEqual(published, [])
})

test('403/404/410 preview or apply denial removes sensitive proposals and prevents retry until refreshed membership', async () => {
  for (const status of [403, 404, 410]) {
    for (const stage of ['preview', 'apply']) {
      let calls = 0
      const fail = async () => { ++calls; throw new ApiError('이 공간에 접근할 수 없어요.', status) }
      const host = harness(stage === 'preview' ? { previewApi: fail } : { applyApi: fail })
      await host.render().loadPreview()
      if (stage === 'apply') await host.render().applySelection()
      assert.equal(host.render().preview, null)
      assert.deepEqual(plain(host.render().selectedIds), [])
      assert.equal(host.render().accessDenied, true)
      await host.render().loadPreview()
      await host.render().applySelection()
      assert.equal(calls, 1)
    }
  }
})

test('TIME_PINNED has its own label and INDEPENDENT_APPOINTMENT is gone', () => {
  assert.equal(utils.replanReasonLabel('TIME_PINNED'), '고정')
  assert.equal(utils.replanReasonLabel('INDEPENDENT_APPOINTMENT'), '옮길 수 없음')
})

test('reasons are short tags without a period, with a fallback for unknown codes', () => {
  const expected = {
    TIME_PINNED: '고정', RECURRING_SCHEDULE: '반복 일정', IN_PROGRESS: '진행 중', SUSPENDED: '일시정지', COMPLETED: '완료',
    TASK_UNAVAILABLE: '작업을 볼 수 없음', OUTSIDE_TODAY: '오늘 밖', NOT_ASSIGNED_TO_YOU: '다른 담당자', OUTSIDE_PROJECT: '프로젝트 밖',
    OUTSIDE_SPACE: '스페이스 밖', DEADLINE_PASSED: '마감 안에 못 끝냄', PREDECESSOR_NOT_PLACED: '선행 작업이 먼저 놓이지 않음',
    NO_FITTING_SLOT: '남은 시간 부족', SOMETHING_NEW: '옮길 수 없음',
  }
  for (const [reason, label] of Object.entries(expected)) assert.equal(utils.replanReasonLabel(reason), label, reason)
})

// ADR-0037 §10: my schedule linked to a task in another space stays where it is.
const withOutsideSpace = () => {
  const base = preview()
  return { ...base, protectedSchedules: [...base.protectedSchedules,
    { scheduleId: 105, ...relations(5, '다른 스페이스 작업'), title: '다른 스페이스 일정', start: '2026-11-09T05:00:00Z', end: '2026-11-09T05:30:00Z', reason: 'OUTSIDE_SPACE' }] }
}
const loadPanel = (hook) => {
  const dayjs = require('dayjs')
  dayjs.extend(require('dayjs/plugin/utc'))
  dayjs.extend(require('dayjs/plugin/timezone'))
  return load('../src/features/planner/components/DayReplanningPanel.tsx', {
    react: React, 'react/jsx-runtime': require('react/jsx-runtime'), dayjs,
    '../hooks/useDayReplan': hook,
    '../utils/replanning': utils, './DayReplanningPanel.css': {},
    '@shared/components/common/WorkspaceIcon': () => React.createElement('svg', { 'data-icon': 'pin' }),
    '@shared/motion/usePresence': { usePresence: (value) => ({ mounted: Boolean(value), closing: false, value: value || undefined }) },
  }).default
}
const renderPanel = (replan, date = '2026-11-09') => renderToStaticMarkup(React.createElement(
  loadPanel(() => ({ delay: '0', phase: 'idle', selectedIds: [101], appliedCount: null, preview: null, pinning: null, ...replan })),
  { date, zoneId: 'Asia/Seoul', onApplied() {} },
))

test('rendered preview shows the original and new time once each, short reasons and the unplaced group, in the requested timezone', () => {
  const html = renderPanel({ preview: withOutsideSpace() })
  // 일정 1(고름): 왼쪽 칸에 새 시각, 줄 안에는 흐린 원래 시각만.
  assert.match(html, /dateTime="2026-11-09T01:30:00Z">10:30–11:00<\/time>/)
  assert.match(html, /<span>원래 <time dateTime="2026-11-09T01:00:00Z">10:00–10:30<\/time><\/span>/)
  assert.match(html, /<span>기록 기반 길이<\/span>/)
  assert.ok(!html.includes('보정됨'))
  assert.match(html, /<span>마감 안에 못 끝냄<\/span>/)
  assert.match(html, /<h2>못 옮기는 일정 1<\/h2><span>원래 시각에 남아요<\/span>/)
  assert.ok(!html.includes('원래 시간'), 'one noun: 원래 시각')
  assert.match(html, /<p class="day-replan__hint">체크한 일정만 옮겨요<\/p>/)
  assert.match(html, /<h2 id="day-replan-result" tabindex="-1">미리보기<\/h2><span>옮길 일정 2개<\/span>/)
  assert.match(html, /^<section class="day-replan" aria-labelledby="day-replan-result"/, 'the panel is named by its preview heading')
  assert.doesNotMatch(html, /<h3|개 옮김/)
  assert.doesNotMatch(renderPanel({}), /aria-labelledby/, 'no name pointing at a heading that is not there')
  assert.match(html, /<span>스페이스 밖<\/span>/)
  for (const gone of ['변경 전', '변경 후', '바뀜', '시간 보정 설정 반영', '전체 적용이 거절될 수 있어요', '오늘 남은 일정 다시 짜기', '아직 시작하지 않은 일정을', '일정 사이에는 10분', '옮길 수 없음', '스페이스 다시 불러오기'])
    assert.ok(!html.includes(gone), gone)
  assert.doesNotMatch(html, /유지해요\.|[가-힣]\.<\/span>/, 'tags carry no period')
})

test('the apply button names how many it moves; the empty preview says there is nothing to move', () => {
  const html = renderPanel({ preview: preview(), selectedIds: [101, 102] })
  assert.match(html, /<button type="button" class="day-replan__primary"[^>]*>2개 적용<\/button>/)
  assert.doesNotMatch(html.replace(/<span class="sr-only"[^>]*>[^<]*<\/span>/, ''), /개 선택|선택한 변경 적용/, 'the count is only announced, not shown')
  assert.match(renderPanel({ preview: preview(), selectedIds: [] }), />적용<\/button>/)
  assert.match(renderPanel({ preview: preview(), phase: 'apply' }), />적용 중…<\/button>/)
  assert.match(renderPanel({ preview: preview(), phase: 'pin' }), />고정 저장 중…<\/button>/)
  const empty = { ...preview(), changes: [] }
  assert.match(renderPanel({ preview: empty }), /<p class="day-replan__empty">옮길 일정이 없어요<\/p>/)
  assert.match(renderPanel({ phase: 'preview' }), />불러오는 중…<\/button>/)
  assert.match(renderPanel({ preview: preview() }), /role="status">미리보기가 만료됐어요\. 다시 받아 주세요<\/p>/)
  assert.match(renderPanel({ appliedCount: 3 }), /role="status">3개 일정을 옮겼어요<\/p>/)
})

test('the delay input is named "시작까지 여유" with its unit after it, and the date sits quietly in the same row', () => {
  const html = renderPanel({})
  assert.match(html, /<label for="day-replan-delay">시작까지 여유<\/label>/)
  assert.match(html, /<input id="day-replan-delay"[^>]*aria-describedby="day-replan-delay-unit"[^>]*value="0"\/><span id="day-replan-delay-unit">분<\/span>/)
  // 오래 열어 둔 화면(다른 날짜)과 접근할 수 없는 화면의 짧은 안내.
  assert.match(html, /<p class="day-replan__error" role="status">날짜가 바뀌었어요\. 화면을 다시 열어 주세요<\/p>/)
  assert.match(renderPanel({ accessDenied: true }), /이 화면을 쓸 수 없어요\. 새로고침해 주세요<\/p>/)
  assert.match(html, /<button id="day-replan-submit"[^>]*>미리보기<\/button><span class="day-replan__date">11월 9일<\/span>/)
  assert.doesNotMatch(html, /늦어진 시간|\(분\)|<h2/)
})

test('a linked change shows its task title and predecessors; a schedule without a task shows no task line', () => {
  const linked = renderPanel({ preview: preview() })
  assert.match(linked, /<small>작업<\/small> 기획서/)
  assert.match(linked, /<small>작업<\/small> 검토/)
  assert.match(linked, /먼저: 기획서/)
  assert.match(linked, /다음: 검토/)
  // 응답에 없는 작업 id(99)는 제목을 찾지 못해 줄에서 빠진다.
  const stray = preview()
  stray.changes[1].predecessorTaskIds = [1, 99]
  assert.match(renderPanel({ preview: stray }), /먼저: 기획서<\/span>/)

  const solo = preview()
  solo.changes[0] = { ...solo.changes[0], ...relations(null, null) }
  solo.changes[1] = { ...solo.changes[1], ...relations(null, null) }
  solo.unplaced[0] = { ...solo.unplaced[0], ...relations(null, null) }
  const html = renderPanel({ preview: solo })
  assert.doesNotMatch(html, /<small>작업<\/small>|먼저:|다음:/)
  assert.match(html, /일정 1/)
  assert.match(html, /점심 약속/)
  assert.match(html, /마감 일정/)
})

test('an unreadable task shows nothing but a task-less line when its title is unknown', () => {
  const hidden = preview()
  hidden.protectedSchedules[0] = { ...hidden.protectedSchedules[0], ...relations(77, null) }
  const html = renderPanel({ preview: hidden })
  assert.doesNotMatch(html, /<small>작업<\/small> null/)
  assert.match(html, /점심 약속/)
})

test('after a 409 the hook error lists the schedules that must be chosen together', async () => {
  const host = harness({ applyApi: async () => { throw new ApiError(utils.REPLAN_OVERLAP_MESSAGE, 409) } })
  await host.render().loadPreview()
  host.render().toggle(102, false)
  await host.render().applySelection()
  const html = renderPanel({ preview: host.render().preview, error: host.render().error })
  assert.match(html, /함께 골라야 하는 일정: 일정 2/)
})

test('relationTitles finds titles from the response and drops ids it cannot name', () => {
  assert.deepEqual(plain(utils.relationTitles(preview(), [1, 99])), ['기획서'])
  assert.deepEqual(plain(utils.relationTitles(preview(), [2, 1])), ['검토', '기획서'])
  assert.deepEqual(plain(utils.relationTitles(preview(), [])), [])
})

test('companionsFor lists unselected changes whose original span is within 10 minutes of a chosen new span', () => {
  const plan = preview()
  plan.changes = [
    { ...plan.changes[0], scheduleId: 201, beforeStart: '2026-11-09T08:00:00Z', beforeEnd: '2026-11-09T08:30:00Z', afterStart: '2026-11-09T00:30:00Z', afterEnd: '2026-11-09T01:30:00Z' },
    { ...plan.changes[1], scheduleId: 200, beforeStart: '2026-11-09T01:00:00Z', beforeEnd: '2026-11-09T01:30:00Z', afterStart: '2026-11-09T09:00:00Z', afterEnd: '2026-11-09T09:30:00Z' },
    { ...plan.changes[1], scheduleId: 202, beforeStart: '2026-11-09T01:35:00Z', beforeEnd: '2026-11-09T02:00:00Z', afterStart: '2026-11-09T05:00:00Z', afterEnd: '2026-11-09T05:25:00Z' },
    { ...plan.changes[1], scheduleId: 203, beforeStart: '2026-11-09T01:41:00Z', beforeEnd: '2026-11-09T02:00:00Z', afterStart: '2026-11-09T06:00:00Z', afterEnd: '2026-11-09T06:19:00Z' },
  ]
  // 201의 새 구간 00:30–01:30: 200(원래 01:00–01:30)과 202(01:35 시작, 10분 안)는 함께, 203(01:41 시작)은 멀다.
  assert.deepEqual(plain(utils.companionsFor(plan, [201])), [200, 202])
  assert.deepEqual(plain(utils.companionsFor(plan, [201, 200, 202])), [])
  assert.deepEqual(plain(utils.companionsFor(plan, [])), [])
})

test('companionsFor: A moves onto B original; choosing both leaves nothing to add', () => {
  const plan = preview()
  const [a, b] = plan.changes
  plan.changes = [
    { ...a, afterStart: '2026-11-09T00:30:00Z', afterEnd: '2026-11-09T01:30:00Z', beforeStart: '2026-11-09T05:00:00Z', beforeEnd: '2026-11-09T05:30:00Z' },
    { ...b, beforeStart: '2026-11-09T01:00:00Z', beforeEnd: '2026-11-09T01:30:00Z', afterStart: '2026-11-09T02:00:00Z', afterEnd: '2026-11-09T02:30:00Z' },
  ]
  assert.deepEqual(plain(utils.companionsFor(plan, [a.scheduleId])), [b.scheduleId])
  assert.deepEqual(plain(utils.companionsFor(plan, [a.scheduleId, b.scheduleId])), [])
})

test('central cache invalidation removes changed IDs and preserves protected active state and other entries', () => {
  const states = []
  let cursor = 0
  const provider = load('../src/shared/contexts/ScheduleCacheContext.tsx', {
    react: {
      createContext: () => ({ Provider: 'provider' }),
      useEffect() {},
      useState(initial) {
        const index = cursor++
        if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial
        return [states[index], (next) => { states[index] = typeof next === 'function' ? next(states[index]) : next }]
      },
      useRef(initial) {
        const index = cursor++
        if (!(index in states)) states[index] = { current: initial }
        return states[index]
      },
      useCallback: (fn) => fn,
      useMemo: (fn) => fn(),
    },
    'react/jsx-runtime': { jsx: (type, props) => ({ type, props }) },
    '@features/spaces/metadata': { isSpaceUnavailable: () => false, isResourceUnavailable: () => false },
  }).ScheduleCacheProvider
  const render = () => { cursor = 0; return provider({ children: null }).props.value }
  render().upsertSchedule({ id: 101, state: 'NOT_STARTED' })
  render().upsertSchedule({ id: 105, state: 'IN_PROGRESS' })
  render().setActiveSchedule(105)
  const before = render().schedulesById
  render().invalidateSchedules([101])
  const after = render()
  assert.equal(after.schedulesById[101], undefined)
  assert.equal(after.schedulesById[105].state, 'IN_PROGRESS')
  assert.equal(after.activeSchedule.id, 105)
  assert.equal(before[101].state, 'NOT_STARTED')
})

/* ---------------------------------------------------------------- */
/* 미리보기 결과 시간표와 시각 고정 토글.                              */
/* ---------------------------------------------------------------- */

test('the pin API saves timePinned on my own schedule through the personal route, without a version', async () => {
  const calls = []
  const api = load('../src/features/planner/api/replanning.ts', {
    '@shared/api/config': { buildApiUrl: (path, version) => `/${version}${path}` },
    '@shared/api/httpClient': { httpClient: async (url, options) => { calls.push({ url, options }); return { id: 103, timePinned: false } } },
  })
  await api.setScheduleTimePinned(103, false)
  await api.setScheduleTimePinned(101, true)
  assert.equal(calls[0].url, '/v2/schedules/103')
  assert.equal(calls[0].options.method, 'PATCH')
  assert.deepEqual(plain(calls[0].options.json), { timePinned: false })
  assert.deepEqual(plain(calls[1].options.json), { timePinned: true })
})

test('a pin toggle keeps apply off from the click until a new preview arrives, then asks for one', async () => {
  const pin = deferred(), pins = [], changed = []
  let previews = 0, applies = 0
  const host = harness({
    previewApi: async () => { ++previews; return preview() },
    applyApi: async () => { ++applies; return { appliedScheduleIds: [101] } },
    pinApi: (id, value) => { pins.push([id, value]); return pin.promise },
    onApplied: (ids) => changed.push(plain(ids)),
  })
  await host.render().loadPreview()
  assert.equal(host.render().requiresPreview, false)
  const pinning = host.render().setPinned(101, true)
  assert.deepEqual(pins, [[101, true]])
  assert.equal(host.render().requiresPreview, true, 'the old preview can no longer be applied')
  assert.equal(host.render().phase, 'pin')
  assert.deepEqual(plain(host.render().pinning), { scheduleId: 101, timePinned: true })
  await host.render().applySelection()
  await host.render().setPinned(102, true)
  assert.equal(applies, 0, 'no apply while the pin is saving')
  assert.equal(pins.length, 1, 'one pin at a time')
  pin.resolve({ id: 101, timePinned: true })
  await pinning
  assert.equal(previews, 2, 'a new preview is requested right after the pin is saved')
  assert.deepEqual(host.evicted, [101], 'the stale version of the pinned schedule is dropped')
  assert.deepEqual(changed, [[101]], 'the page refreshes the pinned schedule')
  assert.equal(host.render().requiresPreview, false)
  assert.equal(host.render().pinning, null)
  assert.equal(host.render().phase, 'idle')
  await host.render().applySelection()
  assert.equal(applies, 1)
})

test('a failed pin shows the server message and still requires a new preview', async () => {
  let previews = 0
  const host = harness({
    previewApi: async () => { ++previews; return preview() },
    pinApi: async () => { throw new ApiError('일정을 찾을 수 없어요.', 404) },
  })
  await host.render().loadPreview()
  await host.render().setPinned(103, false)
  assert.equal(host.render().error, '일정을 찾을 수 없어요.')
  assert.equal(host.render().requiresPreview, true)
  assert.equal(host.render().pinning, null)
  assert.equal(host.render().phase, 'idle')
  assert.equal(host.render().accessDenied, false, 'a pin failure does not lock the panel')
  assert.equal(previews, 1)
  assert.deepEqual(host.evicted, [])
})

test('the preview reads as a timetable: kept and unchosen schedules at their own time, chosen moves at the new time', () => {
  const plan = preview()
  // 일정 1(101): 01:00→01:30 고름. 일정 2(102): 02:00→02:30 고르지 않음. 점심 약속(103): 03:00 유지.
  const html = renderPanel({ preview: plan, selectedIds: [101] })
  const rows = [...html.matchAll(/<li class="day-replan__row"[^>]*>[\s\S]*?<\/li>/g)].map(([row]) => row)
  assert.equal(rows.length, 3, 'changes and kept schedules; unplaced ones have no time')
  assert.match(rows[0], /<time class="day-replan__slot" dateTime="2026-11-09T01:30:00Z">10:30–11:00<\/time>/)
  assert.match(rows[0], /일정 1/)
  assert.match(rows[0], /data-moved="true"/)
  assert.match(rows[1], /<time class="day-replan__slot" dateTime="2026-11-09T02:00:00Z">11:00–11:30<\/time>/)
  assert.match(rows[1], /일정 2/)
  assert.doesNotMatch(rows[1], /data-moved/)
  assert.match(rows[2], /12:00–13:00/)
  assert.match(rows[2], /점심 약속/)
  assert.doesNotMatch(rows[2], /data-moved/)
  // 고르면 새 시각으로 옮겨 그린다.
  const both = renderPanel({ preview: plan, selectedIds: [101, 102] })
  assert.match(both, /dateTime="2026-11-09T02:30:00Z">11:30–12:00<\/time>/)
})

test('the "시각 고정" toggle shows only where the preview tells its state: off on moves and unplaced, on for TIME_PINNED', () => {
  const plan = withOutsideSpace()
  plan.protectedSchedules.push({ scheduleId: 106, ...relations(null, null), title: '진행 중 회의', start: '2026-11-09T06:00:00Z', end: '2026-11-09T06:30:00Z', reason: 'IN_PROGRESS' })
  const html = renderPanel({ preview: plan, selectedIds: [101, 102] })
  const toggles = [...html.matchAll(/<button type="button" role="switch"[^>]*>/g)].map(([button]) => button)
  const toggleFor = (title) => toggles.find((button) => button.includes(`aria-label="시각 고정: ${title}"`))
  assert.equal(toggles.length, 4, 'two moves, one unplaced, one TIME_PINNED')
  for (const title of ['일정 1', '일정 2', '마감 일정']) {
    assert.ok(toggleFor(title), title)
    assert.match(toggleFor(title), /aria-checked="false"/, title)
  }
  assert.match(toggleFor('점심 약속'), /aria-checked="true"/)
  // 툴팁은 CSS로 그린다. title을 두면 이름(aria-label)에 설명으로 한 번 더 읽힌다.
  for (const toggle of toggles) { assert.match(toggle, /data-tip="시각 고정"/); assert.doesNotMatch(toggle, /title=/) }
  // 다른 이유로 유지한 일정은 고정과 상관없이 그대로라 토글이 없다.
  assert.equal(toggleFor('진행 중 회의'), undefined)
  assert.equal(toggleFor('다른 스페이스 일정'), undefined)
  assert.match(html, /<span>진행 중<\/span>/)
  // 줄마다 글자 없이 핀 아이콘 하나가 제목 줄 끝에 있다.
  assert.doesNotMatch(html, />시각 고정</, 'no repeated "시각 고정" text under each title')
  const movedRow = html.match(/<li class="day-replan__row" id="day-replan-row-101"[\s\S]*?<\/li>/)[0]
  assert.match(movedRow, /<div class="day-replan__head"><label class="day-replan__change">[\s\S]*?<\/label><button type="button" role="switch"[^>]*><svg data-icon="pin"><\/svg><\/button><\/div>/)
  // 고정 때문에 남는 줄은 켜진 핀과 함께, 누르기만 하는 화면에서도 읽히게 "고정" 꼬리표(핀 아이콘)를 보인다.
  const pinnedRow = html.match(/<li class="day-replan__row" id="day-replan-row-103"[\s\S]*?<\/li>/)[0]
  assert.match(pinnedRow, /<p class="day-replan__meta"><span class="day-replan__tag"><svg data-icon="pin"><\/svg>고정<\/span><\/p>/)
  // 저장하는 동안에는 누른 값으로 보이고, 모든 입력과 적용이 꺼진다.
  const saving = renderPanel({ preview: plan, selectedIds: [101, 102], phase: 'pin', requiresPreview: true, pinning: { scheduleId: 101, timePinned: true } })
  const savingToggle = saving.match(/<button type="button" role="switch"[^>]*aria-label="시각 고정: 일정 1"[^>]*>/)[0]
  assert.match(savingToggle, /aria-checked="true"/)
  assert.match(savingToggle, /disabled=""/)
  assert.match(saving.match(/<button type="button" class="day-replan__primary"[^>]*>/)[0], /disabled=""/)
})

test('apply stays off while a new preview is required after a pin', () => {
  const html = renderPanel({ preview: preview(), selectedIds: [101], requiresPreview: true })
  assert.match(html.match(/<button type="button" class="day-replan__primary"[^>]*>/)[0], /disabled=""/)
  const dayjs = require('dayjs')
  const today = dayjs().tz('Asia/Seoul').format('YYYY-MM-DD')
  const fresh = { ...preview(), date: today, plannedAt: new Date().toISOString() }
  const ready = renderPanel({ preview: fresh, selectedIds: [101], requiresPreview: false }, today)
  assert.match(renderPanel({ preview: fresh, selectedIds: [101], requiresPreview: true }, today).match(/<button type="button" class="day-replan__primary"[^>]*>/)[0], /disabled=""/)
  assert.doesNotMatch(ready.match(/<button type="button" class="day-replan__primary"[^>]*>/)[0], /disabled/)
})

test('a linked schedule without a readable title or relations draws no empty task line', () => {
  const hidden = preview()
  hidden.protectedSchedules[0] = { ...hidden.protectedSchedules[0], ...relations(77, null) }
  hidden.unplaced[0] = { ...hidden.unplaced[0], ...relations(78, null) }
  const html = renderPanel({ preview: hidden })
  const row = html.match(/<li class="day-replan__row"[^>]*>(?:(?!<\/li>)[\s\S])*점심 약속[\s\S]*?<\/li>/)[0]
  assert.doesNotMatch(row, /day-replan__task/)
  const unplaced = html.match(/<li><div class="day-replan__head"><span class="day-replan__title">마감 일정<\/span>[\s\S]*?<\/li>/)[0]
  assert.doesNotMatch(unplaced, /day-replan__task/)
})

test('unchecking a move keeps every row in place; only its shown time goes back to the original', () => {
  const plan = preview()
  // 일정 1(101)은 01:00→04:30으로, 일정 2(102)는 02:00→01:30으로 옮겨진다. 점심 약속(103)은 03:00 유지.
  plan.changes[0] = { ...plan.changes[0], afterStart: '2026-11-09T04:30:00Z', afterEnd: '2026-11-09T05:00:00Z' }
  plan.changes[1] = { ...plan.changes[1], afterStart: '2026-11-09T01:30:00Z', afterEnd: '2026-11-09T02:00:00Z' }
  const order = (selectedIds) => [...renderPanel({ preview: plan, selectedIds }).matchAll(/<li class="day-replan__row"[^>]*>[\s\S]*?<\/li>/g)]
    .map(([row]) => [row.match(/day-replan__title">([^<]+)</)[1], row.match(/day-replan__slot"[^>]*>([^<]+)</)[1]])
  const all = order([101, 102])
  assert.deepEqual(all.map(([title]) => title), ['일정 2', '점심 약속', '일정 1'])
  for (const selectedIds of [[101], [102], []])
    assert.deepEqual(order(selectedIds).map(([title]) => title), ['일정 2', '점심 약속', '일정 1'], JSON.stringify(selectedIds))
  // 체크를 빼면 그 줄은 제자리에서 원래 시각을 보인다.
  assert.deepEqual(order([102])[2], ['일정 1', '10:00–10:30'])
  assert.deepEqual(all[2], ['일정 1', '13:30–14:00'])
})

/* ---------------------------------------------------------------- */
/* 최종 검토 고침: 고정 토글의 포커스·알림, 고른 것 유지, 여유 값 유지. */
/* ---------------------------------------------------------------- */

test('a pin round trip announces the result and asks to put focus back on the same schedule once the new preview is in', async () => {
  const pin = deferred()
  const host = harness({ pinApi: () => pin.promise })
  await host.render().loadPreview()
  assert.equal(host.render().pinStatus, null)
  assert.equal(host.render().restoreFocus, null)
  const pinning = host.render().setPinned(101, true)
  // 저장하는 동안에는 입력이 꺼져 있어 포커스를 돌려줄 수 없다.
  assert.equal(host.render().restoreFocus, null)
  assert.equal(host.render().pinStatus, null)
  pin.resolve({})
  await pinning
  assert.equal(host.render().phase, 'idle')
  assert.equal(host.render().preview.snapshotToken, 'server-snapshot')
  assert.equal(host.render().pinStatus, '시각 고정을 켰어요')
  assert.equal(host.render().restoreFocus, 101)
  host.render().focusRestored()
  assert.equal(host.render().restoreFocus, null)
  assert.equal(host.render().pinStatus, '시각 고정을 켰어요', 'the announcement stays after focus is back')

  await host.render().setPinned(103, false)
  assert.equal(host.render().pinStatus, '시각 고정을 껐어요')
  assert.equal(host.render().restoreFocus, 103)
  // 사용자가 새 미리보기를 직접 받으면 지난 알림은 지운다.
  await host.render().loadPreview()
  assert.equal(host.render().pinStatus, null)
})

test('a failed pin announces the failure and still puts focus back on the switch', async () => {
  const host = harness({ pinApi: async () => { throw new ApiError('일정을 찾을 수 없어요.', 404) } })
  await host.render().loadPreview()
  await host.render().setPinned(103, false)
  assert.equal(host.render().pinStatus, '시각 고정을 바꾸지 못했어요')
  assert.equal(host.render().error, '일정을 찾을 수 없어요.')
  assert.equal(host.render().restoreFocus, 103)
})

test('a pin whose follow-up preview is overtaken by a delay change does not pull focus back', async () => {
  const next = deferred()
  let previews = 0
  const host = harness({ previewApi: () => (++previews === 1 ? Promise.resolve(preview()) : next.promise) })
  await host.render().loadPreview()
  const pinning = host.render().setPinned(101, true)
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(host.render().phase, 'preview')
  host.render().changeDelay('15')
  next.resolve(preview())
  await pinning
  assert.equal(host.render().restoreFocus, null, 'the member is typing in the delay input')
})

test('pinFocusTarget picks the same schedule\'s switch, else its row, else the result heading or the preview button', () => {
  const plan = withOutsideSpace()
  assert.equal(utils.pinFocusTarget(plan, 101), 'day-replan-pin-101')
  assert.equal(utils.pinFocusTarget(plan, 104), 'day-replan-pin-104', 'unplaced')
  assert.equal(utils.pinFocusTarget(plan, 103), 'day-replan-pin-103', 'TIME_PINNED')
  assert.equal(utils.pinFocusTarget(plan, 105), 'day-replan-row-105', 'kept for another reason: no switch')
  assert.equal(utils.pinFocusTarget(plan, 999), 'day-replan-result')
  assert.equal(utils.pinFocusTarget(null, 101), 'day-replan-submit', 'no preview: ask for one')
  // 렌더한 패널의 요소가 그 id를 가진다.
  const html = renderPanel({ preview: plan, selectedIds: [101, 102] })
  for (const id of [101, 102, 103, 104])
    assert.match(html, new RegExp(`<button type="button" role="switch"[^>]*id="day-replan-pin-${id}"`), String(id))
  assert.match(html, /<li class="day-replan__row" id="day-replan-row-105" tabindex="-1"/)
  assert.match(html, /<h2 id="day-replan-result" tabindex="-1">미리보기<\/h2>/)
  assert.match(renderPanel({}), /<button id="day-replan-submit"/)
})

test('the panel shows the pin result as a polite status line', () => {
  const html = renderPanel({ preview: preview(), pinStatus: '시각 고정을 켰어요' })
  assert.match(html, /<p class="day-replan__success" role="status">시각 고정을 켰어요<\/p>/)
  assert.doesNotMatch(renderPanel({ preview: preview() }), /시각 고정을 (켰|껐)어요/)
})

test('a pin keeps the moves the member unchecked unchecked in the new preview; a preview asked for by hand selects all again', async () => {
  const host = harness()
  await host.render().loadPreview()
  host.render().toggle(101, false)
  await host.render().setPinned(103, false)
  assert.deepEqual(plain(host.render().selectedIds), [102], 'A stays off, others stay on')
  // 다시 체크하면 그 뒤 고정에서도 고른 채로 남는다.
  host.render().toggle(101, true)
  host.render().toggle(102, false)
  await host.render().setPinned(103, true)
  assert.deepEqual(plain(host.render().selectedIds), [101])
  await host.render().loadPreview()
  assert.deepEqual(plain(host.render().selectedIds), [101, 102], 'a fresh preview starts from everything chosen')
})

test('the delay starts from the value the page kept and reports each change back', async () => {
  const reported = []
  const host = harness({ options: { initialDelay: '45', onDelayChange: (value) => reported.push(value) } })
  assert.equal(host.render().delay, '45')
  host.render().changeDelay('50')
  assert.deepEqual(reported, ['50'])
  assert.equal(harness().render().delay, '0', 'the default stays 0')
})

test('with autoPreview the hook loads a preview on mount with the kept delay; without it nothing is sent', async () => {
  const bodies = []
  const host = harness({ previewApi: async (body) => { bodies.push(body); return preview() }, options: { initialDelay: '15', autoPreview: true } })
  host.render()
  await new Promise((resolve) => setImmediate(resolve))
  assert.deepEqual(plain(bodies), [{ date: '2026-11-09', zoneId: 'Asia/Seoul', delayMinutes: 15 }])
  assert.equal(host.render().preview.snapshotToken, 'server-snapshot')
  assert.deepEqual(plain(host.render().selectedIds), [101, 102])
  let calls = 0
  harness({ previewApi: async () => { ++calls; return preview() } }).render()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 0)
})

test('an unmount during the first preview frees the hook, so a remount (StrictMode) can load again', async () => {
  const first = deferred()
  let calls = 0
  const host = harness({ previewApi: () => { ++calls; return calls === 1 ? first.promise : Promise.resolve(preview()) }, options: { autoPreview: true } })
  host.render()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 1)
  host.unmount()
  await host.render().loadPreview()
  assert.equal(calls, 2, 'the cut-off first request no longer holds the lock')
  first.resolve(preview())
})

test('an unmount before the first preview starts sends nothing', async () => {
  let calls = 0
  const host = harness({ previewApi: async () => { ++calls; return preview() }, options: { autoPreview: true } })
  host.render()
  host.unmount()
  await new Promise((resolve) => setImmediate(resolve))
  assert.equal(calls, 0)
})

test('the panel asks its hook to load the preview on open', () => {
  let received
  const Panel = loadPanel((...args) => {
    received = args[3]
    return { delay: '0', phase: 'idle', selectedIds: [], appliedCount: null, preview: null, pinning: null }
  })
  renderToStaticMarkup(React.createElement(Panel, { date: '2026-11-09', zoneId: 'Asia/Seoul', onApplied() {} }))
  assert.equal(received.autoPreview, true)
})

/* ---------------------------------------------------------------- */
/* 미뤄 둔 지적: 저장 중 잠금, 고정 이벤트 이유, 함께 고르기.          */
/* ---------------------------------------------------------------- */

test('the hook tells the page while an apply or a pin is saving, and only then', async () => {
  const reported = [], pin = deferred(), apply = deferred()
  const host = harness({ pinApi: () => pin.promise, applyApi: () => apply.promise, options: { onBusyChange: (busy) => reported.push(busy) } })
  await host.render().loadPreview()
  assert.ok(!reported.includes(true), 'a preview does not lock the page')
  const pinning = host.render().setPinned(101, true)
  assert.equal(reported.at(-1), true, 'pin saving')
  host.render().changeDelay('30')
  assert.equal(host.render().delay, '0', 'the delay cannot change while the pin is saving')
  pin.resolve({})
  await pinning
  assert.equal(reported.at(-1), false)
  const applying = host.render().applySelection()
  assert.equal(reported.at(-1), true, 'apply saving')
  apply.resolve({ appliedScheduleIds: [101] })
  await applying
  assert.equal(reported.at(-1), false)
})

test('an eviction or unmount during an apply releases the page lock', async () => {
  const reported = []
  const host = harness({ applyApi: () => new Promise(() => {}), options: { onBusyChange: (busy) => reported.push(busy) } })
  await host.render().loadPreview()
  void host.render().applySelection()
  assert.equal(reported.at(-1), true)
  host.evictSchedule(101)
  assert.equal(reported.at(-1), false)
  const other = harness({ applyApi: () => new Promise(() => {}), options: { onBusyChange: (busy) => reported.push(busy) } })
  await other.render().loadPreview()
  void other.render().applySelection()
  assert.equal(reported.at(-1), true)
  other.unmount()
  assert.equal(reported.at(-1), false)
})

test('an apply reports day-replanned; a pin reports its own reason, once', async () => {
  const changed = []
  const host = harness({ onApplied: (ids, reason) => changed.push([plain(ids), reason]) })
  await host.render().loadPreview()
  await host.render().setPinned(103, false)
  assert.deepEqual(changed, [[[103], 'time-pinned']])
  await host.render().applySelection()
  assert.deepEqual(changed, [[[103], 'time-pinned'], [[101], 'day-replanned']])
})

test('companionsFor follows the chain until nothing more must be chosen', () => {
  const plan = preview()
  const base = plan.changes[0]
  plan.changes = [
    // A(301)의 새 구간이 B(302)의 원래 자리를 덮고, B의 새 구간이 C(303)의 원래 자리를 덮는다. D(304)는 멀다.
    { ...base, scheduleId: 301, beforeStart: '2026-11-09T09:00:00Z', beforeEnd: '2026-11-09T09:30:00Z', afterStart: '2026-11-09T01:00:00Z', afterEnd: '2026-11-09T01:30:00Z' },
    { ...base, scheduleId: 302, beforeStart: '2026-11-09T01:00:00Z', beforeEnd: '2026-11-09T01:30:00Z', afterStart: '2026-11-09T03:00:00Z', afterEnd: '2026-11-09T03:30:00Z' },
    { ...base, scheduleId: 303, beforeStart: '2026-11-09T03:00:00Z', beforeEnd: '2026-11-09T03:30:00Z', afterStart: '2026-11-09T05:00:00Z', afterEnd: '2026-11-09T05:30:00Z' },
    { ...base, scheduleId: 304, beforeStart: '2026-11-09T11:00:00Z', beforeEnd: '2026-11-09T11:30:00Z', afterStart: '2026-11-09T12:00:00Z', afterEnd: '2026-11-09T12:30:00Z' },
  ]
  assert.deepEqual(plain(utils.companionsFor(plan, [301])), [302, 303])
  assert.deepEqual(plain(utils.companionsFor(plan, [302])), [303])
  assert.deepEqual(plain(utils.companionsFor(plan, [301, 302, 303])), [])
})

test('the companions are added only to the overlap rejection, matched by its exact server message', async () => {
  assert.equal(utils.REPLAN_OVERLAP_MESSAGE, '고른 변경이 그대로 두는 일정이나 생활 시간과 겹쳐요. 관련 변경을 함께 고르거나 변경 미리보기를 다시 받아 주세요.')
  const other = '이대로 옮기면 선행 작업이 후속 일정보다 늦게 끝나요. 관련 변경을 함께 골라 주세요.'
  const host = harness({ applyApi: async () => { throw new ApiError(other, 409) } })
  await host.render().loadPreview()
  host.render().toggle(102, false)
  await host.render().applySelection()
  assert.equal(host.render().error, other)
})

test('the delay input is off while a pin or an apply is saving', () => {
  const today = require('dayjs')().tz('Asia/Seoul').format('YYYY-MM-DD')
  for (const phase of ['pin', 'apply'])
    assert.match(renderPanel({ phase }, today), /<input id="day-replan-delay"[^>]*disabled=""/, phase)
  assert.doesNotMatch(renderPanel({ phase: 'idle' }, today), /<input id="day-replan-delay"[^>]*disabled=""/)
})

test('an unchecked move, drawn at its original time, says it stays there', () => {
  const html = renderPanel({ preview: preview(), selectedIds: [101] })
  const rows = [...html.matchAll(/<li class="day-replan__row"[^>]*>[\s\S]*?<\/li>/g)].map(([row]) => row)
  const unchecked = rows.find((row) => row.includes('일정 2'))
  const checked = rows.find((row) => row.includes('일정 1'))
  assert.match(unchecked, /원래 시각에 남아요/)
  assert.doesNotMatch(checked, /원래 시각에 남아요/)
})

test('a visually hidden live region announces how many moves are chosen', () => {
  const html = renderPanel({ preview: preview(), selectedIds: [101] })
  assert.match(html, /<span class="sr-only" aria-live="polite">1개 선택<\/span>/)
  assert.match(renderPanel({ preview: preview(), selectedIds: [] }), /<span class="sr-only" aria-live="polite">0개 선택<\/span>/)
  assert.match(html, />1개 적용<\/button>/)
})
