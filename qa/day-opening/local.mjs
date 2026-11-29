import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 하루 열기 화면 확인. 모든 응답은 개발 서버의 내장 mock(VITE_USE_MOCK_API, src/mocks/dayOpening.ts)이 만든다.
// QA_ORIGIN을 주면(예: `npm start`의 http://127.0.0.1:4173) 서버를 띄우지 않고 그 주소를 쓴다.
// 장면마다 새 탭에서 로그인한다(새로 읽으면 mock의 상태가 처음으로 돌아간다). 그 안에서는 메뉴와 단추로만 옮겨 다닌다.
process.env.VITE_USE_MOCK_API = 'true'
const { chromium } = createRequire(import.meta.url)('playwright')

const port = 5199
const origin = process.env.QA_ORIGIN ?? `http://127.0.0.1:${port}`
const root = fileURLToPath(new URL('../../', import.meta.url))
const output = process.env.QA_SCREENSHOT_DIR ?? fileURLToPath(new URL('./screenshots/', import.meta.url))
const viewports = {
  desktop: { width: 1280, height: 860 },
  tablet: { width: 768, height: 1024 },
  mobile: { width: 390, height: 800 },
}
const only = process.env.QA_VIEWPORT
const onlyScene = process.env.QA_SCENE

let server = null
if (!process.env.QA_ORIGIN) {
  const { createServer } = await import('vite')
  server = await createServer({ root, clearScreen: false, server: { host: '127.0.0.1', port, strictPort: true } })
  await server.listen()
}

const errors = []
/** 일부러 실패시킨 응답(500·503·409 등)은 앱의 HTTP 도우미가 console.error로 남긴다. 그 장면에서만 기대한 것으로 센다. */
let expected = []
const counters = {}

const settle = (page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every((animation) => animation.playState !== 'running' || animation.effect?.getTiming().iterations === Infinity),
  )

const step = async (page, viewport, name, run, { dark = true } = {}) => {
  try {
    await run()
  } catch (error) {
    const failed = path.join(process.env.QA_FAILED_DIR ?? os.tmpdir(), `day-opening-${viewport}-${name}-failed.png`)
    await page.screenshot({ path: failed }).catch(() => {})
    console.log(`failed ${viewport} ${name} (화면: ${failed})`)
    throw error
  }
  await settle(page)
  counters[viewport] = (counters[viewport] ?? 0) + 1
  const number = String(counters[viewport]).padStart(2, '0')
  const width = await page.evaluate(() => document.documentElement.scrollWidth)
  assert.ok(width <= viewports[viewport].width, `${name}: 가로로 넘친다(${width}px)`)
  const file = `${viewport}-${number}-${name}`
  await page.screenshot({ path: path.join(output, `${file}.png`) })
  if (dark) {
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'dark'
    })
    // 색이 바뀌는 transition이 끝난 뒤에 찍는다.
    await page.waitForTimeout(300)
    await page.screenshot({ path: path.join(output, `${file}-dark.png`) })
    await page.evaluate(() => {
      document.documentElement.dataset.theme = 'light'
    })
    await page.waitForTimeout(300)
  }
  console.log(`ok ${viewport} ${name}`)
}

const button = (scope, name) => scope.getByRole('button', { name, exact: true })
const cta = (page) => page.locator('.day-opening__cta')
const heading = (page) => page.locator('.day-opening__card[data-phase="in"] h1')
const band = (page) => page.locator('.day-opening__band')
const card = (page) => page.locator('.day-opening__card[data-phase="in"]')
const panel = (page) => page.locator('.day-opening-panel')
const panelRows = (page) => page.locator('.day-opening-panel__row')
const progressValue = (page) => page.locator('.day-opening__progress').getAttribute('aria-valuenow').then(Number)
const ctaText = (page) => cta(page).textContent().then((t) => t.trim())
const backButton = (page) => page.locator('button.day-opening__back')
/** 오늘 가능한가의 줄(초안 차례). 줄의 단추는 켜고 끄기, 형제 단추는 줄이기. */
const budgetRows = (page) => card(page).locator('li.day-opening__budget-row')
const budgetRow = (page, title) => budgetRows(page).filter({ has: page.getByText(title, { exact: true }) })
const budgetTitles = (page) => budgetRows(page).locator('.day-opening__opt-text').allTextContents()
/** '1시간 30분' → 90 */
const minutesFrom = (text) => {
  const hours = /(\d+)시간/.exec(text)
  const rest = /(\d+)분/.exec(text)
  return (hours ? Number(hours[1]) * 60 : 0) + (rest ? Number(rest[1]) : 0)
}
/** 가장 긴 줄의 제목(같으면 앞 줄). */
const longestRow = async (page) => {
  const rows = await budgetRows(page).evaluateAll((els) =>
    els.map((el) => ({ title: el.querySelector('.day-opening__opt-text').textContent, minutes: el.querySelector('.day-opening__budget-min').textContent })),
  )
  return rows.reduce((best, row) => (minutesFrom(row.minutes) > minutesFrom(best.minutes) ? row : best)).title
}

/** 세 폭의 배치. `at: 'time'`이면 시간 칩 여섯의 줄 나눔도 본다. */
const assertLayout = async (page, viewport, { at }) => {
  const size = viewports[viewport]
  const m = await page.evaluate(() => {
    const rect = (selector) => {
      const el = document.querySelector(selector)
      if (!el) return null
      const r = el.getBoundingClientRect()
      return { x: r.x, y: r.y, width: r.width, height: r.height, right: r.right, bottom: r.bottom }
    }
    const visible = (selector) => {
      const el = document.querySelector(selector)
      return Boolean(el) && getComputedStyle(el).display !== 'none' && getComputedStyle(el).visibility !== 'hidden' && el.getBoundingClientRect().height > 0
    }
    const panelEl = document.querySelector('.day-opening-panel')
    const body = document.querySelector('.day-opening__body')
    const bodyStyle = getComputedStyle(body)
    const toggle = document.querySelector('.day-opening-panel__toggle')
    return {
      panel: rect('.day-opening-panel'),
      panelStyle: { position: getComputedStyle(panelEl.closest('.day-opening__aside')).position, top: getComputedStyle(panelEl.closest('.day-opening__aside')).top },
      main: rect('.day-opening__main'),
      card: rect('.day-opening__card[data-phase="in"]'),
      foot: rect('.day-opening__foot'),
      footPosition: getComputedStyle(document.querySelector('.day-opening__foot')).position,
      cta: rect('.day-opening__foot .day-opening__cta'),
      ctaVisible: visible('.day-opening__foot .day-opening__cta'),
      free: rect('.day-opening__card[data-phase="in"] .day-opening__free'),
      toggleVisible: visible('.day-opening-panel__toggle'),
      toggleExpanded: toggle?.getAttribute('aria-expanded') ?? null,
      toggleText: toggle?.textContent?.trim() ?? null,
      bodyVisible: visible('.day-opening-panel__body'),
      bodyInner: body.clientWidth - parseFloat(bodyStyle.paddingLeft) - parseFloat(bodyStyle.paddingRight),
      chips: [...document.querySelectorAll('.day-opening__card[data-phase="in"] .day-opening__opt--chip')].map((el) => Math.round(el.getBoundingClientRect().y)),
    }
  })
  assert.ok(m.ctaVisible, `${viewport}: 확인 단추가 보인다`)
  assert.ok(m.cta.width >= 160 - 1 || viewport === 'mobile', `${viewport}: 단추 폭 ${m.cta.width}`)
  if (viewport === 'desktop') {
    assert.ok(Math.abs(m.panel.width - 360) <= 1, `판 폭 ${m.panel.width}`)
    assert.ok(m.panel.x >= m.main.right + 23, `판이 질문 칸 오른쪽에 있다(${m.panel.x} / ${m.main.right})`)
    assert.ok(m.card.width <= 640, `카드 폭 ${m.card.width}`)
    assert.equal(m.panelStyle.position, 'sticky')
    assert.equal(m.panelStyle.top, '16px', '판 위 끝은 16px(마무리 뒤에는 24px)')
    assert.ok(m.cta.width >= 160, `단추 폭 ${m.cta.width}`)
    assert.ok(m.cta.width < m.main.width, `단추는 질문 칸보다 좁다(${m.cta.width} / ${m.main.width})`)
  } else if (viewport === 'tablet') {
    assert.ok(m.bodyInner <= 720, `본문 안쪽 폭 ${m.bodyInner}`)
    assert.ok(m.panel.y >= m.foot.bottom - 1, `판은 질문과 단추 띠 아래(${m.panel.y} / ${m.foot.bottom})`)
    assert.equal(m.toggleVisible, false, '판 토글이 없다')
    assert.ok(m.cta.width >= 160, `단추 폭 ${m.cta.width}`)
  } else {
    assert.ok(m.panel.y < m.card.y, '판은 질문 위의 줄')
    assert.equal(m.toggleExpanded, 'false')
    assert.equal(m.toggleText, '펼치기')
    assert.equal(m.bodyVisible, false, '접힌 판의 몸은 보이지 않는다')
    assert.ok(Math.abs(m.cta.width - (size.width - 32)) <= 1, `단추 폭 ${m.cta.width}`)
    assert.ok(Math.abs(m.foot.bottom - size.height) <= 1, `단추 띠는 아래에 붙는다(${m.foot.bottom})`)
    const toggle = page.locator('.day-opening-panel__toggle')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'true')
    assert.equal((await toggle.textContent()).trim(), '접기')
    assert.equal(await page.locator('.day-opening-panel__body').isVisible(), true, '펼치면 몸이 보인다')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-expanded'), 'false')
    assert.equal(await page.locator('.day-opening-panel__body').isVisible(), false)
  }
  if (viewport !== 'mobile') {
    // 640px부터 단추 띠는 붙지 않고 질문 바로 아래에 있다.
    assert.equal(m.footPosition, 'static', `${viewport}: 단추 띠는 질문 아래`)
    assert.ok(m.foot.y >= m.card.y, '단추 띠는 카드 아래쪽')
    if (viewport === 'desktop' && m.free === null) assert.ok(m.foot.y - m.card.bottom <= 48, `단추 띠가 질문 바로 아래(${m.foot.y - m.card.bottom})`)
  } else {
    assert.equal(m.footPosition, 'sticky', '폰의 단추 띠는 아래에 붙는다')
  }
  if (at === 'time') {
    assert.equal(m.chips.length, 6, '칩 여섯')
    if (viewport === 'mobile') {
      assert.ok(m.chips[0] === m.chips[1] && m.chips[1] === m.chips[2], `첫 셋은 한 줄 ${m.chips}`)
      assert.ok(m.chips[3] > m.chips[2], `넷째는 아래 줄 ${m.chips}`)
    } else {
      assert.ok(m.chips.every((y) => y === m.chips[0]), `여섯이 한 줄 ${m.chips}`)
    }
  }
}

