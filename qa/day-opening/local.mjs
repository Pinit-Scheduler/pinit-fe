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
/**
 * 화면과 mock이 같은 지금을 쓰도록 페이지의 시계를 오늘(서울) 09:00로 고정한다. 보기·빈 칸이 실제 시각(저녁이면 빈 칸이 없다)에 흔들리지 않는다.
 * 시계는 흐르지 않지만 타이머는 그대로 돈다.
 */
const clockAt = (time = '09:00') => {
  const seoul = new Date(Date.now() + 9 * 3600000).toISOString().slice(0, 10)
  return new Date(`${seoul}T${time}:00+09:00`)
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

/**
 * 고르는 할 일·일정. 고르기에서 미리 고른 8개는 흐름이 너무 길어서, 장면마다 이름을 들어 고른다.
 * - 회의: 할 일 없는 오늘 10:00 일정(왜·어디까지만 묻는다)
 * - 새 일정을 만들 할 일(NEW): 분기 보고서 초안 2시간, 디자인 리뷰 피드백 반영 30분
 * - 어제 일정을 옮길 할 일(MOVE): 디자인 시안 정리 30분
 * - 오늘 일정이 붙은 할 일: UI 리서치 정리 09:00, 저녁 30분 걷기 19:30
 */
const MEETING = '주간 팀 회의'
const TASKS3 = ['분기 보고서 초안', '디자인 시안 정리', '디자인 리뷰 피드백 반영']
const MIX = ['분기 보고서 초안', MEETING, '디자인 시안 정리']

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
          if (entry.path.startsWith('/v2/plans') || entry.path.startsWith('/v2/day-openings/today')) {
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

/** 단추 글이 `label`이 될 때까지 잠시 기다린다(들어설 때의 계산 응답 따위). 단언은 부른 쪽이 한다. */
const waitCta = (page, label) =>
  page.waitForFunction((wanted) => document.querySelector('.day-opening__cta')?.textContent?.trim() === wanted, label, { timeout: 5000 }).catch(() => {})

const pressCta = async (page, label) => {
  const target = cta(page)
  if (label) await target.filter({ hasText: label }).waitFor()
  await target.click()
}

/** "언제" 보기(시작 시각 칩). */
const whenChips = (page) => card(page).locator('.day-opening__chips-grid .day-opening__opt--chip')
/** 보기 이름 'HH:mm' 또는 '지금 HH:mm'을 그날 0시부터의 분으로. */
const clockMinutes = (label) => {
  const [, h, m] = /(\d{2}):(\d{2})$/.exec(label.trim())
  return Number(h) * 60 + Number(m)
}
/** 페이지 시계의 서울 시각(그날 0시부터의 분). */
const nowMinutes = (page) => page.evaluate(() => Math.floor(((Date.now() + 9 * 3600000) % 86400000) / 60000))
/** "언제" 보기의 이름들. */
const whenLabels = (page) => whenChips(page).allTextContents().then((list) => list.map((text) => text.trim()))
/**
 * "언제" 보기가 규칙을 지키는가: 시각 순, 5분 단위, 지난 시각 없음, 앞 항목이 정한 칸 `taken`([시작, 끝) 분)과 겹치지 않음.
 * 보기 이름을 돌려준다.
 */
const assertWhenOptions = async (page, { minutes, taken = [], count = null }) => {
  const labels = await whenLabels(page)
  assert.ok(labels.length > 0, '보기가 있다')
  if (count !== null) assert.equal(labels.length, count, `보기 ${count}`)
  const starts = labels.map(clockMinutes)
  const now = await nowMinutes(page)
  starts.forEach((start, index) => {
    assert.equal(start % 5, 0, `5분 단위(${labels[index]})`)
    assert.ok(start >= now, `지난 시각이 없다(${labels[index]} / 지금 ${now})`)
    if (index > 0) assert.ok(start > starts[index - 1], `시각 순(${labels})`)
    for (const [from, to] of taken) assert.ok(!(start < to && from < start + minutes), `앞 항목의 칸과 겹치지 않는다(${labels[index]})`)
  })
  return labels
}
const choose = (page, name) => card(page).getByRole('button', { name, exact: true }).click()

const expectHeading = async (page, text) => {
  await page.waitForFunction(
    (wanted) => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent === wanted,
    text,
  )
}

/** 시작~첫 순서. 장면이 필요한 곳에서 멈추게 `until`을 준다. */
/** 판의 목록 한 칸씩: `{ group, time(HH:mm 또는 null), title }`. */
const panelShape = (page) =>
  page.locator('.day-opening-panel__rows > li').evaluateAll((items) =>
    items.map((li) => {
      const time = li.querySelector('.day-opening-panel__time')
      return {
        group: li.classList.contains('day-opening-panel__group'),
        time: time ? time.textContent.replace('·', '').trim() : null,
        title: li.querySelector('.day-opening-panel__title')?.textContent ?? li.textContent,
      }
    }),
  )
/** 묶음 머리가 줄의 선과 여백을 깨지 않는다: 맨 앞 칸과 묶음 머리 바로 아래 줄은 위 선이 없고, 나머지는 있다(맨 앞 줄이 아닌 묶음 머리 포함). */
const assertPanelBorders = async (page) => {
  const wrong = await page.locator('.day-opening-panel__rows > li').evaluateAll((items) =>
    items.flatMap((li, index) => {
      const top = getComputedStyle(li).borderTopWidth
      const first = index === 0 || items[index - 1].classList.contains('day-opening-panel__group')
      const expected = first ? '0px' : '1px'
      const kind = li.classList.contains('day-opening-panel__group') ? 'group' : 'row'
      return top === expected ? [] : [`${kind} ${index}: ${top} (기대 ${expected})`]
    }),
  )
  assert.deepEqual(wrong, [], '판 줄의 위 선')
}
const WALK_PICKS = ['분기 보고서 초안', MEETING, '디자인 시안 정리']
const walkFlow = async (page, viewport, { record = true } = {}) => {
  const state = { when: null }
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
  await pressContinue(page)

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
  await pressContinue(page)

  await run('pick-two-groups', async () => {
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    // 묶음 둘: 오늘 일정(할 일 없는 일정과 오늘 일정이 붙은 할 일, 시각 순)과 할 일(새 일정을 잡거나 어제 일정을 옮길 일).
    const groups = card(page).locator('section.day-opening__group')
    assert.deepEqual(await groups.locator('h2').allTextContents(), ['오늘 일정', '할 일'])
    const scheduleGroup = groups.nth(0)
    const taskGroup = groups.nth(1)
    const times = await scheduleGroup.locator('.day-opening__pick-time').allTextContents()
    assert.ok(times.length >= 2, `일정 묶음에 시각이 보인다 ${times}`)
    assert.deepEqual([...times].sort(), times, '일정 묶음은 시각 순')
    const meeting = scheduleGroup.locator('.day-opening__opt', { hasText: MEETING })
    assert.equal((await meeting.locator('.day-opening__pick-time').textContent()).trim(), '10:00', '할 일 없는 회의는 일정 묶음에')
    await scheduleGroup.locator('.day-opening__opt', { hasText: 'UI 리서치 정리' }).waitFor()
    assert.equal(await taskGroup.locator('.day-opening__opt', { hasText: '분기 보고서 초안' }).count(), 1)
    assert.equal(await taskGroup.locator('.day-opening__opt', { hasText: MEETING }).count(), 0, '회의는 할 일 묶음에 없다')
    // 어제 일정 이어서 표시는 옮길 할 일에만.
    assert.equal(await card(page).getByText('어제 일정 이어서', { exact: true }).count(), 1)
    await taskGroup.locator('.day-opening__opt', { hasText: '디자인 시안 정리' }).getByText('어제 일정 이어서', { exact: true }).waitFor()
    // 미리 고른 수가 단추와 같다.
    const pressed = card(page).locator('.day-opening__opt[aria-pressed="true"]')
    const preset = await pressed.count()
    assert.ok(preset >= 3, `미리 고른 ${preset}`)
    assert.equal(await ctaText(page), `${preset}개로 시작`)
    await pressed.first().click()
    assert.equal(await ctaText(page), `${preset - 1}개로 시작`)
    await card(page).locator('.day-opening__opt[aria-pressed="false"]').first().click()
    assert.equal(await ctaText(page), `${preset}개로 시작`)
    // 이 흐름은 아래 셋만 고른다: 새 일정을 잡을 할 일, 할 일 없는 회의, 어제 일정을 옮길 할 일.
    await pickOnly(page, WALK_PICKS)
    assert.equal(await ctaText(page), '3개로 시작')
    // 판은 고르기 계산(`picking`)의 응답이 그린다. 마지막 응답이 올 때까지 기다린다.
    await page.waitForFunction(() => document.querySelectorAll('.day-opening-panel__row').length === 3, null, { timeout: 5000 }).catch(() => {})
    assert.equal(await panelRows(page).count(), 3, '판은 고른 셋')
    assert.equal(await panelRows(page).filter({ hasText: MEETING }).locator('.day-opening-panel__time').textContent().then((t) => t.trim()), '10:00 ·', '회의 줄에는 시각이 있다')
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
    await pressContinue(page)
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
    // 칩을 바꾸면 계산 응답으로 판의 분과 요약 합계가 바뀐다.
    // 답하기 전 할 일 줄의 분은 서버가 비운다(계약: 판 줄 `minutes`는 답 전이면 null → '–'). 합계는 기본 분을 센다.
    const chips = card(page).locator('.day-opening__opt--chip')
    const readPanel = () =>
      page.evaluate(() => ({
        min: document.querySelector('.day-opening-panel__row.is-now .day-opening-panel__min')?.textContent?.trim(),
        sum: document.querySelector('.day-opening-panel__sum')?.textContent?.trim(),
      }))
    const startMinutes = await readPanel()
    assert.equal(startMinutes.min, '–', '답하기 전 판의 분은 비어 있다')
    const original = await chips.evaluateAll((els) => els.findIndex((el) => el.getAttribute('aria-pressed') === 'true'))
    assert.ok(original >= 0, '서버의 기본 분 칩이 골라져 있다')
    const other = original === 0 ? 1 : 0
    const otherLabel = (await chips.nth(other).textContent()).trim()
    await chips.nth(other).click()
    await page.waitForFunction((wanted) => document.querySelector('.day-opening-panel__row.is-now .day-opening-panel__min')?.textContent?.trim() === wanted, otherLabel)
    const changed = await readPanel()
    assert.notEqual(changed.sum, startMinutes.sum, '요약 합계가 바뀐다')
    const originalLabel = (await chips.nth(original).textContent()).trim()
    await chips.nth(original).click()
    await page.waitForFunction((wanted) => document.querySelector('.day-opening-panel__row.is-now .day-opening-panel__min')?.textContent?.trim() === wanted, originalLabel)
    assert.equal((await readPanel()).sum, startMinutes.sum, '원래 칩으로 되돌리면 합계도 처음과 같다')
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
  await pressContinue(page)
  await page.waitForFunction(() => document.querySelector('.day-opening__body').scrollTop === 0)

  await run('when', async () => {
    await expectHeading(page, '언제 할까요?')
    const minutes = minutesFrom(await page.locator('.day-opening-panel__row.is-now .day-opening-panel__min').textContent())
    assert.ok(minutes >= 5, `고른 분 ${minutes}`)
    assert.equal(await card(page).locator('.day-opening__taskline').getByText(formatMinutesLabel(minutes), { exact: true }).count(), 1, '고른 분이 질문 줄에 보인다')
    // 보기 넷, 지난 시각 없음, 5분 단위.
    const labels = await assertWhenOptions(page, { minutes, count: 4 })
    await assertLayout(page, viewport, { at: 'question' })
    assert.equal(await card(page).locator('.day-opening__chips-grid .day-opening__opt--chip[aria-pressed="true"]').count(), 0, '처음에는 아무것도 고르지 않았다')
    await whenChips(page).nth(1).click()
    assert.equal(await pressedChip(page), labels[1])
    assert.equal(await ctaText(page), '확인')
    await pressCta(page, '확인')
    await band(page).getByText(`${labels[1]}에 시작해요`).waitFor()
    state.when = labels[1]
  })
  await pressContinue(page)
  // 고른 시각이 판의 그 줄에 찍힌다.
  await panelRows(page).filter({ hasText: '분기 보고서 초안' }).locator('.day-opening-panel__time').filter({ hasText: state.when }).waitFor({ state: 'attached' })
  return state
}

/** 지금 단계의 표지: 제목, 질문 줄의 일, 진행 막대 값. "계속" 뒤 다음 단계가 왔는지 이것으로 본다. */
const stepMark = (page) =>
  page.evaluate(() => {
    const card = document.querySelector('.day-opening__card[data-phase="in"]')
    return [
      card?.querySelector('h1')?.textContent ?? '',
      card?.querySelector('.day-opening__taskline b')?.textContent ?? '',
      document.querySelector('.day-opening__progress')?.getAttribute('aria-valuenow') ?? '',
    ].join('|')
  })
/**
 * "계속"(저장 지점)을 누르고 다음 단계가 올 때까지 기다린다. "계속"은 저장 응답을 받은 뒤에 다음 단계로 간다(낙관적 다음 화면 없음).
 * 기다리지 않으면 같은 단계를 한 번 더 답하려다 다음 단계의 단추를 누른다.
 */
const pressContinue = async (page, label = '계속') => {
  const before = await stepMark(page)
  await pressCta(page, label)
  await page.waitForFunction(
    (mark) => {
      const card = document.querySelector('.day-opening__card[data-phase="in"]')
      const now = [
        card?.querySelector('h1')?.textContent ?? '',
        card?.querySelector('.day-opening__taskline b')?.textContent ?? '',
        document.querySelector('.day-opening__progress')?.getAttribute('aria-valuenow') ?? '',
      ].join('|')
      return now !== mark
    },
    before,
  )
}

/**
 * 넘치는 날. 서버(mock)는 "언제" 보기를 쓸 수 있는 시간창 안에서만 낸다(계약 `focus.options`). 시간창을 처음부터 좁히면 큰 할 일의 "언제"에
 * 보기가 없어(오늘은 들어갈 칸이 없어요) 오늘 가능한가까지 가지 못한다. 그래서 장면은 "언제"를 고른 뒤 하루가 짧아진 날을 본다:
 * `answerRemaining`이 "언제"의 "계속" 직전에만 mock 시간창을 `minutes`분으로 좁히고(`setRemainingMinutes`, 판단 24), 다른 문제에
 * 들어서면 되돌린다. 마지막 문제는 할 일의 "언제"(줄이기의 다시 묻기도 언제로 끝난다)라 그 저장 응답의 `plan.budget`이 넘치고,
 * 오늘 가능한가의 계산·저장도 좁힌 창으로 계산된다.
 */
const tightDays = new WeakMap()
const tightDay = (page, minutes) => tightDays.set(page, minutes)
const setRemaining = (page, minutes) => mock(page, (n) => window.__pinitMock.dayOpening.setRemainingMinutes(n), minutes)

const answerRemainingOnce = async (page) => {
  const title = await heading(page).textContent()
  const tight = tightDays.get(page) ?? null
  if (title === '쓸 수 있는 시간보다 많아요' || title === '오늘 시간 안에 들어와요') {
    if (title === '쓸 수 있는 시간보다 많아요') await pressCta(page, '그대로 해 보기')
    await pressContinue(page)
    return
  }
  if (tight !== null) await setRemaining(page, null)
  if (title === '오늘 이 일에 몇 분 쓸까요?') {
    await pressCta(page, '확인')
    const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
    if (await keep.count()) await keep.click()
    await pressContinue(page)
    return
  }
  // 저장된 답이 골라져 있으면(이어 하기·다시 고르기) 그대로 둔다.
  const options = title === '언제 할까요?' ? whenChips(page) : card(page).locator('button.day-opening__opt')
  await options.first().waitFor()
  if ((await card(page).locator('.day-opening__opt[aria-pressed="true"]').count()) === 0) await options.first().click()
  await pressCta(page, '확인')
  if (tight !== null && title === '언제 할까요?') await setRemaining(page, tight)
  await pressContinue(page)
}

/** 답할 문제(왜·어디까지·얼마나·언제)인가. 아니면 오늘 가능한가·첫 순서 같은 다른 단계다. */
const ITEM_QUESTIONS = new Set([
  '이 일을 하면 뭐가 좋아지나요?',
  '다 했다고 말하려면 무엇이 끝나 있어야 하나요?',
  '오늘 이 일에 몇 분 쓸까요?',
  '언제 할까요?',
])

/** 첫 문제의 답을 남은 문제마다 채운다(AI 첫 선택지 → 확인 → 계속, 시간은 그대로, 언제는 첫 보기). */
const answerRemaining = async (page) => {
  for (let guard = 0; guard < 60; guard += 1) {
    const title = await heading(page).textContent()
    if (!ITEM_QUESTIONS.has(title)) return title
    await answerRemainingOnce(page)
    await page.waitForTimeout(50)
  }
  throw new Error('문제가 끝나지 않는다')
}

const sceneFlow = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  tightDay(page, 60)
  await login(page, {
    beforeSubmit: async () => {
      await mock(page, () => fetch('/v2/time-calibration', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: '{"enabled":true}' }))
    },
  })
  await openFlow(page)
  await walkFlow(page, viewport)
  const reached = await answerRemaining(page)
  assert.equal(reached, '쓸 수 있는 시간보다 많아요')

  await step(page, viewport, 'budget-over', async () => {
    await page.getByText('이 넘쳐요. 내일로 미룰 일을 눌러 고르세요.', { exact: false }).waitFor()
    assert.ok(await page.locator('.day-opening__fill.is-over').count())
    assert.ok(await page.locator('.day-opening-panel__fill.is-over').count(), '판 막대도 넘친다')
    // 미루지 않은 일마다 한 줄, 처음에는 아무것도 켜지 않는다.
    assert.equal(await budgetRows(page).count(), await panelRows(page).count(), '줄 수는 미루지 않은 일 수')
    assert.equal(await budgetRows(page).count(), 3)
    assert.equal(await budgetRows(page).locator('button.day-opening__opt[aria-pressed="true"]').count(), 0, '켜진 줄이 없다')
    // 할 일 줄에만 줄이기. 회의 줄은 분 대신 시작 시각을 보이고 줄이지 않는다.
    assert.equal(await budgetRows(page).locator('button.day-opening__shrink').count(), 2, '할 일 줄마다 줄이기')
    const meetingRow = budgetRow(page, MEETING)
    assert.equal((await meetingRow.locator('.day-opening__budget-min').textContent()).trim(), '10:00')
    assert.equal(await meetingRow.locator('button.day-opening__shrink').count(), 0, '일정 줄에는 줄이기가 없다')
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
  await band(page).getByText('하루 계획의 "오늘 일정 자동 배치"로 조정할 수 있어요', { exact: false }).waitFor()
  await pressContinue(page)

  await step(page, viewport, 'first', async () => {
    await expectHeading(page, '가장 먼저 손댈 일은 무엇인가요?')
    await card(page).locator('button.day-opening__opt').first().click()
  })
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
    // 판은 시각 순이다. 줄이기로 앞 항목의 칸이 바뀌어 뒤 항목의 시각이 지워져도 그 언제를 다시 물으므로, 마무리에는 "시간 정하기 전" 묶음이 없고 모든 줄에 시각이 있다.
    const shape = await panelShape(page)
    const timed = shape.filter((entry) => entry.time !== null)
    assert.equal(shape.filter((entry) => entry.group).length, 0, '시간 정하기 전 묶음이 없다')
    assert.equal(timed.length, 3, '모든 줄에 시각이 있다')
    assert.deepEqual(timed.map((entry) => entry.time).sort(), timed.map((entry) => entry.time), '시각 순')
    await assertPanelBorders(page)
    assert.ok((await page.locator('.day-opening-panel__sum').textContent()).includes(`첫 일 ${timed[0].time}`), '요약의 첫 일은 맨 위 줄의 시각')
    assert.equal(await button(page, '하루 계획에 배치하기').count(), 0, '하루 계획으로 넘기는 단추는 없다')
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
  while (title === '쓸 수 있는 시간보다 많아요' || title === '오늘 시간 안에 들어와요') {
    if (title === '쓸 수 있는 시간보다 많아요') await pressCta(page, '그대로 해 보기')
    await pressContinue(page)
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

/** 시작부터 첫 순서까지 빨리 간다. 고르기에서는 `picks`의 제목만 고른다(`null`이면 미리 고른 그대로). `first`는 첫 순서로 고를 제목. */
const quickFlow = async (page, { picks = MIX, first = null } = {}) => {
  await pressCta(page, '시작하기')
  await expectHeading(page, '어제 고른 일은 어떻게 됐나요?')
  await button(page, '건너뛰기').click()
  await card(page).locator('.day-opening__opt').first().waitFor()
  await card(page).locator('.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await pressContinue(page)
  await expectHeading(page, '오늘은 어떤 일을 할까요?')
  if (picks) await pickOnly(page, picks)
  await pressContinue(page, '개로 시작')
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
  const page = await newPage(browser, viewport, { reducedMotion: 'reduce' })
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

/** 판의 줄 제목(시각 앞붙임 없이). */
const panelTitles = (page) =>
  page.locator('.day-opening-panel__row .day-opening-panel__title').evaluateAll((els) =>
    els.map((el) => [...el.childNodes].filter((node) => node.nodeType === 3).map((node) => node.textContent).join('').trim()),
  )

/**
 * 하루 열기가 하루 계획으로 넘기는 길은 없어졌다(마무리가 일정을 직접 만든다). 하루 계획 화면의 `?taskIds=&minutes=` 처리만 남아 있으니
 * 그 주소를 앱 안에서 열어 고른 일만 보이는 것을 본다.
 */
const scenePlan = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await recordRequests(page)
  await page.waitForURL(/\/app\/day-opening$/)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await step(page, viewport, 'plan-focus', async () => {
    const ids = [4, 5, 6]
    const minutes = [30, 45, 60]
    await page.evaluate(
      ([taskIds, mins]) => {
        window.history.pushState({}, '', `/app/plan?taskIds=${taskIds.join(',')}&minutes=${mins.join(',')}`)
        window.dispatchEvent(new PopStateEvent('popstate'))
      },
      [ids, minutes],
    )
    await page.waitForURL(/\/app\/plan\?taskIds=4,5,6&minutes=30,45,60$/)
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
  })
  await step(page, viewport, 'plan-all', async () => {
    await button(page, '모든 작업 보기').click()
    await page.waitForFunction(() => !window.location.search.includes('taskIds'))
    await page.locator('.plan-page__focus').waitFor({ state: 'detached' })
  })
  await page.close()
}

const sceneRevisit = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await openFlow(page)
  await quickFlow(page)
  const kept = await panelTitles(page)
  assert.equal(kept.length, 3)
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
    assert.deepEqual((await panelTitles(page)).sort(), [...kept].sort(), '고른 일')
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

/** 첫 일 시작하기: 첫 항목의 일정을 시작한다. 세 갈래: 이미 있던 일정이 붙은 할 일, 마무리가 만든 일정, 할 일 없는 일정. */
const sceneStartFirst = async (browser, viewport) => {
  const variants = [
    // 마지막 칸은 미니 플레이어에 보일 일정 제목. 이미 있던 일정은 할 일 이름이 아니라 그 일정의 이름을 쓴다.
    ['start-first-existing', ['UI 리서치 정리', MEETING], 'UI 리서치 정리', 'Deep Work 블록'],
    ['start-first-created', ['분기 보고서 초안', '디자인 시안 정리'], '분기 보고서 초안', '분기 보고서 초안'],
    ['start-first-meeting', [MEETING, '디자인 리뷰 피드백 반영'], MEETING, MEETING],
  ]
  for (const [name, picks, first, playing] of variants) {
    const page = await newPage(browser, viewport)
    await login(page)
    await page.waitForURL(/\/app\/day-opening$/)
    if (name !== 'start-first-existing') {
      // mock의 demo 계정에는 실행 중인 일정(Deep Work 블록)이 있어서 다른 일정을 시작할 수 없다. 먼저 일시정지한다.
      await button(page, '그만하기').click()
      await page.waitForURL(/\/app\/today$/)
      await page.getByRole('button', { name: '일시정지', exact: true }).click()
      await page.getByRole('button', { name: '재개', exact: true }).waitFor()
    }
    await openFlow(page)
    await quickFlow(page, { picks, first })
    await step(page, viewport, name, async () => {
      await pressCta(page, '첫 일 시작하기')
      await page.waitForURL(/\/app\/today$/)
      const player = page.locator('.mini-player').first()
      await player.waitFor()
      await player.getByText(playing).first().waitFor()
    }, { dark: false })
    await page.close()
  }
}

const newPage = async (browser, viewport, { at, ...options } = {}) => {
  const page = await browser.newPage({ viewport: viewports[viewport], deviceScaleFactor: 1, ...options })
  await page.clock.setFixedTime(clockAt(at))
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
  await pressContinue(page)
  await pickOnly(page, TASKS3)
  await pressCta(page, '3개로 시작')
  await pressCta(page, '동의하고 계속')
  await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
  const firstTitle = await card(page).locator('.day-opening__taskline b').textContent()
  await card(page).locator('button.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await pressContinue(page)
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
    // 이어 하기의 `GET /today`는 `plan.focus`가 없어 칩은 계산 응답을 기다렸다 그린다(판단 6). 그동안은 칩 자리에 읽는 중이다.
    await card(page).locator('.day-opening__opt--chip').first().waitFor()
    assert.equal(await page.locator('.day-opening__card[data-phase="in"] .day-opening__opt[aria-pressed="true"]').count(), 1, '서버의 기본 분이 골라져 있다')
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
    // 할 일 없는 회의도 한 줄이다: 시각과 완료 조건이 보인다.
    const meetingRow = todayCard(page).locator('.day-opening-card__rows li', { hasText: MEETING })
    await meetingRow.getByText('10:00', { exact: true }).waitFor()
    await meetingRow.getByText('끝: ', { exact: false }).waitFor()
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
  await pressContinue(page)
  await pickOnly(page, TASKS3)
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
    // 월요일에는 이번 주에 마친 날이 아직 없다(mock의 기록은 어제부터 지난날). 기록이 있는 주로 한 주 물러선다.
    if ((await section.locator('.commitment-review__stats').count()) === 0) {
      await section.getByText('이번 주에는 하루 열기 기록이 없어요.').waitFor()
      await page.getByRole('button', { name: '지난 주로 이동' }).click()
      await section.locator('.commitment-review__stats').waitFor()
    }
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
const toPick = async (page, { picks = null } = {}) => {
  await openFlow(page)
  await pressCta(page, '시작하기')
  await heading(page).waitFor()
  if ((await heading(page).textContent()) === '어제 고른 일은 어떻게 됐나요?') await button(page, '건너뛰기').click()
  await page.waitForFunction(() => document.querySelector('.day-opening__card[data-phase="in"] h1')?.textContent !== '어제 고른 일은 어떻게 됐나요?')
  if ((await card(page).locator('.day-opening__kicker').textContent()) === '몸풀기 문제') {
    await card(page).locator('.day-opening__opt').first().click()
    await pressCta(page, '확인')
    await pressContinue(page)
  }
  await expectHeading(page, '오늘은 어떤 일을 할까요?')
  if (picks) await pickOnly(page, picks)
}

/** 고르기(`picks`, 기본은 할 일 셋) → 동의 → 첫 항목의 왜 카드. */
const toWhy = async (page, { consent = 'accept', picks = TASKS3 } = {}) => {
  await toPick(page, { picks })
  // 고르기의 "N개로 시작"은 저장 지점이다. 저장 응답이 온 뒤에 다음 단계(동의 또는 왜)가 온다.
  await pressContinue(page, '개로 시작')
  if ((await heading(page).textContent()) === '선택지를 AI가 제안해도 될까요?') {
    if (consent === 'accept') await pressCta(page, '동의하고 계속')
    else {
      await button(page, 'AI 없이 할게요').click()
      await band(page).getByText('직접 쓰거나 지난 답에서 골라요').waitFor()
      await pressContinue(page)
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
  assert.equal(title, '쓸 수 있는 시간보다 많아요')
}

const sceneBudget = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  tightDay(page, 90)
  await login(page)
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
    // 단추 글은 줄을 켠 계산의 응답(`view.budget`)을 따른다.
    await waitCta(page, '2개 내일로 미루기')
    assert.equal(await ctaText(page), '2개 내일로 미루기')
    // 판은 켠 줄을 뺀 값으로 바로 바뀐다(저장 전).
    await page.waitForFunction((n) => document.querySelectorAll('.day-opening-panel__row').length === n, rowsBefore - 2)
    await pressCta(page, '2개 내일로 미루기')
    await band(page).getByText('내일로 옮겼어요').waitFor()
    await pressContinue(page)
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
  tightDay(page, 130)
  await login(page)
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
      await pressContinue(page)
      seen.push(await progressValue(page))
      await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
      if (minutesLabel) await choose(page, minutesLabel)
      await pressCta(page, '확인')
      const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
      if (await keep.count()) await keep.click()
      await pressContinue(page)
      // 줄인 분으로 언제를 다시 고른다.
      await expectHeading(page, '언제 할까요?')
      await answerRemainingOnce(page)
      seen.push(await progressValue(page))
      return target
    }
    const first = await shrinkOnce(null)
    assert.equal(first, row, '누른 줄의 어디까지')
    await expectHeading(page, '쓸 수 있는 시간보다 많아요')
    const second = await shrinkOnce('30분')
    assert.equal(first, second, '같은 일의 어디까지가 두 번')
    await expectHeading(page, '오늘 시간 안에 들어와요')
    for (let i = 1; i < seen.length; i += 1) assert.ok(seen[i] >= seen[i - 1], `막대가 뒤로 갔다: ${seen}`)
  })
  await page.close()
}

const pressedText = (page) => card(page).locator('button.day-opening__opt[aria-pressed="true"] .day-opening__opt-text').textContent().then((t) => t.trim())
const formatMinutesLabel = (minutes) => `${Math.floor(minutes / 60) ? `${Math.floor(minutes / 60)}시간` : ''}${minutes % 60 ? `${Math.floor(minutes / 60) ? ' ' : ''}${minutes % 60}분` : ''}`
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
  await pressContinue(page)
  await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
  const done = card(page).locator('button.day-opening__opt').first()
  await done.waitFor()
  const doneText = (await done.locator('.day-opening__opt-text').textContent()).trim()
  await done.click()
  await pressCta(page, '확인')
  await pressContinue(page)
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
  await pressContinue(page)
  // 언제: 둘째 보기를 고른다(저장된 시각이 돌아왔을 때 골라져 있는지 가린다).
  await expectHeading(page, '언제 할까요?')
  const whenLabel = (await whenLabels(page))[1]
  await whenChips(page).nth(1).click()
  await pressCta(page, '확인')
  await pressContinue(page)
  await page.waitForFunction(() => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').every((r) => r.done))
  const savedItems = JSON.parse((await sent(page, 'PUT', '/v2/day-openings/today')).at(-1).body).items
  assert.equal(savedItems[0].plannedMinutes, minutesFrom(minutes), '첫 일에 고른 분을 저장했다')
  assert.ok(savedItems[0].plannedStart.endsWith(`${whenLabel}:00`), `첫 일에 고른 시각을 저장했다(${savedItems[0].plannedStart})`)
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
    await expectHeading(page, '언제 할까요?')
    assert.equal(await card(page).locator('.day-opening__taskline b').textContent(), firstTitle, '첫째 일의 언제')
    assert.equal(await pressedChip(page), whenLabel, `저장된 시각(${whenLabel})이 골라져 있다`)
    assert.ok((await progressValue(page)) < before, `막대가 줄어든다(${before} → ${await progressValue(page)})`)
    await backButton(page).click()
    await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
    assert.equal(await pressedChip(page), minutes, `저장된 분(${minutes})이 골라져 있다(기본 ${preset} 아님)`)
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
  // mock의 demo 계정에는 실행 중인 일정이 있어 다른 일정을 시작할 수 없다. 첫 일 시작하기가 되도록 먼저 일시정지한다.
  await page.getByRole('button', { name: '일시정지', exact: true }).click()
  await page.getByRole('button', { name: '재개', exact: true }).waitFor()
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
      await pressContinue(page)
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
    // 마무리가 새로 만든 일정을 첫 순서로 골라, 시작하고 오늘 화면으로 바꿔 가는 길(replace)을 본다.
    await card(page).locator('button.day-opening__opt', { hasText: '발표 자료 만들기' }).click()
    await pressCta(page, '확인')
    await expectHeading(page, '오늘은 이거 해 봐요!')
    await pressCta(page, '첫 일 시작하기')
    // 첫 일의 일정을 시작하고 오늘 화면으로 바꿔 간다(replace).
    await page.waitForURL(/\/app\/today$/)
    await page.locator('.mini-player').first().waitFor()
    // 바꿔 간 오늘 화면 한 칸 뒤는 흐름을 열기 전의 오늘 화면이다. 흐름의 칸은 남아 있지 않다.
    const idx = await page.evaluate(() => window.history.state?.idx)
    await page.goBack()
    await page.waitForFunction((before) => window.history.state?.idx === before - 1, idx)
    await page.waitForTimeout(300)
    assert.ok(page.url().endsWith('/app/today'), `첫 일 시작하기 뒤 뒤로 키가 흐름을 열지 않는다(${page.url()})`)
  }, { dark: false })
  await page.close()
}

/** 여럿 미루고, 돌아와 하나씩 다시 넣는다. 마지막 한 줄은 켤 수 없다. */
const sceneDeferMany = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  tightDay(page, 60)
  await login(page)
  await recordRequests(page)
  await toBudget(page)
  await step(page, viewport, 'defer-many', async () => {
    const titles = await budgetTitles(page)
    assert.equal(titles.length, 3)
    const [a, b, last] = titles
    await budgetRow(page, a).locator('button.day-opening__opt').click()
    await budgetRow(page, b).locator('button.day-opening__opt').click()
    const lastOption = budgetRow(page, last).locator('button.day-opening__opt')
    // 잠금은 계산 응답의 `items[].deferrable`(판단 22)이라 둘째를 켠 계산이 온 뒤에 걸린다.
    await budgetRow(page, last).locator('button.day-opening__opt[aria-disabled="true"]').waitFor()
    assert.equal(await lastOption.getAttribute('aria-disabled'), 'true', '마지막 남은 줄은 켤 수 없다')
    await lastOption.click({ force: true })
    assert.equal(await lastOption.getAttribute('aria-pressed'), 'false', '눌러도 켜지지 않는다')
    assert.equal(await ctaText(page), '2개 내일로 미루기')
    const puts = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    await pressCta(page, '2개 내일로 미루기')
    await band(page).getByText('내일로 옮겼어요').waitFor()
    await pressContinue(page)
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
    // 바뀐 것이 없다: 들어설 때 편집 없이 계산한 막대(R12)의 `deferChanged`는 저장된 초안과 견준 값이다. 그 응답을 기다린다.
    await waitCta(page, '계속')
    assert.equal(await ctaText(page), '계속', '바뀐 것이 없다')
    // 단추 모양은 줄을 끈 계산 응답의 막대(`deferChanged`)다. 응답을 기다린다.
    await budgetRow(page, a).locator('button.day-opening__opt').click()
    await waitCta(page, '1개 내일로 미루기')
    assert.equal(await ctaText(page), '1개 내일로 미루기')
    await budgetRow(page, b).locator('button.day-opening__opt').click()
    await waitCta(page, '확인')
    assert.equal(await ctaText(page), '확인')
    await pressCta(page, '확인')
    await band(page).getByText('오늘 목록에 다시 넣었어요').waitFor()
    await pressCta(page, '계속')
    await band(page).getByText('오늘 목록에 다시 넣었어요').waitFor({ state: 'detached' })
    // 다시 묻기는 서버가 정한다. 미룸을 푼 항목이 있으면 저장 응답의 `reask`가 [그 항목들의 빈 답…] + [BUDGET]이고(계약 "다시 묻기"),
    // 답은 모두 채워져 있으니 오늘 가능한가 하나다. 화면은 그것을 지금 단계 뒤에 끼운다(판단 12). 다시 넘친 막대로 한 번 더 묻는다.
    const reask = await page.evaluate(() => {
      const hit = window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today' && r.status === 200).at(-1)
      return JSON.parse(hit.response).plan.reask
    })
    assert.deepEqual(reask.map((entry) => entry.step), ['BUDGET'], `저장 응답의 다시 묻기 ${JSON.stringify(reask)}`)
    await expectHeading(page, '쓸 수 있는 시간보다 많아요')
    assert.equal(await budgetRows(page).locator('button.day-opening__opt[aria-pressed="true"]').count(), 0, '미룬 줄이 없다')
    await waitCta(page, '그대로 해 보기')
    assert.equal(await ctaText(page), '그대로 해 보기', '저장된 초안 그대로 넘치는 막대')
    await pressCta(page, '그대로 해 보기')
    await pressContinue(page)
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
  await recordRequests(page)
  await step(page, viewport, 'conflict', async () => {
    await mock(page, () => window.__pinitMock.dayOpening.remoteSave())
    const puts = (await sent(page, 'PUT', '/v2/day-openings/today')).length
    await card(page).locator('button.day-opening__opt').first().click()
    // 답 확인은 저장 전 변경이라 계산(`POST /today/evaluate`)을 부른다. 다른 화면이 올린 version이라 계산이 먼저 409를 받고,
    // 저장과 같이 서버 문구 토스트 한 번 + 다시 읽기(판단 10). "계속"(저장)까지 가지 않는다.
    await pressCta(page, '확인')
    const text = '다른 화면에서 오늘의 하루 열기가 먼저 바뀌었어요. 최신 내용을 불러온 뒤 다시 골라 주세요.'
    await page.getByText(text).first().waitFor()
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    await page.waitForTimeout(500)
    assert.equal(await page.getByText(text).count(), 1, '한 번만 알린다')
    const evaluates = await sent(page, 'POST', '/v2/day-openings/today/evaluate')
    assert.equal(evaluates.at(-1).status, 409, '계산이 409를 받았다')
    assert.equal(JSON.parse(evaluates.at(-1).response).code, 'VERSION_CONFLICT')
    assert.equal((await sent(page, 'PUT', '/v2/day-openings/today')).length, puts, '저장은 보내지 않았다')
    assert.equal(await card(page).locator('.day-opening__opt[aria-pressed="true"]').count(), 0, '다시 읽은 단계는 고르기 전')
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
    // 답 확인의 계산(`POST /today/evaluate`)이 먼저 409 DAY_CHANGED를 받는다(판단 10: 저장과 같은 토스트 + 다시 읽기).
    await pressCta(page, '확인')
    await page.getByText('날짜가 바뀌었어요. 오늘의 하루 열기를 새로 시작해 주세요.').first().waitFor()
    const evaluated = (await sent(page, 'POST', '/v2/day-openings/today/evaluate')).at(-1)
    assert.equal(evaluated.status, 409)
    assert.equal(JSON.parse(evaluated.response).code, 'DAY_CHANGED')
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
      await pressContinue(page)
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
    // "계속"은 저장 응답을 기다린 뒤 다음 단계로 간다(낙관적 다음 화면 없음). 실패하면 그 단계에 머문다.
    await expectHeading(page, '이 일을 하면 뭐가 좋아지나요?')
    await page.locator('.day-opening__save-failed').getByRole('button', { name: '다시 시도' }).click()
    await page.locator('.day-opening__save-failed').waitFor({ state: 'detached' })
    // 다시 시도가 저장되면 그 응답으로 다음 단계에 간다.
    await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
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
    await pressContinue(page)
    await expectHeading(page, '다 했다고 말하려면 무엇이 끝나 있어야 하나요?')
    await page.waitForFunction(() => document.activeElement?.tagName === 'H1' && document.activeElement.closest('.day-opening__card')?.dataset.phase === 'in')
  }, { dark: false })
  await page.close()
}

/** 마무리 요청의 본문(JSON). */
const finishRequests = (page) => sent(page, 'POST', '/v2/day-openings/today/finish')
const lastSave = async (page) => {
  await page.waitForFunction(() => window.__qaRequests.filter((r) => r.method === 'PUT' && r.path === '/v2/day-openings/today').every((r) => r.done))
  return JSON.parse((await sent(page, 'PUT', '/v2/day-openings/today')).at(-1).body)
}

/** 'HH:mm' 앞의 '지금 '을 뗀다. */
const plainClock = (label) => label.replace('지금 ', '').trim()

/**
 * `when`: 보기 넷, 지난 시각 없음, 앞 항목이 잡은 칸은 다음 항목의 보기에서 빠진다.
 * 시계를 18:03으로 고정해, 첫 보기가 "지금 18:05"이고 그보다 이른 시각이 없음을 본다.
 */
const sceneWhen = async (browser, viewport) => {
  const page = await newPage(browser, viewport, { at: '18:03' })
  await login(page)
  await toWhy(page, { picks: ['디자인 시안 정리', '디자인 리뷰 피드백 반영'] })
  // 아직 시각이 없는 줄뿐인 판: 묶음 머리가 맨 앞이어도 첫 줄의 선·여백이 깨지지 않는다.
  assert.equal(await page.locator('.day-opening-panel__group').count(), 1)
  assert.equal((await panelShape(page))[0].group, true, '묶음 머리가 맨 앞')
  await assertPanelBorders(page)
  await answerRemainingOnce(page) // 왜
  await answerRemainingOnce(page) // 어디까지
  await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
  await pressCta(page, '확인')
  const keep = page.locator('.day-opening__mini').filter({ hasText: '그대로' })
  if (await keep.count()) await keep.click()
  await pressContinue(page)
  let first = null
  await step(page, viewport, 'when', async () => {
    await expectHeading(page, '언제 할까요?')
    const minutes = minutesFrom(await page.locator('.day-opening-panel__row.is-now .day-opening-panel__min').textContent())
    const labels = await assertWhenOptions(page, { minutes, count: 4 })
    assert.equal(labels[0], '지금 18:05', '지금 시작하는 보기는 "지금 18:05"')
    assert.ok(labels.slice(1).every((label) => !label.startsWith('지금')), '나머지는 시각만')
    await whenChips(page).first().click()
    await pressCta(page, '확인')
    await band(page).getByText('지금 18:05에 시작해요').waitFor()
    first = { start: clockMinutes(labels[0]), minutes }
  })
  await pressContinue(page)
  // 둘째 항목: 왜·어디까지·얼마나 뒤의 언제.
  await answerRemainingOnce(page)
  await answerRemainingOnce(page)
  await expectHeading(page, '오늘 이 일에 몇 분 쓸까요?')
  await pressCta(page, '확인')
  if (await keep.count()) await keep.click()
  await pressContinue(page)
  await step(page, viewport, 'when-excludes-earlier', async () => {
    await expectHeading(page, '언제 할까요?')
    const minutes = minutesFrom(await page.locator('.day-opening-panel__row.is-now .day-opening-panel__min').textContent())
    const end = first.start + first.minutes
    const labels = await assertWhenOptions(page, { minutes, taken: [[first.start, end]], count: 4 })
    // 앞 항목이 18:05부터 잡았으니 이 항목의 가장 이른 보기는 그 칸이 끝나는 때다(같은 빈 칸이 이어진다).
    assert.equal(clockMinutes(labels[0]), end, `가장 이른 보기는 앞 칸이 끝난 뒤(${labels[0]})`)
    assert.ok(!labels[0].startsWith('지금'), '지금이 아니다')
    // 판: 시각 있는 줄 다음에 묶음 머리, 그 아래 줄은 위 선이 없다.
    const shape = await panelShape(page)
    assert.deepEqual(shape.map((entry) => (entry.group ? 'group' : entry.time ? 'timed' : 'untimed')), ['timed', 'group', 'untimed'])
    await assertPanelBorders(page)
  })
  await page.close()
}

/**
 * `schedule-only`: 일정(회의와 오늘 일정이 붙은 할 일)만 고르면 왜·어디까지만 묻고, 얼마나·언제는 묻지 않으며,
 * 마무리는 일정을 만들지 않고 저장 본문에 시각·분이 없다.
 */
const sceneScheduleOnly = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await recordRequests(page)
  await toWhy(page, { picks: [MEETING, 'UI 리서치 정리'] })
  const seen = []
  for (let guard = 0; guard < 20; guard += 1) {
    await settle(page)
    const title = await heading(page).textContent()
    seen.push(title)
    if (title === '가장 먼저 손댈 일은 무엇인가요?') break
    await answerRemainingOnce(page)
  }
  await step(page, viewport, 'schedule-only', async () => {
    assert.deepEqual(seen, [
      '이 일을 하면 뭐가 좋아지나요?',
      '다 했다고 말하려면 무엇이 끝나 있어야 하나요?',
      '이 일을 하면 뭐가 좋아지나요?',
      '다 했다고 말하려면 무엇이 끝나 있어야 하나요?',
      '오늘 시간 안에 들어와요',
      '가장 먼저 손댈 일은 무엇인가요?',
    ], '얼마나·언제를 묻지 않는다')
    // 판: 시각 순(09:00 → 10:00), 일정의 분은 합계에 들지 않는다.
    assert.deepEqual((await panelShape(page)).map((entry) => entry.time), ['09:00', '10:00'])
    assert.ok((await page.locator('.day-opening-panel__nums span').first().textContent()).includes('0분'), '합계는 할 일 항목의 분만 센다')
    const body = await lastSave(page)
    assert.equal(body.items.length, 2)
    for (const item of body.items) {
      assert.ok(Number.isInteger(item.scheduleId), '일정 항목은 일정 id로 보낸다')
      assert.ok(!('taskId' in item) || item.taskId === null || item.taskId === undefined, '할 일 id와 함께 보내지 않는다')
      assert.ok(item.plannedStart == null && item.plannedMinutes == null, '시각·분을 보내지 않는다')
    }
    await card(page).locator('button.day-opening__opt', { hasText: MEETING }).click()
    await pressCta(page, '확인')
    await expectHeading(page, '오늘은 이거 해 봐요!')
    await page.locator('.day-opening-panel.is-final').waitFor()
    const finish = await finishRequests(page)
    assert.equal(finish.length, 1)
    assert.deepEqual(JSON.parse(finish[0].body).taskVersions, [], '일정 항목은 할 일 version을 싣지 않는다')
    const final = await lastSave(page)
    assert.ok(Number.isInteger(final.firstScheduleId) && (final.firstTaskId ?? null) === null, '첫 일은 일정 id로')
  })
  await page.close()
}

/**
 * `slot-taken`: 마무리가 409 SLOT_TAKEN이면 시각을 비우고 그 항목의 "언제"로 돌아가며 서버 문구를 띠로 보인다.
 * 다시 골라 마치면 성공한다.
 */
const sceneSlotTaken = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  expected = [/status: 409/]
  await login(page, { beforeSubmit: () => mock(page, () => window.__pinitMock.dayOpening.slotTakenOnce()) })
  await recordRequests(page)
  await toWhy(page, { picks: ['디자인 시안 정리', '디자인 리뷰 피드백 반영'] })
  await answerToFirst(page)
  await card(page).locator('button.day-opening__opt').first().click()
  await pressCta(page, '확인')
  let cleared = null
  await step(page, viewport, 'slot-taken', async () => {
    await expectHeading(page, '언제 할까요?')
    const message = '정한 시각이 더는 비어 있지 않아요. 일정은 하나도 바꾸지 않았으니 표시된 일의 시각을 다시 골라 주세요.'
    await page.getByText(message, { exact: false }).first().waitFor()
    await whenChips(page).first().waitFor()
    assert.ok((await whenChips(page).count()) >= 1, '다시 고를 보기가 있다')
    // 판단 14: FE는 시작을 비우지 않는다. 고른 보기는 다시 읽은 뒤 이 "언제"에 들어서며 받은 계산 응답의 `focus.selected`다
    // (칸이 찼으면 서버가 `selected`를 내지 않는다). mock의 `slotTakenOnce`는 409만 답하고 칸을 채우지 않으므로 mock은 저장된 시각을
    // 다시 `selected`로 낸다. 실제로 칸이 찬 경우(시각이 비는 것)는 `qa/day-opening-real`의 `real-slot-taken`이 본다.
    const focus = await page.evaluate(() => {
      const hit = window.__qaRequests.filter((r) => r.method === 'POST' && r.path === '/v2/day-openings/today/evaluate' && r.status === 200).at(-1)
      return hit ? JSON.parse(hit.response).plan.focus : null
    })
    assert.equal(focus?.step, 'WHEN', '들어설 때 "언제" 보기를 계산했다')
    const pressedNow = card(page).locator('.day-opening__opt--chip[aria-pressed="true"]')
    if (focus.selected === null) assert.equal(await pressedNow.count(), 0, '서버가 고른 시각을 내지 않으면 비어 있다')
    else assert.equal(plainClock(await pressedChip(page)), focus.selected.slice(11, 16), `서버가 낸 시각(${focus.selected})이 골라져 있다`)
    assert.deepEqual((await whenLabels(page)).map(plainClock), focus.options.map((option) => option.slice(11, 16)), '보기는 서버의 options')
    const requests = await finishRequests(page)
    assert.equal(requests.length, 1, '마무리를 한 번 보냈다')
    assert.equal(requests[0].status, 409)
    assert.equal(await page.locator('.day-opening-panel.is-final').count(), 0, '마무리 연출이 없다')
    // 틀어진 칸은 하나도 만들지 않았다: 판은 다시 읽은 `GET /today`의 계획과 같다(고른 둘 모두 있다).
    assert.equal(await panelRows(page).count(), 2)
    const reread = await page.evaluate(() => {
      const hit = window.__qaRequests.filter((r) => r.method === 'GET' && r.path === '/v2/day-openings/today' && r.status === 200).at(-1)
      return JSON.parse(hit.response).plan.panel.rows.map((row) => row.time)
    })
    assert.deepEqual((await panelShape(page)).filter((entry) => !entry.group).map((entry) => entry.time).sort(), [...reread].sort(), '판의 시각은 다시 읽은 계획의 것')
    cleared = (await whenLabels(page))[1]
  })
  // 다시 골라 마친다.
  await whenChips(page).nth(1).click()
  await pressCta(page, '확인')
  await pressContinue(page)
  for (let guard = 0; guard < 30; guard += 1) {
    const title = await heading(page).textContent()
    if (title === '오늘은 이거 해 봐요!') break
    if (title === '가장 먼저 손댈 일은 무엇인가요?') {
      if ((await card(page).locator('.day-opening__opt[aria-pressed="true"]').count()) === 0) await card(page).locator('button.day-opening__opt').first().click()
      await pressCta(page, '확인')
    } else await answerRemainingOnce(page)
    await page.waitForTimeout(50)
  }
  await step(page, viewport, 'slot-taken-retry', async () => {
    await expectHeading(page, '오늘은 이거 해 봐요!')
    await page.locator('.day-opening-panel.is-final').waitFor()
    const requests = await finishRequests(page)
    assert.deepEqual(requests.map((request) => request.status), [409, 200], '다시 마쳤다')
    assert.equal(await page.locator('.day-opening-panel__group').count(), 0, '모든 줄에 시각이 있다')
    const times = await panelShape(page).then((shape) => shape.map((entry) => entry.time))
    assert.ok(times.every((time) => time !== null) && times.includes(plainClock(cleared)), `다시 고른 시각(${cleared})이 판에 있다 ${times}`)
  })
  await page.close()
}

/** `finale`: 마무리의 핀이 꽂힌 판에 고른 시각이 찍히고, 저장·마무리 요청이 그 시각과 일정 항목을 담는다. */
const sceneFinale = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await recordRequests(page)
  await toWhy(page, { picks: ['디자인 시안 정리', MEETING, '디자인 리뷰 피드백 반영'] })
  // 두 할 일의 언제를 보기 둘째·첫째로 직접 고른다.
  const chosen = []
  for (let guard = 0; guard < 30; guard += 1) {
    const title = await heading(page).textContent()
    if (title === '언제 할까요?') {
      const name = await card(page).locator('.day-opening__taskline b').textContent()
      const index = chosen.length === 0 ? 1 : 0
      const label = (await whenLabels(page))[index]
      await whenChips(page).nth(index).click()
      await pressCta(page, '확인')
      await pressContinue(page)
      chosen.push({ name, time: plainClock(label) })
    } else if (title === '가장 먼저 손댈 일은 무엇인가요?') break
    else await answerRemainingOnce(page)
  }
  assert.equal(chosen.length, 2)
  await card(page).locator('button.day-opening__opt', { hasText: chosen[0].name }).click()
  await finaleRecorder(page)
  await pressCta(page, '확인')
  await step(page, viewport, 'finale', async () => {
    await expectHeading(page, '오늘은 이거 해 봐요!')
    await page.locator('.day-opening[data-finale="done"]').waitFor({ timeout: 6000 })
    await page.locator('.day-opening-panel.is-final').waitFor()
    assert.equal(await page.locator('.day-opening-panel__row.is-pinned').count(), 3, '고른 셋이 꽂힌다')
    assert.equal(await page.locator('.day-opening-panel__pin.is-placed').count(), 1, '핀이 꽂혀 있다')
    // 판: 회의(10:00)와 고른 두 시각이 시각 순으로, 묶음 머리 없이.
    const shape = await panelShape(page)
    assert.equal(shape.some((entry) => entry.group), false, '시각 없는 줄이 없다')
    const expectedTimes = ['10:00', ...chosen.map((entry) => entry.time)].sort()
    assert.deepEqual(shape.map((entry) => entry.time), expectedTimes, '고른 시각이 시각 순으로 찍힌다')
    for (const entry of chosen) {
      const row = panelRows(page).filter({ hasText: entry.name })
      assert.equal((await row.locator('.day-opening-panel__time').textContent()).replace('·', '').trim(), entry.time, `${entry.name}의 시각`)
    }
    await assertPanelBorders(page)
    assert.ok((await page.locator('.day-opening-panel__sum').textContent()).includes(`첫 일 ${expectedTimes[0]}`))
    // 보낸 것: 시각은 회원 시간대의 오늘 날짜와 고른 시각, 할 일 version은 두 할 일만.
    const body = await lastSave(page)
    for (const entry of chosen) {
      const item = body.items.find((candidate) => candidate.plannedStart?.endsWith(`T${entry.time}:00`))
      assert.ok(item, `${entry.name}의 plannedStart를 보냈다`)
      assert.match(item.plannedStart, /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:00$/)
    }
    const finish = JSON.parse((await finishRequests(page))[0].body)
    assert.equal(finish.taskVersions.length, 2)
    assert.equal(await button(page, '하루 계획에 배치하기').count(), 0)
    await button(page, '첫 일 시작하기').waitFor()
  })
  await page.close()
}

/**
 * `reopen-own-slot`: 다시 정하기에서 내가 마무리로 잡은 칸이 "언제" 보기에 다시 있다.
 * 마무리 직후 서버의 빈 칸에는 그 칸이 없다(일정이 차지한다).
 */
const sceneReopenOwnSlot = async (browser, viewport) => {
  const page = await newPage(browser, viewport, { at: '18:03' })
  await login(page)
  await recordRequests(page)
  await toWhy(page, { picks: ['디자인 리뷰 피드백 반영'] })
  await answerToFirst(page)
  await card(page).locator('button.day-opening__opt').first().click()
  await pressCta(page, '확인')
  await expectHeading(page, '오늘은 이거 해 봐요!')
  await page.locator('.day-opening-panel__pin.is-placed').waitFor({ state: 'attached' })
  // 마친 날을 다시 열어야 "다시 정하기"가 보인다.
  await page.waitForTimeout(400)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await openFlow(page)
  await expectHeading(page, '오늘은 이거 해 봐요!')
  await step(page, viewport, 'reopen-own-slot', async () => {
    await button(page, '다시 정하기').click()
    await expectHeading(page, '오늘은 어떤 일을 할까요?')
    await pressContinue(page, '1개로 시작')
    for (let guard = 0; guard < 10 && (await heading(page).textContent()) !== '언제 할까요?'; guard += 1) await answerRemainingOnce(page)
    await expectHeading(page, '언제 할까요?')
    const labels = await assertWhenOptions(page, { minutes: 30, count: 4 })
    // 보기는 서버가 낸 `plan.focus.options`(이 "언제"에 들어서며 받은 응답) 그대로다. 내 기록이 만든 일정의 칸은 서버가 바쁜 시간으로 세지 않는다.
    const focus = await page.evaluate(() =>
      window.__qaRequests
        .filter((r) => (r.path === '/v2/day-openings/today/evaluate' || r.path === '/v2/day-openings/today') && r.status === 200 && r.method !== 'GET')
        .map((r) => JSON.parse(r.response).plan?.focus)
        .filter((f) => f?.step === 'WHEN')
        .at(-1),
    )
    assert.ok(focus, '서버가 "언제" 보기를 냈다')
    assert.deepEqual(labels.map(plainClock), focus.options.map((option) => option.slice(11, 16)), '화면 보기 = 서버 options')
    assert.equal(labels[0], '지금 18:05', '내가 잡았던 칸이 보기에 다시 있다')
    assert.equal(await card(page).locator('.day-opening__opt--chip[aria-pressed="true"]').count(), 1, '저장된 시각이 골라져 있다')
    assert.equal(await pressedChip(page), '지금 18:05')
  })
  await page.close()
}

/**
 * `completion-meeting`: 할 일 없는 회의를 일정 화면에서 완료하면 완료 확인 시트가 뜨고, 결과가 오늘 카드의 그 줄에 남는다.
 */
const sceneCompletionMeeting = async (browser, viewport) => {
  const page = await newPage(browser, viewport)
  await login(page)
  await openFlow(page)
  await quickFlow(page, { picks: [MEETING, '디자인 리뷰 피드백 반영'] })
  await page.waitForTimeout(400)
  await button(page, '그만하기').click()
  await page.waitForURL(/\/app\/today$/)
  await step(page, viewport, 'completion-meeting', async () => {
    await page.locator('.schedule-card', { hasText: MEETING }).first().getByRole('button', { name: '즉시 완료' }).click()
    await sheet(page).waitFor()
    assert.ok((await sheet(page).textContent()).includes(MEETING), '시트에 회의 이름')
    await sheet(page).getByText('아침에 정한 조건:', { exact: false }).waitFor()
    await sheet(page).getByRole('button', { name: '다 됐어요', exact: true }).waitFor()
  })
  await step(page, viewport, 'completion-meeting-saved', async () => {
    await sheet(page).getByRole('button', { name: '다 됐어요', exact: true }).click()
    await page.getByText('결과를 남겼어요.').first().waitFor()
    await sheet(page).waitFor({ state: 'detached' })
    const row = todayCard(page).locator('.day-opening-card__rows li', { hasText: MEETING })
    await row.locator('.day-opening-card__outcome--met').waitFor()
  })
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
  const page = await newPage(browser, viewport)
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

/**
 * 모든 장면에서 기대한 것으로 세는 console error. 계산(`/today/evaluate`)과 검색(`/today/pickable-tasks`)은 새 요청이 앞 요청을
 * 취소한다(판단 1, `AbortController`). 앱의 `httpClient`는 취소(AbortError)도 `Network Error`로 남긴다. 사람에게 보이는 실패가 아니다
 * (`qa/day-opening-real/local.mjs`의 `ENVIRONMENT`와 같은 이유).
 */
const ABORTED = /Network Error: \{url: .*\/v2\/day-openings\/today\/(evaluate|pickable-tasks).*AbortError: signal is aborted without reason/s
const watch = (page, viewport) => {
  page.on('console', (message) => {
    if (message.type() !== 'error') return
    const text = message.text()
    if (ABORTED.test(text)) return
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
  when: sceneWhen,
  'schedule-only': sceneScheduleOnly,
  'slot-taken': sceneSlotTaken,
  finale: sceneFinale,
  'reopen-own-slot': sceneReopenOwnSlot,
  'completion-meeting': sceneCompletionMeeting,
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
