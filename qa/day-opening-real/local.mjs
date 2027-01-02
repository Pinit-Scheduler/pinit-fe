import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 하루 열기를 실제 BE(pinit-monolith의 `:modules:task:replanBrowserFixture`, 로컬 H2)에 붙여 보는 확인. README 참고.
// 이 하네스는 `127.0.0.1`의 `/replan-fixture/info`가 `fixture:true`일 때만 쓴다. 운영·스테이징 주소에는 어떤 요청도 보내지 않는다.
const fixture = new URL(process.env.REAL_FIXTURE_ORIGIN ?? 'http://127.0.0.1:18086')
assert.equal(fixture.protocol, 'http:')
assert.equal(fixture.hostname, '127.0.0.1')
assert.equal(fixture.pathname, '/')
assert.equal(fixture.username + fixture.password, '')
const viewportName = process.env.REAL_VIEWPORT
const viewports = { desktop: { width: 1280, height: 860 }, tablet: { width: 768, height: 1024 }, mobile: { width: 390, height: 800 } }
assert.ok(viewportName in viewports, 'REAL_VIEWPORT=desktop|tablet|mobile 가 필요하다(한 번에 하나, fixture 하나)')
const viewport = viewports[viewportName]

const frontend = 'http://127.0.0.1:5187'
const root = fileURLToPath(new URL('../../', import.meta.url))
const dist = path.resolve(root, 'dist')
const runtime = fileURLToPath(new URL('./.runtime/', import.meta.url))
const { chromium } = createRequire(new URL('../browser/package.json', import.meta.url))('playwright')

const getInfo = async () => {
  const response = await fetch(new URL('/replan-fixture/info', fixture), { redirect: 'error', signal: AbortSignal.timeout(10_000) })
  assert.equal(response.ok, true)
  return response.json()
}
const info = await getInfo()
assert.equal(info.fixture, true, 'fixture 표시가 없는 서버에는 아무것도 쓰지 않는다')
assert.equal(info.zoneId, 'Asia/Seoul')
assert.equal(info.memberId, 9801)
const AUTO = 9802
const MAIN = info.memberId

// ---- 서버 직접 호출(하네스가 fixture에 직접 보낸다) ----
const direct = async (member, method, pathname, body, query) => {
  const url = new URL(pathname, fixture)
  if (query) for (const [key, value] of Object.entries(query)) url.searchParams.set(key, value)
  const response = await fetch(url, {
    method,
    redirect: 'error',
    headers: { 'X-Member-Id': String(member), ...(body === undefined ? {} : { 'Content-Type': 'application/json' }) },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal: AbortSignal.timeout(15_000),
  })
  const text = await response.text()
  let json = null
  try { json = text ? JSON.parse(text) : null } catch { /* 본문 없음 */ }
  return { status: response.status, json }
}
const readToday = async (member) => {
  const result = await direct(member, 'GET', '/v2/day-openings/today')
  assert.equal(result.status, 200, `R1 ${member}`)
  return result.json
}
const minutesText = (minutes) => {
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return hours === 0 ? `${rest}분` : rest === 0 ? `${hours}시간` : `${hours}시간 ${rest}분`
}
/** '1시간 30분' → 90 */
const minutesFrom = (text) => {
  const hours = /(\d+)시간/.exec(text)
  const rest = /(\d+)분/.exec(text)
  return (hours ? Number(hours[1]) * 60 : 0) + (rest ? Number(rest[1]) : 0)
}
const durationMinutes = (value) => {
  const match = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(value)
  assert.ok(match, `ISO 길이가 아니다: ${value}`)
  return Number(match[1] ?? 0) * 60 + Number(match[2] ?? 0)
}
/** Instant → 회원 시간대(서울)의 'YYYY-MM-DDTHH:mm:ss'. */
const seoulLocal = (instant) => {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
  }).formatToParts(new Date(instant)).map((part) => [part.type, part.value]))
  return `${parts.year}-${parts.month}-${parts.day}T${parts.hour}:${parts.minute}:${parts.second}`
}
/** 서울 'YYYY-MM-DDTHH:mm:ss' → epoch ms(서울은 서머타임이 없다). */
const seoulEpoch = (local) => Date.parse(`${local}+09:00`)
/** "언제" 보기 이름('HH:mm' 또는 '지금 HH:mm') → 'HH:mm'. */
const clockOfLabel = (label) => {
  const match = /(\d{2}:\d{2})$/.exec(label.trim())
  assert.ok(match, `보기 이름이 시각이 아니다: ${label}`)
  return match[1]
}

// ---- 로컬 서버: dist/를 주고 고른 앞머리를 fixture로 넘긴다 ----
const PROXIED = ['/v2/day-openings', '/v2/plans', '/v2/tasks', '/v2/schedules', '/v2/workspace', '/v2/spaces', '/v2/projects', '/v2/categories',
  '/v2/statistics', '/v2/time-calibration', '/v2/routines', '/v2/members', '/v2/recurrences', '/v2/tags', '/v2/trash', '/v2/task-splits', '/v2/mind-map']
const isProxied = (pathname) =>
  pathname !== '/v2/workspace/events' && PROXIED.some((prefix) => pathname === prefix || pathname.startsWith(prefix + '/'))
const native = []
const fallbacks = []
const escaped = []
let sceneMember = MAIN
let failNext = null // 'lost': 다음 쓰기 요청을 fixture에 넘겨 반영한 뒤 503을 준다
const contentType = (name) => ({ '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.png': 'image/png', '.json': 'application/json' }[path.extname(name)] ?? 'application/octet-stream')
const server = createServer(async (request, response) => {
  try {
    const url = new URL(request.url, frontend)
    if (url.pathname === '/v2/workspace/events') {
      // 화면 표시용 SSE. 닫지 않고 열어 둬야 앱이 "실시간 연결을 다시 시도하고 있어요" 알림을 띄우지 않는다.
      response.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache' })
      response.write(': local display fixture\n\n')
      return
    }
    if (isProxied(url.pathname)) {
      const chunks = []
      for await (const chunk of request) chunks.push(chunk)
      const body = Buffer.concat(chunks)
      const headers = { 'X-Member-Id': String(sceneMember) }
      if (request.headers['content-type']) headers['Content-Type'] = request.headers['content-type']
      const upstream = await fetch(new URL(url.pathname + url.search, fixture), {
        method: request.method, redirect: 'error', headers, body: body.length ? body : undefined, signal: AbortSignal.timeout(20_000),
      })
      const text = await upstream.text()
      const parse = (value) => { try { return value ? JSON.parse(value) : null } catch { return value } }
      const entry = { method: request.method, path: url.pathname, search: url.search, status: upstream.status, body: parse(body.toString('utf8')), response: parse(text) }
      native.push(entry)
      // 응답을 잃는 것은 저장(`PUT /today`)만이다. 계산(`POST /today/evaluate`)은 저장 전 변경마다 가므로 건드리지 않는다.
      if (failNext === 'lost' && request.method === 'PUT' && url.pathname === '/v2/day-openings/today') {
        failNext = null
        entry.lost = true
        response.writeHead(503, { 'Content-Type': 'application/json' })
        response.end(JSON.stringify({ message: 'Local QA fixture transport failed.' }))
        return
      }
      response.writeHead(upstream.status, { 'Content-Type': upstream.headers.get('content-type') ?? 'application/json' })
      response.end(text)
      return
    }
    const requested = path.resolve(dist, '.' + decodeURIComponent(url.pathname))
    assert.ok(requested === dist || requested.startsWith(dist + path.sep))
    const file = path.extname(requested) ? requested : path.join(dist, 'index.html')
    response.writeHead(200, { 'Content-Type': contentType(file) })
    response.end(await readFile(file))
  } catch {
    response.writeHead(500, { 'Content-Type': 'application/json' })
    response.end(JSON.stringify({ message: 'Local QA fixture transport failed.' }))
  }
})
await new Promise((resolve) => server.listen(5187, '127.0.0.1', resolve))

// ---- 브라우저 ----
const errors = []
let expected = []
/**
 * 하네스가 만든 환경 탓의 console error. 모든 단계에서 허용한다.
 * - `serviceWorkers: 'block'`이면 `register()`가 undefined를 줘 앱의 등록 후 로그가 실패한다(운영 브라우저에서는 일어나지 않는다).
 * - 앱의 `httpClient`는 새 질의가 앞선 요청을 취소(AbortError)해도 `Network Error`로 남긴다. 사람에게 보이는 실패가 아니다.
 */
const ENVIRONMENT = [/Service worker registration failed/, /Network Error: \{url: .*AbortError: signal is aborted without reason/s]
const counters = { n: 0 }
let browser
let page
let context
const failure = {}
/** report.json에 남기는 실제 요청·응답(보고용). */
const evidence = {}
const date = new Intl.DateTimeFormat('en-CA', { timeZone: info.zoneId, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(info.now))

const useMember = async (member, { autoOpen = false } = {}) => {
  sceneMember = member
  await context?.close()
  context = await browser.newContext({ viewport, deviceScaleFactor: 1, timezoneId: info.zoneId, serviceWorkers: 'block' })
  page = await context.newPage()
  await page.clock.install({ time: new Date(info.now) })
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if ([...ENVIRONMENT, ...expected].some((pattern) => pattern.test(text))) return
    errors.push(`${viewportName}: ${text}`)
  })
  page.on('pageerror', (error) => errors.push(`${viewportName} pageerror: ${error.message}`))
  await context.addInitScript(({ id, auto }) => {
    localStorage.setItem('pinit.accessToken', `${btoa('{}')}.${btoa(JSON.stringify({ sub: String(id), exp: 2_100_000_000 }))}.local-fixture`)
    localStorage.setItem('pinit.time.displayZoneId', 'Asia/Seoul')
    localStorage.setItem('pinit.pwa.installBannerDismissed', '1')
    if (!auto) localStorage.setItem('pinit.dayOpening.autoOpen', '0')
  }, { id: member, auto: autoOpen })
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url())
    if (url.origin !== frontend) { escaped.push(url.origin); return route.abort() }
    if (!/^\/v[012]\//.test(url.pathname)) return route.continue()
    const json = (data) => route.fulfill({ status: 200, contentType: 'application/json', body: JSON.stringify(data) })
    if (url.pathname === '/v0/me/account') return json({ username: null, nickname: 'Fixture member', socialLogin: true, email: null, emailRequired: false })
    if (url.pathname === '/v2/notifications/notices/unread-count') return json({ unreadCount: 0 })
    if (url.pathname === '/v2/workspace/events') return route.continue()
    if (url.pathname === '/v2/onboarding') return json({ revision: 1, acknowledgedRevision: 1, pendingTour: [], features: [] })
    if (isProxied(url.pathname)) return route.continue()
    fallbacks.push(`${route.request().method()} ${url.pathname}`)
    return json([])
  })
  return page
}

const settle = () =>
  page.waitForFunction(() =>
    document.getAnimations().every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity))

/** 단계 하나. 가로 넘침·기대 밖 console error를 보고 밝은·어두운 캡처를 남긴다. `errors`로 이 단계에서 일부러 낸 console error를 적는다. */
const step = async (name, run, { dark = true, errors: allow = [] } = {}) => {
  expected = allow
  failure.step = name
  try {
    await run()
    await settle()
  } finally {
    expected = []
  }
  counters.n += 1
  assert.deepEqual(errors, [], `${name}: 기대 밖 console error`)
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  assert.ok(width <= viewport.width, `${name}: 가로로 넘친다(${width}px)`)
  const file = `${viewportName}-${String(counters.n).padStart(2, '0')}-${name}`
  await page.screenshot({ path: path.join(runtime, `${file}.png`) })
  if (dark) {
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(runtime, `${file}-dark.png`) })
    await page.evaluate(() => { document.documentElement.dataset.theme = 'light' })
    await page.waitForTimeout(300)
  }
  console.log(`ok ${viewportName} ${name}`)
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const cta = () => page.locator('.day-opening__cta')
const card = () => page.locator('.day-opening__card[data-phase="in"]')
const heading = () => page.locator('.day-opening__card[data-phase="in"] h1')
const band = () => page.locator('.day-opening__band')
const todayCard = () => page.locator('.day-opening-card')
const sheet = () => page.locator('.day-opening-sheet')
const pressCta = async (label) => {
  if (label) await cta().filter({ hasText: label }).waitFor()
  await cta().click()
}
/** 지금 단계의 표지(제목·질문 줄의 일·진행 값). */
const stepMark = () =>
  page.evaluate(() => {
    const card = document.querySelector('.day-opening__card[data-phase="in"]')
    return [card?.querySelector('h1')?.textContent ?? '', card?.querySelector('.day-opening__taskline b')?.textContent ?? '',
      document.querySelector('.day-opening__progress')?.getAttribute('aria-valuenow') ?? ''].join('|')
  })