/** 마무리 전에 `data-finale`과 판 토글의 `aria-expanded` 변화를 `[이름, 값, performance.now()]`로 모은다. */
const finaleRecorder = (page) =>
  page.evaluate(() => {
    window.__qaFinale = []
    const root = document.querySelector('.day-opening')
    const log = (name, value) => window.__qaFinale.push([name, value, performance.now()])
    const watchToggle = () => {
      const toggle = document.querySelector('.day-opening-panel__toggle')
      if (!toggle || toggle.__qaWatched) return
      toggle.__qaWatched = true
      new MutationObserver(() => log('expanded', toggle.getAttribute('aria-expanded'))).observe(toggle, { attributes: true, attributeFilter: ['aria-expanded'] })
    }
    watchToggle()
    new MutationObserver(() => watchToggle()).observe(root, { childList: true, subtree: true })
    new MutationObserver(() => log('finale', root.getAttribute('data-finale'))).observe(root, { attributes: true, attributeFilter: ['data-finale'] })
  })
const readFinale = (page) => page.evaluate(() => window.__qaFinale)

const registerEmail = async (page) => {
  const code = new Promise((resolve) => {
    const listen = (message) => {
      const match = /인증 코드: (\d{6})/.exec(message.text())
      if (!match) return
      page.off('console', listen)
      resolve(match[1])
    }
    page.on('console', listen)
  })
  await page.getByPlaceholder('you@example.com').fill('qa@example.com')
  await button(page, '코드 받기').click()
  await page.getByPlaceholder('6자리 숫자').fill(await code)
  await button(page, '이메일 등록').click()
  await page.waitForURL(/\/app\//)
}

/** `beforeSubmit`은 로그인 화면에서(앱이 오늘 화면을 열기 전에) 부른다. mock 조절은 여기서 건다. */
const login = async (page, { username = 'demo', password = 'demo1234', beforeSubmit = async () => {} } = {}) => {
  await page.goto(`${origin}/login`)
  await page.waitForFunction(() => Boolean(window.__pinitMock))
  await beforeSubmit()
  await page.getByPlaceholder('아이디를 입력하세요').fill(username)
  await page.getByPlaceholder('비밀번호를 입력하세요').fill(password)
  await button(page, '로그인').click()
  await page.waitForURL(/\/(app\/|email-registration$)/)
  if (page.url().endsWith('/email-registration')) await registerEmail(page)
  const skip = page.getByRole('button', { name: '건너뛰기', exact: true })
  await skip.waitFor({ timeout: 5000 }).then(() => skip.click(), () => {})
  await skip.waitFor({ state: 'detached' })
}

const mock = (page, script, arg) => page.evaluate(script, arg)

/**
 * mock은 화면의 fetch를 바꿔 답하므로 네트워크 요청이 없다. 화면의 fetch를 한 겹 감싸 보낸 요청과 받은 응답을 센다.
 * 로그인 뒤(mock이 fetch를 바꾼 뒤) 한 번 부른다.
 */
const recordRequests = (page) =>
  page.evaluate(() => {
    if (window.__qaRequests) return
    const log = []
    window.__qaRequests = log
    const inner = window.fetch
    window.fetch = (input, init) => {
      const request = new Request(input, init)
      const entry = { method: request.method, path: new URL(request.url).pathname, headers: Object.fromEntries(request.headers), body: init?.body ?? null, done: false, status: null }
      log.push(entry)
      return inner(input, init).then(
        async (response) => {
          if (entry.path.startsWith('/v2/plans')) {
            entry.url = request.url
            entry.response = await response.clone().text()
          }
          entry.done = true
          entry.status = response.status
          return response
        },
        (error) => {
          entry.done = true
          throw error
        },
      )
    }
  })
const sent = (page, method, pathname) =>
  page.evaluate(([m, p]) => window.__qaRequests.filter((r) => r.method === m && r.path === p), [method, pathname])

/**
 * 하루 열기로 들어간다. 그날 처음 오늘 화면에 오면 저절로 열리고(자동 열기), 그 밖에는 오늘 화면 카드의 단추로 연다.
 */
const openFlow = async (page) => {
  await page.waitForURL(/\/app\/(today|day-opening)$/)
  if (!page.url().endsWith('/app/day-opening')) {
    const auto = await page.waitForURL(/\/app\/day-opening$/, { timeout: 2500 }).then(() => true, () => false)
    if (!auto) {
      const card = page.locator('.day-opening-card')
      await card.locator('button.workspace-button--primary, .day-opening-card__review').first().click()
      await page.waitForURL(/\/app\/day-opening$/)
    }
  }
  await heading(page).waitFor()
}

/** 메뉴로 옮긴다(PC는 사이드바, 폰은 아래 탭). */
const goTab = async (page, label) => {
  const links = page.locator('.workspace-sidebar a, .bottom-tab a').filter({ hasText: label })
  const count = await links.count()
  for (let i = 0; i < count; i += 1) {
    if (await links.nth(i).isVisible()) {
      await links.nth(i).click()
      return
    }
  }
  throw new Error(`메뉴 ${label}이 보이지 않는다`)
}

const pressCta = async (page, label) => {
  const target = cta(page)
  if (label) await target.filter({ hasText: label }).waitFor()
  await target.click()
}

const choose = (page, name) => card(page).getByRole('button', { name, exact: true }).click()

const expectHeading = async (page, text) => {
  await page.waitForFunction(
    (wanted) => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent === wanted,
    text,
  )
}

/** 시작~첫 순서. 장면이 필요한 곳에서 멈추게 `until`을 준다. */
const walkFlow = async (page, viewport, { record = true } = {}) => {
  const run = (name, fn) => (record ? step(page, viewport, name, fn) : fn())
  await recordRequests(page)

  await run('intro', async () => {
    await expectHeading(page, '오늘 하루를 열어 볼까요?')
    assert.equal(await page.locator('.day-opening__stats > div').count(), 3)
    assert.equal(await page.locator('.workspace-sidebar').count(), 0, '사이드바가 없다')
    assert.equal(await page.locator('.bottom-tab').count(), 0, '아래 탭이 없다')
    assert.equal(await page.locator('.top-bar').count(), 0, '앱의 위 막대가 없다')
    await assertLayout(page, viewport, { at: 'question' })
    assert.equal(await panelRows(page).count(), 0, '판은 빈 글')
    await panel(page).getByText('고른 할 일이 여기에 쌓여요.').waitFor({ state: 'attached' })
  })
  await pressCta(page, '시작하기')

  await run('yesterday', async () => {
    await expectHeading(page, '어제 고른 일은 어떻게 됐나요?')
    const row = card(page).locator('li', { hasText: 'UI 리서치 정리' })
    await row.getByRole('button', { name: '일부만', exact: true }).click()
    await pressCta(page, '확인')
    await band(page).getByText('어제 다짐을 정리했어요').waitFor()
  })
  await pressCta(page, '계속')

  await run('warmup-wrong', async () => {
    const choices = card(page).locator('.day-opening__opt')
    await choices.first().waitFor()
    const count = await choices.count()
    assert.equal(count, 3)
    // 정답이 아닌 칸을 일부러 골라 틀린 몸풀기의 안내 줄·흔들림 없음·기본 파랑 단추를 늘 확인한다(정답 위치는 mock이 오늘 응답에 준다).
    const answerIndex = await page.evaluate(async () => {
      const headers = window.__qaRequests.map((r) => r.headers).filter((h) => h?.authorization).at(-1)
      const response = await fetch('/v2/day-openings/today', { headers })
      return (await response.json())?.warmup?.answerIndex
    })
    assert.ok(Number.isInteger(answerIndex), `정답 위치 ${answerIndex}`)
    const wrongIndex = answerIndex === 2 ? 1 : 2
    await choices.nth(wrongIndex).click()
    await pressCta(page, '확인')
    await band(page).locator('strong, b').first().waitFor()
    assert.equal(await band(page).locator('strong, b').first().textContent(), '정답은 이거예요')
    await page.locator('.day-opening-note--warn').waitFor()
    assert.equal(await card(page).locator('.day-opening__opt.is-right').count(), 1)
    assert.equal(await card(page).locator('.day-opening__opt.is-wrong').count(), 1)
    await page.waitForFunction(
      () => getComputedStyle(document.querySelector('.day-opening__opt.is-wrong .day-opening__mark')).backgroundColor === 'rgba(0, 0, 0, 0)',
      null,
      { timeout: 2000 },
    )
    const wrong = await page.locator('.day-opening__opt.is-wrong').evaluate((el) => getComputedStyle(el).animationName)
    assert.equal(wrong, 'none', '틀린 행은 흔들리지 않는다')
    const colors = await cta(page).evaluate((el) => {
      const probe = document.createElement('button')
      probe.className = 'workspace-button workspace-button--primary'
      el.parentElement.append(probe)
      const primary = getComputedStyle(probe).backgroundColor
      probe.remove()
      return { cta: getComputedStyle(el).backgroundColor, primary }
    })
    assert.equal(colors.cta, colors.primary, '단추는 기본 파랑(주황 아님)')
    assert.equal(await choices.nth(0).isDisabled(), true, '다시 누를 수 없다')
  })
  await pressCta(page, '계속')

  await run('pick', async () => {
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    assert.equal((await cta(page).textContent()).trim(), '3개로 시작')
    const pressed = card(page).locator('.day-opening__opt[aria-pressed="true"]')
    assert.equal(await pressed.count(), 3)
    await pressed.first().click()
    assert.equal((await cta(page).textContent()).trim(), '2개로 시작')
    await card(page).locator('.day-opening__opt[aria-pressed="false"]').first().click()
    assert.equal((await cta(page).textContent()).trim(), '3개로 시작')
  })
  await pressCta(page, '3개로 시작')

  await run('consent', async () => {
    await expectHeading(page, '선택지를 AI가 제안해도 될까요?')
    await page.getByText('외부 AI 제공자(Anthropic)', { exact: false }).waitFor()
  })
  await pressCta(page, '동의하고 계속')

  await run('why-ai', async () => {
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    const options = card(page).locator('button.day-opening__opt')
    await options.nth(1).waitFor()
    await assertLayout(page, viewport, { at: 'question' })
  })
  await run('why-ai-confirm', async () => {
    const options = card(page).locator('button.day-opening__opt')
    const chosen = (await options.first().locator('.day-opening__opt-text').textContent()).trim()
    const before = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    await options.first().click()
    await pressCta(page, '확인')
    await band(page).getByText('좋아요, 이게 오늘의 이유예요').waitFor()
    // 확인한 답은 계속 전에도 판의 지금 줄에 보인다(저장은 계속에서).
    const now = page.locator('.day-opening-panel__row.is-now')
    await now.locator('.is-filled', { hasText: chosen }).waitFor({ state: 'attached', timeout: 1500 })
    await page.waitForTimeout(300)
    assert.equal((await sent(page, 'PUT', '/v2/day-openings/today')).length, before, '확인만으로는 저장하지 않는다')
    const rowsBefore = await panelRows(page).count()
    await pressCta(page, '계속')
    await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent?.includes('무엇이 끝나'))
    assert.equal((await sent(page, 'PUT', '/v2/day-openings/today')).length, before + 1, 'PUT 한 번')
    assert.equal(await panelRows(page).count(), rowsBefore, '줄 수는 그대로(3개 고른 그대로)')
  })

  await run('done-typed', async () => {
    const input = card(page).locator('input.day-opening__free')
    await input.fill('예상 질문 7개에 답한다')
    await input.press('Enter')
    await band(page).getByText('완료 조건을 정했어요').waitFor()
    await input.press('Enter').catch(() => page.keyboard.press('Enter'))
    await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
    await card(page).locator('.day-opening__opt--chip').nth(5).waitFor()
    await assertLayout(page, viewport, { at: 'time' })
    // 칩을 바꾸면 판의 분과 요약 합계가 바로 바뀐다.
    const chips = card(page).locator('.day-opening__opt--chip')
    const readPanel = () =>
      page.evaluate(() => ({
        min: document.querySelector('.day-opening-panel__row.is-now .day-opening-panel__min')?.textContent?.trim(),
        sum: document.querySelector('.day-opening-panel__sum')?.textContent?.trim(),
      }))
    const startMinutes = await readPanel()
    const original = await chips.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-pressed') === 'true'))
    const other = original === 0 ? 1 : 0
    await chips.nth(other).click()
    await page.waitForFunction((before) => document.querySelector('.day-opening-panel__row.is-now .day-opening-panel__min')?.textContent?.trim() !== before, startMinutes.min)
    const changed = await readPanel()
    assert.notEqual(changed.sum, startMinutes.sum, '요약 합계가 바뀐다')
    if (original >= 0) {
      await chips.nth(original).click()
      await page.waitForFunction((before) => document.querySelector('.day-opening-panel__row.is-now .day-opening-panel__min')?.textContent?.trim() === before, startMinutes.min)
    }
  })

  await run('time-calibration', async () => {
    await pressCta(page, '확인')
    const chips = page.locator('.day-opening__mini')
    await chips.first().waitFor()
    assert.equal(await chips.count(), 2)
    const picked = page.locator('.day-opening__opt--chip[aria-pressed="true"]')
    assert.equal(await picked.isDisabled(), true)
    const colors = await picked.evaluate((el) => {
      const probe = document.createElement('i')
      probe.style.color = 'var(--workspace-blue)'
      el.parentElement.append(probe)
      const blue = getComputedStyle(probe).color
      probe.remove()
      return { ink: getComputedStyle(el).color, blue }
    })
    assert.equal(colors.ink, colors.blue, '고른 시간 칩 글자는 파랑')
    await chips.filter({ hasText: '그대로' }).click()
    assert.equal(await chips.filter({ hasText: '그대로' }).getAttribute('aria-pressed'), 'true')
  })
  if (viewport === 'tablet') await page.locator('.day-opening__body').evaluate((el) => { el.scrollTop = el.scrollHeight })
  await pressCta(page, '계속')
  await page.waitForFunction(() => document.querySelector('.day-opening__body').scrollTop === 0)
}

