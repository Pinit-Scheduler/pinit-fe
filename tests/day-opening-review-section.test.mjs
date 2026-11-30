import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import vm from 'node:vm'
import React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { createRequire } from 'node:module'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'
import { loadModules } from './support/mocks.mjs'

const require = createRequire(import.meta.url)
const modules = loadModules()
const labels = modules('src/features/day-opening/model/labels.ts')
const format = modules('src/features/day-opening/model/format.ts')

const render = (state) => {
  const source = readFileSync(
    new URL('../src/features/day-opening/components/CommitmentReviewSection.tsx', import.meta.url),
    'utf8',
  )
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: requireFrom({
      'react/jsx-runtime': require('react/jsx-runtime'),
      '@shared/components/common': { StatusPanel: ({ title }) => React.createElement('div', null, title) },
      '@shared/hooks/useRevalidatingQuery': { default: () => state },
      '@features/calibration/api/calibration': { fetchWeeklyReview: async () => ({}) },
      '../model/format': format,
      '../model/today': modules('src/features/day-opening/model/today.ts'),
      '../model/labels': labels,
      './commitment-review.css': {},
    }),
  })
  return renderToStaticMarkup(React.createElement(module.exports.default, { weekStart: '2026-11-23' }))
}

const commitments = {
  openedDays: 3, longestStreak: 2, items: 5, met: 2, partly: 1, notMet: 1, unknown: 1, deferred: 1,
  plannedMinutes: 120, actualMinutes: 150, actualUnknown: 2, misses: [],
}

test('다짐 회고는 commitments가 없거나 읽는 중이거나 실패하면 아무것도 그리지 않는다', () => {
  assert.equal(render({ isInitialLoading: true }), '')
  assert.equal(render({ error: 'x', data: undefined }), '')
  assert.equal(render({ data: {} }), '')
  const html = render({ data: { commitments } })
  assert.ok(html.includes('다짐 회고'))
  assert.ok(html.includes('하루를 연 날 3/7일'))
})

test('회고의_할_일_없는_항목', () => {
  const misses = [
    { date: '2026-11-24', taskId: null, scheduleId: 50, plannedStart: '2026-11-24T01:00:00Z', taskTitle: '주간 회의', outcome: 'PARTLY', doneCondition: null },
    { date: '2026-11-24', taskId: 4, scheduleId: null, plannedStart: null, taskTitle: '보고서', outcome: 'NOT_MET', doneCondition: '3쪽' },
  ]
  const html = render({ data: { commitments: { ...commitments, misses } } })
  assert.ok(html.includes('11/24 주간 회의'))
  assert.ok(html.includes('11/24 보고서'))
  assert.ok(!html.includes('조건: null'))
})