/** 저장 지점("계속"·"N개로 시작")을 누르고 다음 단계가 올 때까지 기다린다. A2의 "계속"은 저장 응답을 받은 뒤에 다음 단계로 간다. */
const pressContinue = async (label = '계속') => {
  const before = await stepMark()
  await pressCta(label)
  await page.waitForFunction((mark) => {
    const card = document.querySelector('.day-opening__card[data-phase="in"]')
    return [card?.querySelector('h1')?.textContent ?? '', card?.querySelector('.day-opening__taskline b')?.textContent ?? '',
      document.querySelector('.day-opening__progress')?.getAttribute('aria-valuenow') ?? ''].join('|') !== mark
  }, before, { timeout: 20_000 })
}
const expectHeading = (text) =>
  page.waitForFunction((wanted) => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent === wanted, text, { timeout: 15_000 })
/** 장면이 보는 요청은 `since`(회원을 바꿀 때 옮긴다) 뒤의 것이다. */
let since = 0
const puts = () => native.slice(since).filter((entry) => entry.method === 'PUT' && entry.path === '/v2/day-openings/today')
const callsOf = (method, pathname) => native.slice(since).filter((entry) => entry.method === method && entry.path === pathname)
const keysOf = (value) => Object.keys(value).sort()
const quiet = async (count, read, message) => {
  await page.waitForTimeout(1500)
  assert.equal(read().length, count, message)
}
/** 조건이 참이 될 때까지 기다린다(하네스 쪽 상태를 기다릴 때). */
const until = async (read, message, timeout = 15_000) => {
  const limit = Date.now() + timeout
  while (Date.now() < limit) {
    const value = read()
    if (value) return value
    await new Promise((resolve) => setTimeout(resolve, 50))
  }
  throw new Error(`기다리다 끝났다: ${message}`)
}
const toastCount = (text) => page.getByText(text, { exact: true }).count()

const SEED_DESC = 'QA'
const seedTask = async (member, title, dueDate, importance, minutes) => {
  const result = await direct(member, 'POST', '/v2/tasks', {
    title, description: SEED_DESC, dueDate: { date: dueDate, zoneId: info.zoneId }, importance, difficulty: 3, expectedDuration: `PT${minutes}M`,
  })
  assert.equal(result.status, 201, `할 일 만들기 ${title}: ${JSON.stringify(result.json)}`)
  return result.json
}
/** 일정 API로 읽는다(`GET /v2/schedules/{id}`). */
const readSchedule = async (member, id) => {
  const result = await direct(member, 'GET', `/v2/schedules/${id}`)
  assert.equal(result.status, 200, `일정 ${id}: ${JSON.stringify(result.json)}`)
  return result.json
}
/** 그날의 일정 목록(`GET /v2/schedules?time&zoneId`)을 `{id, taskId, start(서울 로컬), minutes, state}`로. */
const schedulesOfDay = async (member) => {
  const result = await direct(member, 'GET', '/v2/schedules', undefined, { time: `${date}T00:00:00`, zoneId: info.zoneId })
  assert.equal(result.status, 200, JSON.stringify(result.json))
  return result.json
    .map((entry) => ({ id: entry.id, taskId: entry.taskId, title: entry.title, start: entry.date.dateTime, minutes: durationMinutes(entry.plannedDuration), state: entry.state }))
    .sort((a, b) => a.id - b.id)
}
/** 할 일 없는 일정을 일정 API로 만든다(장면 준비). */
const seedMeeting = async (member, title, startLocal, minutes) => {
  const result = await direct(member, 'POST', '/v2/schedules', {
    title, description: SEED_DESC, date: { dateTime: startLocal, zoneId: info.zoneId }, scheduleType: 'QUICK_TASK', plannedDuration: `PT${minutes}M`,
  })
  assert.equal(result.status, 201, `일정 만들기 ${title}: ${JSON.stringify(result.json)}`)
  assert.equal(result.json.taskId, null)
  return result.json
}
/**
 * "언제" 보기가 서버가 낸 보기와 같은가(판단 5·6: 보기는 그 단계에 들어서며 받은 `plan.focus.options`). 서버 규칙의 성질도 본다:
 * 서버의 지금보다 이르지 않고, 5분 단위이고, `taken`([시작, 끝) epoch)과 겹치지 않는다. 빈 칸 계산은 서버가 하므로 하네스가 다시 하지 않는다
 * (A2 전에는 R1 `freeIntervals`로 견줬다. 그 칸은 A3에서 빠진다).
 */