/** 첫 문제의 답을 남은 할 일마다 채운다(AI 첫 선택지 → 확인 → 계속, 시간은 그대로). */
const answerRemaining = async (page) => {
  for (let guard = 0; guard < 40; guard += 1) {
    const title = await heading(page).textContent()
    if (title === '오늘 이 일에 몇 분 쓸까요?') {
      await pressCta(page, '확인')
      const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
      if (await keep.count()) await keep.click()
      await pressCta(page, '계속')
    } else if (title === '이 일을 하면 뭐가 좋아지나요?' || title === '다 했다고 말하려면 무엇이 끝나 있어야 하나요?') {
      const options = card(page).locator('button.day-opening__opt')
      await options.first().waitFor()
      await options.first().click()
      await pressCta(page, '확인')
      await pressCta(page, '계속')
    } else {
      return title
    }
    await page.waitForTimeout(50)
  }
  throw new Error('문제가 끝나지 않는다')
}

const sceneFlow = async (browser, viewport) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1 })
  watch(page, viewport)
  await login(page, {
    beforeSubmit: async () => {
      await mock(page, () => window.__pinitMock.dayOpening.setRemainingMinutes(60))
      await mock(page, () => fetch('/v2/time-calibration', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"enabled":true}' }))
    },
  })
  await openFlow(page)
  await walkFlow(page, viewport)
  const reached = await answerRemaining(page)
  assert.equal(reached, '오늘 남은 시간보다 많아요')

  await step(page, viewport, 'budget-over', async () => {
    await page.getByText('이 넘쳐요. 내일로 미룰 일을 눌러 고르세요.', { exact: false }).waitFor()
    assert.ok(await page.locator('.day-opening__fill.is-over').count())
    assert.ok(await page.locator('.day-opening-panel__fill.is-over').count(), '판 막대도 넘친다')
    // 미루지 않은 일마다 한 줄, 처음에는 아무것도 켜지 않는다.
    assert.equal(await budgetRows(page).count(), await panelRows(page).count(), '줄 수는 미루지 않은 일 수')
    assert.equal(await budgetRows(page).count(), 3)
    assert.equal(await budgetRows(page).locator('button.day-opening__opt[aria-pressed="true"]').count(), 0, '켜진 줄이 없다')
    assert.equal(await budgetRows(page).locator('button.day-opening__shrink').count(), 3, '줄마다 줄이기')
    assert.equal(await ctaText(page), '그대로 해 보기')
  })
  await step(page, viewport, 'budget-over-shrink', async () => {
    const before = await progressValue(page)
    const target = await longestRow(page)
    await budgetRow(page, target).locator('button.day-opening__shrink').click()
    await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
    assert.equal((await band(page).textContent()).trim(), '', '띠 없이 바로 간다')
    assert.equal(await card(page).locator('.day-opening__taskline b').textContent(), target, '누른 줄의 일')
    assert.ok((await progressValue(page)) >= before, '막대가 줄지 않았다')
  })
  await answerRemaining(page)
  await pressCta(page, '그대로 해 보기')
  await band(page).getByText('오늘 남은 일정 다시 짜기', { exact: false }).waitFor()
  await pressCta(page, '계속')

  await step(page, viewport, 'first', async () => {
    await expectHeading(page, '가장 먼저 손댈 일은 무엇인가요?')
    await card(page).locator('button.day-opening__opt').first().click()
  })
  const firstTitle = await card(page).locator('button.day-opening__opt[aria-pressed="true"] b').textContent()
  await finaleRecorder(page)
  await pressCta(page, '확인')

  await step(page, viewport, 'finish', async () => {
    await expectHeading(page, '오늘은 이거 해 봐요!')
    // burst가 되면 곧바로(두 프레임 뒤) 색종이 무게중심이 핀 상자 가운데 가까이에 있다.
    const start = await page.evaluate(
      () =>
        new Promise((resolve) => {
          const root = document.querySelector('.day-opening')
          const measure = (tries = 0) =>
            requestAnimationFrame(() =>
              requestAnimationFrame(() => {
                const canvas = document.querySelector('.day-opening__confetti')
                const pin = document.querySelector('.day-opening-panel__pin').getBoundingClientRect()
                const box = canvas?.getBoundingClientRect()
                const data = canvas?.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
                let sx = 0
                let sy = 0
                let n = 0
                if (data)
                  for (let i = 3; i < data.length; i += 4) {
                    if (data[i] === 0) continue
                    const p = (i - 3) / 4
                    sx += p % canvas.width
                    sy += Math.floor(p / canvas.width)
                    n += 1
                  }
                if (!n && tries < 8) return measure(tries + 1)
                const scale = canvas ? canvas.width / box.width : 1
                resolve({
                  streak: document.querySelector('.day-opening__streak .day-opening-streak__n')?.textContent?.trim(),
                  centroid: n ? { x: sx / n / scale + box.x, y: sy / n / scale + box.y } : null,
                  pin: { x: pin.x + pin.width / 2, y: pin.y + pin.height / 2 },
                })
              }),
            )
          if (root.getAttribute('data-finale') === 'burst') return measure()
          new MutationObserver((_, observer) => {
            if (root.getAttribute('data-finale') !== 'burst') return
            observer.disconnect()
            measure()
          }).observe(root, { attributes: true, attributeFilter: ['data-finale'] })
        }),
    )
    assert.ok(start.centroid, '색종이를 그린다')
    const distance = Math.hypot(start.centroid.x - start.pin.x, start.centroid.y - start.pin.y)
    assert.ok(distance <= 60, `색종이는 핀 자리에서 시작한다(${Math.round(distance)}px)`)
    assert.equal(start.streak, '12', '연속은 아직 그대로')
    await page.locator('.day-opening-panel.is-final').waitFor()
    assert.equal(await page.locator('.day-opening-panel__row.is-pinned').count(), 3, '고른 수만큼 줄이 꽂힌다')
    const delays = await page.locator('.day-opening-panel__row').evaluateAll((rows) => rows.map((row) => getComputedStyle(row.querySelector('.day-opening-panel__n')).animationDelay))
    assert.deepEqual(delays, ['0.55s', '0.67s', '0.79s'])
    assert.equal(await page.locator('.day-opening-panel__row .day-opening-panel__title').first().textContent(), firstTitle, '첫 줄이 첫 순서')
    await page.locator('.day-opening[data-finale="done"]').waitFor({ timeout: 4000 })
    await page.waitForTimeout(1200)
    assert.equal(await streakText(page), '13')
    assert.equal(await page.locator('.day-opening__confetti').count(), 0, '끝나면 색종이를 뗀다')
    const record = await readFinale(page)
    const finale = record.filter(([name]) => name === 'finale')
    assert.deepEqual(finale.map(([, value]) => value), ['pin', 'burst', 'done'], '핀 → 색종이 → 끝')
    const [pinAt, burstAt, doneAt] = finale.map(([, , at]) => at)
    assert.ok(Math.abs(burstAt - pinAt - 420) <= 150, `핀 → 색종이 ${Math.round(burstAt - pinAt)}ms`)
    assert.ok(Math.abs(doneAt - burstAt - 2400) <= 400, `색종이 ${Math.round(doneAt - burstAt)}ms`)
    if (viewport === 'mobile') {
      const opened = record.find(([name, value]) => name === 'expanded' && value === 'true')
      assert.ok(opened && opened[2] <= pinAt, '폰은 접힌 줄을 먼저 펼친 뒤 핀을 꽂는다')
    }
    assert.equal(await page.locator('.day-opening-panel__pin.is-placed').count(), 1, '끝나면 핀은 꽂힌 채')
  })
  await page.close()
}

/** 남은 문제를 채우고, 오늘 가능한가는 바꾸지 않고(넘치면 그대로 해 보기) 첫 순서까지 간다. */
const answerToFirst = async (page) => {
  let title = await answerRemaining(page)
  while (title === '오늘 남은 시간보다 많아요' || title === '오늘 시간 안에 들어와요') {
    if (title === '오늘 남은 시간보다 많아요') await pressCta(page, '그대로 해 보기')
    await pressCta(page, '계속')
    await page.waitForTimeout(100)
    title = await heading(page).textContent()
  }
  assert.equal(title, '가장 먼저 손댈 일은 무엇인가요?')
}

