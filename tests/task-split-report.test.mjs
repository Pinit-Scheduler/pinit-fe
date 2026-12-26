import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import { findElement, hookRuntime } from './support/app.mjs'
import { requireFrom } from './support/errors.mjs'

const load = (path, dependencies = {}) => {
  const source = readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName: path,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, { module, exports: module.exports, require: requireFrom(dependencies) })
  return module.exports
}
const labels = load('features/task-split/utils/splitProposalLabels.ts', {
  '@shared/utils/isoDuration': load('shared/utils/isoDuration.ts'),
})
const loadView = (react = React, jsx = jsxRuntime) => ({
  Report: load('features/task-split/components/SplitReportView.tsx', {
    'react/jsx-runtime': jsx, '../utils/splitProposalLabels': labels,
  }).default,
  Name: load('features/task-split/components/ProjectNameLine.tsx', { react, 'react/jsx-runtime': jsx }).default,
})
const report = (over = {}) => ({
  outcome: '발표 자료가 정해져 바로 발표할 수 있다.', purpose: '왜 하는지', change: '무엇이 달라지는지',
  milestones: '1. 초안\n2. 연습', guidelines: '지킬 것', splitReason: '나눈 이유', ...over,
})
const p = (key, selected = true) => ({ key, selected })

test('보고서는 다섯 절을 정한 순서로 보이고 빈 마일스톤은 제목도 뺀다', () => {
  const html = renderToStaticMarkup(React.createElement(loadView().Report, { report: report(), piecesRemoved: false }))
  assert.deepEqual([...html.matchAll(/<h2>(.*?)<\/h2>/g)].map((m) => m[1]), ['목적', '달라지는 것', '마일스톤', '가이드라인', '이렇게 나눈 이유'])
  assert.match(html, /<p>1\. 초안\n2\. 연습<\/p>/, '줄바꿈을 그대로 둔다')
  assert.doesNotMatch(html, /바로 발표할 수 있다/, '성과는 화면 머리에 있다')
  assert.doesNotMatch(html, /조각을 뺐어요/)
  assert.equal(labels.reportSections(report({ milestones: ' ' })).length, 4)
})
test('제안에서 만들기로 한 조각을 뺐을 때만 제안 때 기준이라고 알린다', () => {
  const html = renderToStaticMarkup(React.createElement(loadView().Report, { report: report(), piecesRemoved: true }))
  assert.match(html, /조각을 뺐어요\. 보고서는 제안 때 기준이에요\./)
  const proposal = { pieces: [p('a'), p('b'), p('x', false)] }
  assert.equal(labels.removedFromProposal(proposal, [p('a'), p('b'), p('x', false)]), false)
  assert.equal(labels.removedFromProposal(proposal, [p('a'), p('b', false), p('x', false)]), true)
  assert.equal(labels.removedFromProposal(proposal, [p('a'), p('b'), p('x')]), false, '다시 넣은 것은 뺀 것이 아니다')
})
test('이름을 고치면 원본 줄에 원본 제목이 남는다', () => {
  const proposal = { originalTitle: '큰 일', originalMinutes: 300, originalDueDate: null, expiresAt: 'E' }
  const line = (name) => labels.originLine(proposal, (value) => value, name)
  assert.equal(line(null), '원본 5시간 · E까지 보관')
  assert.equal(line('큰 일'), '원본 5시간 · E까지 보관')
  assert.equal(line('발표 준비'), '원본 “큰 일” 5시간 · E까지 보관')
})

