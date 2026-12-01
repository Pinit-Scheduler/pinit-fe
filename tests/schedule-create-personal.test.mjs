import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { requireFrom } from './support/errors.mjs'
import { hookRuntime } from './support/app.mjs'

// 일정은 개인 것이고 어느 스페이스에도 속하지 않는다. 일정 추가 화면은 폼이 무엇을 들고 있든
// 스페이스·프로젝트·담당자를 보내지 않는다. 서버는 위치 없는 일정을 만든 사람의 것으로 둔다.

const plain = (value) => JSON.parse(JSON.stringify(value))

const createHarness = () => {
  const created = []
  const series = []
  const toasts = []
  const events = []
  const closed = []
  const ScheduleForm = () => null
  const dependencies = {
    'react/jsx-runtime': {
      jsx: (type, props) => ({ type, props }),
      jsxs: (type, props) => ({ type, props }),
    },
    react: { useMemo: (factory) => factory() },
    'react-router-dom': { useLocation: () => ({ state: null, search: '' }) },
    '@shared/routing/RouteSurface': {
      useRouteSurfaceNavigation: () => ({ complete: (path) => closed.push(path) }),
    },
    '../../components/ScheduleForm': { default: ScheduleForm },
    '@shared/utils/datetime': {
      getDisplayZoneId: () => 'Asia/Seoul',
      getTodayWithOffset: () => ({ hour: () => 9 }),
      toApiDateTimeWithZone: (date) => ({ dateTime: date, zoneId: 'Asia/Seoul' }),
      toDisplayDayjs: () => ({ format: () => '09:00', isValid: () => true }),
    },
    '../../api/schedules': {
      createSchedule: async (payload) => {
        created.push(payload)
        return { id: 9 }
      },
    },
    '@contexts/ToastContext': { useToast: () => ({ addToast: (...args) => toasts.push(args) }) },
    '@contexts/TimePreferencesContext': { useTimePreferences: () => ({ offsetMinutes: 540 }) },
    '@shared/utils/events': { dispatchScheduleChanged: (detail) => events.push(detail) },
    '@shared/utils/isoDuration': {
      minutesToIsoDuration: (minutes) => `PT${minutes}M`,
      parseDurationInput: (text) => (text ? { kind: 'value', minutes: Number(text) } : { kind: 'empty' }),
    },
    './ScheduleFormPage.css': {},
    '@features/recurrence/api/recurrences': {
      createRecurrence: async (payload) => {
        series.push(payload)
        return { id: 4 }
      },
    },
    '@features/recurrence/utils/recurrenceRules': {
      mapRecurrenceServerErrors: () => ({}),
      toRule: (rule) => rule,
    },
    '@shared/api/httpClient': { ApiError: class ApiError extends Error {} },
    '@shared/api/errorMessage': { getRequestFailureMessage: (error, fallback) => fallback },
    '@shared/utils/dateKey': { parseDateKey: () => null },
  }
  const source = readFileSync(
    new URL('../src/features/schedules/pages/form/ScheduleCreatePage.tsx', import.meta.url),
    'utf8',
  )
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: {
      module: ts.ModuleKind.CommonJS,
      target: ts.ScriptTarget.ES2022,
      jsx: ts.JsxEmit.ReactJSX,
    },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    URLSearchParams,
    console: { error() {} },
    // 스페이스 저장소(@features/spaces/store)나 기본 소속 훅을 다시 불러오면 여기서 실패한다:
    // 일정 추가 화면은 스페이스를 알 필요가 없다.
    require: requireFrom(dependencies),
  })
  const findForm = (node) => {
    if (!node || typeof node !== 'object') return null
    if (node.type === ScheduleForm) return node
    const children = [node.props?.children].flat(Infinity)
    for (const child of children) {
      const found = findForm(child)
      if (found) return found
    }
    return null
  }
  const form = () => findForm(module.exports.default())
  return { created, series, toasts, events, closed, form }
}