/** 고르기에서 `titles`만 고른다. 후보에 없으면 검색으로 더한다. */
const pickOnly = async (page, titles) => {
  const pressed = card(page).locator('.day-opening__opt[aria-pressed="true"]')
  while ((await pressed.count()) > 0) await pressed.first().click()
  for (const title of titles) {
    const listed = card(page).locator('.day-opening__opt', { hasText: title })
    if ((await listed.count()) === 0) {
      const search = card(page).locator('input[type="search"]')
      if ((await search.count()) === 0) await button(card(page), '다른 할 일 찾기').click()
      await search.fill(title)
      await card(page).locator('.day-opening__search .day-opening__opt', { hasText: title }).click()
      await search.fill('')
    }
    await listed.first().waitFor()
    if ((await listed.first().getAttribute('aria-pressed')) !== 'true') await listed.first().click()
  }
}

/** 시작부터 첫 순서까지 빨리 간다. `picks`를 주면 고르기에서 그 제목만 고른다. `first`는 첫 순서로 고를 제목. */
const quickFlow = async (page, { picks = null, first = null } = {}) => {
  await pressCta(page, '시작하기')
  await expectHeading(page, '어제 고른 일은 어떻게 됐나요?')
  await button(page, '건너뛰기').click()
  await card(page).locator('.day-opening__opt').first().waitFor()
  await card(page).locator('.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await pressCta(page, '계속')
  await expectHeading(page, '오늘은 어떤 일을 할까요?')
  if (picks) await pickOnly(page, picks)
  await cta(page).click()
  await heading(page).waitFor()
  if ((await heading(page).textContent()) === '선택지를 AI가 제안해도 될까요?') await pressCta(page, '동의하고 계속')
  await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== '선택지를 AI가 제안해도 될까요?')
  await answerToFirst(page)
  const target = first ? card(page).locator('button.day-opening__opt', { hasText: first }) : card(page).locator('button.day-opening__opt').first()
  await target.click()
  await pressCta(page, '확인')
  await expectHeading(page, '오늘은 이거 해 봐요!')
}

const streakText = (page) => page.locator('.day-opening__streak .day-opening-streak__n').textContent().then((t) => t.trim())
const confettiAlpha = (page) =>
  page.evaluate(() => {
    const canvas = document.querySelector('.day-opening__confetti')
    if (!canvas) return null
    const data = canvas.getContext('2d').getImageData(0, 0, canvas.width, canvas.height).data
    let sum = 0
    for (let i = 3; i < data.length; i += 4) sum += data[i]
    return sum
  })

const sceneReduced = async (browser, viewport) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1, reducedMotion: 'reduce' })
  watch(page, viewport)
  await login(page)
  await openFlow(page)
  await finaleRecorder(page)
  await step(page, viewport, 'finish-reduced', async () => {
    await quickFlow(page)
    // 움직임 줄이기에서는 기다리거나 올라가지 않고 바로 바뀐다(마무리 응답 직후).
    await page.waitForFunction(() => document.querySelector('.day-opening__streak .day-opening-streak__n')?.textContent?.trim() === '13', null, { timeout: 400 })
    await page.waitForTimeout(300)
    assert.equal(await confettiAlpha(page), null, '색종이 캔버스가 없다')
    assert.equal(await page.locator('.day-opening__confetti').count(), 0)
    assert.deepEqual((await readFinale(page)).filter(([name]) => name === 'finale').map(([, value]) => value), ['done'], '끝 하나')
    await page.locator('.day-opening-panel__pin.is-placed').waitFor({ state: 'attached' })
    const pinAnimation = await page.locator('.day-opening-panel__pin svg').evaluate((el) => getComputedStyle(el).animationName)
    assert.equal(pinAnimation, 'none', '핀은 움직이지 않는다')
    assert.equal(await page.locator('.day-opening-panel.is-pinned').count(), 0, '판 눌림 없음')
    const popping = await page.locator('.day-opening-panel__n').evaluateAll((els) => els.map((el) => getComputedStyle(el).animationName))
    assert.ok(popping.length > 0 && popping.every((name) => name === 'none'), `번호가 튀지 않는다 ${popping}`)
    const numbers = await page.locator('.day-opening-panel__n').allTextContents()
    assert.ok(numbers.length > 0 && numbers.every((n) => n.trim() !== ''), '번호는 채워져 있다')
  })
  await page.close()
}

const scenePlan = async (browser, viewport) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1 })
  watch(page, viewport)
  await login(page)
  await recordRequests(page)
  await openFlow(page)
  await quickFlow(page, { picks: ['발표 자료 만들기', '분기 보고서 초안', '메일함 정리'], first: '분기 보고서 초안' })
  await step(page, viewport, 'to-plan', async () => {
    await button(page, '하루 계획에 배치하기').click()
    await page.waitForURL(/\/app\/plan\?taskIds=\d+(,\d+)*&minutes=\d+(,\d+)*$/)
    const params = new URL(page.url()).searchParams
    const ids = params.get('taskIds').split(',').map(Number)
    const minutes = params.get('minutes').split(',').map(Number)
    // 배치 차례는 하루 계획이 정한다(서버는 taskIds 차례를 보지 않는다). 첫 순서를 앞에 두지 않는다.
    assert.deepEqual([...ids].sort((a, b) => a - b), [4, 5, 6], '고른 세 일')
    await page.getByText(`하루 열기에서 고른 ${ids.length}개만 오늘 몫 시간으로 보여 줘요.`).waitFor()
    await page.waitForFunction(() => window.__qaRequests.some((r) => r.path === '/v2/plans' && r.url?.includes('taskIds=') && r.done))
    const plan = await page.evaluate(() => JSON.parse(window.__qaRequests.filter((r) => r.path === '/v2/plans' && r.url?.includes('taskIds=')).at(-1).response))
    assert.ok(plan.blocks.length > 0, '고른 일의 블록')
    for (const block of plan.blocks) {
      const index = ids.indexOf(block.taskId)
      assert.ok(index >= 0, `고른 일만: ${block.taskId}`)
      const m = /^PT(?:(\d+)H)?(?:(\d+)M)?/.exec(block.duration)
      assert.equal(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0), minutes[index], '고른 분')
    }
    await page.locator('.plan-page__apply').click()
    await page.waitForFunction(() => window.__qaRequests.some((r) => r.path === '/v2/plans/apply' && r.done))
    const applied = await page.evaluate(() => {
      const entry = window.__qaRequests.find((r) => r.path === '/v2/plans/apply')
      return { body: JSON.parse(entry.body), response: JSON.parse(entry.response) }
    })
    for (const [index, block] of applied.body.blocks.entries()) {
      assert.equal(block.plannedMinutes, minutes[ids.indexOf(block.taskId)])
      const made = applied.response.schedules[index]
      const m = /^PT(?:(\d+)H)?(?:(\d+)M)?/.exec(made.plannedDuration)
      assert.equal(Number(m[1] ?? 0) * 60 + Number(m[2] ?? 0), block.plannedMinutes, '그 길이의 일정')
    }
  })
  await step(page, viewport, 'plan-all', async () => {
    await button(page, '모든 작업 보기').click()
    await page.waitForFunction(() => !window.location.search.includes('taskIds'))
    await page.locator('.plan-page__focus').waitFor({ state: 'detached' })
  })
  await page.close()
}

const sceneRevisit = async (browser, viewport) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1 })
  watch(page, viewport)
  await login(page)
  await openFlow(page)
  await quickFlow(page)
  const kept = await panelRows(page).locator('.day-opening-panel__title').allTextContents()
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await openFlow(page)
  await step(page, viewport, 'revisit', async () => {
    await expectHeading(page, '오늘은 이거 해 봐요!')
    assert.equal(await page.locator('.day-opening__confetti').count(), 0, '축하 없이')
    await page.locator('.day-opening-panel__pin.is-placed').waitFor({ state: 'attached' })
    assert.equal(await page.locator('.day-opening__confetti').count(), 0)
    assert.equal(await page.locator('.day-opening').getAttribute('data-finale'), null, '마무리 연출 없음')
    assert.equal(await page.locator('.day-opening-panel__toggle').evaluate((el) => el.getAttribute('aria-expanded') === 'true' || getComputedStyle(el).display === 'none'), true, '폰의 줄은 펼쳐 있다')
    assert.deepEqual((await panelRows(page).locator('.day-opening-panel__title').allTextContents()).sort(), [...kept].sort(), '고른 일')
    assert.equal(await streakText(page), '13')
    await button(page, '다시 정하기').click()
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    const pressed = await card(page).locator('.day-opening__opt[aria-pressed="true"] b').allTextContents()
    assert.deepEqual([...pressed].sort(), [...kept].sort(), '저장된 고르기')
  })
  await cta(page).click()
  await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== '오늘은 어떤 일을 할까요?')
  await answerToFirst(page)
  await pressCta(page, '확인')
  await expectHeading(page, '오늘은 이거 해 봐요!')
  await page.waitForTimeout(1200)
  assert.equal(await streakText(page), '13', '다시 마쳐도 연속 그대로')
  await page.close()
}

const sceneStartFirst = async (browser, viewport) => {
  for (const [first, hasSchedule] of [['UI 리서치 정리', true], ['발표 자료 만들기', false]]) {
    const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1 })
    watch(page, viewport)
    await login(page)
    await openFlow(page)
    const picks = hasSchedule ? null : ['발표 자료 만들기', '메일함 정리']
    await quickFlow(page, { picks, first })
    await step(page, viewport, hasSchedule ? 'start-first-scheduled' : 'start-first-detail', async () => {
      await pressCta(page, '첫 일 시작하기')
      if (hasSchedule) {
        await page.waitForURL(/\/app\/today$/)
        await page.locator('.mini-player').first().waitFor()
        await page.getByText(first).first().waitFor()
      } else {
        await page.waitForURL(/\/app\/tasks\/4$/)
        await page.getByRole('dialog').getByText(first).first().waitFor()
        await page.keyboard.press('Escape')
        await page.waitForURL(/\/app\/today$/)
      }
    }, { dark: false })
    await page.close()
  }
}

const newPage = async (browser, viewport, options = {}) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1, ...options })
  watch(page, viewport)
  return page
}
const sheet = (page) => page.locator('.day-opening-sheet')
const todayCard = (page) => page.locator('.day-opening-card')

const sceneAutoOpen = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await step(page, viewport, 'auto-open', async () => {
    await page.waitForURL(/\/app\/day-opening$/)
    await expectHeading(page, '오늘 하루를 열어 볼까요?')
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).getByRole('heading', { name: '하루 열기' }).waitFor()
    const order = await page.evaluate(() => {
      const card = document.querySelector('.day-opening-card')
      const workspace = document.querySelector('.today-workspace')
      return Boolean(card.compareDocumentPosition(workspace) & Node.DOCUMENT_POSITION_FOLLOWING)
    })
    assert.ok(order, '카드는 오늘 화면의 두 패널 앞')
    await goTab(page, '일정')
    await page.waitForURL(/\/app\/schedules/)
    await goTab(page, '오늘')
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).waitFor()
    await page.waitForTimeout(1500)
    assert.ok(page.url().endsWith('/app/today'), '같은 날 다시 열리지 않는다')
  })
  await page.close()
}

