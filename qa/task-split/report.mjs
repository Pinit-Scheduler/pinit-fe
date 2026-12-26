import assert from 'node:assert/strict'
import { mkdir } from 'node:fs/promises'
import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

// 보고서가 켜진 서버의 쪼개기 화면 확인(ADR-0048). 응답은 모두 개발 서버의 내장 mock이 만든다. 실제 서버를 부르지 않는다.
process.env.VITE_USE_MOCK_API = 'true'
const { createServer } = await import('vite')
const { chromium } = createRequire(new URL('../browser/package.json', import.meta.url))('playwright')
const origin = 'http://127.0.0.1:5196'
const root = fileURLToPath(new URL('../../', import.meta.url))
const output = fileURLToPath(new URL('./screenshots/', import.meta.url))
const viewports = { mobile: { width: 390, height: 844 }, desktop: { width: 1280, height: 800 } }

const server = await createServer({
  root,
  clearScreen: false,
  server: { host: '127.0.0.1', port: 5196, strictPort: true },
})
await server.listen()

const errors = []
const settle = (page) =>
  page.waitForFunction(() =>
    document
      .getAnimations()
      .every((item) => item.playState !== 'running' || item.effect?.getTiming().iterations === Infinity),
  )
const button = (scope, name) =>
  scope.getByRole('button', { name, exact: true }).filter({ visible: true }).first()
const visible = (scope, text) => scope.getByText(text).filter({ visible: true }).first().waitFor()
const go = (page, to) =>
  page.evaluate((target) => {
    window.history.pushState({}, '', target)
    window.dispatchEvent(new PopStateEvent('popstate'))
  }, to)

