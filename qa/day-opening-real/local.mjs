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
      if (failNext === 'lost' && request.method !== 'GET') {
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
const expectHeading = (text) =>
  page.waitForFunction((wanted) => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent === wanted, text, { timeout: 15_000 })
const puts = () => native.filter((entry) => entry.method === 'PUT' && entry.path === '/v2/day-openings/today')
const callsOf = (method, pathname) => native.filter((entry) => entry.method === method && entry.path === pathname)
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
        result.misses.push({ date: day.date, taskId: item.taskId, taskTitle: item.taskTitle, outcome: item.outcome, doneCondition: item.doneCondition })
    }
  }
  return result
}
const KEYS = {
  today: ['date', 'zoneId', 'opening', 'candidates', 'remainingMinutes', 'streak', 'warmup', 'yesterdayPending', 'suggestions'],
  opening: ['id', 'date', 'startedAt', 'finishedAt', 'firstTaskId', 'version', 'items'],
  item: ['id', 'taskId', 'position', 'taskTitle', 'taskState', 'impact', 'impactSource', 'doneCondition', 'doneConditionSource', 'plannedMinutes', 'deferred', 'outcome', 'outcomeVia', 'actualMinutes'],
  candidate: ['taskId', 'title', 'deadlineDate', 'importance', 'defaultMinutes', 'preselected', 'calibrationFactor'],
  warmup: ['kind', 'prompt', 'choices', 'answerIndex', 'explanation'],
  suggestions: ['available', 'consent', 'dailyLimit', 'usedToday'],
  consent: ['currentVersion', 'consented', 'provider'],
  streak: ['current', 'todayDone'],
  r3: ['source', 'items'],
  r3item: ['taskId', 'impacts', 'doneConditions'],
  finish: ['version', 'streak'],
  version: ['version'],
  conflict: ['code', 'message', 'latestVersion'],
  outdated: ['code', 'message', 'currentVersion'],
  error: ['timestamp', 'status', 'error', 'message', 'path', 'errors'],
  violation: ['field', 'rejectedValue', 'reason'],
  range: ['from', 'to', 'openings'],
  commitments: ['openedDays', 'longestStreak', 'items', 'met', 'partly', 'notMet', 'unknown', 'deferred', 'plannedMinutes', 'actualMinutes', 'actualUnknown', 'misses'],
  miss: ['date', 'taskId', 'taskTitle', 'outcome', 'doneCondition'],
}
const checkOpening = (label, view) => {
  sameKeys(`${label} opening`, view, KEYS.opening)
  for (const item of view.items) sameKeys(`${label} item`, item, KEYS.item)
}
const checkToday = (label, today) => {
  sameKeys(`${label} R1`, today, KEYS.today)
  if (today.opening) checkOpening(`${label} R1`, today.opening)
  for (const candidate of today.candidates) sameKeys(`${label} candidate`, candidate, KEYS.candidate)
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
  const autoTask = await seedTask(AUTO, '자동 열기 할 일', tomorrow, 5, 30)
  const seeded = await readToday(MAIN)
  assert.equal(seeded.opening, null)
  assert.equal(seeded.candidates.length, 8, '후보는 가득 찼다')
  assert.ok(!seeded.candidates.some((c) => [personalA.id, personalB.id].includes(c.taskId)), 'A·B는 후보 밖에서 검색으로 더한다')
  assert.deepEqual(seeded.candidates.filter((c) => c.preselected).map((c) => c.taskId).sort(), [1, 2, 5], '미리 고른 것')
  assert.ok((await readToday(AUTO)).candidates.some((c) => c.taskId === autoTask.id))
  console.log(`ok ${viewportName} seed`)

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
    assert.ok(joined.includes(`오늘 후보 ${autoToday.candidates.length}`) || stats.some((text) => /오늘 후보/.test(text) && text.includes(String(autoToday.candidates.length))), `오늘 후보 ${autoToday.candidates.length}: ${joined}`)
    assert.ok(stats.some((text) => /남은 시간/.test(text) && text.includes(minutesText(autoToday.remainingMinutes))), `남은 시간 ${minutesText(autoToday.remainingMinutes)}: ${joined}`)
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    await todayCard().getByRole('heading', { name: '하루 열기' }).waitFor()
  })
  assert.equal((await readToday(AUTO)).opening, null, '그만하기는 기록을 만들지 않는다')

  // 3. real-flow (9801) -------------------------------------------------------------------------------------
  const r1 = await readToday(MAIN)
  assert.equal(r1.opening, null)
  await useMember(MAIN)
  const typed = (text) => card().locator('input.day-opening__free').fill(text)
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
  await pressCta('계속')
  await step('real-pick', async () => {
    await expectHeading('오늘은 어떤 일을 할까요?')
    const wanted = r1.candidates.filter((c) => c.preselected).map((c) => c.title).sort()
    const pressed = await card().locator('.day-opening__opt[aria-pressed="true"] b').allTextContents()
    assert.deepEqual([...pressed].sort(), wanted, '미리 고른 것이 R1 preselected와 같다')
    await button(card(), '다른 할 일 찾기').click()
    await card().locator('input[type="search"]').fill(personalA.title)
    const found = card().locator('.day-opening__search .day-opening__opt', { hasText: personalA.title })
    await found.waitFor()
    const search = native.filter((entry) => entry.path === '/v2/workspace/tasks' && new URLSearchParams(entry.search).get('q') === personalA.title).at(-1)
    assert.ok(search, '검색 요청')
    assert.equal(new URLSearchParams(search.search).get('status'), 'OPEN', '검색은 status=OPEN을 싣는다')
    await found.click()
    assert.equal((await cta().textContent()).trim(), '4개로 시작')
  })
  await pressCta('4개로 시작')
  await step('real-why-none', async () => {
    await expectHeading('이 일을 하면 뭐가 좋아지나요?')
    const first = await until(() => puts()[0], '첫 PUT')
    assert.equal(first.body.expectedVersion, 0, '처음 저장은 expectedVersion 0')
    assert.equal(first.status, 200)
    assert.deepEqual(first.response, { version: 1 })
    await card().getByText('이번에는 제안이 없어요. 직접 써 주세요.').waitFor()
    const r3 = await until(() => callsOf('POST', '/v2/day-openings/today/suggestions').at(-1), 'R3')
    assert.equal(r3.response.source, 'NONE')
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
    await expectHeading('이 일을 하면 뭐가 좋아지나요?')
  }, { errors: [/status of 400/, /API Error.*400/, /status: 400/] })
  await step('real-done-typed', async () => {
    await typed('실제 서버 확인 이유')
    await pressCta('확인')
    await pressCta('계속')
    await expectHeading('다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
    await typed('실제 서버에 저장한다')
    await pressCta('확인')
    await pressCta('계속')
    await expectHeading('오늘 이 일에 몇 분 쓸까요?')
  })
  await step('close-resume', async () => {
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    await todayCard().getByRole('button', { name: '이어 하기', exact: true }).waitFor({ timeout: 15_000 })
    const saved = await readToday(MAIN)
    assert.equal(saved.opening.items[0].impact, '실제 서버 확인 이유')
    assert.equal(saved.opening.items[0].doneCondition, '실제 서버에 저장한다')
    await todayCard().getByRole('button', { name: '이어 하기', exact: true }).click()
    await expectHeading('오늘 이 일에 몇 분 쓸까요?')
    assert.equal(await card().locator('.day-opening__opt[aria-pressed="true"]').count(), 1, '저장된 분이 골라져 있다')
  })

  // conflict: 다른 화면이 먼저 바꿨다
  await step('conflict', async () => {
    const latest = (await readToday(MAIN)).opening
    const bump = await direct(MAIN, 'PUT', '/v2/day-openings/today', {
      date, expectedVersion: latest.version, firstTaskId: latest.firstTaskId,
      items: latest.items.map((item) => ({ taskId: item.taskId, impact: item.impact, impactSource: item.impactSource, doneCondition: item.doneCondition, doneConditionSource: item.doneConditionSource, plannedMinutes: item.plannedMinutes, deferred: item.deferred })),
    })
    assert.equal(bump.status, 200)
    const before = puts().length
    await pressCta('확인')
    await pressCta('계속')
    const message = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    await page.getByText(message, { exact: true }).first().waitFor()
    const conflict = puts().at(-1)
    assert.equal(conflict.status, 409)
    assert.equal(conflict.response.code, 'VERSION_CONFLICT')
    sameKeys('409', conflict.response, KEYS.conflict)
    assert.equal(conflict.response.message, message)
    await quiet(puts().length, puts, '알린 뒤 사람이 누르기 전에는 저장하지 않는다')
    assert.equal(puts().length, before + 1)
    assert.equal(await toastCount(message), 1, '토스트는 한 번')
  }, { errors: [/status of 409/, /API Error.*409/, /status: 409/] })

  let sawSearched = false
  const answerRemaining = async () => {
    for (let guard = 0; guard < 60; guard += 1) {
      const title = await heading().textContent()
      if (title === '오늘 이 일에 몇 분 쓸까요?') {
        // 검색으로 더한 할 일은 충돌 뒤 다시 읽어도 예상 시간(45분)을 미리 고른다.
        if ((await card().locator('.day-opening__taskline b').textContent()) === personalA.title) {
          sawSearched = true
          assert.equal((await card().locator('button.day-opening__opt[aria-pressed="true"]').textContent()).trim(), '45분', '검색한 할 일의 예상 시간')
        }
        await pressCta('확인')
        const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
        if (await keep.count()) await keep.click()
        await pressCta('계속')
      } else if (title === '이 일을 하면 뭐가 좋아지나요?' || title === '다 했다고 말하려면 무엇이 끝나 있어야 하나요?') {
        const existing = card().locator('button.day-opening__opt[aria-pressed="true"]')
        if ((await existing.count()) === 0) await typed(title.startsWith('이 일') ? '실제 서버 이유' : '실제 서버 완료 조건')
        await pressCta('확인')
        await pressCta('계속')
      } else return title
      await page.waitForTimeout(80)
    }
    throw new Error('문제가 끝나지 않는다')
  }

  await step('save-lost', async () => {
    await pressCta('확인')
    const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
    if (await keep.count()) await keep.click()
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

  // 남은 답: 서버가 제안이 없으므로 직접 쓴다.
  await step('real-answers', async () => {
    const title = await answerRemaining()
    assert.equal(title, '오늘 시간 안에 들어와요')
    assert.ok(sawSearched, '검색한 할 일의 분 단계를 지나지 않았다')
  }, { dark: false })
  await step('real-budget', async () => {
    const latest = await readToday(MAIN)
    const total = latest.opening.items.filter((item) => !item.deferred).reduce((sum, item) => sum + item.plannedMinutes, 0)
    await card().getByText(`고른 일 ${minutesText(total)}`, { exact: true }).waitFor()
    await card().getByText(`남은 시간 ${minutesText(latest.remainingMinutes)}`, { exact: true }).waitFor()
    assert.equal(await card().locator('li.day-opening__budget-row').count(), 0, '시간 안이고 미룬 일이 없으면 줄 목록이 없다')
  })
  // 이전 단계: ←는 저장하지 않고 마지막 일의 얼마나로 돌아가 저장된 분을 고른 채 들어간다. 다른 분을 골라 계속하면 서버 기록이 바뀐다.
  // 이어서 브라우저의 뒤로 키(막아 주는 기록 하나)가 같은 주소에서 한 단계 돌아간다.
  await step('real-back', async () => {
    const backButton = page.locator('button.day-opening__back')
    const chip = (text) => card().locator('.day-opening__opt--chip').filter({ hasText: new RegExp(`^${text}$`) })
    const pressedChip = async () => (await card().locator('.day-opening__opt--chip[aria-pressed="true"]').textContent()).trim()
    const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
    const fits = '오늘 시간 안에 들어와요'
    await quiet(puts().length, puts, '오늘 가능한가에서는 저장하지 않는다')
    const before = await readToday(MAIN)
    const saves = puts().length
    assert.equal(await backButton.getAttribute('aria-label'), '이전 단계')
    await backButton.click()
    await expectHeading('오늘 이 일에 몇 분 쓸까요?')
    const title = (await card().locator('.day-opening__taskline b').textContent()).trim()
    const kept = before.opening.items.filter((item) => !item.deferred)
    const item = kept.find((entry) => entry.taskTitle === title)
    assert.ok(item, `돌아간 단계의 일(${title})이 오늘 기록에 있다`)
    assert.equal(item.taskId, [...kept].sort((a, b) => a.position - b.position).at(-1).taskId, '마지막 일')
    assert.equal(await pressedChip(), minutesText(item.plannedMinutes), `저장된 분(${minutesText(item.plannedMinutes)})이 골라져 있다`)
    await quiet(saves, puts, '돌아가기만으로는 저장하지 않는다')
    // 시간 안에 남는 다른 칩 가운데 가장 짧은 것.
    const total = kept.reduce((sum, entry) => sum + entry.plannedMinutes, 0)
    const chips = (await card().locator('.day-opening__opt--chip[aria-pressed="false"]').allTextContents()).map((text) => text.trim())
    const other = chips.find((text) => total - item.plannedMinutes + minutesFrom(text) <= before.remainingMinutes)
    assert.ok(other, `시간 안에 남는 다른 칩이 있다(${chips})`)
    const picked = minutesFrom(other)
    await chip(other).click()
    assert.equal(await pressedChip(), other)
    await pressCta('확인')
    if (await keep.count()) await keep.click()
    await pressCta('계속')
    await expectHeading(fits)
    await until(() => puts().length > saves && puts().slice(saves).every((entry) => entry.status === 200), '계속의 저장')
    const after = await readToday(MAIN)
    assert.equal(after.opening.items.find((entry) => entry.taskId === item.taskId).plannedMinutes, picked, `서버 기록의 분이 ${picked}`)
    const newTotal = after.opening.items.filter((entry) => !entry.deferred).reduce((sum, entry) => sum + entry.plannedMinutes, 0)
    await card().getByText(`고른 일 ${minutesText(newTotal)}`, { exact: true }).waitFor()
    assert.equal(await card().locator('li.day-opening__budget-row').count(), 0)
    // 브라우저의 뒤로 키: 막아 주는 기록이 쌓이고 화면이 그 위치를 받은 뒤에 누른다.
    await page.waitForFunction(() => window.history.state?.usr?.dayOpeningBackGuard === true)
    await settle()
    const savesBeforeKey = puts().length
    await page.goBack()
    await expectHeading('오늘 이 일에 몇 분 쓸까요?')
    assert.equal((await card().locator('.day-opening__taskline b').textContent()).trim(), title, '뒤로 키도 마지막 일의 얼마나')
    assert.ok(page.url().endsWith('/app/day-opening'), `흐름 화면 주소 그대로(${page.url()})`)
    assert.equal(await pressedChip(), other, '방금 저장한 분이 골라져 있다')
    await quiet(savesBeforeKey, puts, '뒤로 키만으로는 저장하지 않는다')
    await pressCta('확인')
    if (await keep.count()) await keep.click()
    await pressCta('계속')
    await expectHeading(fits)
  })
  await pressCta('계속')
  await step('real-first', async () => {
    await expectHeading('가장 먼저 손댈 일은 무엇인가요?')
    await card().locator('button.day-opening__opt', { hasText: '첫 번째 할 일' }).click()
    await pressCta('확인')
    await expectHeading('오늘은 이거 해 봐요!')
    const finish = await until(() => callsOf('POST', '/v2/day-openings/today/finish').at(-1), 'R4')
    assert.equal(finish.status, 200)
    assert.equal(finish.response.streak.current, 1)
    await page.locator('.day-opening__streak .day-opening-streak__n').filter({ hasText: /^1$/ }).waitFor()
    const latest = await readToday(MAIN)
    assert.equal(latest.opening.firstTaskId, 1)
    // 오늘 계획 판: 서버에 다시 묻지 않고 흐름의 답에서 채운 값이 저장된 하루 열기와 맞는다.
    const kept = latest.opening.items.filter((item) => !item.deferred)
    const panel = page.locator('.day-opening-panel')
    await panel.waitFor()
    assert.equal(await page.locator('.day-opening-panel__row').count(), kept.length, '판의 줄 수 = 미루지 않은 일')
    assert.equal((await page.locator('.day-opening-panel__row .day-opening-panel__title').first().textContent()).trim(), '첫 번째 할 일', '첫 순서가 맨 위')
    const sum = kept.reduce((total, item) => total + (item.plannedMinutes ?? 0), 0)
    assert.ok((await page.locator('.day-opening-panel__head h2').textContent()).includes(minutesText(sum)), `판의 합계 ${minutesText(sum)}`)
    await page.locator('.day-opening-panel.is-final').waitFor()
    await page.locator('.day-opening-panel__pin').waitFor({ state: 'attached' })
    if (viewportName === 'mobile') {
      assert.equal(await page.locator('.day-opening-panel__toggle').getAttribute('aria-expanded'), 'true', '폰은 마무리에서 판을 펼친다')
    }
  })

  // 4. real-start-first -------------------------------------------------------------------------------------
  await step('real-start-first', async () => {
    await pressCta('첫 일 시작하기')
    await page.waitForURL(/\/app\/today$/)
    await page.locator('.mini-player').first().waitFor()
    await page.locator('.mini-player').getByText('첫 번째 할 일').first().waitFor()
    const schedule = await direct(MAIN, 'GET', '/v2/schedules/1')
    assert.equal(schedule.json.state, 'IN_PROGRESS', '09:20 NOT_STARTED였던 일정이 진행 중이 된다')
  }, { dark: false })

  let plannedA = null
  // 5. real-plan --------------------------------------------------------------------------------------------
  await step('real-plan', async () => {
    await todayCard().getByRole('button', { name: '다시 보기', exact: true }).click()
    await page.waitForURL(/\/app\/day-opening$/)
    await expectHeading('오늘은 이거 해 봐요!')
    assert.equal(await page.locator('.day-opening__confetti').count(), 0, '축하 없이')
    await page.locator('.day-opening-panel__pin.is-placed').waitFor({ state: 'attached' })
    assert.equal(await page.locator('.day-opening').getAttribute('data-finale'), null, '마무리 연출 없음')
    await button(page, '하루 계획에 배치하기').click()
    await page.waitForURL(/\/app\/plan\?taskIds=\d+(,\d+)*&minutes=\d+(,\d+)*$/)
    const params = new URL(page.url()).searchParams
    const ids = params.get('taskIds').split(',').map(Number)
    const minutes = params.get('minutes').split(',').map(Number)
    const saved = (await readToday(MAIN)).opening.items.filter((item) => !item.deferred && item.plannedMinutes)
    assert.deepEqual([...ids].sort((a, b) => a - b), saved.map((item) => item.taskId).sort((a, b) => a - b), '미룬 것·분 없는 것을 뺀 고른 일')
    ids.forEach((id, index) => assert.equal(minutes[index], saved.find((item) => item.taskId === id).plannedMinutes))
    await page.getByText(`하루 열기에서 고른 ${ids.length}개만 오늘 몫 시간으로 보여 줘요.`).waitFor()
    const plan = await until(() => native.filter((entry) => entry.method === 'GET' && entry.path === '/v2/plans').at(-1), 'GET /v2/plans')
    const query = new URLSearchParams(plan.search)
    assert.equal(query.get('taskIds'), params.get('taskIds'))
    assert.equal(query.get('minutes'), params.get('minutes'))
    assert.equal(query.get('zoneId'), info.zoneId)
    assert.equal(query.has('spaceId') || query.has('projectId'), false, '스페이스·프로젝트를 싣지 않는다')
    assert.equal(plan.status, 200)
    await page.locator('.plan-page__apply').waitFor()
    // 일정이 있는 셋은 블록이 아니다. 일정이 없는 개인 할 일 A만 그 분 길이로 있다(`real-back`이 바꾼 경우 그 저장된 분).
    plannedA = saved.find((item) => item.taskId === personalA.id).plannedMinutes
    assert.deepEqual(plan.response.blocks.map((block) => block.taskId), [personalA.id])
    assert.equal(durationMinutes(plan.response.blocks[0].duration), plannedA)
  })
  await step('real-plan-apply', async () => {
    await page.locator('.plan-page__apply').click()
    const applied = await until(() => callsOf('POST', '/v2/plans/apply').at(-1), 'apply')
    assert.equal(applied.status, 201, '실제 서버는 새 일정을 만들어 201을 준다')
    assert.equal(applied.body.blocks.find((block) => block.taskId === personalA.id).plannedMinutes, plannedA)
    const made = applied.response.schedules[0]
    const read = await direct(MAIN, 'GET', `/v2/schedules/${made.id}`)
    assert.equal(durationMinutes(read.json.plannedDuration), plannedA, '새 일정의 계획 길이')
  })
  await step('real-plan-all', async () => {
    await button(page, '모든 작업 보기').click()
    await page.waitForFunction(() => !window.location.search.includes('taskIds'))
    await page.locator('.plan-page__focus').waitFor({ state: 'detached' })
  })

  // 6. real-today-share -------------------------------------------------------------------------------------
  await step('real-today-share', async () => {
    await page.goto(frontend + '/app/today', { waitUntil: 'domcontentloaded' })
    await todayCard().getByRole('heading', { name: '오늘의 다짐' }).waitFor()
    const row = todayCard().locator('.day-opening-card__rows li', { hasText: personalA.title })
    await row.getByRole('button', { name: '오늘 몫 끝냈어요' }).click()
    const item = (await readToday(MAIN)).opening.items.find((entry) => entry.taskId === personalA.id)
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

  // 7. real-complete ---------------------------------------------------------------------------------------
  const outcomes = () => native.filter((entry) => entry.method === 'PUT' && /^\/v2\/day-openings\/items\/\d+\/outcome$/.test(entry.path))
  const noSheet = async (message) => {
    await page.waitForTimeout(1500)
    assert.equal(await sheet().count(), 0, message)
  }
  const taskCard = (title) => page.locator('.today-workspace__tasks .workspace-task', { hasText: title }).first()
  await step('real-complete', async () => {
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

  // 8. real-redecide-kept -----------------------------------------------------------------------------------
  const settleThrough = async () => {
    // 한 단계: 입력이 비어 있으면 쓰고, 확인 → 계속
    const free = card().locator('input.day-opening__free')
    if ((await free.count()) && !(await free.inputValue())) await free.fill('다시 정한 답')
    await pressCta('확인')
    await pressCta('계속')
  }
  await step('real-redecide-kept', async () => {
    await todayCard().getByRole('button', { name: '다시 보기', exact: true }).click()
    await expectHeading('오늘은 이거 해 봐요!')
    const version = (await readToday(MAIN)).opening.version
    await button(page, '다시 정하기').click()
    await expectHeading('오늘은 어떤 일을 할까요?')
    const reopened = await until(() => callsOf('POST', '/v2/day-openings/today/reopen').at(-1), 'R4b')
    assert.equal(reopened.status, 200)
    assert.deepEqual(reopened.response, { version: version + 1 })
    const saved = (await readToday(MAIN)).opening.items
    const pressed = await card().locator('.day-opening__opt[aria-pressed="true"] b').allTextContents()
    assert.deepEqual([...pressed].sort(), saved.map((item) => item.taskTitle).sort(), '저장된 답이 모두 고른 채(완료한 할 일도)')
    assert.ok(pressed.includes('첫 번째 할 일') && pressed.includes('두 번째 할 일'), '완료한 할 일이 남아 있다')
    const before = puts().length
    await pressCta(`${pressed.length}개로 시작`)
    const put = await until(() => puts()[before], '다시 정한 뒤 PUT')
    assert.equal(put.status, 200, '완료한 할 일이 있어도 TASK_NOT_PICKABLE이 아니다')
  })

  // 9. real-day-finished ------------------------------------------------------------------------------------
  await step('real-day-finished', async () => {
    const current = (await readToday(MAIN)).opening
    const finished = await direct(MAIN, 'POST', '/v2/day-openings/today/finish', { date, expectedVersion: current.version })
    assert.equal(finished.status, 200, JSON.stringify(finished.json))
    const before = puts().length
    const message = '오늘의 하루 열기는 이미 마쳤어요. 다시 정하기를 누른 뒤 고쳐 주세요.'
    await settleThrough()
    const refused = await until(() => puts().slice(before).find((entry) => entry.status === 409), '마친 날의 PUT')
    assert.equal(refused.response.code, 'DAY_FINISHED')
    sameKeys('409 DAY_FINISHED', refused.response, KEYS.conflict)
    assert.equal(refused.response.message, message)
    await page.getByText(message, { exact: true }).first().waitFor()
    await expectHeading('오늘은 이거 해 봐요!')
    await quiet(before + 1, () => puts().slice(0), '그 뒤 PUT이 더 가지 않는다')
    assert.equal(await toastCount(message), 1, '토스트는 한 번')
  }, { errors: [/status of 409/, /API Error.*409/, /status: 409/] })

  // 10. real-review ------------------------------------------------------------------------------------------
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

  // 11. real-contract ---------------------------------------------------------------------------------------
  failure.step = 'real-contract'
  const base = '/v2/day-openings'
  const dayOpeningCalls = native.filter((entry) => entry.path === base || entry.path.startsWith(base + '/'))
  const seen = new Set()
  for (const entry of dayOpeningCalls) {
    const label = `${entry.method} ${entry.path.replace(/\/\d+\//, '/{id}/')} ${entry.status}`
    seen.add(label)
    const body = entry.response
    if (entry.method === 'GET' && entry.path === `${base}/today`) { assert.equal(entry.status, 200); checkToday(label, body) }
    else if (entry.method === 'PUT' && entry.path === `${base}/today`) {
      if (entry.status === 200) sameKeys(label, body, KEYS.version)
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
      assert.equal(entry.status, 200)
      sameKeys(label, body, KEYS.finish)
      sameKeys(`${label} streak`, body.streak, KEYS.streak)
    } else if (entry.method === 'POST' && entry.path === `${base}/today/reopen`) { assert.equal(entry.status, 200); sameKeys(label, body, KEYS.version) }
    else if (entry.method === 'PUT' && /\/items\/\d+\/outcome$/.test(entry.path)) { assert.equal(entry.status, 204); assert.equal(body, null) }
    else assert.fail(`${label}: 하네스가 모르는 하루 열기 요청`)
  }
  for (const label of ['GET /v2/day-openings/today 200', 'PUT /v2/day-openings/today 200', 'PUT /v2/day-openings/today 400', 'PUT /v2/day-openings/today 409',
    'POST /v2/day-openings/today/suggestions 200', 'POST /v2/day-openings/today/finish 200', 'POST /v2/day-openings/today/reopen 200', 'PUT /v2/day-openings/items/{id}/outcome 204'])
    assert.ok(seen.has(label), `화면이 부른 요청에 ${label}이 있어야 한다`)
  const range = await direct(MAIN, 'GET', base, undefined, { from: date, to: date })
  assert.equal(range.status, 200)
  sameKeys('R6', range.json, KEYS.range)
  assert.equal(range.json.openings.length, 1)
  for (const opening of range.json.openings) checkOpening('R6', opening)
  const outdated = await direct(MAIN, 'PUT', `${base}/consent`, { disclosureVersion: '0' })
  assert.equal(outdated.status, 409)
  assert.equal(outdated.json.code, 'CONSENT_OUTDATED')
  sameKeys('409 CONSENT_OUTDATED', outdated.json, KEYS.outdated)
  assert.equal(outdated.json.currentVersion, '1')
  counters.n += 1
  console.log(`ok ${viewportName} real-contract`)

  const stray = fallbacks.filter((entry) => /\s\/v2\/(day-openings|plans)(\/|$)/.test(entry))
  await writeFile(path.join(runtime, 'report.json'), JSON.stringify({
    viewport: viewportName, steps: counters.n, fallbacks: [...new Set(fallbacks)], escaped, requests: seen.size,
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