const sceneAutoOff = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await page.waitForURL(/\/app\/day-opening$/)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await step(page, viewport, 'auto-off', async () => {
    await page.getByRole('button', { name: '설정', exact: true }).first().click()
    await page.waitForURL(/\/app\/settings$/)
    const toggle = page.getByRole('button', { name: '아침에 자동으로 열기', exact: true })
    assert.equal(await toggle.getAttribute('aria-pressed'), 'true')
    await toggle.click()
    assert.equal(await toggle.getAttribute('aria-pressed'), 'false')
    await mock(page, () => {
      window.__pinitMock.dayOpening.resetToday()
      // 계정마다 따로 둔다(`pinit.dayOpening.autoOpenedOn.{계정}`).
      Object.keys(localStorage)
        .filter((key) => key.startsWith('pinit.dayOpening.autoOpenedOn'))
        .forEach((key) => localStorage.removeItem(key))
    })
    await goTab(page, '오늘')
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).getByRole('heading', { name: '하루 열기' }).waitFor()
    await page.waitForTimeout(1500)
    assert.ok(page.url().endsWith('/app/today'), '꺼져 있으면 열지 않는다')
  })
  await page.close()
}

const sceneCloseResume = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await recordRequests(page)
  await openFlow(page)
  await pressCta(page, '시작하기')
  await button(page, '건너뛰기').click()
  await card(page).locator('.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await pressCta(page, '계속')
  await pressCta(page, '3개로 시작')
  await pressCta(page, '동의하고 계속')
  await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
  const firstTitle = await card(page).locator('.day-opening__taskline b').textContent()
  await card(page).locator('button.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await pressCta(page, '계속')
  await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
  await card(page).locator('button.day-opening__opt').first().waitFor()
  const chosen = await card(page).locator('button.day-opening__opt').first().textContent()
  await card(page).locator('button.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await mock(page, () => window.__pinitMock.setLatency(1500))
  await pressCta(page, '계속')
  await button(page, '그만하기').click()
  await step(page, viewport, 'close-resume', async () => {
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).getByRole('button', { name: '이어 하기', exact: true }).waitFor({ timeout: 10000 })
    await mock(page, () => window.__pinitMock.setLatency(0))
    await page.waitForFunction(() => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').every((r) => r.done))
    const puts = await sent(page, 'PUT', '/v2/day-openings/today')
    assert.equal(puts.length, 3, '고르기·왜·어디까지')
    assert.ok(puts.every((r) => r.done && r.status === 200), '닫을 때 보내던 저장도 끝났다')
    await todayCard(page).getByRole('button', { name: '이어 하기', exact: true }).click()
    await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
    assert.equal(await card(page).locator('.day-opening__taskline b').textContent(), firstTitle)
    assert.ok(chosen.length > 0)
    assert.equal(await page.locator('.day-opening__card[data-phase="in"] .day-opening__opt[aria-pressed="true"]').count(), 1, '저장된 분이 골라져 있다')
  })
  await page.close()
}

const sceneCommitments = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await openFlow(page)
  await quickFlow(page)
  const count = await panelRows(page).count()
  await page.waitForTimeout(400)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await step(page, viewport, 'commitments', async () => {
    await todayCard(page).getByRole('heading', { name: '오늘의 다짐' }).waitFor()
    assert.equal(await todayCard(page).locator('.day-opening-card__rows li').count(), count)
    const row = todayCard(page).locator('.day-opening-card__rows li').filter({ has: page.getByRole('button', { name: '오늘 몫 끝냈어요' }) }).first()
    await row.getByRole('button', { name: '오늘 몫 끝냈어요' }).click()
    await sheet(page).getByText('아침에 정한 조건:', { exact: false }).waitFor()
  })
  await step(page, viewport, 'completion-sheet', async () => {
    await sheet(page).getByRole('button', { name: '일부만', exact: true }).waitFor()
    if (viewport === 'mobile') {
      const box = await sheet(page).boundingBox()
      assert.ok(Math.abs(box.y + box.height - viewports.mobile.height) <= 1, '폰에서는 화면 아래에 붙는다')
    }
  })
  await step(page, viewport, 'commitments-saved', async () => {
    await sheet(page).getByRole('button', { name: '일부만', exact: true }).click()
    await page.getByText('결과를 남겼어요.').first().waitFor()
    await todayCard(page).locator('.day-opening-card__outcome--partly').first().waitFor()
  })
  await page.close()
}

const sceneCompleteThreeWays = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await openFlow(page)
  await quickFlow(page, { picks: ['분기 보고서 초안', '저녁 30분 걷기', '릴리즈 노트 초안 쓰기'] })
  await page.waitForTimeout(400)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  const taskCard = (title) => page.locator('.today-workspace__tasks .workspace-task', { hasText: title }).first()
  const noSheet = async (message) => {
    await page.waitForTimeout(1200)
    assert.equal(await sheet(page).count(), 0, message)
  }
  await step(page, viewport, 'complete-three-ways', async () => {
    // ① 오늘 화면의 체크
    await taskCard('분기 보고서 초안').locator('.workspace-task__check').click()
    await sheet(page).waitFor()
    await sheet(page).getByRole('button', { name: '다 됐어요', exact: true }).click()
    await sheet(page).waitFor({ state: 'detached' })
    // ② 작업 상세의 완료
    await taskCard('저녁 30분 걷기').locator('.workspace-task__title').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByRole('button', { name: '완료 처리', exact: true }).click()
    await sheet(page).waitFor()
    await sheet(page).getByRole('button', { name: '나중에', exact: true }).click()
    await sheet(page).waitFor({ state: 'detached' })
    await page.keyboard.press('Escape')
    await page.waitForURL(/\/app\/today$/)
    // ③ 연결된 일정의 완료(연결 작업이 함께 완료된다)
    await page.locator('.schedule-card', { hasText: '릴리즈 노트 초안 쓰기' }).first().getByRole('button', { name: '즉시 완료' }).click()
    await sheet(page).waitFor()
    await page.keyboard.press('Escape')
    await sheet(page).waitFor({ state: 'detached' })
    // 기록에 없는 할 일
    await taskCard('온보딩 첫 화면 문구 다듬기').locator('.workspace-task__check').click()
    await noSheet('기록에 없는 할 일은 묻지 않는다')
    // ①을 미완료로 돌렸다가 다시 완료: 결과가 있으므로 묻지 않는다
    await taskCard('분기 보고서 초안').locator('.workspace-task__check').click()
    await page.waitForTimeout(600)
    await taskCard('분기 보고서 초안').locator('.workspace-task__check').click()
    await noSheet('결과가 있는 항목은 묻지 않는다')
    // ②는 나중에였으므로 다시 완료하면 묻는다
    await taskCard('저녁 30분 걷기').locator('.workspace-task__check').click()
    await page.waitForTimeout(600)
    await taskCard('저녁 30분 걷기').locator('.workspace-task__check').click()
    await sheet(page).waitFor()
    await page.keyboard.press('Escape')
  })
  await page.close()
}

const sceneCardFails = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  // 카드의 R1만 실패시킨다(mock은 화면 안의 fetch라 page.route가 닿지 않는다).
  expected = [/API Error.*status: 500.*\/v2\/day-openings\/today/, /하루 열기를 불러오지 못했어요/]
  await page.addInitScript(() => {
    window.__qaFailDayOpening = true
  })
  await login(page, {
    beforeSubmit: async () => {
      await page.evaluate(() => {
        const inner = window.fetch
        window.fetch = (input, init) => {
          const url = new URL(new Request(input, init).url)
          if (window.__qaFailDayOpening && url.pathname === '/v2/day-openings/today')
            return Promise.resolve(new Response(JSON.stringify({ message: '하루 열기를 불러오지 못했어요.' }), { status: 500, headers: { 'Content-Type': 'application/json' } }))
          return inner(input, init)
        }
      })
    },
  })
  await step(page, viewport, 'card-fails', async () => {
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).getByText('하루 열기를 불러오지 못했어요.').waitFor()
    await page.locator('.today-workspace__tasks').waitFor()
    await page.locator('.today-workspace__schedules').waitFor()
    await page.evaluate(() => {
      window.__qaFailDayOpening = false
    })
    await todayCard(page).getByRole('button', { name: '다시 시도', exact: true }).click()
    await page.waitForURL(/\/app\/(today|day-opening)$/)
    await page.waitForFunction(() => window.location.pathname === '/app/day-opening' || document.querySelector('.day-opening-card h2'))
  })
  await page.close()
}

const sceneSettings = async (browser, viewport) => {
  if (viewport !== 'mobile') return
  const page = await newPage(browser, viewport)
  await login(page)
  await openFlow(page)
  await pressCta(page, '시작하기')
  await button(page, '건너뛰기').click()
  await card(page).locator('.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await pressCta(page, '계속')
  await pressCta(page, '3개로 시작')
  await button(page, 'AI 없이 할게요').click()
  await band(page).getByText('직접 쓰거나 지난 답에서 골라요').waitFor()
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await step(page, viewport, 'settings', async () => {
    await page.getByRole('button', { name: '설정', exact: true }).first().click()
    await page.waitForURL(/\/app\/settings$/)
    const card = page.locator('section[aria-label="하루 열기"]')
    await card.getByText('아침에 자동으로 열기').waitFor()
    const again = card.getByRole('button', { name: '다시 묻기', exact: true })
    await again.waitFor()
    await card.scrollIntoViewIfNeeded()
  })
  await page.locator('section[aria-label="하루 열기"]').getByRole('button', { name: '다시 묻기', exact: true }).click()
  await page.locator('section[aria-label="하루 열기"]').getByText('AI 선택지 다시 묻기').waitFor({ state: 'detached' })
  await page.close()
}

const readReview = (page) =>
  page.locator('.commitment-review').evaluate((node) => ({
    stats: [...node.querySelectorAll('.commitment-review__stats li')].map((li) => li.textContent),
    segments: [...node.querySelectorAll('.commitment-review__segment')].map((el) => el.getAttribute('aria-label')),
    misses: [...node.querySelectorAll('.commitment-review__misses li')].map((li) => li.textContent),
  }))

const sceneReview = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await page.waitForURL(/\/app\/day-opening$/)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await goTab(page, '통계')
  await page.waitForURL(/\/app\/statistics/)
  await step(page, viewport, 'review', async () => {
    const section = page.locator('.commitment-review')
    await section.getByRole('heading', { name: '다짐 회고' }).waitFor()
    await section.scrollIntoViewIfNeeded()
    const review = await readReview(page)
    assert.equal(review.stats.length, 3)
    const items = Number(/다짐한 일 (\d+)개/.exec(review.stats[2])[1])
    const sum = review.segments.reduce((total, label) => total + Number(/(\d+)개$/.exec(label)[1]), 0)
    assert.equal(sum, items, '막대 칸의 합이 다짐한 일')
    assert.ok(review.misses.length > 0 && review.misses[0].includes('조건:'), '지키지 못한 다짐에 조건')
    const before = JSON.stringify(review)
    await page.getByRole('button', { name: '지난 주로 이동' }).click()
    await page.waitForFunction(
      (previous) => {
        const node = document.querySelector('.commitment-review')
        if (!node) return false
        const now = JSON.stringify({
          stats: [...node.querySelectorAll('.commitment-review__stats li')].map((li) => li.textContent),
          segments: [...node.querySelectorAll('.commitment-review__segment')].map((el) => el.getAttribute('aria-label')),
          misses: [...node.querySelectorAll('.commitment-review__misses li')].map((li) => li.textContent),
        })
        return now !== previous
      },
      before,
    )
    await page.locator('.commitment-review').scrollIntoViewIfNeeded()
  })
  await page.close()
  // mock의 진행 중인 일정(1번)은 demo의 것이라, pinit 계정에서는 미니 플레이어가 그 일정을 읽다 404를 받는다(기존 mock 동작).
  expected = [/API Error.*status: 404.*\/v2\/workspace\/schedules\/1\b/, /^Failed to load active schedule/]
  const other = await newPage(browser, viewport)
  await login(other, { username: 'pinit', password: 'pinit' })
  await goTab(other, '통계')
  await other.waitForURL(/\/app\/statistics/)
  await step(other, viewport, 'review-empty', async () => {
    await other.locator('.commitment-review').getByText('이번 주에는 하루 열기 기록이 없어요.').waitFor()
    await other.locator('.commitment-review').scrollIntoViewIfNeeded()
  })
  await other.close()
}

