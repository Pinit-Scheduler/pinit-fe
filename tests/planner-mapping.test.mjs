import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'

const loadModule = (relativePath, dependencies = {}) => {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: (name) => {
      assert.ok(name in dependencies, `Unexpected dependency: ${name}`)
      return dependencies[name]
    },
  })
  return module.exports
}

const duration = loadModule('../src/shared/utils/isoDuration.ts')

// vm 컨텍스트의 객체는 다른 realm이라 deepStrictEqual 전에 평범한 값으로 옮긴다.
const plain = (value) => JSON.parse(JSON.stringify(value))

test('ISO-8601 durations from the server parse to whole minutes', () => {
  const cases = {
    PT45M: 45,
    PT1H: 60,
    PT1H30M: 90,
    PT24H: 1440,
    PT0S: 0,
    PT90S: 1,
    'PT1H0M30S': 60,
    P1D: 1440,
    P1DT2H: 1560,
    pt15m: 15,
  }
  for (const [value, minutes] of Object.entries(cases)) {
    assert.equal(duration.parseIsoDurationMinutes(value), minutes, value)
  }
  for (const invalid of ['', 'P', 'PT', '45', '01:00:00', 'PT-5M', 'P1W', null, undefined]) {
    assert.equal(duration.parseIsoDurationMinutes(invalid), null, String(invalid))
  }
})

test('minutes format to ISO-8601 for requests and to Korean labels for display', () => {
  assert.equal(duration.minutesToIsoDuration(0), 'PT0S')
  assert.equal(duration.minutesToIsoDuration(45), 'PT45M')
  assert.equal(duration.minutesToIsoDuration(60), 'PT1H')
  assert.equal(duration.minutesToIsoDuration(90), 'PT1H30M')
  assert.equal(duration.minutesToIsoDuration(1440), 'PT24H')
  for (const minutes of [5, 15, 45, 90, 125, 1440]) {
    assert.equal(duration.parseIsoDurationMinutes(duration.minutesToIsoDuration(minutes)), minutes, 'round trip')
  }

  assert.equal(duration.formatMinutesLabel(0), '0분')
  assert.equal(duration.formatMinutesLabel(45), '45분')
  assert.equal(duration.formatMinutesLabel(120), '2시간')
  assert.equal(duration.formatMinutesLabel(90), '1시간 30분')
  assert.equal(duration.formatIsoDurationLabel('PT3H'), '3시간')
  assert.equal(duration.formatIsoDurationLabel('nope'), null)
})

test('duration inputs follow the server range and treat blank as "not entered"', () => {
  assert.deepEqual(plain(duration.parseDurationInput('')), { kind: 'empty' })
  assert.deepEqual(plain(duration.parseDurationInput('  ')), { kind: 'empty' })
  assert.deepEqual(plain(duration.parseDurationInput('45')), { kind: 'value', minutes: 45 })
  assert.deepEqual(plain(duration.parseDurationInput('5')), { kind: 'value', minutes: 5 })
  assert.deepEqual(plain(duration.parseDurationInput('1440')), { kind: 'value', minutes: 1440 })
  assert.deepEqual(plain(duration.parseDurationInput('0', { zeroIsEmpty: true })), { kind: 'empty' })
  for (const invalid of ['0', '4', '1441', '1.5', '-5', 'abc']) {
    assert.equal(duration.parseDurationInput(invalid).kind, 'invalid', invalid)
  }
})

test('date keys from the URL are accepted only when they are real calendar dates', () => {
  const dateKey = loadModule('../src/shared/utils/dateKey.ts')
  assert.deepEqual(plain(dateKey.parseDateKey('2026-10-27')), { year: 2026, month: 10, day: 27 })
  assert.deepEqual(plain(dateKey.parseDateKey('2028-02-29')), { year: 2028, month: 2, day: 29 })
  for (const invalid of ['2026-02-29', '2026-13-01', '2026-10-32', '2026-1-5', '20261027', '2026-10-27T00:00', '', null, undefined]) {
    assert.equal(dateKey.parseDateKey(invalid), null, String(invalid))
  }
})