// 폼이 들고 있을 수 있는 가장 나쁜 값: 팀 스페이스, 그 프로젝트, 다른 사람.
const teamValues = {
  title: '산책',
  description: '한강',
  date: '2026-11-26T09:00:00',
  scheduleType: 'QUICK_TASK',
  plannedDurationMinutes: '',
  spaceId: 31,
  categoryId: 88,
  assigneeId: 9,
}
const rule = { frequency: 'DAILY', startDate: '2026-11-26' }

test('a new schedule names no space, project or assignee, whatever the form holds', async () => {
  const h = createHarness()
  const form = h.form()
  assert.equal(form.props.initialValues, undefined, 'the form starts from nothing but an optional date')

  await form.props.onSubmit(teamValues, null)
  assert.equal(h.created.length, 1)
  for (const key of ['spaceId', 'projectId', 'assigneeId'])
    assert.equal(Object.hasOwn(h.created[0], key), false, `${key} is not sent: a schedule belongs to no space`)
  assert.deepEqual(plain(h.created[0]), {
    title: '산책',
    description: '한강',
    date: { dateTime: '2026-11-26T09:00:00', zoneId: 'Asia/Seoul' },
    scheduleType: 'QUICK_TASK',
    timePinned: false,
  })
  assert.deepEqual(h.closed, ['/app/schedules'])
  assert.deepEqual(h.toasts, [])
})

test('a new recurring schedule follows the same rule', async () => {
  const h = createHarness()
  await h.form().props.onSubmit(teamValues, rule)
  assert.equal(h.created.length, 0)
  assert.equal(h.series.length, 1)
  assert.equal(h.series[0].mode, 'FIXED')
  for (const key of ['spaceId', 'projectId', 'assigneeId'])
    assert.equal(Object.hasOwn(h.series[0], key), false, `${key} is not sent`)
  assert.deepEqual(h.closed, ['/app/schedules'])
})

test('a new schedule sends the pin the form holds, and false when the form says nothing', async () => {
  const h = createHarness()
  const form = h.form()
  await form.props.onSubmit({ ...teamValues, timePinned: true }, null)
  await form.props.onSubmit({ ...teamValues, timePinned: false }, null)
  await form.props.onSubmit(teamValues, null)
  assert.deepEqual(h.created.map((payload) => payload.timePinned), [true, false, false])
})

// The pin follows the start-time input: a direct change turns it on in the same call, nothing else does.
const loadFormHook = () => {
  const source = readFileSync(new URL('../src/features/schedules/hooks/useScheduleForm.ts', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  })
  const module = { exports: {} }
  const runtime = hookRuntime()
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: requireFrom({
      react: runtime.react,
      '@shared/utils/datetime': { getTodayWithOffset: () => ({ minute: () => ({ second: () => ({ toDate: () => new Date('2026-11-26T09:00:00Z') }) }) }) },
      '@shared/utils/isoDuration': { parseDurationInput: () => ({ kind: 'empty' }) },
      '@contexts/TimePreferencesContext': { useTimePreferences: () => ({ offsetMinutes: 540 }) },
    }),
  })
  return (options) => runtime.render(() => module.exports.default(options))
}

test('only a direct change of the start time turns the pin on; prefill and other fields leave it', () => {
  const render = loadFormHook()
  let form = render({ initialValues: { title: 'a', timePinned: false } })
  assert.equal(form.values.timePinned, false, 'a fresh form is not pinned')
  form.onChange('title', 'b')
  form.onChange('plannedDurationMinutes', '45')
  form = render({})
  assert.equal(form.values.timePinned, false, 'other fields never pin')
  form.onChange('date', new Date('2026-11-26T10:00:00Z'))
  form = render({})
  assert.equal(form.values.timePinned, true, 'the date change pins in the same call')
  form.onChange('timePinned', false)
  form = render({})
  assert.equal(form.values.timePinned, false, 'the user can turn it off before saving')
  form.reset({ title: 'x', timePinned: true })
  assert.equal(render({}).values.timePinned, true, 'a prefilled pin is kept as given')
})