/** 시작~고르기 카드까지. */
const toPick = async (page) => {
  await openFlow(page)
  await pressCta(page, '시작하기')
  await heading(page).waitFor()
  if ((await heading(page).textContent()) === '어제 고른 일은 어떻게 됐나요?') await button(page, '건너뛰기').click()
  await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== '어제 고른 일은 어떻게 됐나요?')
  if ((await card(page).locator('.day-opening__kicker').textContent()) === '몸풀기 문제') {
    await card(page).locator('.day-opening__opt').first().click()
    await pressCta(page, '확인')
    await pressCta(page, '계속')
  }
  await expectHeading(page, '오늘은 어떤 일을 할까요?')
}

/** 고르기(미리 고른 셋) → 동의 → 첫 할 일의 왜 카드. */
const toWhy = async (page, { consent = 'accept' } = {}) => {
  await toPick(page)
  await cta(page).click()
  await heading(page).waitFor()
  if ((await heading(page).textContent()) === '선택지를 AI가 제안해도 될까요?') {
    if (consent === 'accept') await pressCta(page, '동의하고 계속')
    else {
      await button(page, 'AI 없이 할게요').click()
      await band(page).getByText('직접 쓰거나 지난 답에서 골라요').waitFor()
      await pressCta(page, '계속')
    }
  }
  await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
}

const toasts = (page, text) => page.locator('.toast, [role="status"], [role="alert"]').filter({ hasText: text })

const sceneAiHistory = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await toWhy(page, { consent: 'decline' })
  await step(page, viewport, 'ai-history', async () => {
    await page.getByText('지난 하루 열기에서 쓴 답이에요.').waitFor()
    assert.ok((await card(page).locator('button.day-opening__opt').count()) > 0, '지난 답 선택지')
  })
  await page.close()
  const page2 = await newPage(browser, viewport)
  await login(page2)
  await toPick(page2)
  // 지난 기록이 없는 할 일만 고른다.
  const pressed = card(page2).locator('.day-opening__opt[aria-pressed="true"]')
  while ((await pressed.count()) > 0) await pressed.first().click()
  await card(page2).locator('.day-opening__opt', { hasText: '릴리즈 노트 초안 쓰기' }).click()
  await cta(page2).click()
  await button(page2, 'AI 없이 할게요').click()
  await pressCta(page2, '계속')
  await step(page2, viewport, 'ai-none', async () => {
    await expectHeading(page2, '이 일을 하면 뭐가 좋아지나요?')
    await page2.getByText('이번에는 제안이 없어요. 직접 써 주세요.').waitFor()
    assert.equal(await card(page2).locator('button.day-opening__opt').count(), 0, '직접 쓰기만')
    await button(page2, '그만하기').click()
    await page2.waitForURL(/\/app\/today$/)
    await mock(page2, () => window.__pinitMock.dayOpening.resetToday())
    await goTab(page2, '일정')
    await goTab(page2, '오늘')
    await page2.waitForURL(/\/app\/today$/)
    await toPick(page2)
    await cta(page2).click()
    await expectHeading(page2, '이 일을 하면 뭐가 좋아지나요?')
  })
  await page2.close()
}

const sceneAiSlow = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/Network Error.*suggestions.*AbortError|Network Error/]
  await login(page, { beforeSubmit: () => mock(page, () => window.__pinitMock.dayOpening.setSuggestionDelay(9000)) })
  await toWhy(page)
  await step(page, viewport, 'ai-slow', async () => {
    await page.locator('.day-opening__skeletons').waitFor()
    const input = card(page).locator('input.day-opening__free')
    await input.fill('직접 쓴 이유')
    assert.equal(await cta(page).isEnabled(), true, '기다리는 동안에도 직접 쓴 글로 확인할 수 있다')
    await pressCta(page, '확인')
    await band(page).getByText('직접 쓴 이유').waitFor()
    await page.getByText('이번에는 제안이 없어요. 직접 써 주세요.').waitFor({ timeout: 9000 })
    await page.waitForTimeout(1500)
    assert.equal(await card(page).locator('button.day-opening__opt').count(), 0, '늦게 온 제안이 생기지 않는다')
    assert.equal(await input.inputValue(), '직접 쓴 이유', '고른 답 그대로')
    await mock(page, () => window.__pinitMock.dayOpening.setSuggestionDelay(900))
  })
  await page.close()
}

const toBudget = async (page) => {
  await toWhy(page)
  const title = await answerRemaining(page)
  assert.equal(title, '오늘 남은 시간보다 많아요')
}

const sceneBudget = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page, { beforeSubmit: () => mock(page, () => window.__pinitMock.dayOpening.setRemainingMinutes(90)) })
  await toBudget(page)
  await step(page, viewport, 'budget-defer', async () => {
    assert.equal(await budgetRows(page).count(), 3)
    assert.equal(await budgetRows(page).locator('button.day-opening__opt[aria-pressed="true"]').count(), 0, '처음에는 아무것도 켜지 않는다')
    assert.equal(await ctaText(page), '그대로 해 보기')
    const rowsBefore = await panelRows(page).count()
    const deferred = (await budgetTitles(page)).slice(0, 2)
    for (const title of deferred) await budgetRow(page, title).locator('button.day-opening__opt').click()
    for (const title of deferred) {
      const row = budgetRow(page, title)
      assert.equal(await row.locator('button.day-opening__opt').getAttribute('aria-pressed'), 'true')
      assert.equal((await row.locator('.day-opening__src').textContent()).trim(), '내일로')
      assert.equal(await row.locator('button.day-opening__shrink').count(), 0, '켜진 줄에는 줄이기가 없다')
    }
    assert.equal(await ctaText(page), '2개 내일로 미루기')
    // 판은 켠 줄을 뺀 값으로 바로 바뀐다(저장 전).
    await page.waitForFunction((n) => document.querySelectorAll('.day-opening-panel__row').length === n, rowsBefore - 2)
    await pressCta(page, '2개 내일로 미루기')
    await band(page).getByText('내일로 옮겼어요').waitFor()
    await pressCta(page, '계속')
    await expectHeading(page, '가장 먼저 손댈 일은 무엇인가요?')
    for (const title of deferred) {
      assert.equal(await card(page).locator('button.day-opening__opt', { hasText: title }).count(), 0, `미룬 일(${title})은 첫 순서에 없다`)
    }
    await card(page).locator('button.day-opening__opt').first().click()
    await pressCta(page, '확인')
    await expectHeading(page, '오늘은 이거 해 봐요!')
    for (const title of deferred) await page.locator('.day-opening-panel__deferred').getByText(title).waitFor()
  })
  await page.close()
}

const sceneShrinkTwice = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page, { beforeSubmit: () => mock(page, () => window.__pinitMock.dayOpening.setRemainingMinutes(130)) })
  await toBudget(page)
  await step(page, viewport, 'shrink-twice', async () => {
    const seen = [await progressValue(page)]
    // 두 번 모두 처음에 가장 길었던 같은 줄의 줄이기를 누른다.
    const row = await longestRow(page)
    const shrinkOnce = async (minutesLabel) => {
      await budgetRow(page, row).locator('button.day-opening__shrink').click()
      await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
      seen.push(await progressValue(page))
      const target = await card(page).locator('.day-opening__taskline b').textContent()
      await card(page).locator('button.day-opening__opt').first().click()
      await pressCta(page, '확인')
      await pressCta(page, '계속')
      seen.push(await progressValue(page))
      await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
      if (minutesLabel) await choose(page, minutesLabel)
      await pressCta(page, '확인')
      const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
      if (await keep.count()) await keep.click()
      await pressCta(page, '계속')
      seen.push(await progressValue(page))
      return target
    }
    const first = await shrinkOnce(null)
    assert.equal(first, row, '누른 줄의 어디까지')
    await expectHeading(page, '오늘 남은 시간보다 많아요')
    const second = await shrinkOnce('30분')
    assert.equal(first, second, '같은 일의 어디까지가 두 번')
    await expectHeading(page, '오늘 시간 안에 들어와요')
    for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i] >= seen[i - 1], `막대가 뒤로 갔다: ${seen}`)
  })
  await page.close()
}

const pressedText = (page) => card(page).locator('button.day-opening__opt[aria-pressed="true"] .day-opening__opt-text').textContent().then((t) => t.trim())
const pressedChip = (page) => card(page).locator('.day-opening__opt--chip[aria-pressed="true"]').textContent().then((t) => t.trim())

