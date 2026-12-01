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
const dayjs = require('dayjs')
dayjs.extend(require('dayjs/plugin/utc'))
dayjs.extend(require('dayjs/plugin/timezone'))

const read = (path) => readFileSync(new URL('../src/' + path, import.meta.url), 'utf8')
const load = (path, dependencies = {}, globals = {}) => {
  const { outputText } = ts.transpileModule(read(path), {
    fileName: path,
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      esModuleInterop: true,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    console,
    Error,
    Map,
    Set,
    Promise,
    require: requireFrom(dependencies),
    ...globals,
  })
  return module.exports
}

const linkClick = load('shared/routing/linkClick.ts')

test('a plain click on a surface link opens the surface; modified clicks keep the link', () => {
  const opened = []
  const handler = linkClick.surfaceLinkClick((path) => opened.push(path), '/app/tasks/7')
  const click = (extra = {}) => {
    const event = { button: 0, defaultPrevented: false, metaKey: false, altKey: false, ctrlKey: false, shiftKey: false, ...extra, prevented: false }
    event.preventDefault = () => { event.prevented = true }
    handler(event)
    return event.prevented
  }
  assert.equal(click(), true)
  assert.deepEqual(opened, ['/app/tasks/7'])
  for (const modifier of [{ metaKey: true }, { ctrlKey: true }, { shiftKey: true }, { altKey: true }, { button: 1 }, { defaultPrevented: true }])
    assert.equal(click(modifier), false)
  assert.equal(opened.length, 1)
})

/* ---------------------------------------------------------------- */
/* Replanning markup.                                                */
/* ---------------------------------------------------------------- */

test('a replaced replanning preview stays for its exit, inert and hidden from assistive tech', () => {
  const utils = load('features/planner/utils/replanning.ts')
  const preview = {
    spaceId: null, projectId: null, date: '2026-11-10', zoneId: 'UTC', delayMinutes: 0, plannedAt: new Date().toISOString(),
    changes: [101, 102].map((scheduleId, index) => ({
      scheduleId, taskId: index + 1, taskTitle: `작업 ${index + 1}`, predecessorTaskIds: [], successorTaskIds: [], title: `이동 ${index + 1}`,
      beforeStart: '2026-11-10T01:00:00Z', beforeEnd: '2026-11-10T01:30:00Z',
      afterStart: '2026-11-10T01:30:00Z', afterEnd: '2026-11-10T02:00:00Z',
    })),
    protectedSchedules: [], unplaced: [],
  }
  const render = (closing) => {
    const panel = load('features/planner/components/DayReplanningPanel.tsx', {
      react: React, 'react/jsx-runtime': require('react/jsx-runtime'), dayjs,
      '@shared/motion/usePresence': { usePresence: (value) => ({ mounted: true, closing, value: value ?? { preview, selectedIds: [101] } }) },
      '../hooks/useDayReplan': () => ({ delay: '0', preview: closing ? null : preview, phase: 'idle', selectedIds: closing ? [] : [101],
        appliedCount: null, pinning: null, requiresPreview: false, accessDenied: false, error: null }),
      '../utils/replanning': utils, './DayReplanningPanel.css': {},
      '@shared/components/common/WorkspaceIcon': () => null,
    }).default
    return renderToStaticMarkup(React.createElement(panel, { date: dayjs().tz('UTC').format('YYYY-MM-DD'), zoneId: 'UTC', onApplied() {} }))
  }
  const open = render(false)
  assert.match(open, /<div class="day-replan__preview">/)
  assert.match(open, /style="--replan-stagger:1"/)
  const leaving = render(true)
  assert.match(leaving, /class="day-replan__preview" data-state="closing" inert="" aria-hidden="true"/)
  // The leaving preview keeps the selection it had instead of unchecking mid-fade.
  assert.match(leaving, /<input type="checkbox" checked=""/)
})