const assertOptionsFit = (labels, focus, minutes, taken = []) => {
  assert.ok(labels.length > 0, '"언제" 보기가 있다')
  assert.ok(focus && focus.step === 'WHEN', `서버의 "언제" focus가 있다: ${JSON.stringify(focus)}`)
  assert.deepEqual(labels.map(clockOfLabel), focus.options.map((option) => option.slice(11, 16)), '화면 보기 = 서버 options')
  for (const label of labels) {
    const start = seoulEpoch(`${date}T${clockOfLabel(label)}:00`)
    const end = start + minutes * 60_000
    assert.equal(start % 300_000, 0, `5분 단위(${label})`)
    assert.ok(start >= Date.parse(info.now), `지난 시각이 아니다(${label})`)
    for (const [from, to] of taken) assert.ok(!(start < to && from < end), `앞 항목의 칸과 겹치지 않는다(${label})`)
  }
}
const addDays = (value, days) => new Date(Date.parse(value + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10)

/** 서버가 답하는 응답이 모두 같은 키 모음인지 본다. 모자라거나 남는 키 이름을 낸다. */
const sameKeys = (label, actual, expectedKeys) => {
  const wanted = [...expectedKeys].sort()
  const got = keysOf(actual)
  const missing = wanted.filter((key) => !got.includes(key))
  const extra = got.filter((key) => !wanted.includes(key))
  assert.ok(missing.length === 0 && extra.length === 0, `${label}: 모자란 키 [${missing}] 남는 키 [${extra}]`)
}
const shiftDate = (value, days) => new Date(Date.parse(value + 'T00:00:00Z') + days * 86_400_000).toISOString().slice(0, 10)

/**
 * ADR §7의 다짐 요약을 R6 응답(`openings`)에서 따로 센다. 앱의 코드·mock을 불러 쓰지 않는다.
 * 마친 날(`finishedAt`)만 세고, 미룬 항목은 `deferred`에만, 실제·예상 분은 둘 다 있을 때만 두 합에 더한다.
 */
const expectedCommitments = (openings, weekStart) => {
  const last = shiftDate(weekStart, 6)
  const days = openings.filter((day) => day.date >= weekStart && day.date <= last && day.finishedAt).sort((a, b) => (a.date < b.date ? -1 : 1))
  const result = { openedDays: days.length, longestStreak: 0, items: 0, met: 0, partly: 0, notMet: 0, unknown: 0, deferred: 0, plannedMinutes: 0, actualMinutes: 0, actualUnknown: 0, misses: [] }
  let run = 0
  let previous = null
  for (const day of days) {
    run = previous !== null && shiftDate(previous, 1) === day.date ? run + 1 : 1
    previous = day.date
    result.longestStreak = Math.max(result.longestStreak, run)
    for (const item of [...day.items].sort((a, b) => a.position - b.position)) {
      if (item.deferred) { result.deferred += 1; continue }
      result.items += 1
      if (item.outcome === 'MET') result.met += 1
      else if (item.outcome === 'PARTLY') result.partly += 1
      else if (item.outcome === 'NOT_MET') result.notMet += 1
      else result.unknown += 1
      // ADR §7(D5-R2): 실제 시간은 그날 완료하고 연결 일정을 1분 이상 돌린 것만 안다. 0분은 모름이다.
      if (item.actualMinutes !== null && item.actualMinutes >= 1 && item.plannedMinutes !== null) {
        result.actualMinutes += item.actualMinutes
        result.plannedMinutes += item.plannedMinutes
      } else result.actualUnknown += 1
      if (item.outcome === 'PARTLY' || item.outcome === 'NOT_MET')
        result.misses.push({ date: day.date, taskId: item.taskId, scheduleId: item.scheduleId, plannedStart: item.plannedStart, taskTitle: item.taskTitle, outcome: item.outcome, doneCondition: item.doneCondition })
    }
  }
  return result
}
const KEYS = {
  today: ['date', 'zoneId', 'opening', 'streak', 'warmup', 'yesterdayPending', 'suggestions', 'plan', 'pickCatalog', 'pickInitial', 'autoOpen', 'card', 'outcomeTargets'],
  plan: ['items', 'first', 'picked', 'panel', 'budget', 'focus', 'finish', 'reask', 'resume', 'limits'],
  planItem: ['key', 'itemId', 'kind', 'taskId', 'scheduleId', 'taskVersion', 'title', 'importance', 'deadlineDate', 'impact', 'impactSource', 'doneCondition',
    'doneConditionSource', 'plannedMinutes', 'defaultMinutes', 'minutes', 'plannedStart', 'scheduleStart', 'deferred', 'deferrable', 'asks', 'missing'],
  panel: ['rows', 'firstTime', 'untimedFrom', 'focusIndex', 'deferred'],
  panelRow: ['key', 'n', 'title', 'time', 'impact', 'doneCondition', 'minutes', 'focused'],
  budget: ['selectedMinutes', 'capacityMinutes', 'overMinutes', 'fits', 'deferChanged', 'showList'],
  focus: ['key', 'step', 'chips', 'calibration', 'options', 'selected', 'canDefer'],
  planResponse: ['version', 'plan'],
  pickEntry: ['key', 'kind', 'taskId', 'scheduleId', 'taskVersion', 'title', 'importance', 'deadlineDate', 'defaultMinutes', 'calibrationFactor', 'scheduleStart', 'preselected'],
  pickable: ['query', 'entries', 'empty'],
  card: ['state', 'rows'],
  cardRow: ['itemId', 'taskId', 'scheduleId', 'time', 'title', 'doneCondition', 'plannedMinutes', 'available', 'outcome', 'taskState'],
  outcomeTarget: ['itemId', 'taskId', 'scheduleId', 'title', 'doneCondition'],
  answerMissing: ['code', 'message', 'latestVersion', 'items'],
  answerMissingItem: ['itemId', 'key', 'steps'],
  opening: ['id', 'date', 'startedAt', 'finishedAt', 'firstTaskId', 'firstScheduleId', 'version', 'items'],
  item: ['id', 'taskId', 'position', 'taskTitle', 'taskState', 'impact', 'impactSource', 'doneCondition', 'doneConditionSource', 'plannedMinutes',
    'scheduleId', 'plannedStart', 'scheduleOrigin', 'scheduleState', 'deferred', 'outcome', 'outcomeVia', 'actualMinutes'],
  candidate: ['taskId', 'title', 'deadlineDate', 'importance', 'defaultMinutes', 'preselected', 'calibrationFactor', 'kind', 'scheduleId', 'scheduleStart', 'taskVersion'],
  scheduleCandidate: ['scheduleId', 'title', 'start', 'plannedMinutes', 'state', 'preselected'],
  freeInterval: ['start', 'end'],
  warmup: ['kind', 'prompt', 'choices', 'answerIndex', 'explanation'],
  suggestions: ['available', 'consent', 'dailyLimit', 'usedToday'],
  consent: ['currentVersion', 'consented', 'provider', 'ask'],
  streak: ['current', 'todayDone'],
  r3: ['source', 'items'],
  r3item: ['taskId', 'scheduleId', 'impacts', 'doneConditions'],
  finish: ['version', 'streak', 'streakBumped'],
  version: ['version'],
  conflict: ['code', 'message', 'latestVersion'],
  scheduleConflict: ['code', 'message', 'latestVersion', 'items'],
  scheduleConflictItem: ['itemId', 'reason', 'message'],
  outdated: ['code', 'message', 'currentVersion'],
  error: ['timestamp', 'status', 'error', 'message', 'path', 'errors'],
  violation: ['field', 'rejectedValue', 'reason'],
  range: ['from', 'to', 'openings'],
  commitments: ['openedDays', 'longestStreak', 'items', 'met', 'partly', 'notMet', 'unknown', 'deferred', 'plannedMinutes', 'actualMinutes', 'actualUnknown', 'misses'],
  miss: ['date', 'taskId', 'scheduleId', 'plannedStart', 'taskTitle', 'outcome', 'doneCondition'],
}
const checkOpening = (label, view) => {
  sameKeys(`${label} opening`, view, KEYS.opening)
  for (const item of view.items) sameKeys(`${label} item`, item, KEYS.item)
}
/**
 * 판단 25: A2는 옛 네 칸을 읽지 않는다. A1~A3 사이의 서버는 싣고 A3 뒤에는 뺀다. 둘 다 통과하도록 "있어도 없어도 되는 키"로 둔다.
 * 있으면 그 안의 모양은 예전 그대로인지 본다.
 */
const LEGACY_TODAY_KEYS = ['candidates', 'scheduleCandidates', 'freeIntervals', 'remainingMinutes']
const checkPlan = (label, plan) => {
  sameKeys(`${label} plan`, plan, KEYS.plan)
  for (const item of plan.items) sameKeys(`${label} plan.items[i]`, item, KEYS.planItem)
  sameKeys(`${label} plan.panel`, plan.panel, KEYS.panel)
  for (const row of plan.panel.rows) sameKeys(`${label} plan.panel.rows[i]`, row, KEYS.panelRow)
  sameKeys(`${label} plan.budget`, plan.budget, KEYS.budget)
  if (plan.focus) sameKeys(`${label} plan.focus`, plan.focus, KEYS.focus)
}
const checkToday = (label, today) => {
  const legacy = LEGACY_TODAY_KEYS.filter((key) => key in today)
  sameKeys(`${label} R1`, Object.fromEntries(Object.entries(today).filter(([key]) => !legacy.includes(key))), KEYS.today)
  if (today.opening) checkOpening(`${label} R1`, today.opening)
  checkPlan(`${label} R1`, today.plan)
  for (const entry of today.pickCatalog) sameKeys(`${label} pickCatalog[i]`, entry, KEYS.pickEntry)
  sameKeys(`${label} card`, today.card, KEYS.card)
  for (const row of today.card.rows) sameKeys(`${label} card.rows[i]`, row, KEYS.cardRow)
  for (const target of today.outcomeTargets) sameKeys(`${label} outcomeTargets[i]`, target, KEYS.outcomeTarget)
  for (const candidate of today.candidates ?? []) sameKeys(`${label} candidate`, candidate, KEYS.candidate)
  for (const schedule of today.scheduleCandidates ?? []) sameKeys(`${label} scheduleCandidate`, schedule, KEYS.scheduleCandidate)
  for (const interval of today.freeIntervals ?? []) sameKeys(`${label} freeInterval`, interval, KEYS.freeInterval)
  if (today.warmup) sameKeys(`${label} warmup`, today.warmup, KEYS.warmup)
  for (const item of today.yesterdayPending) sameKeys(`${label} yesterdayPending`, item, KEYS.item)
  sameKeys(`${label} suggestions`, today.suggestions, KEYS.suggestions)
  sameKeys(`${label} consent`, today.suggestions.consent, KEYS.consent)
  sameKeys(`${label} streak`, today.streak, KEYS.streak)
}

await rm(runtime, { recursive: true, force: true })
await mkdir(runtime, { recursive: true })
try {
  browser = await chromium.launch({ headless: true, ...(process.env.REAL_CHROMIUM_PATH ? { executablePath: process.env.REAL_CHROMIUM_PATH } : {}) })

  // 1. seed ----------------------------------------------------------------------------------------------
  failure.step = 'seed'
  for (const member of [MAIN, AUTO]) assert.equal((await readToday(member)).opening, null, `fixture를 새로 띄워야 한다: ${member}의 오늘 기록이 이미 있다`)
  const tomorrow = addDays(date, 1)
  const personalA = await seedTask(MAIN, '실제 개인 할 일 A', tomorrow, 7, 45)
  const personalB = await seedTask(MAIN, '실제 개인 할 일 B', addDays(date, 2), 3, 30)
  // 후보는 8개까지다(BE MAX_CANDIDATES). 오늘 마감인 일정 없는 할 일 넷이 앞서 A·B가 후보 밖에 있어야 `다른 할 일 찾기`로 더하는 길을 본다.
  const fillers = []
  for (let index = 1; index <= 4; index += 1) fillers.push(await seedTask(MAIN, `채움 할 일 ${index}`, date, 5, 30))
  const filler = fillers[0]
  const autoTask = await seedTask(AUTO, '자동 열기 할 일', tomorrow, 5, 30)
  // 할 일 없는 회의: 9802에는 fixture가 만든 것이 없어 일정 API로 만든다(9801의 fixture '고정 약속'은 본 흐름에서 끈다).
  const MEETING = '실제 회의'
  const MEETING_LOCAL = `${date}T14:00:00`
  const autoMeeting = await seedMeeting(AUTO, MEETING, MEETING_LOCAL, 30)
  const seeded = await readToday(MAIN)
  assert.equal(seeded.opening, null)
  checkToday('seed 9801', seeded)
  // 고르기 목록은 서버가 차례를 정한 `pickCatalog`다(A2는 옛 `candidates`·`scheduleCandidates`를 읽지 않는다).
  const entryOf = (today, predicate) => today.pickCatalog.find(predicate)
  // 할 일 후보는 8개까지다(BE MAX_CANDIDATES, 할 일이 붙은 오늘 일정 포함). 오늘 마감인 채움 할 일 넷이 앞서 A·B는 목록 밖이다.
  assert.ok(!seeded.pickCatalog.some((entry) => [personalA.id, personalB.id].includes(entry.taskId)), 'A·B는 목록 밖에서 검색으로 더한다')
  for (const task of fillers) assert.ok(entryOf(seeded, (entry) => entry.taskId === task.id), `${task.title}은 목록에 있다`)
  // ADR-0039 §3 + 계약: 할 일이 붙은 오늘 일정은 그 일정의 일정 항목(`s:`, 일정 id·시작), 일정 없는 할 일은 NEW 할 일 항목(`t:`). 오늘 일정은 미리 고른다.
  const firstEntry = entryOf(seeded, (entry) => entry.key === `s:${info.scheduleId}`)
  assert.deepEqual([firstEntry.kind, firstEntry.scheduleId, firstEntry.scheduleStart, firstEntry.preselected], ['SCHEDULE', info.scheduleId, info.currentStart, true])
  for (const entry of seeded.pickCatalog.filter((e) => e.kind === 'SCHEDULE')) assert.equal(entry.preselected, true, `오늘 일정은 미리 고른다(${entry.title})`)
  const fillerEntry = entryOf(seeded, (entry) => entry.taskId === filler.id)
  assert.deepEqual([fillerEntry.key, fillerEntry.kind, fillerEntry.scheduleId, fillerEntry.scheduleStart], [`t:${filler.id}`, 'NEW', null, null])
  assert.ok(seeded.pickCatalog.filter((e) => e.kind === 'NEW' && e.preselected).length <= 3, '할 일은 셋까지 미리 고른다')
  const fixedMeeting = entryOf(seeded, (entry) => entry.title === '고정 약속')
  assert.ok(fixedMeeting && fixedMeeting.kind === 'SCHEDULE' && fixedMeeting.taskId === null && fixedMeeting.preselected, 'fixture의 할 일 없는 일정은 일정 항목으로 미리 골라 온다')
  // 처음 여는 날의 처음 선택은 목록의 preselected(목록 차례)다.
  assert.deepEqual(seeded.pickInitial.map((ref) => ref.key), seeded.pickCatalog.filter((e) => e.preselected).map((e) => e.key))
  assert.ok(seeded.plan.items.length === 0 && seeded.plan.budget.capacityMinutes > 0, '빈 초안, 쓸 수 있는 시간은 지금부터의 남은 시간')
  assert.deepEqual([seeded.card.state, seeded.autoOpen.eligible], ['START', true])
  const autoSeeded = await readToday(AUTO)
  checkToday('seed 9802', autoSeeded)
  assert.ok(entryOf(autoSeeded, (entry) => entry.taskId === autoTask.id))
  const meetingEntry = entryOf(autoSeeded, (entry) => entry.scheduleId === autoMeeting.id)
  assert.ok(meetingEntry && meetingEntry.kind === 'SCHEDULE', '만든 회의가 9802의 고르기 목록에 일정 항목으로 있다')
  assert.equal(seoulLocal(meetingEntry.scheduleStart), MEETING_LOCAL)
  console.log(`ok ${viewportName} seed`)

  // ---- 흐름 도우미(두 회원이 같이 쓴다) ----
  const typed = (text) => card().locator('input.day-opening__free').fill(text)
  const taskLine = async () => (await card().locator('.day-opening__taskline b').textContent()).trim()
  const whenChips = () => card().locator('.day-opening__chips-grid .day-opening__opt--chip')
  const whenLabels = async () => (await whenChips().allTextContents()).map((text) => text.trim())
  const pressedChip = async () => (await card().locator('.day-opening__opt--chip[aria-pressed="true"]').textContent()).trim()
  const pressedCount = () => card().locator('.day-opening__opt[aria-pressed="true"]').count()
  const keepButton = () => page.locator('.day-opening__mini').filter({ hasText: '그대로' })
  const pickCard = (title) => card().locator('.day-opening__opt--pick').filter({ has: page.getByText(title, { exact: true }) })
  const finishes = () => callsOf('POST', '/v2/day-openings/today/finish')
  const WHY = '이 일을 하면 뭐가 달라지거나 좋아지나요?'
  const DONE = '다 했다고 말하려면 무엇이 끝나 있어야 하나요?'
  const TIME = '오늘 이 일에 몇 분 쓸까요?'
  const WHEN = '언제 할까요?'
  const FITS = '오늘 시간 안에 들어와요'
  const FIRST = '가장 먼저 손댈 일은 무엇인가요?'
  const FINISH = '오늘은 이거 해 봐요!'
  /** 판의 목록 한 칸씩: `{ group, time('HH:mm' 또는 null), title }`. */
  const panelShape = () =>
    page.locator('.day-opening-panel__rows > li').evaluateAll((items) =>
      items.map((li) => {
        const time = li.querySelector('.day-opening-panel__time')
        const title = li.querySelector('.day-opening-panel__title')
        return {
          group: li.classList.contains('day-opening-panel__group'),
          time: time ? time.textContent.replace('·', '').trim() : null,
          title: title ? title.textContent.replace(time?.textContent ?? '', '').trim() : li.textContent.trim(),
        }
      }),
    )
  /** 지금 화면의 고르기 카드 가운데 `keep`만 켠 채로 둔다(미리 고른 다른 것은 끈다). */
  const pickOnly = async (keep) => {
    for (const title of await card().locator('.day-opening__opt--pick[aria-pressed="true"] b').allTextContents())
      if (!keep.includes(title.trim())) await pickCard(title.trim()).click()
    for (const title of keep)
      if ((await pickCard(title).getAttribute('aria-pressed')) !== 'true') await pickCard(title).click()
    const pressed = (await card().locator('.day-opening__opt--pick[aria-pressed="true"] b').allTextContents()).map((text) => text.trim())
    assert.deepEqual([...pressed].sort(), [...keep].sort(), '고른 것')
  }

  // 2. real-auto-open (9802) --------------------------------------------------------------------------------
  failure.step = 'real-auto-open'
  const autoToday = await readToday(AUTO)
  assert.equal(autoToday.opening, null)
  await useMember(AUTO, { autoOpen: true })
  await step('real-auto-open', async () => {
    await page.goto(frontend + '/app/today', { waitUntil: 'domcontentloaded' })
    await page.waitForURL(/\/app\/day-opening$/, { timeout: 20_000 })
    await expectHeading('오늘 하루를 열어 볼까요?')
    const stats = await page.locator('.day-opening__stats > div').allInnerTexts()
    const joined = stats.join('|').replace(/\s+/g, ' ')
    // 판단 17: 오늘 후보 = `pickCatalog.length`, 시간 = `plan.budget.capacityMinutes`(쓸 수 있는 시간)
    const count = autoToday.pickCatalog.length
    assert.ok(stats.some((text) => /오늘 후보/.test(text) && text.replace(/\D+/g, ' ').trim().split(' ').includes(String(count))), `오늘 후보 ${count}: ${joined}`)
    const capacity = minutesText(autoToday.plan.budget.capacityMinutes)
    assert.ok(stats.some((text) => /쓸 수 있는 시간/.test(text) && text.includes(capacity)), `쓸 수 있는 시간 ${capacity}: ${joined}`)
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    await todayCard().getByRole('heading', { name: '하루 열기' }).waitFor()
  })
  assert.equal((await readToday(AUTO)).opening, null, '그만하기는 기록을 만들지 않는다')

  // 3. real-meeting-only (9802): 할 일 없는 회의만 고르면 왜·어디까지만 묻고, 마무리는 일정을 만들지도 옮기지도 않는다 -----------
  const autoSchedulesBefore = await schedulesOfDay(AUTO)
  assert.ok(autoSchedulesBefore.some((entry) => entry.id === autoMeeting.id && entry.taskId === null))
  await useMember(AUTO)
  const meetingAsked = []
  await step('real-meeting-pick', async () => {
    await page.goto(frontend + '/app/today', { waitUntil: 'domcontentloaded' })
    await todayCard().getByRole('button', { name: '하루 열기', exact: true }).click()
    await page.waitForURL(/\/app\/day-opening$/)
    await pressCta('시작하기')
    if (autoToday.warmup) {
      await expectHeading(autoToday.warmup.prompt)
      await card().locator('.day-opening__opt').nth(autoToday.warmup.answerIndex).click()
      await pressCta('확인')
      await pressContinue()
    }
    await expectHeading('오늘은 어떤 일을 할까요?')
    // 회의는 '오늘 일정' 묶음에 시작 시각과 함께 있다.
    const meetingCard = card().locator('section[aria-label="오늘 일정"] .day-opening__opt--pick').filter({ has: page.getByText(MEETING, { exact: true }) })
    assert.equal((await meetingCard.locator('.day-opening__pick-time').textContent()).trim(), '14:00')
    await pickOnly([MEETING])
    assert.equal((await cta().textContent()).trim(), '1개로 시작')
  })
  await pressContinue('1개로 시작')
  await step('real-meeting-only', async () => {
    for (let guard = 0; guard < 20; guard += 1) {
      await settle()
      const title = await heading().textContent()
      if (title === FIRST) break
      meetingAsked.push(title)
      if (title === WHY || title === DONE) {
        assert.equal(await taskLine(), MEETING)
        if ((await pressedCount()) === 0) await typed(title === WHY ? '회의 준비 이유' : '회의록을 남긴다')
        await pressCta('확인')
        await pressContinue()
      } else if (title === FITS) {
        // 막대는 서버 값이다: 고른 일 = `selectedMinutes`(일정 항목의 분도 센다), 쓸 수 있는 시간 = 남은 시간 + 일정 분(계약 BudgetView).
        const budget = puts().filter((entry) => entry.status === 200).at(-1).response.plan.budget
        await card().getByText(`고른 일 ${minutesText(budget.selectedMinutes)}`, { exact: true }).waitFor()
        await card().getByText(`쓸 수 있는 시간 ${minutesText(budget.capacityMinutes)}`, { exact: true }).waitFor()
        assert.equal(budget.selectedMinutes, 30, '회의 30분')
        await pressContinue()
      } else assert.fail(`회의만 고른 날에 나오지 않을 단계: ${title}`)
    }
    assert.deepEqual(meetingAsked, [WHY, DONE, FITS], '얼마나·언제를 묻지 않는다')
    // 저장 본문(계약 에코 규칙): 일정 항목은 `{scheduleId}`만 참조로(`taskId: null`), 시각·분 없이.
    const saves = puts().filter((entry) => entry.status === 200)
    assert.ok(saves.length >= 2)
    // 고르기 계속은 `items: []`과 `picking`(고른 참조)을 보내고 서버가 초안을 만든다. 그 뒤 저장은 응답의 항목을 에코한다.
    assert.deepEqual([saves[0].body.items, saves[0].body.picking], [[], [{ taskId: null, scheduleId: autoMeeting.id }]])
    for (const save of saves) {
      assert.deepEqual(save.response.plan.items.map((item) => [item.key, item.kind, item.asks]), [[`s:${autoMeeting.id}`, 'SCHEDULE', ['WHY', 'DONE']]])
      for (const item of save.body.items)
        assert.ok(item.scheduleId === autoMeeting.id && (item.taskId ?? null) === null && item.plannedStart == null && item.plannedMinutes == null, `일정 항목에 할 일 id·시각·분이 없다: ${JSON.stringify(item)}`)
    }
    await expectHeading(FIRST)
    await card().locator('button.day-opening__opt', { hasText: MEETING }).click()
    await pressCta('확인')
    await expectHeading(FINISH)
    await page.locator('.day-opening-panel.is-final').waitFor()
    const finish = await until(() => finishes().at(-1), 'R4')
    assert.equal(finish.status, 200, JSON.stringify(finish.response))
    assert.deepEqual(finish.body.taskVersions, [], '일정 항목은 할 일 version을 싣지 않는다')
    assert.equal(finish.response.streakBumped, true, '이 마무리가 오늘을 마쳤다')
    const lastSave = puts().filter((entry) => entry.status === 200).at(-1)
    assert.equal(lastSave.body.firstScheduleId, autoMeeting.id)
    assert.equal(lastSave.body.firstTaskId ?? null, null)
    // 서버 기록: 할 일 없는 일정 항목, 원래 있던 일정(EXISTING), 시각은 그 일정의 시작.
    const saved = (await readToday(AUTO)).opening
    assert.ok(saved.finishedAt, '마쳤다')
    assert.equal(saved.firstScheduleId, autoMeeting.id)
    assert.equal(saved.firstTaskId, null)
    assert.equal(saved.items.length, 1)
    const [item] = saved.items
    assert.deepEqual(
      [item.scheduleId, item.taskId, item.taskState, item.scheduleOrigin, item.scheduleState, seoulLocal(item.plannedStart), item.plannedMinutes],
      [autoMeeting.id, null, null, 'EXISTING', 'NOT_STARTED', MEETING_LOCAL, 30],
    )
    evidence.meetingOnly = { request: finish.body, status: finish.status, item, schedulesBefore: autoSchedulesBefore }
    // 일정 API: 마무리가 만들거나 옮긴 일정이 없다.
    assert.deepEqual(await schedulesOfDay(AUTO), autoSchedulesBefore, '회의만 고른 마무리는 일정을 하나도 바꾸지 않는다')
    // 판: 한 줄, 회의 시각.
    assert.deepEqual((await panelShape()).map(({ time, title }) => [time, title]), [['14:00', MEETING]])
    assert.equal(await button(page, '하루 계획에 배치하기').count(), 0, '하루 계획 넘기기 단추는 없다')
  })

  // 4. real-flow (9801) -------------------------------------------------------------------------------------
  const r1 = await readToday(MAIN)
  assert.equal(r1.opening, null)
  await useMember(MAIN)
  since = native.length
  const KEEP = ['첫 번째 할 일', '두 번째 할 일', filler.title]
  await step('real-flow-intro', async () => {
    await page.goto(frontend + '/app/today', { waitUntil: 'domcontentloaded' })
    await todayCard().getByRole('button', { name: '하루 열기', exact: true }).click()
    await page.waitForURL(/\/app\/day-opening$/)
    await expectHeading('오늘 하루를 열어 볼까요?')
    assert.equal(page.url().endsWith('/app/day-opening'), true)
  })
  await pressCta('시작하기')
  assert.equal(r1.yesterdayPending.length, 0)
  await step('real-warmup', async () => {
    await expectHeading(r1.warmup.prompt)
    const choices = card().locator('.day-opening__opt')
    assert.deepEqual(await choices.locator('xpath=.').allInnerTexts().then((all) => all.map((text) => text.trim())), r1.warmup.choices)
    await choices.nth(r1.warmup.answerIndex).click()
    await pressCta('확인')
    await band().locator('strong').filter({ hasText: '맞아요!' }).waitFor()
  })
  await pressContinue()
  await step('real-pick', async () => {
    await expectHeading('오늘은 어떤 일을 할까요?')
    // 미리 고른 것 = R1 `pickInitial`(처음 여는 날은 `pickCatalog`의 preselected)
    const titleOfKey = new Map(r1.pickCatalog.map((entry) => [entry.key, entry.title]))
    const wanted = r1.pickInitial.map((ref) => titleOfKey.get(ref.key)).sort()
    const pressed = await card().locator('.day-opening__opt[aria-pressed="true"] b').allTextContents()
    assert.deepEqual([...pressed].sort(), wanted, '미리 고른 것이 R1 pickInitial과 같다')
    // 두 묶음: 오늘 일정(`kind = SCHEDULE`, 시작 시각과 함께)과 할 일(NEW·MOVE). 차례는 서버의 `pickCatalog` 차례다.
    const scheduleTitles = await card().locator('section[aria-label="오늘 일정"] .day-opening__opt--pick b').allTextContents()
    assert.deepEqual(scheduleTitles, r1.pickCatalog.filter((e) => e.kind === 'SCHEDULE').map((e) => e.title), '오늘 일정 묶음 = 목록의 일정 항목, 서버 차례')
    const starts = r1.pickCatalog.filter((e) => e.kind === 'SCHEDULE').map((e) => Date.parse(e.scheduleStart))
    assert.deepEqual([...starts].sort((x, y) => x - y), starts, '서버 차례는 시작 순')
    assert.equal((await pickCard('첫 번째 할 일').locator('.day-opening__pick-time').textContent()).trim(), seoulLocal(info.currentStart).slice(11, 16))
    const taskTitles = await card().locator('section[aria-label="할 일"] .day-opening__opt--pick b').allTextContents()
    assert.deepEqual(taskTitles, r1.pickCatalog.filter((e) => e.kind !== 'SCHEDULE').map((e) => e.title), '할 일 묶음은 서버 차례')
    await pickOnly(KEEP)
    await button(card(), '다른 할 일 찾기').click()
    await card().locator('input[type="search"]').fill(personalA.title)
    const found = card().locator('.day-opening__search .day-opening__opt', { hasText: personalA.title })
    await found.waitFor()
    // 검색은 서버의 `GET /today/pickable-tasks`다(FE가 검색 조건을 정하지 않는다). 결과는 서버가 낸 `entries`이고 목록에 있는 키는 서버가 뺐다.
    const search = native.filter((entry) => entry.path === '/v2/day-openings/today/pickable-tasks' && new URLSearchParams(entry.search).get('query') === personalA.title).at(-1)
    assert.ok(search, '검색 요청')
    assert.equal(search.status, 200)
    sameKeys('pickable-tasks', search.response, KEYS.pickable)
    for (const entry of search.response.entries) sameKeys('pickable-tasks entries[i]', entry, KEYS.pickEntry)
    assert.ok(search.response.entries.some((entry) => entry.key === `t:${personalA.id}`), '서버가 A를 냈다')
    const shown = (await card().locator('.day-opening__search .day-opening__opt b').allTextContents()).map((text) => text.trim())
    assert.deepEqual(shown, search.response.entries.map((entry) => entry.title), '검색 결과 = 서버 entries')
    await found.click()
    assert.equal((await cta().textContent()).trim(), '4개로 시작')
  })
  await pressContinue('4개로 시작')
  await step('real-why-none', async () => {
    await expectHeading(WHY)
    assert.equal(await taskLine(), '첫 번째 할 일')
    const first = await until(() => puts()[0], '첫 PUT')
    assert.equal(first.body.expectedVersion, 0, '처음 저장은 expectedVersion 0')
    assert.equal(first.status, 200)
    // 저장 응답은 `{version, plan}`이다. 다음 요청은 이 `plan.items`를 에코한다.
    sameKeys('PUT 200', first.response, KEYS.planResponse)
    assert.equal(first.response.version, 1)
    // 고르기 계속은 `picking`(고른 키)을 싣고 서버가 초안을 정한다. 할 일이 붙은 오늘 일정은 일정 항목(s:), 할 일은 할 일 항목(t:).
    assert.deepEqual(first.body.picking.map((ref) => [ref.scheduleId ?? null, ref.taskId ?? null]), [[1, null], [2, null], [null, filler.id], [null, personalA.id]])
    assert.deepEqual(first.response.plan.items.map((item) => item.key), ['s:1', 's:2', `t:${filler.id}`, `t:${personalA.id}`])
    // 할 일이 붙은 오늘 일정의 항목도 일정 항목이고(`taskId`는 붙은 할 일을 알릴 뿐) 왜·어디까지만 묻는다.
    for (const item of first.response.plan.items.slice(0, 2)) assert.deepEqual([item.kind, item.asks], ['SCHEDULE', ['WHY', 'DONE']], `일정 항목: ${JSON.stringify(item)}`)
    // 마무리 409 ANSWER_MISSING: 답이 빈 기록은 마칠 수 없다(서버가 판단한다). 하네스가 직접 불러 본문과 version을 본다.
    const missing = await direct(MAIN, 'POST', '/v2/day-openings/today/finish', { date, expectedVersion: 1, taskVersions: [] })
    assert.equal(missing.status, 409, JSON.stringify(missing.json))
    assert.equal(missing.json.code, 'ANSWER_MISSING')
    sameKeys('409 ANSWER_MISSING', missing.json, KEYS.answerMissing)
    for (const item of missing.json.items) sameKeys('409 ANSWER_MISSING items[i]', item, KEYS.answerMissingItem)
    assert.deepEqual(missing.json.items.map((item) => item.key), first.response.plan.finish.blocking.map((entry) => entry.key), 'items = 저장된 초안의 finish.blocking')
    assert.equal(missing.json.latestVersion, 1)
    assert.equal((await readToday(MAIN)).opening.version, 1, '마무리는 바뀐 것이 없다')
    evidence.answerMissing = missing.json
    await card().getByText('이번에는 제안이 없어요. 직접 써 주세요.').waitFor()
    const r3 = await until(() => callsOf('POST', '/v2/day-openings/today/suggestions').at(-1), 'R3')
    assert.equal(r3.status, 200)
    assert.equal(r3.response.source, 'NONE')
    assert.ok(Array.isArray(r3.body.taskIds) && Array.isArray(r3.body.scheduleIds), `R3 본문은 taskIds·scheduleIds를 싣는다: ${JSON.stringify(r3.body)}`)
    // 할 일이 붙은 오늘 일정(서버 항목 s:1·s:2, `taskId` 1·2)은 할 일 id로 묻는다. `scheduleIds`는 할 일 없는 일정만이다(ADR-0039 §5).
    assert.ok(r3.body.taskIds.includes(1) && r3.body.taskIds.includes(2) && !r3.body.scheduleIds.includes(1), `R3 id: ${JSON.stringify(r3.body)}`)
  })
  await step('rejected', async () => {
    await typed('가'.repeat(201))
    await pressCta('확인')
    await pressCta('계속')
    await page.locator('.day-opening__foot-error').waitFor()
    const put = await until(() => puts().find((entry) => entry.status === 400), '400 PUT')
    assert.equal(put.status, 400)
    sameKeys('400 ErrorResponse', put.response, KEYS.error)
    for (const item of put.response.errors) sameKeys('400 errors[i]', item, KEYS.violation)
    assert.equal(put.response.errors[0].reason, '글은 200자까지 적을 수 있어요. 글을 줄여 주세요.')
    assert.equal((await page.locator('.day-opening__foot-error').textContent()).trim(), put.response.errors[0].reason)
    await expectHeading(WHY)
  }, { errors: [/status of 400/, /API Error.*400/, /status: 400/] })
  await step('real-done-typed', async () => {
    await typed('실제 서버 확인 이유')
    await pressCta('확인')
    await pressContinue()
    await expectHeading(DONE)
    await typed('실제 서버에 저장한다')
    await pressCta('확인')
    await pressContinue()
    // 일정 항목은 얼마나·언제를 묻지 않는다: 다음은 둘째 일의 왜다.
    await expectHeading(WHY)
    assert.equal(await taskLine(), '두 번째 할 일')
  })
  await step('close-resume', async () => {
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    await todayCard().getByRole('button', { name: '이어 하기', exact: true }).waitFor({ timeout: 15_000 })
    const saved = await readToday(MAIN)
    assert.equal(saved.opening.items[0].impact, '실제 서버 확인 이유')
    assert.equal(saved.opening.items[0].doneCondition, '실제 서버에 저장한다')
    assert.equal(saved.opening.items[0].scheduleId, 1)
    assert.equal(saved.opening.items[0].scheduleOrigin, 'EXISTING', '오늘 일정을 고른 항목은 원래 있던 일정을 가리킨다')
    await todayCard().getByRole('button', { name: '이어 하기', exact: true }).click()
    await expectHeading(WHY)
    assert.equal(await taskLine(), '두 번째 할 일', '멈춘 곳(둘째 일의 왜)부터')
  })

  // conflict: 다른 화면이 먼저 바꿨다
  const asSaveItem = (item) => {
    const answers = { impact: item.impact, impactSource: item.impactSource, doneCondition: item.doneCondition, doneConditionSource: item.doneConditionSource, deferred: item.deferred }
    return item.scheduleId !== null ? { scheduleId: item.scheduleId, ...answers } : { taskId: item.taskId, ...answers, plannedMinutes: item.plannedMinutes, plannedStart: item.plannedStart ? seoulLocal(item.plannedStart) : null }
  }
  await step('conflict', async () => {
    const latest = (await readToday(MAIN)).opening
    const bump = await direct(MAIN, 'PUT', '/v2/day-openings/today', {
      date, expectedVersion: latest.version, firstTaskId: latest.firstTaskId, firstScheduleId: latest.firstScheduleId, items: latest.items.map(asSaveItem),
    })
    assert.equal(bump.status, 200, JSON.stringify(bump.json))
    const before = puts().length
    const evaluatesBefore = callsOf('POST', '/v2/day-openings/today/evaluate').length
    await typed('충돌 전에 쓴 이유')
    // 답 확인은 저장 전 변경이라 계산(`POST /today/evaluate`)을 부른다. 다른 화면이 version을 올렸으니 계산이 먼저 409를 받고,
    // 저장과 같이 서버 문구 토스트 한 번 + 다시 읽기다(판단 10). "계속"(저장)까지 가지 않는다.
    await pressCta('확인')
    const message = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    await page.getByText(message, { exact: true }).first().waitFor()
    const conflict = await until(() => callsOf('POST', '/v2/day-openings/today/evaluate').slice(evaluatesBefore).find((entry) => entry.status === 409), '계산의 409')
    assert.equal(conflict.response.code, 'VERSION_CONFLICT')
    sameKeys('409', conflict.response, KEYS.conflict)
    assert.equal(conflict.response.message, message)
    await quiet(puts().length, puts, '알린 뒤 사람이 누르기 전에는 저장하지 않는다')
    assert.equal(puts().length, before, '저장은 보내지 않았다')
    await expectHeading(WHY)
    assert.equal(await toastCount(message), 1, '토스트는 한 번')
  }, { errors: [/status of 409/, /API Error.*409/, /status: 409/] })

  /** 지금 문제 하나에 답한다: 왜·어디까지는 비어 있으면 쓰고, 얼마나는 고른 분 그대로. "언제"는 따로 다룬다. */
  const answerText = async (title) => {
    if ((await pressedCount()) === 0) {
      const free = card().locator('input.day-opening__free')
      if (!(await free.inputValue())) await typed(title === WHY ? '실제 서버 이유' : '실제 서버 완료 조건')
    }
  }
  await step('save-lost', async () => {
    const title = await heading().textContent()
    if (title === WHY || title === DONE) await answerText(title)
    await pressCta('확인')
    if (await keepButton().count()) await keepButton().click()
    const before = puts().length
    failNext = 'lost'
    await pressCta('계속')
    await page.locator('.day-opening__save-failed').getByText('저장하지 못했어요').waitFor()
    const lost = puts().at(-1)
    assert.equal(lost.lost, true)
    assert.equal(lost.status, 200, '서버에는 이미 반영됐다')
    assert.equal(puts().length, before + 1)
    await page.locator('.day-opening__save-failed').getByRole('button', { name: '다시 시도' }).waitFor()
  }, { errors: [/status of 503/, /API Error.*503/, /status: 503/] })
  await step('save-lost-retry', async () => {
    const before = puts().length
    await page.locator('.day-opening__save-failed').getByRole('button', { name: '다시 시도' }).click()
    // D3 final-review "Declined to judge": 잃은 저장을 다시 보내면 서버에는 이미 반영돼 있어 409 VERSION_CONFLICT가 한 번 알려진다.
    const message = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    const retried = await until(() => puts().slice(before).find((entry) => entry.status === 409), '재시도의 409')
    assert.equal(retried.response.code, 'VERSION_CONFLICT')
    await page.getByText(message, { exact: true }).first().waitFor()
    await page.locator('.day-opening__save-failed').waitFor({ state: 'detached' })
    await quiet(before + 1, () => puts().slice(0), '재시도는 한 번만 보낸다')
    assert.equal(await toastCount(message), 1, '토스트는 한 번')
  }, { errors: [/status of 409/, /API Error.*409/, /status: 409/] })

  // 할 일마다 고른 시각: 제목 → { label, local }
  const chosen = new Map()
  const TASK_ORDER = [filler.title, personalA.title]
  const takenBy = (title) =>
    TASK_ORDER.slice(0, TASK_ORDER.indexOf(title)).flatMap((other) => {
      const entry = chosen.get(other)
      if (!entry) return []
      const start = seoulEpoch(entry.local)
      return [[start, start + entry.minutes * 60_000]]
    })
  const asked = []
  let sawSearched = false
  /** 마지막으로 받은 "언제" focus(저장·계산 응답의 `plan.focus`, step = WHEN). 화면의 보기는 이 단계에 들어서며 받은 이 값이다. */
  const lastWhenFocus = () =>
    native.filter((entry) => entry.status === 200 && ((entry.method === 'PUT' && entry.path === '/v2/day-openings/today') || entry.path === '/v2/day-openings/today/evaluate'))
      .map((entry) => entry.response?.plan?.focus).filter((focus) => focus?.step === 'WHEN').at(-1)
  /**
   * 남은 문제에 답한다. "언제"는 `whenChoice({ title, labels, pressed })`가 누를 보기 이름을 주면 누르고, null이면 골라진 것을 둔다.
   * 모든 "언제"에서 보기가 실제 서버의 빈 칸 안에 있고 앞 할 일의 칸과 겹치지 않는지 본다.
   */
  const answerRemaining = async (whenChoice) => {
    for (let guard = 0; guard < 60; guard += 1) {
      await settle()
      const title = await heading().textContent()
      if (![WHY, DONE, TIME, WHEN].includes(title)) return title
      const name = await taskLine()
      asked.push([name, title])
      if (title === TIME) {
        // 검색으로 더한 할 일은 충돌 뒤 다시 읽어도 예상 시간(45분)을 미리 고른다.
        if (name === personalA.title) {
          sawSearched = true
          assert.equal(await pressedChip(), '45분', '검색한 할 일의 예상 시간')
        }
        await pressCta('확인')
        if (await keepButton().count()) await keepButton().click()
        await pressContinue()
      } else if (title === WHEN) {
        const today = await readToday(MAIN)
        const minutes = minutesFrom(await card().locator('.day-opening__taskline .day-opening__pill').last().textContent())
        const saved = today.opening.items.find((item) => item.taskTitle === name)
        assert.equal(minutes, saved.plannedMinutes, `"언제"의 할 일 줄에 정한 분(${name})`)
        await whenChips().first().waitFor()
        const labels = await whenLabels()
        assertOptionsFit(labels, lastWhenFocus(), minutes, takenBy(name))
        const pressedNow = (await card().locator('.day-opening__opt--chip[aria-pressed="true"]').count()) ? await pressedChip() : null
        const pick = whenChoice({ title: name, labels, pressed: pressedNow }) ?? pressedNow
        assert.ok(pick, `${name}: 누를 보기`)
        if (pick !== pressedNow) await whenChips().filter({ hasText: new RegExp(`^${pick}$`) }).click()
        chosen.set(name, { label: pick, local: `${date}T${clockOfLabel(pick)}:00`, minutes })
        await pressCta('확인')
        await band().getByText(`${pick}에 시작해요`).waitFor()
        await pressContinue()
      } else {
        await answerText(title)
        await pressCta('확인')
        await pressContinue()
      }
      await page.waitForTimeout(80)
    }
    throw new Error('문제가 끝나지 않는다')
  }

  // 남은 답: 서버가 제안이 없으므로 직접 쓴다. 채움 할 일은 첫 보기, A는 둘째 보기.
  await step('real-answers', async () => {
    const title = await answerRemaining(({ title: name, labels, pressed }) => pressed ?? (name === personalA.title ? labels[1] ?? labels[0] : labels[0]))
    assert.equal(title, FITS)
    assert.ok(sawSearched, '검색한 할 일의 분 단계를 지나지 않았다')
    // 일정 항목(두 번째 할 일)은 왜·어디까지만, 할 일(채움·A)은 왜·어디까지·얼마나·언제.
    const of = (name) => [...new Set(asked.filter(([entry]) => entry === name).map(([, question]) => question))]
    // 둘째 일의 왜는 save-lost에서 답했다. 남은 것은 어디까지뿐이고 얼마나·언제는 없다.
    assert.deepEqual(of('두 번째 할 일'), [DONE])
    for (const name of TASK_ORDER) assert.deepEqual(of(name), [WHY, DONE, TIME, WHEN], name)
    // R2는 시각을 회원 시간대의 LocalDateTime으로 저장하고 일정은 만들지 않는다.
    const saved = await readToday(MAIN)
    for (const name of TASK_ORDER) {
      const item = saved.opening.items.find((entry) => entry.taskTitle === name)
      assert.equal(seoulLocal(item.plannedStart), chosen.get(name).local, `${name}의 저장된 시각`)
      assert.deepEqual([item.scheduleId, item.scheduleOrigin], [null, null], '흐름 중 저장은 일정을 만들지 않는다')
    }
  }, { dark: false })
  await step('real-budget', async () => {
    // 막대는 서버 값이다(계약 BudgetView): 고른 일 = `selectedMinutes`(일정 항목의 분 포함), 쓸 수 있는 시간 = 남은 시간 + 일정 분.
    // 화면이 그리는 것은 마지막 저장 응답의 계획이고, 같은 기록을 다시 읽은 `GET /today`의 계획과 막대 숫자가 같다.
    const budget = puts().filter((entry) => entry.status === 200).at(-1).response.plan.budget
    const latest = await readToday(MAIN)
    checkPlan('real-budget R1', latest.plan)
    assert.deepEqual([latest.plan.budget.selectedMinutes, latest.plan.budget.capacityMinutes], [budget.selectedMinutes, budget.capacityMinutes])
    await card().getByText(`고른 일 ${minutesText(budget.selectedMinutes)}`, { exact: true }).waitFor()
    await card().getByText(`쓸 수 있는 시간 ${minutesText(budget.capacityMinutes)}`, { exact: true }).waitFor()
    assert.equal(budget.showList, false)
    assert.equal(await card().locator('li.day-opening__budget-row').count(), 0, '서버가 줄 목록을 내지 않으면(showList false) 줄이 없다')
  })
  // 이전 단계: ←는 저장하지 않고 마지막 일(A)의 "언제"로 돌아가 저장된 시각을 고른 채 들어간다. 다른 시각을 골라 계속하면 서버 기록이 바뀐다.
  // 이어서 브라우저의 뒤로 키(막아 주는 기록 하나)가 같은 주소에서 한 단계 돌아간다.
  await step('real-back', async () => {
    const backButton = page.locator('button.day-opening__back')
    await quiet(puts().length, puts, '오늘 가능한가에서는 저장하지 않는다')
    const before = await readToday(MAIN)
    const saves = puts().length
    assert.equal(await backButton.getAttribute('aria-label'), '이전 단계')
    await backButton.click()
    await expectHeading(WHEN)
    const title = await taskLine()
    const kept = before.opening.items.filter((item) => !item.deferred)
    assert.equal(title, [...kept].sort((a, b) => a.position - b.position).at(-1).taskTitle, '마지막 일')
    const item = kept.find((entry) => entry.taskTitle === title)
    assert.equal(clockOfLabel(await pressedChip()), seoulLocal(item.plannedStart).slice(11, 16), '저장된 시각이 골라져 있다')
    await quiet(saves, puts, '돌아가기만으로는 저장하지 않는다')
    const labels = await whenLabels()
    const other = labels.find((label) => label !== chosen.get(title).label)
    assert.ok(other, `다른 보기가 있다(${labels})`)
    await whenChips().filter({ hasText: new RegExp(`^${other}$`) }).click()
    assert.equal(await pressedChip(), other)
    chosen.set(title, { ...chosen.get(title), label: other, local: `${date}T${clockOfLabel(other)}:00` })
    await pressCta('확인')
    await pressContinue()
    await expectHeading(FITS)
    await until(() => puts().length > saves && puts().slice(saves).every((entry) => entry.status === 200), '계속의 저장')
    const after = await readToday(MAIN)
    assert.equal(seoulLocal(after.opening.items.find((entry) => entry.id === item.id).plannedStart), chosen.get(title).local, '서버 기록의 시각이 바뀌었다')
    // 브라우저의 뒤로 키: 막아 주는 기록이 쌓이고 화면이 그 위치를 받은 뒤에 누른다.
    await page.waitForFunction(() => window.history.state?.usr?.dayOpeningBackGuard === true)
    await settle()
    const savesBeforeKey = puts().length
    await page.goBack()
    await expectHeading(WHEN)
    assert.equal(await taskLine(), title, '뒤로 키도 마지막 일의 언제')
    assert.ok(page.url().endsWith('/app/day-opening'), `흐름 화면 주소 그대로(${page.url()})`)
    assert.equal(await pressedChip(), other, '방금 저장한 시각이 골라져 있다')
    await quiet(savesBeforeKey, puts, '뒤로 키만으로는 저장하지 않는다')
    await pressCta('확인')
    await pressContinue()
    await expectHeading(FITS)
  })
  await pressContinue()

  // 마무리 직전에 다른 곳에서 채움 할 일의 칸에 약속이 생겼다: 409 SLOT_TAKEN이면 아무 일정도 남지 않고 그 일의 "언제"로 돌아간다.
  let intruder = null
  await step('real-slot-taken', async () => {
    await expectHeading(FIRST)
    await card().locator('button.day-opening__opt', { hasText: '첫 번째 할 일' }).click()
    const schedulesBefore = await schedulesOfDay(MAIN)
    intruder = await seedMeeting(MAIN, '끼어든 약속', chosen.get(filler.title).local, 30)
    const finishCount = finishes().length
    await pressCta('확인')
    const refused = await until(() => finishes().slice(finishCount).at(-1), 'R4 409')
    assert.equal(refused.status, 409, JSON.stringify(refused.response))
    assert.equal(refused.response.code, 'SLOT_TAKEN')
    evidence.slotTaken = { request: refused.body, status: refused.status, response: refused.response }
    sameKeys('409 SLOT_TAKEN', refused.response, KEYS.scheduleConflict)
    for (const entry of refused.response.items) sameKeys('409 SLOT_TAKEN items[i]', entry, KEYS.scheduleConflictItem)
    const latest = await readToday(MAIN)
    const fillerItem = latest.opening.items.find((entry) => entry.taskId === filler.id)
    assert.deepEqual(refused.response.items.map((entry) => entry.itemId), [fillerItem.id], '칸을 빼앗긴 항목만')
    assert.equal(latest.opening.finishedAt, null, '마치지 않았다')
    assert.equal(refused.response.latestVersion, latest.opening.version)
    // 한 트랜잭션: 다른 할 일(A)의 일정도 만들지 않았다. 바뀐 것은 끼어든 약속 하나뿐이다.
    const afterIds = (await schedulesOfDay(MAIN)).map((entry) => entry.id)
    assert.deepEqual(afterIds, [...schedulesBefore.map((entry) => entry.id), intruder.id])
    await expectHeading(WHEN)
    assert.equal(await taskLine(), filler.title, '칸을 빼앗긴 일의 언제')
    await page.getByText(refused.response.message, { exact: false }).first().waitFor()
    // 판단 14: FE는 시작을 비우지 않는다. 칸이 찼으니 서버가 `selected`를 내지 않아 시각이 비어 있다.
    await whenChips().first().waitFor()
    const focus = lastWhenFocus()
    assert.equal(focus.selected, null, '서버가 빼앗긴 시각을 고르지 않는다')
    assert.equal(await card().locator('.day-opening__opt--chip[aria-pressed="true"]').count(), 0, '시각이 비어 있다')
    const labels = await whenLabels()
    assertOptionsFit(labels, focus, chosen.get(filler.title).minutes)
    assert.ok(!labels.includes(chosen.get(filler.title).label), '빼앗긴 시각은 보기에 없다')
  }, { errors: [/status of 409/, /API Error.*409/, /status: 409/] })
  await step('real-slot-retry', async () => {
    const title = await answerRemaining(({ labels, pressed }) => pressed ?? labels[0])
    if (title === FITS) await pressContinue()
    await expectHeading(FIRST)
    if ((await card().locator('button.day-opening__opt[aria-pressed="true"]').count()) === 0)
      await card().locator('button.day-opening__opt', { hasText: '첫 번째 할 일' }).click()
    await pressCta('확인')
    await expectHeading(FINISH)
    const finish = await until(() => finishes().find((entry) => entry.status === 200), 'R4 200')
    assert.deepEqual(finishes().map((entry) => entry.status), [409, 200], '다시 마쳤다')
    assert.equal(finish.response.streak.current, 1)
    assert.equal(finish.response.streakBumped, true, '이 마무리가 오늘을 마쳤다')
  })
  let createdIds = null
  await step('real-first', async () => {
    const finish = finishes().at(-1)
    // R4 본문(판단 15): 마지막 저장 응답 `plan.items` 가운데 NEW·MOVE이고 미루지 않았고 `taskVersion`이 있는 것의 `{taskId, expectedVersion}`.
    // 기대값은 새 계약의 서버 값에서 얻는다(옛 `candidates`는 A3에서 빠진다, 판단 25).
    const lastSaved = puts().filter((entry) => entry.status === 200 && !entry.lost).at(-1).response.plan
    const expectedVersions = lastSaved.items
      .filter((item) => (item.kind === 'NEW' || item.kind === 'MOVE') && !item.deferred && item.taskVersion !== null)
      .map((item) => ({ taskId: item.taskId, expectedVersion: item.taskVersion }))
      .sort((a, b) => a.taskId - b.taskId)
    assert.deepEqual(expectedVersions.map((entry) => entry.taskId), [filler.id, personalA.id].sort((a, b) => a - b), '채움 할 일과 검색한 A')
    assert.deepEqual([...finish.body.taskVersions].sort((a, b) => a.taskId - b.taskId), expectedVersions)
    await page.locator('.day-opening__streak .day-opening-streak__n').filter({ hasText: /^1$/ }).waitFor()
    const latest = await readToday(MAIN)
    assert.ok(latest.opening.finishedAt)
    assert.equal(latest.opening.firstScheduleId, 1)
    assert.equal(latest.opening.firstTaskId, null)
    // R1: 할 일 항목마다 마무리가 만든 일정(CREATED)이 고른 시각·분으로 붙었고, 오늘 일정은 원래 있던 것(EXISTING)이다.
    for (const name of TASK_ORDER) {
      const item = latest.opening.items.find((entry) => entry.taskTitle === name)
      assert.ok(Number.isInteger(item.scheduleId), `${name}: scheduleId`)
      assert.deepEqual([item.scheduleOrigin, item.scheduleState, seoulLocal(item.plannedStart), item.plannedMinutes],
        ['CREATED', 'NOT_STARTED', chosen.get(name).local, chosen.get(name).minutes], name)
      // 일정 API: 그 시각에 그 할 일의 일정이 있다.
      const schedule = await readSchedule(MAIN, item.scheduleId)
      assert.deepEqual([schedule.taskId, schedule.date.dateTime, durationMinutes(schedule.plannedDuration), schedule.state],
        [item.taskId, chosen.get(name).local, chosen.get(name).minutes, 'NOT_STARTED'], `${name}의 일정`)
    }
    for (const [name, id] of [['첫 번째 할 일', 1], ['두 번째 할 일', 2]]) {
      const item = latest.opening.items.find((entry) => entry.taskTitle === name)
      assert.deepEqual([item.scheduleId, item.scheduleOrigin], [id, 'EXISTING'], name)
    }
    evidence.firstFinish = { request: finish.body, status: finish.status, response: finish.response,
      items: latest.opening.items.map(({ id, taskId, taskTitle, scheduleId, plannedStart, plannedMinutes, scheduleOrigin, scheduleState }) => ({ id, taskId, taskTitle, scheduleId, plannedStart, plannedMinutes, scheduleOrigin, scheduleState })) }
    createdIds = TASK_ORDER.map((name) => latest.opening.items.find((entry) => entry.taskTitle === name).scheduleId)
    const day = await schedulesOfDay(MAIN)
    for (const id of createdIds) assert.ok(day.some((entry) => entry.id === id), '그날 일정 목록에 있다')
    assert.equal(day.filter((entry) => entry.taskId === filler.id || entry.taskId === personalA.id).length, 2, '할 일마다 일정 하나')
    // 오늘 계획 판: 서버에 다시 묻지 않고 흐름의 답에서 채운 값이 저장된 하루 열기와 맞는다(시각 순, 모든 줄에 시각).
    const kept = latest.opening.items.filter((item) => !item.deferred)
    await page.locator('.day-opening-panel').waitFor()
    const shape = await panelShape()
    assert.equal(shape.some((entry) => entry.group), false, '시각 없는 줄이 없다')
    const expectedRows = kept.map((item) => [seoulLocal(item.plannedStart).slice(11, 16), item.taskTitle]).sort((a, b) => (a[0] < b[0] ? -1 : 1))
    assert.deepEqual(shape.map(({ time, title }) => [time, title]), expectedRows, '판의 줄 = 고른 일, 시각 순')
    const sumText = await page.locator('.day-opening-panel__sum').textContent()
    // 판의 합계는 서버 `budget.selectedMinutes` 하나다(계약 PanelRowView 아래 문단).
    assert.ok(sumText.includes(`${kept.length}개 · ${minutesText(latest.plan.budget.selectedMinutes)}`), `판의 합계 ${minutesText(latest.plan.budget.selectedMinutes)}: ${sumText}`)
    await page.locator('.day-opening-panel.is-final').waitFor()
    await page.locator('.day-opening-panel__pin').waitFor({ state: 'attached' })
    assert.equal(await button(page, '하루 계획에 배치하기').count(), 0, '하루 계획 넘기기 단추는 없다')
    if (viewportName === 'mobile') {
      assert.equal(await page.locator('.day-opening-panel__toggle').getAttribute('aria-expanded'), 'true', '폰은 마무리에서 판을 펼친다')
    }
  })

  // 5. real-start-first -------------------------------------------------------------------------------------
  await step('real-start-first', async () => {
    await pressCta('첫 일 시작하기')
    await page.waitForURL(/\/app\/today$/)
    await page.locator('.mini-player').first().waitFor()
    await page.locator('.mini-player').getByText('첫 번째 할 일').first().waitFor()
    const schedule = await readSchedule(MAIN, 1)
    assert.equal(schedule.state, 'IN_PROGRESS', '09:20 NOT_STARTED였던 일정이 진행 중이 된다')
  }, { dark: false })

  // 6. real-reopen-move: 다시 정하기에서 A의 시각을 바꿔 다시 마치면 하루 열기가 만든 그 일정이 옮겨진다 -------------------------
  await step('real-reopen-move', async () => {
    await todayCard().getByRole('button', { name: '다시 보기', exact: true }).click()
    await page.waitForURL(/\/app\/day-opening$/)
    await expectHeading(FINISH)
    assert.equal(await page.locator('.day-opening__confetti').count(), 0, '축하 없이')
    await page.locator('.day-opening-panel__pin.is-placed').waitFor({ state: 'attached' })
    assert.equal(await page.locator('.day-opening').getAttribute('data-finale'), null, '마무리 연출 없음')
    assert.equal(await button(page, '하루 계획에 배치하기').count(), 0)
    const before = await readToday(MAIN)
    const schedulesBefore = await schedulesOfDay(MAIN)
    const itemA = before.opening.items.find((entry) => entry.taskId === personalA.id)
    const fillerBefore = await readSchedule(MAIN, createdIds[0])
    await button(page, '다시 정하기').click()
    await expectHeading('오늘은 어떤 일을 할까요?')
    const reopened = await until(() => callsOf('POST', '/v2/day-openings/today/reopen').at(-1), 'R4b')
    assert.equal(reopened.status, 200)
    assert.deepEqual(reopened.response, { version: before.opening.version + 1 })
    const pressed = await card().locator('.day-opening__opt[aria-pressed="true"] b').allTextContents()
    assert.deepEqual([...pressed].sort(), before.opening.items.map((item) => item.taskTitle).sort(), '저장된 답이 모두 고른 채')
    await pressContinue(`${pressed.length}개로 시작`)
    asked.length = 0
    const original = chosen.get(personalA.title).label
    let moved = null
    const title = await answerRemaining(({ title: name, labels, pressed: now }) => {
      if (name !== personalA.title) return null
      // 내가 잡았던 칸이 보기에 다시 있고 골라져 있다. 다른 보기로 바꾼다.
      assert.equal(now && clockOfLabel(now), seoulLocal(itemA.plannedStart).slice(11, 16), 'A의 저장된 시각이 골라져 있다')
      moved = labels.find((label) => label !== original)
      return moved
    })
    assert.ok(moved, 'A의 시각을 바꿨다')
    assert.ok(asked.some(([name, question]) => name === personalA.title && question === WHEN), '다시 정하기에서 A의 언제를 묻는다')
    assert.ok(!asked.some(([name, question]) => name === '첫 번째 할 일' && (question === TIME || question === WHEN)), '시작한 일정은 시각을 묻지 않는다')
    if (title === FITS) await pressContinue()
    await expectHeading(FIRST)
    if ((await card().locator('button.day-opening__opt[aria-pressed="true"]').count()) === 0)
      await card().locator('button.day-opening__opt', { hasText: '첫 번째 할 일' }).click()
    const finishCount = finishes().length
    await pressCta('확인')
    await expectHeading(FINISH)
    const finish = await until(() => finishes().slice(finishCount).at(-1), '다시 마침')
    assert.equal(finish.status, 200, JSON.stringify(finish.response))
    // 서버 기록: 같은 일정, CREATED 그대로, 새 시각.
    const after = await readToday(MAIN)
    const movedA = after.opening.items.find((entry) => entry.taskId === personalA.id)
    assert.deepEqual([movedA.scheduleId, movedA.scheduleOrigin, seoulLocal(movedA.plannedStart)], [itemA.scheduleId, 'CREATED', chosen.get(personalA.title).local])
    assert.notEqual(seoulLocal(movedA.plannedStart), seoulLocal(itemA.plannedStart), '시각이 바뀌었다')
    // 일정 API: 그 일정이 새 시각으로 옮겨졌고, 새로 만들거나 지운 일정은 없다. 바꾸지 않은 채움 할 일의 일정은 그대로다.
    const schedule = await readSchedule(MAIN, itemA.scheduleId)
    assert.deepEqual([schedule.date.dateTime, durationMinutes(schedule.plannedDuration)], [chosen.get(personalA.title).local, itemA.plannedMinutes])
    assert.deepEqual((await schedulesOfDay(MAIN)).map((entry) => entry.id), schedulesBefore.map((entry) => entry.id), '일정 수는 그대로')
    const fillerAfter = await readSchedule(MAIN, createdIds[0])
    assert.deepEqual([fillerAfter.date.dateTime, fillerAfter.plannedDuration, fillerAfter.updatedAt], [fillerBefore.date.dateTime, fillerBefore.plannedDuration, fillerBefore.updatedAt], '보인 값 그대로 다시 저장한 일정은 건드리지 않는다')
    evidence.reopenMove = { request: finish.body, status: finish.status, before: { plannedStart: itemA.plannedStart, schedule: schedulesBefore.find((entry) => entry.id === itemA.scheduleId) },
      after: { plannedStart: movedA.plannedStart, scheduleOrigin: movedA.scheduleOrigin, schedule: { id: schedule.id, date: schedule.date, plannedDuration: schedule.plannedDuration, state: schedule.state } } }
    // 판에 새 시각
    const row = (await panelShape()).find((entry) => entry.title === personalA.title)
    assert.equal(row.time, chosen.get(personalA.title).local.slice(11, 16))
  })

  // 7. real-complete ---------------------------------------------------------------------------------------
  const outcomes = () => native.filter((entry) => entry.method === 'PUT' && /^\/v2\/day-openings\/items\/\d+\/outcome$/.test(entry.path))
  const noSheet = async (message) => {
    await page.waitForTimeout(1500)
    assert.equal(await sheet().count(), 0, message)
  }
  const taskCard = (title) => page.locator('.today-workspace__tasks .workspace-task', { hasText: title }).first()
  await step('real-complete', async () => {
    await page.goto(frontend + '/app/today', { waitUntil: 'domcontentloaded' })
    await todayCard().getByRole('heading', { name: '오늘의 다짐' }).waitFor()
    const items = (await readToday(MAIN)).opening.items
    const firstItem = items.find((item) => item.taskId === 1)
    const laterItem = items.find((item) => item.taskId === 2)
    // ③ 진행 중인 일정을 미니 플레이어에서 완료
    await page.locator('.mini-player').getByRole('button', { name: '완료', exact: true }).click()
    await sheet().getByRole('heading', { name: '오늘 다짐을 확인해요' }).waitFor()
    await sheet().getByRole('button', { name: '다 됐어요', exact: true }).click()
    const met = await until(() => callsOf('PUT', `/v2/day-openings/items/${firstItem.id}/outcome`).at(-1), 'R5 COMPLETION')
    assert.deepEqual(met.body, { outcome: 'MET', via: 'COMPLETION' })
    assert.equal(met.status, 204)
    await sheet().waitFor({ state: 'detached' })
    // ① 오늘 화면에서 다른 고른 할 일의 체크 → 나중에
    const before = outcomes().length
    await taskCard('두 번째 할 일').locator('.workspace-task__check').click()
    await sheet().getByRole('heading', { name: '오늘 다짐을 확인해요' }).waitFor()
    await sheet().getByRole('button', { name: '나중에', exact: true }).click()
    await sheet().waitFor({ state: 'detached' })
    await quiet(before, outcomes, '나중에는 R5를 보내지 않는다')
    assert.equal(callsOf('PUT', `/v2/day-openings/items/${laterItem.id}/outcome`).length, 0)
    // 고르지 않은 할 일은 시트가 뜨지 않는다
    await taskCard(personalB.title).locator('.workspace-task__check').click()
    await noSheet('고르지 않은 할 일은 묻지 않는다')
    assert.equal(outcomes().length, before)
  })
  // 하루 열기가 만든 일정(A)을 일정 카드에서 완료하면 완료 확인 시트가 그 다짐을 묻는다.
  await step('real-complete-created', async () => {
    const item = (await readToday(MAIN)).opening.items.find((entry) => entry.taskId === personalA.id)
    const scheduleCard = page.locator('.schedule-card', { hasText: personalA.title }).first()
    await scheduleCard.getByRole('button', { name: '즉시 완료' }).click()
    await sheet().getByRole('heading', { name: '오늘 다짐을 확인해요' }).waitFor()
    assert.equal((await sheet().locator('.day-opening-sheet__task b').textContent()).trim(), personalA.title)
    await sheet().getByText(`아침에 정한 조건: ${item.doneCondition}`, { exact: false }).waitFor()
    const before = outcomes().length
    await sheet().getByRole('button', { name: '못 했어요', exact: true }).click()
    const put = await until(() => outcomes().slice(before).at(-1), 'R5 COMPLETION(만든 일정)')
    assert.equal(put.path, `/v2/day-openings/items/${item.id}/outcome`)
    assert.deepEqual(put.body, { outcome: 'NOT_MET', via: 'COMPLETION' })
    assert.equal(put.status, 204)
    await page.getByText('결과를 남겼어요.').first().waitFor()
    await sheet().waitFor({ state: 'detached' })
    assert.equal((await readSchedule(MAIN, item.scheduleId)).state, 'COMPLETED', '그 일정이 완료됐다')
    const saved = (await readToday(MAIN)).opening.items.find((entry) => entry.id === item.id)
    assert.deepEqual([saved.outcome, saved.outcomeVia, saved.scheduleState], ['NOT_MET', 'COMPLETION', 'COMPLETED'])
    const row = todayCard().locator('.day-opening-card__rows li', { hasText: personalA.title })
    await row.locator('.day-opening-card__outcome--not_met').waitFor()
  })

  // 8. real-today-share -------------------------------------------------------------------------------------
  await step('real-today-share', async () => {
    const row = todayCard().locator('.day-opening-card__rows li', { hasText: '두 번째 할 일' })
    await row.getByRole('button', { name: '오늘 몫 끝냈어요' }).click()
    const item = (await readToday(MAIN)).opening.items.find((entry) => entry.taskId === 2)
    await sheet().getByRole('heading', { name: '오늘 다짐을 확인해요' }).waitFor()
    await sheet().getByText(item.doneCondition ? `아침에 정한 조건: ${item.doneCondition}` : '오늘 아침에 고른 일이에요', { exact: false }).waitFor()
    await sheet().getByRole('button', { name: '일부만', exact: true }).click()
    const put = await until(() => callsOf('PUT', `/v2/day-openings/items/${item.id}/outcome`).at(-1), 'R5 TODAY_SHARE')
    assert.deepEqual(put.body, { outcome: 'PARTLY', via: 'TODAY_SHARE' })
    assert.equal(put.status, 204)
    await page.getByText('결과를 남겼어요.').first().waitFor()
    await row.locator('.day-opening-card__outcome--partly').waitFor()
    assert.equal((await row.locator('.day-opening-card__outcome').textContent()).trim(), '일부만')
  })

  // 9. real-redecide-kept -----------------------------------------------------------------------------------
  const settleThrough = async () => {
    // 한 단계: 입력이 비어 있으면 쓰고, 확인 → 계속. 답 확인의 계산(`POST /today/evaluate`)이 409를 받으면 "계속"은 누르지 않는다
    // (계산도 저장과 같은 409를 내고, 화면은 토스트 + 다시 읽기로 간다).
    const free = card().locator('input.day-opening__free')
    if ((await free.count()) && !(await free.inputValue()) && (await pressedCount()) === 0) await free.fill('다시 정한 답')
    const evaluatesBefore = callsOf('POST', '/v2/day-openings/today/evaluate').length
    await pressCta('확인')
    const evaluated = await until(() => callsOf('POST', '/v2/day-openings/today/evaluate')[evaluatesBefore], '답 확인의 계산', 5000).catch(() => null)
    if (evaluated?.status === 409) return
    await pressCta('계속')
  }
  await step('real-redecide-kept', async () => {
    await todayCard().getByRole('button', { name: '다시 보기', exact: true }).click()
    await expectHeading(FINISH)
    const version = (await readToday(MAIN)).opening.version
    await button(page, '다시 정하기').click()
    await expectHeading('오늘은 어떤 일을 할까요?')
    const reopened = await until(() => callsOf('POST', '/v2/day-openings/today/reopen').at(-1), 'R4b')
    assert.equal(reopened.status, 200)
    assert.deepEqual(reopened.response, { version: version + 1 })
    const saved = (await readToday(MAIN)).opening.items
    const pressed = await card().locator('.day-opening__opt[aria-pressed="true"] b').allTextContents()
    assert.deepEqual([...pressed].sort(), saved.map((item) => item.taskTitle).sort(), '저장된 답이 모두 고른 채(완료한 할 일·일정도)')
    assert.ok(pressed.includes('첫 번째 할 일') && pressed.includes('두 번째 할 일') && pressed.includes(personalA.title), '완료한 것이 남아 있다')
    const before = puts().length
    await pressCta(`${pressed.length}개로 시작`)
    const put = await until(() => puts()[before], '다시 정한 뒤 PUT')
    assert.equal(put.status, 200, '완료한 할 일이 있어도 TASK_NOT_PICKABLE이 아니다')
  })

  // 10. real-day-finished ------------------------------------------------------------------------------------
  await step('real-day-finished', async () => {
    const current = (await readToday(MAIN)).opening
    const finished = await direct(MAIN, 'POST', '/v2/day-openings/today/finish', { date, expectedVersion: current.version, taskVersions: [] })
    assert.equal(finished.status, 200, JSON.stringify(finished.json))
    const before = puts().length
    const evaluatesBefore = callsOf('POST', '/v2/day-openings/today/evaluate').length
    const message = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
    await settleThrough()
    // 답 확인의 계산이든 계속의 저장이든 먼저 닿은 것이 409 DAY_FINISHED를 받는다(계산도 저장과 같은 409를 낸다).
    const refused = await until(() => [...callsOf('POST', '/v2/day-openings/today/evaluate').slice(evaluatesBefore), ...puts().slice(before)].find((entry) => entry.status === 409), '마친 날의 계산·저장')
    assert.equal(refused.response.code, 'DAY_FINISHED')
    sameKeys('409 DAY_FINISHED', refused.response, KEYS.conflict)
    assert.equal(refused.response.message, message)
    await page.getByText(message, { exact: true }).first().waitFor()
    await expectHeading(FINISH)
    await quiet(puts().length, puts, '그 뒤 PUT이 더 가지 않는다')
    assert.ok(puts().length <= before + 1, '마친 날에 저장을 되풀이하지 않는다')
    assert.equal(await toastCount(message), 1, '토스트는 한 번')
  }, { errors: [/status of 409/, /API Error.*409/, /status: 409/] })

  // 11. real-review ------------------------------------------------------------------------------------------
  await step('real-review', async () => {
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    const links = page.locator('.workspace-sidebar a, .bottom-tab a').filter({ hasText: '통계' })
    let clicked = false
    for (let i = 0; i < (await links.count()) && !clicked; i += 1)
      if (await links.nth(i).isVisible()) { await links.nth(i).click(); clicked = true }
    assert.ok(clicked, '메뉴 통계가 보인다')
    await page.waitForURL(/\/app\/statistics/)
    await page.getByRole('heading', { name: '이번 주 통계' }).waitFor()
    const weekly = await until(() => native.filter((entry) => entry.method === 'GET' && entry.path === '/v2/statistics/weekly-review').at(-1), 'weekly-review')
    assert.equal(weekly.status, 200)
    const commitments = weekly.response.commitments
    sameKeys('commitments', commitments, KEYS.commitments)
    for (const miss of commitments.misses) sameKeys('commitments.misses', miss, KEYS.miss)
    // R6으로 따로 센 값과 같다
    const weekStart = weekly.response.weekStart
    assert.match(weekStart, /^\d{4}-\d{2}-\d{2}$/)
    const range = await direct(MAIN, 'GET', '/v2/day-openings', undefined, { from: weekStart, to: shiftDate(weekStart, 6) })
    assert.equal(range.status, 200, JSON.stringify(range.json))
    for (const day of range.json.openings)
      for (const item of day.items) assert.notEqual(item.actualMinutes, 0, `R6 ${day.date} ${item.taskTitle}: 돌리지 않은 일정은 0분이 아니라 null`)
    assert.deepEqual(commitments, expectedCommitments(range.json.openings, weekStart))
    assert.ok(commitments.openedDays >= 1, '오늘 마친 하루가 센다')
    await page.locator('.weekly-review:not([aria-busy="true"])').waitFor()
    await page.getByRole('heading', { name: '다짐 회고' }).waitFor()
    await page.locator('.commitment-review:not([aria-busy="true"])').waitFor()
    await page.locator('.commitment-review').scrollIntoViewIfNeeded()
    assert.equal(await page.locator('.commitment-review__stats li').first().innerText(), `하루를 연 날 ${commitments.openedDays}/7일`)
    const colored = ['met', 'partly', 'notMet', 'unknown'].filter((key) => commitments[key] > 0).length
    assert.equal(await page.locator('.commitment-review__bar [aria-label]').count(), colored, '결과별 띠의 수')
    // 주간 리뷰 구역 밖에 읽는 중·오류 패널이 더 없다
    assert.equal(await page.locator('[aria-busy="true"], [role="alert"]').evaluateAll((nodes) => nodes.filter((node) => !node.closest('.weekly-review')).length), 0)
  })

  // 12. real-contract ---------------------------------------------------------------------------------------
  failure.step = 'real-contract'
  const base = '/v2/day-openings'
  const dayOpeningCalls = native.filter((entry) => entry.path === base || entry.path.startsWith(base + '/'))
  const seen = new Set()
  for (const entry of dayOpeningCalls) {
    const label = `${entry.method} ${entry.path.replace(/\/\d+\//, '/{id}/')} ${entry.status}`
    seen.add(label)
    const body = entry.response
    if (entry.method === 'GET' && entry.path === `${base}/today`) { assert.equal(entry.status, 200); checkToday(label, body) }
    else if ((entry.method === 'PUT' && entry.path === `${base}/today`) || (entry.method === 'POST' && entry.path === `${base}/today/evaluate`)) {
      if (entry.lost) continue
      if (entry.status === 200) { sameKeys(label, body, KEYS.planResponse); checkPlan(label, body.plan) }
      else if (entry.status === 400) {
        sameKeys(label, body, KEYS.error)
        for (const violation of body.errors) sameKeys(`${label} errors[i]`, violation, KEYS.violation)
      } else if (entry.status === 409) sameKeys(label, body, KEYS.conflict)
      else assert.fail(`${label}: 예상 밖 상태`)
    } else if (entry.method === 'POST' && entry.path === `${base}/today/suggestions`) {
      assert.equal(entry.status, 200)
      sameKeys(label, body, KEYS.r3)
      for (const item of body.items) sameKeys(`${label} items[i]`, item, KEYS.r3item)
    } else if (entry.method === 'POST' && entry.path === `${base}/today/finish`) {
      if (entry.status === 409) {
        // ADR-0039 §4: 일정을 만들지 못한 마무리의 409 본문
        sameKeys(label, body, KEYS.scheduleConflict)
        for (const item of body.items) sameKeys(`${label} items[i]`, item, KEYS.scheduleConflictItem)
        continue
      }
      assert.equal(entry.status, 200)
      sameKeys(label, body, KEYS.finish)
      sameKeys(`${label} streak`, body.streak, KEYS.streak)
    } else if (entry.method === 'POST' && entry.path === `${base}/today/reopen`) { assert.equal(entry.status, 200); sameKeys(label, body, KEYS.version) }
    else if (entry.method === 'GET' && entry.path === `${base}/today/pickable-tasks`) {
      assert.equal(entry.status, 200)
      sameKeys(label, body, KEYS.pickable)
      for (const item of body.entries) sameKeys(`${label} entries[i]`, item, KEYS.pickEntry)
    }
    else if (entry.method === 'PUT' && /\/items\/\d+\/outcome$/.test(entry.path)) { assert.equal(entry.status, 204); assert.equal(body, null) }
    else assert.fail(`${label}: 하네스가 모르는 하루 열기 요청`)
  }
  for (const label of ['GET /v2/day-openings/today 200', 'PUT /v2/day-openings/today 200', 'PUT /v2/day-openings/today 400', 'PUT /v2/day-openings/today 409',
    'POST /v2/day-openings/today/evaluate 200', 'POST /v2/day-openings/today/evaluate 409', 'GET /v2/day-openings/today/pickable-tasks 200',
    'POST /v2/day-openings/today/suggestions 200', 'POST /v2/day-openings/today/finish 200', 'POST /v2/day-openings/today/finish 409', 'POST /v2/day-openings/today/reopen 200', 'PUT /v2/day-openings/items/{id}/outcome 204'])
    assert.ok(seen.has(label), `화면이 부른 요청에 ${label}이 있어야 한다`)
  const range = await direct(MAIN, 'GET', base, undefined, { from: date, to: date })
  assert.equal(range.status, 200)
  sameKeys('R6', range.json, KEYS.range)
  assert.equal(range.json.openings.length, 1)
  for (const opening of range.json.openings) checkOpening('R6', opening)
  const r6 = range.json.openings[0]
  assert.equal(r6.firstScheduleId, 1, 'R6에 첫 일정')
  for (const item of r6.items) assert.ok(Number.isInteger(item.scheduleId) && item.plannedStart, `R6 항목에 scheduleId·plannedStart(${item.taskTitle})`)
  // 9802의 회의 항목: 할 일 없는 일정 항목도 R6에 그대로
  const autoRange = await direct(AUTO, 'GET', base, undefined, { from: date, to: date })
  assert.equal(autoRange.status, 200)
  for (const opening of autoRange.json.openings) checkOpening('R6 9802', opening)
  assert.deepEqual(autoRange.json.openings[0].items.map((item) => [item.taskId, item.scheduleId]), [[null, autoMeeting.id]])
  // 안내 버전은 "2"다(ADR-0039 §5). "1"에 동의하려 하면 CONSENT_OUTDATED.
  const outdated = await direct(MAIN, 'PUT', `${base}/consent`, { disclosureVersion: '1' })
  assert.equal(outdated.status, 409)
  assert.equal(outdated.json.code, 'CONSENT_OUTDATED')
  sameKeys('409 CONSENT_OUTDATED', outdated.json, KEYS.outdated)
  assert.equal(outdated.json.currentVersion, '2')
  counters.n += 1
  console.log(`ok ${viewportName} real-contract`)

  const stray = fallbacks.filter((entry) => /\s\/v2\/(day-openings|plans)(\/|$)/.test(entry))
  await writeFile(path.join(runtime, 'report.json'), JSON.stringify({
    viewport: viewportName, steps: counters.n, evidence, fallbacks: [...new Set(fallbacks)], escaped, requests: seen.size,
    native: native.map(({ method, path: requestPath, search, status }) => `${method} ${requestPath}${search} ${status}`),
  }, null, 2))
  assert.deepEqual(stray, [], '하루 열기·하루 계획 요청이 fallback으로 떨어졌다')
  assert.deepEqual(escaped, [], '바깥 출처 요청')
  assert.deepEqual(errors, [])
  console.log('day-opening real QA: 모든 단계 통과')
} catch (error) {
  await mkdir(runtime, { recursive: true })
  await page?.screenshot({ path: path.join(runtime, 'failure.png'), fullPage: true }).catch(() => {})
  await writeFile(path.join(runtime, 'failure.html'), (await page?.content().catch(() => '')) ?? '')
  await writeFile(path.join(runtime, 'failure.json'), JSON.stringify({ message: String(error?.message ?? error), step: failure.step, url: page?.url(), errors, unstubbed: [...new Set(fallbacks)], native: native.slice(-12) }, null, 2))
  throw error
} finally {
  await browser?.close()
  server.closeAllConnections()
  await new Promise((resolve) => server.close(resolve))
}