/** ← 단추로 한 단계씩 돌아간다. 저장하지 않고, 저장된 답이 골라진 채 들어가며, 막대가 줄어든다. */
const sceneBack = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await recordRequests(page)
  await toWhy(page)
  const firstTitle = await card(page).locator('.day-opening__taskline b').textContent()
  const why = card(page).locator('button.day-opening__opt').first()
  await why.waitFor()
  const whyText = (await why.locator('.day-opening__opt-text').textContent()).trim()
  await why.click()
  await pressCta(page, '확인')
  await pressCta(page, '계속')
  await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
  const done = card(page).locator('button.day-opening__opt').first()
  await done.waitFor()
  const doneText = (await done.locator('.day-opening__opt-text').textContent()).trim()
  await done.click()
  await pressCta(page, '확인')
  await pressCta(page, '계속')
  await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
  // 들어올 때 골라져 있던 칩과 다른 칩을 골라 저장해야, 돌아왔을 때 기본값이 아닌 저장된 분인지 가릴 수 있다.
  const preset = await pressedChip(page)
  const other = card(page).locator('.day-opening__opt--chip[aria-pressed="false"]').first()
  const minutes = (await other.textContent()).trim()
  assert.notEqual(minutes, preset, `기본 칩(${preset})과 다른 칩`)
  await other.click()
  assert.equal(await pressedChip(page), minutes)
  await pressCta(page, '확인')
  // 시간 보정 줄이 뜨면 고른 값을 지키는 '그대로'.
  const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
  if (await keep.count()) await keep.click()
  await pressCta(page, '계속')
  await page.waitForFunction(() => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').every((r) => r.done))
  const savedItems = JSON.parse((await sent(page, 'PUT', '/v2/day-openings/today')).at(-1).body).items
  assert.equal(savedItems[0].plannedMinutes, minutesFrom(minutes), '첫 일에 고른 분을 저장했다')
  await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
  assert.notEqual(await card(page).locator('.day-opening__taskline b').textContent(), firstTitle, '둘째 일의 왜')
  await step(page, viewport, 'back', async () => {
    await page.waitForFunction(() => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').every((r) => r.done))
    const puts = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    const before = await progressValue(page)
    const top = await page.locator('.day-opening__top-row').evaluate((row) => [...row.children].map((el) => el.className))
    const at = (name) => top.findIndex((className) => className.split(' ').includes(name))
    assert.ok(at('day-opening__back') === 0 && at('day-opening__back') < at('day-opening__close'), `←는 맨 왼쪽, 그만하기 앞 ${top}`)
    assert.equal(await backButton(page).getAttribute('aria-label'), '이전 단계')
    await backButton(page).click()
    await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
    assert.equal(await card(page).locator('.day-opening__taskline b').textContent(), firstTitle, '첫째 일의 얼마나')
    assert.equal(await pressedChip(page), minutes, `저장된 분(${minutes})이 골라져 있다(기본 ${preset} 아님)`)
    assert.ok((await progressValue(page)) < before, `막대가 줄어든다(${before} → ${await progressValue(page)})`)
    await backButton(page).click()
    await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
    assert.equal(await pressedText(page), doneText, '저장된 어디까지')
    await backButton(page).click()
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    assert.equal(await pressedText(page), whyText, '저장된 왜')
    await backButton(page).click()
    // 동의는 건너뛴다.
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    await page.waitForTimeout(300)
    assert.equal((await sent(page, 'PUT', '/v2/day-openings/today')).length, puts, '돌아가기만으로는 저장하지 않는다')
  })
  await step(page, viewport, 'back-repick', async () => {
    await pressCta(page, '3개로 시작')
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    assert.equal(await card(page).locator('.day-opening__taskline b').textContent(), firstTitle)
    assert.equal(await pressedText(page), whyText, '첫 일의 왜에 저장된 답이 골라져 있다')
    // 시작 화면까지 돌아가면 ←가 없다.
    for (let guard = 0; guard < 10 && (await heading(page).textContent()) !== '오늘 하루를 열어 볼까요?'; guard += 1) {
      const title = await heading(page).textContent()
      await backButton(page).click()
      await page.waitForFunction((was) => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== was, title)
    }
    await expectHeading(page, '오늘 하루를 열어 볼까요?')
    assert.equal(await backButton(page).count(), 0, '시작 화면에는 ←가 없다')
  })
  await page.close()
}

const guardState = (page) => page.evaluate(() => window.history.state?.usr?.dayOpeningBackGuard === true)

/**
 * 막아 주는 기록이 쌓이고 화면이 그 위치를 받은 뒤(카드가 들어오고 나서) 브라우저의 뒤로 키를 누른다.
 * 기록을 쌓은 같은 순간(React가 새 위치를 그리기 전)에 누르는 것은 사람이 할 수 없는 빠르기라 보지 않는다.
 */
const pressBackKey = async (page) => {
  await page.waitForFunction(() => window.history.state?.usr?.dayOpeningBackGuard === true)
  await settle(page)
  await page.goBack()
}

/** 일정 탭을 지나 오늘 화면에 와서(뒤로 키가 갈 곳을 정해 둔다) 카드로 흐름을 연다. */
const openFromCard = async (page) => {
  // 탭을 옮기는 화면 전환이 끝나기 전에 다음 탭을 누르지 않는다.
  if (!/\/app\/schedules/.test(page.url())) {
    await goTab(page, '일정')
    await page.waitForURL(/\/app\/schedules/)
  }
  await settle(page)
  await goTab(page, '오늘')
  await page.waitForURL(/\/app\/today$/)
  await todayCard(page).locator('button.workspace-button--primary, .day-opening-card__review').first().click()
  await page.waitForURL(/\/app\/day-opening$/)
  await heading(page).waitFor()
}

/** 브라우저의 뒤로 키: 한 단계 앞으로, 앞 단계가 없으면 흐름을 떠난다. 떠난 뒤의 뒤로 키는 흐름을 다시 열지 않는다. */
const sceneBackKey = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await page.waitForURL(/\/app\/day-opening$/)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await step(page, viewport, 'back-key', async () => {
    await openFromCard(page)
    await expectHeading(page, '오늘 하루를 열어 볼까요?')
    assert.equal(await guardState(page), false, '돌아갈 단계가 없으면 쌓지 않는다')
    await pressCta(page, '시작하기')
    await expectHeading(page, '어제 고른 일은 어떻게 됐나요?')
    await pressBackKey(page)
    await expectHeading(page, '오늘 하루를 열어 볼까요?')
    assert.ok(page.url().endsWith('/app/day-opening'), '같은 주소')
    assert.equal(await backButton(page).count(), 0)
    await page.goBack()
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).waitFor()
  }, { dark: false })
  await step(page, viewport, 'back-key-close', async () => {
    await openFromCard(page)
    await pressCta(page, '시작하기')
    await heading(page).waitFor()
    if ((await heading(page).textContent()) === '어제 고른 일은 어떻게 됐나요?') await button(page, '건너뛰기').click()
    await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== '어제 고른 일은 어떻게 됐나요?')
    if ((await card(page).locator('.day-opening__kicker').textContent()) === '몸풀기 문제') {
      await card(page).locator('.day-opening__opt').first().click()
      await pressCta(page, '확인')
      await pressCta(page, '계속')
    }
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    // 오늘 일정이 없는 일(첫 일 시작하기가 작업 상세로 바꿔 가는 길)을 함께 고른다.
    await pickOnly(page, ['발표 자료 만들기', 'UI 리서치 정리'])
    await pressCta(page, '2개로 시작')
    await pressCta(page, '동의하고 계속')
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    assert.equal(await guardState(page), true)
    // 그만하기 한 번에 오늘 화면, 그 뒤 뒤로 키는 흐름이 아닌 그 앞 화면.
    await button(page, '그만하기').click()
    await page.waitForURL(/\/app\/today$/)
    // 오늘 화면으로 돌아오는 화면 전환이 끝난 뒤에 누른다(전환 중의 이동은 라우터가 전환을 건너뛰며 오류를 남긴다).
    await settle(page)
    await page.goBack()
    await page.waitForURL(/\/app\/schedules/)
    await page.waitForTimeout(300)
    assert.ok(!page.url().includes('/app/day-opening'), `떠난 뒤 뒤로 키가 흐름을 열지 않는다(${page.url()})`)
  }, { dark: false })
  await step(page, viewport, 'back-key-resume-pick', async () => {
    await openFromCard(page)
    // 이어 하기는 고른 뒤 첫 빈 답(첫 일의 왜)에서 연다.
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    await pressBackKey(page)
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    assert.ok(page.url().endsWith('/app/day-opening'), '같은 주소')
    await page.goBack()
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).waitFor()
  }, { dark: false })
  await step(page, viewport, 'back-key-start-first', async () => {
    await openFromCard(page)
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    await answerToFirst(page)
    // 오늘 일정이 없는 일을 첫 순서로 골라 작업 상세로 바꿔 가는 길(replace)을 본다.
    await card(page).locator('button.day-opening__opt', { hasText: '발표 자료 만들기' }).click()
    await pressCta(page, '확인')
    await expectHeading(page, '오늘은 이거 해 봐요!')
    await pressCta(page, '첫 일 시작하기')
    await page.waitForURL(/\/app\/tasks\/\d+$/)
    await page.getByRole('dialog').waitFor()
    await page.goBack()
    await page.waitForURL(/\/app\/today$/)
    await page.waitForTimeout(300)
    assert.ok(!page.url().includes('/app/day-opening'), `첫 일 시작하기 뒤 뒤로 키가 흐름을 열지 않는다(${page.url()})`)
  }, { dark: false })
  await page.close()
}

/** 여럿 미루고, 돌아와 하나씩 다시 넣는다. 마지막 한 줄은 켤 수 없다. */
const sceneDeferMany = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page, { beforeSubmit: () => mock(page, () => window.__pinitMock.dayOpening.setRemainingMinutes(60)) })
  await recordRequests(page)
  await toBudget(page)
  await step(page, viewport, 'defer-many', async () => {
    const titles = await budgetTitles(page)
    assert.equal(titles.length, 3)
    const [a, b, last] = titles
    await budgetRow(page, a).locator('button.day-opening__opt').click()
    await budgetRow(page, b).locator('button.day-opening__opt').click()
    const lastOption = budgetRow(page, last).locator('button.day-opening__opt')
    assert.equal(await lastOption.getAttribute('aria-disabled'), 'true', '마지막 남은 줄은 켤 수 없다')
    await lastOption.click({ force: true })
    assert.equal(await lastOption.getAttribute('aria-pressed'), 'false', '눌러도 켜지지 않는다')
    assert.equal(await ctaText(page), '2개 내일로 미루기')
    const puts = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    await pressCta(page, '2개 내일로 미루기')
    await band(page).getByText('내일로 옮겼어요').waitFor()
    await pressCta(page, '계속')
    await expectHeading(page, '가장 먼저 손댈 일은 무엇인가요?')
    assert.equal(await card(page).locator('button.day-opening__opt').count(), 1, '남은 한 일만')
    await page.waitForFunction((n) => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').length === n + 1, puts)
    const body = JSON.parse((await sent(page, 'PUT', '/v2/day-openings/today')).at(-1).body)
    assert.equal(body.items.filter((item) => item.deferred).length, 2, '둘을 미뤄 저장한다')
  })
  await step(page, viewport, 'defer-many-undo', async () => {
    await backButton(page).click()
    // 둘을 미루면 시간 안에 들어오고, 미룬 일이 있으니 줄을 보인다.
    await expectHeading(page, '오늘 시간 안에 들어와요')
    await card(page).getByText('미룬 일을 다시 넣으려면 눌러서 끄세요.', { exact: true }).waitFor()
    const [a, b] = await budgetTitles(page)
    assert.equal(await budgetRows(page).locator('button.day-opening__opt[aria-pressed="true"]').count(), 2, '미룬 둘이 켜진 채')
    assert.equal(await ctaText(page), '계속', '바뀐 것이 없다')
    await budgetRow(page, a).locator('button.day-opening__opt').click()
    assert.equal(await ctaText(page), '1개 내일로 미루기')
    await budgetRow(page, b).locator('button.day-opening__opt').click()
    assert.equal(await ctaText(page), '확인')
    await pressCta(page, '확인')
    await band(page).getByText('오늘 목록에 다시 넣었어요').waitFor()
    await pressCta(page, '계속')
    // 다시 넘쳐도 오늘 가능한가를 다시 묻지 않는다.
    await expectHeading(page, '가장 먼저 손댈 일은 무엇인가요?')
    assert.equal(await card(page).locator('button.day-opening__opt').count(), 3, '다시 넣은 일이 첫 순서에 있다')
  })
  await page.close()
}