/** ScheduleForm with a stubbed form hook. `values.value` is what the form hook holds. */
const loadScheduleForm = (props = {}) => {
  const runtime = hookRuntime()
  const values = { value: { title: '', description: '', date: new Date('2026-11-26T09:00:00Z'), scheduleType: 'DEEP_WORK', timePinned: true } }
  const changes = []
  const source = readFileSync(new URL('../src/features/schedules/components/ScheduleForm.tsx', import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  const element = (type, props) => ({ type, props })
  const stubs = {
    react: { ...runtime.react, useId: () => 'f' },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'fragment' },
    dayjs: { default: () => ({ utc: () => ({ utcOffset: () => ({ format: () => '2026-11-26T18:00' }) }) }) },
    '@shared/routing/RouteSurface': { useRouteSurfaceNavigation: () => ({ close() {} }), RouteSurfaceActions: () => null },
    '@shared/components/common/WorkspaceIcon': { default: () => null },
    '../hooks/useScheduleForm': {
      default: () => ({
        values: values.value,
        errors: {},
        isSubmitting: false,
        onChange: (key, value) => changes.push([key, value]),
        validate: () => true,
        setSubmitting() {},
        reset() {},
      }),
    },
    '@contexts/TimePreferencesContext': { useTimePreferences: () => ({ offsetMinutes: 540 }) },
    '@features/recurrence/components/RecurrenceRuleFields': { default: () => null },
    '@features/recurrence/utils/recurrenceRules': { defaultRuleDraft: () => ({ frequency: 'DAILY' }), validateRuleDraft: () => ({}) },
    '@shared/utils/datetime': { getTodayWithOffset: () => ({ format: () => '' }), toDateKey: () => '' },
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
  const find = (node, match) => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean) ?? null
    if (match(node)) return node
    return find(node.props?.children, match)
  }
  const render = () => runtime.render(module.exports.default, props)
  const toggle = () => find(render(), (node) => node.props?.id === 'f-timePinned')
  const repeat = () => find(render(), (node) => node.type === 'input' && node.props?.type === 'checkbox')
  return { values, changes, toggle, repeat, find, render }
}

test('the form shows a 시각 고정 toggle that mirrors the value and flips it', () => {
  const { values, changes, toggle } = loadScheduleForm()
  const node = toggle()
  assert.ok(node, 'the toggle is there')
  assert.equal(node.props['aria-pressed'], true)
  node.props.onClick()
  assert.deepEqual(changes, [['timePinned', false]])
  values.value = { ...values.value, timePinned: false }
  assert.equal(toggle().props['aria-pressed'], false)
})

test('the 시각 고정 toggle is hidden for a repeat rule and for a recurring schedule, where it has no effect', () => {
  const create = loadScheduleForm({ allowRecurrence: true })
  assert.ok(create.toggle(), 'a one-off new schedule has the toggle')
  create.repeat().props.onChange({ target: { checked: true } })
  assert.equal(create.toggle(), null, 'a repeat rule hides it')
  assert.equal(create.find(create.render(), (node) => node.props?.id === 'f-timePinned-hint'), null)
  create.repeat().props.onChange({ target: { checked: false } })
  assert.ok(create.toggle(), 'turning repeat off brings it back')

  assert.equal(loadScheduleForm({ recurring: true }).toggle(), null, 'editing a recurring schedule hides it')
  assert.ok(loadScheduleForm({ recurring: false }).toggle())
})

test('when the schedule repeats, a start-time change leaves the pin alone', () => {
  const render = loadFormHook()
  let form = render({ initialValues: { timePinned: false }, pinOnDateChange: false })
  form.onChange('date', new Date('2026-11-26T10:00:00Z'))
  form = render({ initialValues: { timePinned: false }, pinOnDateChange: false })
  assert.equal(form.values.timePinned, false)
  form = render({ initialValues: { timePinned: false }, pinOnDateChange: true })
  form.onChange('date', new Date('2026-11-26T11:00:00Z'))
  assert.equal(render({ pinOnDateChange: true }).values.timePinned, true, 'a one-off schedule still pins')
})

