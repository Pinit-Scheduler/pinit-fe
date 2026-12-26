import assert from 'node:assert/strict'
import { test } from 'node:test'
import { setup } from './support/mocks.mjs'

// 보고서 스위치(ADR-0048)가 켜진 서버처럼 답하는지 본다. 문구는 서버 CategoryErrorMessages·SplitErrorMessages와 같다.
const on = () => {
  const mocks = setup()
  mocks.split.mockSplitSettings.reportEnabled = true
  const id = mocks.split.mockSplitFixtures.ready.requestId
  return {
    ...mocks,
    id,
    detail: async () => (await mocks.api(`/v2/task-splits/${id}`)).body,
    post: (action, body) => mocks.api(`/v2/task-splits/${id}/${action}`, 'POST', body),
    projects: async () => (await mocks.api('/v2/projects')).body,
  }
}

test('꺼져 있으면 보고서도 프로젝트도 없다', async () => {
  const { api, split } = setup()
  const id = split.mockSplitFixtures.ready.requestId
  const { proposal, check } = (await api(`/v2/task-splits/${id}`)).body
  assert.equal('report' in proposal, false)
  assert.equal('project' in check, false)
  const applied = await api(`/v2/task-splits/${id}/apply`, 'POST', { pieces: proposal.pieces })
  assert.equal(applied.status, 200)
  assert.equal('projectId' in applied.body, false)
  assert.equal((await api('/v2/task-splits/summary')).body.reportEnabled, false)
})

test('켜져 있으면 보고서와 이름 검사가 오고 넓은 안내에 다시 동의받는다', async () => {
  const h = on()
  h.split.mockSplitSettings.previouslyConsented = true
  const summary = (await h.api('/v2/task-splits/summary')).body
  assert.equal(summary.reportEnabled, true)
  assert.deepEqual(summary.consent, { currentVersion: '2', consented: false, renewal: true, provider: 'Anthropic' })
  assert.equal((await h.api('/v2/task-splits/consent', 'PUT', { disclosureVersion: '1' })).body.split.currentDisclosureVersion, '2')
  assert.equal((await h.api('/v2/task-splits/consent', 'PUT', { disclosureVersion: '2' })).status, 200)
  assert.equal((await h.api('/v2/task-splits/summary')).body.consent.renewal, false)
  const { proposal, check } = await h.detail()
  assert.deepEqual(Object.keys(proposal.report), ['outcome', 'purpose', 'change', 'milestones', 'guidelines', 'splitReason'])
  assert.deepEqual(check.project, { name: proposal.originalTitle, nameMax: 80, error: null })
})

test('이름의 길이와 겹침을 고칠 곳에 세고 만들기를 막는다', async () => {
  const h = on()
  const { proposal } = await h.detail()
  const spaceId = (await h.detail()).request.spaceId
  const taken = (await h.projects()).find((project) => project.spaceId === spaceId)
  const check = async (projectName) => (await h.post('check', { pieces: proposal.pieces, projectName })).body
  assert.equal((await check('  새 이름  ')).project.name, '새 이름')
  const clash = await check(taken.name)
  assert.equal(clash.project.error, '이 스페이스에 같은 이름의 프로젝트가 이미 있어요. 다른 이름을 입력해 주세요.')
  assert.equal(clash.problemCount, 1)
  assert.equal(clash.canApply, false)
  assert.equal(clash.cannotApplyReason, 'HAS_PROBLEMS')
  assert.equal((await check(' ')).project.error, '프로젝트 이름은 1~80자로 입력해 주세요.')
  assert.equal((await check('가'.repeat(81))).problemCount, 1)
  const refused = await h.post('apply', { pieces: proposal.pieces, projectName: taken.name })
  assert.equal(refused.status, 422)
  assert.equal(refused.body.code, 'SPLIT_INVALID_PIECES')
  assert.equal(refused.body.split.check.project.error, clash.project.error)
  await h.api(`/v2/projects/${taken.id}?expectedVersion=${taken.version}`, 'DELETE')
  assert.match((await check(taken.name)).project.error, /^휴지통에 있는 프로젝트와 이름이 같아요/)
})

test('만들면 보고서가 성과와 계획이 되고 되돌리면 프로젝트도 사라진다', async () => {
  const h = on()
  const { proposal } = await h.detail()
  const before = (await h.projects()).length
  const applied = (await h.post('apply', { pieces: proposal.pieces, projectName: '온보딩 새 흐름' })).body
  const project = (await h.projects()).find((item) => item.id === applied.projectId)
  assert.equal(project.name, '온보딩 새 흐름')
  assert.equal(project.outcome, proposal.report.outcome)
  assert.match(project.plan, /^목적\n[\s\S]+\n\n이렇게 나눈 이유\n/)
  const piece = (await h.api(`/v2/workspace/tasks/${applied.created[0].taskId}`)).body
  assert.equal(piece.projectId, project.id)
  assert.equal((await h.post('undo-apply')).status, 200)
  assert.equal((await h.projects()).length, before)
  assert.equal((await h.detail()).request.status, 'READY')
  assert.equal((await h.post('apply', { pieces: proposal.pieces, projectName: '온보딩 새 흐름' })).status, 200, '같은 이름으로 다시 만들 수 있다')
})

test('프로젝트를 고쳤거나 다른 작업이 들어왔으면 되돌리지 않는다', async () => {
  const changed = on()
  const first = (await changed.post('apply', { pieces: (await changed.detail()).proposal.pieces })).body
  const made = (await changed.projects()).find((item) => item.id === first.projectId)
  const edited = await changed.api(`/v2/projects/${made.id}`, 'PATCH', { plan: '고친 계획', expectedVersion: made.version })
  assert.equal(edited.body.plan, '고친 계획')
  assert.equal(edited.body.outcome, made.outcome)
  assert.equal((await changed.post('undo-apply')).body.split.undoReason, 'PROJECT_CHANGED')

  const joined = on()
  const second = (await joined.post('apply', { pieces: (await joined.detail()).proposal.pieces })).body
  joined.state.placementOf('task', joined.split.mockSplitFixtures.free.taskId).projectId = second.projectId
  assert.equal((await joined.post('undo-apply')).body.split.undoReason, 'PROJECT_NOT_EMPTY')
})