const walk = async (page, viewport) => {
  let count = 0
  const step = async (name, run, { full = false } = {}) => {
    try {
      await run()
    } catch (error) {
      await page.screenshot({ path: path.join(output, `failed-${viewport}-${name}.png`) })
      throw error
    }
    await settle(page)
    const width = await page.evaluate(() => document.documentElement.scrollWidth)
    assert.ok(width <= viewports[viewport].width, `${name}: 가로로 넘친다(${width}px)`)
    const file = path.join(output, `report-${viewport}-${String(++count).padStart(2, '0')}-${name}`)
    await page.screenshot({ path: `${file}.png`, fullPage: full })
    await page.evaluate(() => { document.documentElement.dataset.theme = 'dark' })
    await settle(page)
    await page.screenshot({ path: `${file}-dark.png`, fullPage: full })
    await page.evaluate(() => { delete document.documentElement.dataset.theme })
    console.log(`ok ${viewport} ${name}`)
  }
  const main = page.locator('main')
  const proposal = page.locator('.split-page--proposal')
  const nameField = page.getByLabel('만들 프로젝트의 이름')

  await page.goto(`${origin}/login`)
  // 요약은 로그인하면 바로 읽는다. 그 전에 정해 둔다.
  await page.waitForFunction(() => window.__pinitMock?.split)
  const { ready, free } = await page.evaluate(() => {
    const { split } = window.__pinitMock
    split.setAutoFinish(null)
    split.settings.previouslyConsented = true
    return { ready: split.fixtures.ready.requestId, free: split.fixtures.free.taskId }
  })
  await page.getByPlaceholder('아이디를 입력하세요').fill('demo')
  await page.getByPlaceholder('비밀번호를 입력하세요').fill('demo1234')
  await button(page, '로그인').click()
  await page.waitForURL(/\/app\//)
  const skip = button(page, '건너뛰기')
  await skip.waitFor({ timeout: 3000 }).then(() => skip.click(), () => {})
  // 첫 로그인은 하루 열기로 데려간다. 그 이동이 끝난 뒤에 걷기 시작한다.
  await visible(page, '오늘 하루를 열어 볼까요?').catch(() => {})
  await step('consent-again', async () => {
    await go(page, `/app/tasks/${free}`)
    const entry = button(page.locator('.route-surface'), '쪼개기')
    await entry.waitFor()
    await settle(page)
    await entry.click()
    await visible(page.locator('.split-consent'), '읽는 범위가 넓어졌어요.')
  })
  await button(page, '나중에').click()

  await step('proposal', async () => {
    await go(page, `/app/tasks/splits/${ready}`)
    await proposal.waitFor()
    await proposal.getByRole('heading', { level: 1, name: '온보딩 개편 설계' }).waitFor()
    await visible(proposal, /가입 첫 주에 가장 많이 떠나는/)
  })
  await step('report', async () => {
    await button(proposal, '보고서').click()
    await page.locator('.split-report').waitFor()
    assert.deepEqual(await page.locator('.split-report h2').allInnerTexts(), [
      '목적', '달라지는 것', '마일스톤', '가이드라인', '이렇게 나눈 이유',
    ])
    assert.equal(await page.locator('.split-report__note').count(), 0)
  }, { full: true })
  await step('name-taken', async () => {
    await button(proposal, '이름 고치기').click()
    await nameField.fill('이직 준비')
    assert.ok(await button(proposal, '만들기').isDisabled(), '저장하지 않은 이름이 있으면 만들지 않는다')
    await visible(proposal, '고치던 이름을 저장하거나 취소해 주세요.')
    await button(proposal, '저장').click()
    await visible(proposal, /같은 이름의 프로젝트가 이미 있어요/)
    assert.equal(await nameField.inputValue(), '이직 준비')
  })
  await step('name-long', async () => {
    await nameField.fill('가입 첫 주에 떠나는 사람을 줄이려고 온보딩 흐름을 처음부터 다시 살펴보고 고칠 곳을 정해 문서로 남기는 프로젝트 이름이다 끝')
    await nameField.press('Enter')
    await nameField.waitFor({ state: 'detached' })
    await visible(proposal, /원본 “온보딩 개편 설계”/)
    assert.equal(await page.evaluate(() => document.activeElement?.textContent), '이름 고치기', '초점이 단추로 돌아온다')
  })
  await button(proposal, '이름 고치기').click()
  await nameField.fill('온보딩 새 흐름')
  await nameField.press('Enter')
  await nameField.waitFor({ state: 'detached' })
  await step('piece-removed', async () => {
    await button(proposal, '목록').click()
    await page.locator('.split-stages .split-piece').filter({ has: page.locator('.split-piece__head strong', { hasText: '팀 리뷰 받기' }) }).getByRole('button', { name: '빼기' }).click()
    await visible(proposal, '뺀 조각 3개')
    await button(proposal, '보고서').click()
    await visible(proposal, '조각을 뺐어요. 보고서는 제안 때 기준이에요.')
  })
  await step('made', async () => {
    await button(proposal, '만들기').click()
    await page.waitForURL(/\/app\/task-map$/)
    await page.locator('.toast').filter({ hasText: '프로젝트와 조각 4개를 만들었어요.' }).waitFor()
    await visible(page.locator('.project-head'), '온보딩 새 흐름의 성과')
    await page.locator('.project-head__plan').waitFor()
  })
  await button(page.locator('.toast').filter({ hasText: '프로젝트와 조각' }), '되돌리기').click()
  await step('undone', async () => {
    await page.waitForURL(/\/app\/tasks\/splits\/\d+$/)
    await proposal.getByRole('heading', { level: 1, name: '온보딩 새 흐름' }).waitFor()
    await visible(proposal, '뺀 조각 3개')
  })
  await button(proposal, '만들기').click()
  await page.waitForURL(/\/app\/task-map$/)
  await step('plan-open', async () => {
    await page.locator('.project-head__plan summary').click()
    await visible(page.locator('.project-head__plan'), /이렇게 나눈 이유/)
  }, { full: true })
  await step('plan-edit', async () => {
    await button(page.locator('.project-head'), '계획 수정').click()
    const field = page.getByLabel('온보딩 새 흐름의 계획')
    await field.fill('목적\n첫 일정을 만들기 전에 떠나는 사람을 줄인다.')
  })
  await button(page.locator('.project-head'), '저장').click()
  await page.locator('.project-head__editor').waitFor({ state: 'detached' })
  await visible(page.locator('.project-head__plan'), /첫 일정을 만들기 전에/)
  await main.waitFor()
}

let browser
try {
  await mkdir(output, { recursive: true })
  browser = await chromium.launch()
  for (const [viewport, size] of Object.entries(viewports)) {
    if (process.env.QA_VIEWPORT && process.env.QA_VIEWPORT !== viewport) continue
    const context = await browser.newContext({
      viewport: size, deviceScaleFactor: 1, hasTouch: viewport === 'mobile',
      colorScheme: 'light', timezoneId: 'Asia/Seoul', serviceWorkers: 'block',
    })
    context.setDefaultTimeout(10_000)
    const page = await context.newPage()
    page.on('pageerror', (error) => errors.push(`${viewport} pageerror: ${error.message}`))
    page.on('console', (message) => message.type() === 'error' && errors.push(`${viewport} console: ${message.text()}`))
    await walk(page, viewport)
    await context.close()
  }
  assert.deepEqual(errors, [], `브라우저 오류:\n${errors.join('\n')}`)
  console.log('task-split report check passed')
} finally {
  await browser?.close()
  await server.close()
}