/** ScheduleForm with the real form hook: what the member types is what the form saves. */
const loadFormWithHook = (props = {}) => {
  const runtime = hookRuntime()
  const transpile = (path) => ts.transpileModule(readFileSync(new URL(path, import.meta.url), 'utf8'), {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  }).outputText
  const run = (path, stubs) => {
    const module = { exports: {} }
    vm.runInNewContext(transpile(path), {
      module,
      exports: module.exports,
      require: (name) => {
        if (name.endsWith('.css')) return {}
        assert.ok(name in stubs, name)
        return stubs[name]
      },
    })
    return module.exports
  }
  const time = { '@contexts/TimePreferencesContext': { useTimePreferences: () => ({ offsetMinutes: 540 }) } }
  const hook = run('../src/features/schedules/hooks/useScheduleForm.ts', {
    react: runtime.react,
    ...time,
    '@shared/utils/datetime': { getTodayWithOffset: () => ({ minute: () => ({ second: () => ({ toDate: () => new Date('2026-11-26T09:00:00Z') }) }) }) },
    '@shared/utils/isoDuration': { parseDurationInput: () => ({ kind: 'empty' }) },
  })
  const element = (type, props) => ({ type, props })
  const form = run('../src/features/schedules/components/ScheduleForm.tsx', {
    react: { ...runtime.react, useId: () => 'f' },
    'react/jsx-runtime': { jsx: element, jsxs: element, Fragment: 'fragment' },
    dayjs: { default: () => ({
      utc: () => ({ utcOffset: () => ({ format: () => '2026-11-26T18:00' }) }),
      utcOffset: () => ({ toDate: () => new Date('2026-11-26T01:00:00Z') }),
    }) },
    '@shared/routing/RouteSurface': { useRouteSurfaceNavigation: () => ({ close() {} }), RouteSurfaceActions: () => null },
    '@shared/components/common/WorkspaceIcon': { default: () => null },
    '../hooks/useScheduleForm': hook,
    ...time,
    '@features/recurrence/components/RecurrenceRuleFields': { default: () => null },
    '@features/recurrence/utils/recurrenceRules': { defaultRuleDraft: () => ({ frequency: 'DAILY' }), validateRuleDraft: () => ({}) },
    '@shared/utils/datetime': { getTodayWithOffset: () => ({ format: () => '' }), toDateKey: () => '' },
  })
  const find = (node, match) => {
    if (!node || typeof node !== 'object') return null
    if (Array.isArray(node)) return node.map((child) => find(child, match)).find(Boolean) ?? null
    if (match(node)) return node
    return find(node.props?.children, match)
  }
  const render = () => runtime.render(form.default, props)
  return {
    render,
    toggle: () => find(render(), (node) => node.props?.id === 'f-timePinned'),
    start: () => find(render(), (node) => node.type === 'input' && node.props?.type === 'datetime-local'),
    repeat: () => find(render(), (node) => node.type === 'input' && node.props?.type === 'checkbox'),
  }
}

test('in the real form, changing the start time turns 시각 고정 on', () => {
  const h = loadFormWithHook()
  assert.equal(h.toggle().props['aria-pressed'], false)
  h.start().props.onChange({ target: { value: '2026-11-26T10:00' } })
  assert.equal(h.toggle().props['aria-pressed'], true)
  h.toggle().props.onClick()
  assert.equal(h.toggle().props['aria-pressed'], false, 'the member can turn it off')
})

test('in the real form, a start-time change with a repeat rule does not pin it behind the member’s back', () => {
  const h = loadFormWithHook({ allowRecurrence: true })
  h.repeat().props.onChange({ target: { checked: true } })
  h.start().props.onChange({ target: { value: '2026-11-26T10:00' } })
  h.repeat().props.onChange({ target: { checked: false } })
  assert.equal(h.toggle().props['aria-pressed'], false)
})

test('the form labels 시각 고정 with the pin icon and a short hint', () => {
  const { find, render } = loadScheduleForm()
  const tree = render()
  const label = find(tree, (node) => node.props?.id === 'f-timePinned-label')
  const hint = find(tree, (node) => node.props?.id === 'f-timePinned-hint')
  const [icon, text] = label.props.children
  assert.equal(icon.props.name, 'pin')
  assert.equal(text, '시각 고정')
  assert.equal(hint.props.children, '자동 배치가 옮기지 않아요. 시작 시각을 바꾸면 저절로 켜져요')
})