const sceneConflict = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/status: 409/]
  await login(page)
  await toWhy(page)
  await step(page, viewport, 'conflict', async () => {
    await mock(page, () => window.__pinitMock.dayOpening.remoteSave())
    await card(page).locator('button.day-opening__opt').first().click()
    await pressCta(page, '확인')
    await pressCta(page, '계속')
    const text = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    await page.getByText(text).first().waitFor()
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    await page.waitForTimeout(500)
    assert.equal(await page.getByText(text).count(), 1, '한 번만 알린다')
  })
  await page.close()
}

const sceneReopenConflict = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/status: 409/]
  await login(page)
  await recordRequests(page)
  await openFlow(page)
  await quickFlow(page)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await openFlow(page)
  await expectHeading(page, '오늘은 이거 해 봐요!')
  // 다시 정하기 뒤의 저장 줄에도 충돌 처리기가 붙어 있어야 한다(처음 연 흐름과 같게).
  await step(page, viewport, 'reopen-conflict', async () => {
    await button(page, '다시 정하기').click()
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    await mock(page, () => window.__pinitMock.dayOpening.remoteSave())
    const before = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    await cta(page).click()
    const text = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    await page.getByText(text).first().waitFor({ timeout: 5000 })
    await page.waitForTimeout(500)
    assert.equal(await page.getByText(text).count(), 1, '한 번만 알린다')
    assert.equal((await sent(page, 'PUT', '/v2/day-openings/today')).length, before + 1, '같은 저장을 다시 보내지 않는다')
  })
  await page.close()
}

const sceneMidnight = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/status: 409/]
  await login(page)
  await recordRequests(page)
  await toWhy(page)
  const nextDay = await page.evaluate(() => {
    const seoul = new Date(Date.now() + 9 * 3600000)
    const ms = Date.UTC(seoul.getUTCFullYear(), seoul.getUTCMonth(), seoul.getUTCDate() + 1, 0, 5) - 9 * 3600000
    window.__pinitMock.dayOpening.setNow(ms)
    return new Date(ms + 9 * 3600000).toISOString().slice(0, 10)
  })
  await step(page, viewport, 'midnight', async () => {
    await card(page).locator('button.day-opening__opt').first().click()
    await pressCta(page, '확인')
    await pressCta(page, '계속')
    await page.getByText('날짜가 바뀌었어요. 오늘의 하루 열기를 새로 시작해 주세요.').first().waitFor()
    await expectHeading(page, '오늘 하루를 열어 볼까요?')
    const [, m, d] = nextDay.split('-').map(Number)
    await card(page).getByText(`${m}월 ${d}일`, { exact: false }).waitFor()
    const before = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    await pressCta(page, '시작하기')
    await heading(page).waitFor()
    if ((await heading(page).textContent()) === '어제 고른 일은 어떻게 됐나요?') await button(page, '건너뛰기').click()
    await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== '어제 고른 일은 어떻게 됐나요?')
    if ((await card(page).locator('.day-opening__kicker').textContent()) === '몸풀기 문제') {
      await card(page).locator('.day-opening__opt').first().click()
      await pressCta(page, '확인')
      await pressCta(page, '계속')
    }
    await cta(page).click()
    await page.waitForFunction((n) => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').length > n, before)
    const put = (await sent(page, 'PUT', '/v2/day-openings/today')).at(-1)
    const body = JSON.parse(put.body)
    assert.equal(body.date, nextDay, '새 날짜로 보낸다')
    assert.ok(body.items.every((item) => item.impact === null && item.doneCondition === null), '옛 답이 실리지 않는다')
    await mock(page, () => window.__pinitMock.dayOpening.setNow(null))
  })
  await page.close()
}

const sceneSaveLost = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/status: 500/]
  await login(page)
  await toWhy(page)
  await step(page, viewport, 'save-lost', async () => {
    await mock(page, () => window.__pinitMock.dayOpening.failNextSave('server'))
    await card(page).locator('button.day-opening__opt').first().click()
    await pressCta(page, '확인')
    await pressCta(page, '계속')
    await page.locator('.day-opening__save-failed').getByText('저장하지 못했어요').waitFor()
    await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
    await page.locator('.day-opening__save-failed').getByRole('button', { name: '다시 시도' }).click()
    await page.locator('.day-opening__save-failed').waitFor({ state: 'detached' })
  })
  await page.close()
}

const sceneRejected = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/status: 400/]
  await login(page)
  await toWhy(page)
  await step(page, viewport, 'rejected', async () => {
    await card(page).locator('input.day-opening__free').fill('가'.repeat(201))
    await pressCta(page, '확인')
    await pressCta(page, '계속')
    await page.locator('.day-opening__foot-error').getByText('글은 200자까지 적을 수 있어요. 글을 줄여 주세요.').waitFor()
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
  })
  await page.close()
}

const sceneImeGuardA11y = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await toWhy(page)
  await step(page, viewport, 'ime-guard', async () => {
    const input = card(page).locator('input.day-opening__free')
    await input.fill('조합 중')
    await input.evaluate((node) =>
      node.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', isComposing: true, bubbles: true })),
    )
    await page.waitForTimeout(300)
    assert.equal((await band(page).textContent()).trim(), '', '띠가 생기지 않는다')
  }, { dark: false })
  await step(page, viewport, 'a11y', async () => {
    const bar = page.locator('[role="progressbar"]')
    assert.equal(await bar.getAttribute('aria-valuemin'), '0')
    assert.equal(await bar.getAttribute('aria-valuemax'), '100')
    assert.ok(Number(await bar.getAttribute('aria-valuenow')) > 0)
    assert.equal(await page.locator('.day-opening__band[role="status"]').count(), 1)
    const option = card(page).locator('button.day-opening__opt').first()
    await option.waitFor()
    assert.equal(await option.getAttribute('aria-pressed'), 'false')
    await option.click()
    assert.equal(await option.getAttribute('aria-pressed'), 'true')
    await pressCta(page, '확인')
    await pressCta(page, '계속')
    await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
    await page.waitForFunction(() => document.activeElement?.tagName === 'H1' && document.activeElement.closest('.day-opening__card')?.dataset.phase === 'in')
  }, { dark: false })
  await page.close()
}

const sceneEmpty = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/API Error.*status: 404.*\/v2\/workspace\/schedules\/1\b/, /^Failed to load active schedule/]
  await login(page, { username: 'pinit', password: 'pinit' })
  await step(page, viewport, 'empty', async () => {
    await page.waitForURL(/\/app\/today$/)
    await todayCard(page).getByRole('heading', { name: '하루 열기' }).waitFor()
    await page.waitForTimeout(1500)
    assert.ok(page.url().endsWith('/app/today'), '후보가 없으면 저절로 열지 않는다')
    await todayCard(page).getByRole('button', { name: '하루 열기', exact: true }).click()
    await pressCta(page, '시작하기')
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    await page.getByText('오늘 고를 할 일이 없어요. 다른 할 일을 찾아 더해 보세요.').waitFor()
    await button(card(page), '다른 할 일 찾기').waitFor()
  })
  await page.close()
}

const sceneKeyboard = async (browser, viewport) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1 })
  watch(page, viewport)
  await login(page)
  await openFlow(page)
  await step(page, viewport, 'keyboard', async () => {
    await pressCta(page, '시작하기')
    await expectHeading(page, '어제 고른 일은 어떻게 됐나요?')
    // 카드가 다 들어온 뒤에 키를 누른다. 단계가 바뀐 같은 순간(뒤로 키 기록을 쌓고 화면이 그 위치를 그리기 전, 30ms 안)의 Esc는 기록만 걷고 흐름에 남는다(보고서 참고).
    await settle(page)
    const nonButtons = await card(page).evaluate((node) =>
      [...node.querySelectorAll('[aria-pressed]')].filter((el) => el.tagName !== 'BUTTON').length,
    )
    assert.equal(nonButtons, 0, '선택지는 모두 단추')
    await page.keyboard.press('Tab')
    const focused = await page.evaluate(() => document.activeElement?.tagName)
    assert.equal(focused, 'BUTTON')
    await page.keyboard.press('Escape')
    await page.waitForURL(/\/app\/today$/)
  }, { dark: false })
  await page.close()
}

const watch = (page, viewport) => {
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (expected.some((pattern) => pattern.test(text))) return
    errors.push(`${viewport}: ${text}`)
  })
  page.on('pageerror', (error) => errors.push(`${viewport} pageerror: ${error.message}`))
}


const scenes = {
  'auto-open': sceneAutoOpen,
  'auto-off': sceneAutoOff,
  flow: sceneFlow,
  reduced: sceneReduced,
  plan: scenePlan,
  revisit: sceneRevisit,
  'start-first': sceneStartFirst,
  'close-resume': sceneCloseResume,
  commitments: sceneCommitments,
  'complete-three-ways': sceneCompleteThreeWays,
  'card-fails': sceneCardFails,
  settings: sceneSettings,
  review: sceneReview,
  'ai-history': sceneAiHistory,
  'ai-slow': sceneAiSlow,
  budget: sceneBudget,
  'shrink-twice': sceneShrinkTwice,
  back: sceneBack,
  'back-key': sceneBackKey,
  'defer-many': sceneDeferMany,
  conflict: sceneConflict,
  'reopen-conflict': sceneReopenConflict,
  midnight: sceneMidnight,
  'save-lost': sceneSaveLost,
  rejected: sceneRejected,
  'ime-a11y': sceneImeGuardA11y,
  empty: sceneEmpty,
  keyboard: sceneKeyboard,
}

await mkdir(output, { recursive: true })
const browser = await chromium.launch()
try {
  for (const viewport of Object.keys(viewports)) {
    if (only && only !== viewport) continue
    for (const [name, scene] of Object.entries(scenes)) {
      if (onlyScene && onlyScene !== name) continue
      expected = []
      await scene(browser, viewport)
    }
  }
} finally {
  await browser.close()
  await server?.close()
}
assert.deepEqual(errors, [], '기대하지 않은 console error')
console.log('day-opening QA: 모든 단계 통과')
