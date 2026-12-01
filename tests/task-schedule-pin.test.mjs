import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import dayjs from 'dayjs'
import { hookRuntime, findElement } from './support/app.mjs'

// 작업에서 일정을 만들 때도 같은 규칙이다: 시각을 직접 고르거나 바꿔야 시각 고정이 켜진다.
const load = () => {
  const runtime = hookRuntime()
  const submitted = []
  const source = readFileSync(new URL('../src/features/tasks/components/TaskScheduleModal.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  const element = (type, props) => ({ type, props })
  const stubs = {
    react: { ...runtime.react, useId: () => 'id' },
    'react/jsx-runtime': { jsx: element, jsxs: element },
    '@shared/components/common/WorkspaceIcon': { default: () => null },
    '@shared/components/common/Modal': { default: ({ children }) => children },
    '@shared/motion': { usePresence: (value) => ({ mounted: Boolean(value), closing: false }) },
    dayjs: { default: dayjs },
    '@shared/utils/datetime': { toApiDateTimeWithZone: (date) => ({ dateTime: date.toISOString(), zoneId: 'UTC' }) },
    '@features/spaces/conflicts': { conflictMessage: () => '', conflictReloadedMessage: () => '', isEditConflict: () => false },
    '@shared/api/errorMessage': { getRequestFailureMessage: (_e, fallback) => fallback },
  }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: (name) => {
      if (name.endsWith('.css')) return {}
      assert.ok(name in stubs, name)
      return stubs[name]
    },
  })
  const props = { isOpen: true, onClose() {}, onSubmit: async (payload) => { submitted.push(payload) } }
  const render = () => runtime.render(module.exports.default, props)
  const submit = async () => {
    const form = findElement(render(), (node) => node.type === 'form')
    await form.props.onSubmit({ preventDefault() {} })
  }
  const input = () => findElement(render(), (node) => node.props?.type === 'datetime-local')
  const toggle = () => findElement(render(), (node) => node.props?.id === 'id-timePinned')
  return { submitted, submit, input, toggle, render }
}

test('a task schedule made without touching the start time is not pinned', async () => {
  const h = load()
  await h.submit()
  assert.equal(h.submitted[0].timePinned, false)
  assert.equal(h.toggle().props['aria-pressed'], false)
})

test('choosing the start time pins it, and the toggle can turn it off again', async () => {
  const h = load()
  h.input().props.onChange({ target: { value: '2026-11-30T14:00' } })
  assert.equal(h.toggle().props['aria-pressed'], true)
  await h.submit()
  assert.equal(h.submitted[0].timePinned, true)
  h.toggle().props.onClick()
  await h.submit()
  assert.equal(h.submitted[1].timePinned, false)
})

test('the toggle is named by its label and described by its hint, with ids from one base', () => {
  const h = load()
  const tree = h.render()
  const toggle = h.toggle()
  const labelId = toggle.props['aria-labelledby']
  const hintId = toggle.props['aria-describedby']
  assert.equal(labelId, 'id-timePinned-label')
  assert.equal(hintId, 'id-timePinned-hint')
  const label = findElement(tree, (node) => node.props?.id === labelId)
  const hint = findElement(tree, (node) => node.props?.id === hintId)
  const [icon, text] = label.props.children
  assert.equal(icon.props.name, 'pin', 'the label starts with the pin icon')
  assert.equal(text, '시각 고정')
  assert.equal(hint.props.children, '자동 배치가 옮기지 않아요. 시작 시각을 바꾸면 저절로 켜져요')
})