const nameLine = (props) => ({ name: '발표 준비', error: null, disabled: false, onRename: async () => null, ...props })
test('이름 줄은 서버가 준 오류를 그대로 보인다', () => {
  const html = renderToStaticMarkup(React.createElement(loadView().Name, nameLine({ error: '이미 있어요.' })))
  assert.match(html, /<h1[^>]*>발표 준비<\/h1>/)
  assert.match(html, /role="alert"[^>]*>이미 있어요\.</)
  assert.match(html, />이름 고치기</)
})
/** 고치는 칸을 열고 글을 쓴 뒤 저장한다. */
const editing = async (onRename, typed) => {
  const runtime = hookRuntime()
  const { Name } = loadView(runtime.react)
  const render = () => runtime.render(() => Name(nameLine({ onRename })))
  findElement(render(), (el) => el.type === 'button').props.onClick()
  const input = () => findElement(render(), (el) => el.type === 'input')
  if (typed != null) input().props.onChange({ target: { value: typed } })
  await findElement(render(), (el) => el.type === 'form').props.onSubmit({ preventDefault() {} })
  return { input, tree: render }
}
test('받아들인 이름은 칸을 닫고, 거부되면 쓴 이름과 이유를 남긴다', async () => {
  const sent = []
  const ok = await editing(async (name) => { sent.push(name); return null }, '새 이름')
  assert.deepEqual(sent, ['새 이름'])
  assert.ok(!ok.input())
  const refused = await editing(async () => '이미 있어요.', '겹침')
  assert.equal(refused.input().props.value, '겹침')
  assert.equal(refused.input().props['aria-invalid'], true)
  assert.ok(findElement(refused.tree(), (el) => el.props?.role === 'alert' && el.props.children === '이미 있어요.'))
  const offline = await editing(async () => undefined, '새 이름')
  assert.equal(offline.input().props.value, '새 이름', '확인하지 못했으면 쓰던 이름을 둔다')
})
test('바꾸지 않은 이름은 보내지 않는다', async () => {
  let sent = 0
  const same = await editing(async () => { sent += 1; return null }, null)
  assert.equal(sent, 0)
  assert.ok(!same.input())
})
test('고치는 칸이 열려 있는 동안을 알려 저장하지 않은 이름으로 만들지 않게 한다', () => {
  const runtime = hookRuntime()
  const { Name } = loadView({ ...runtime.react, useEffect: (run) => void run() })
  const seen = []
  const render = () => runtime.render(() => Name(nameLine({ onEditing: (open) => seen.push(open) })))
  findElement(render(), (el) => el.type === 'button').props.onClick()
  render()
  assert.equal(seen.at(-1), true)
  findElement(render(), (el) => el.type === 'button' && el.props.children === '취소').props.onClick()
  render()
  assert.equal(seen.at(-1), false)
})
test('확인을 기다리는 동안에는 Esc로 닫지 않는다. 닫으면 취소한 이름이 뒤늦게 반영된다', () => {
  const runtime = hookRuntime()
  const { Name } = loadView(runtime.react)
  let disabled = false
  const render = () => runtime.render(() => Name(nameLine({ disabled })))
  findElement(render(), (el) => el.type === 'button').props.onClick()
  const input = () => findElement(render(), (el) => el.type === 'input')
  const esc = () => input().props.onKeyDown({ key: 'Escape', nativeEvent: { isComposing: false } })
  disabled = true
  esc()
  assert.ok(input(), '아직 열려 있다')
  disabled = false
  esc()
  assert.ok(!input())
})
test('이름에 고칠 이유가 있으면 칸을 열어도 이유가 남고, 글을 바꾸면 사라진다', () => {
  const runtime = hookRuntime()
  const { Name } = loadView(runtime.react)
  const render = () => runtime.render(() => Name(nameLine({ error: '이미 있어요.' })))
  findElement(render(), (el) => el.type === 'button').props.onClick()
  const input = () => findElement(render(), (el) => el.type === 'input')
  const alert = () => findElement(render(), (el) => el.props?.role === 'alert')
  assert.equal(input().props['aria-invalid'], true)
  assert.equal(alert().props.children, '이미 있어요.')
  input().props.onChange({ target: { value: '다른 이름' } })
  assert.ok(!alert())
  assert.equal(input().props['aria-invalid'], false)
})
