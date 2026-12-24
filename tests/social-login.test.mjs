import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import ts from 'typescript'
import { errorMessage } from './support/errors.mjs'
import { setup } from './support/mocks.mjs'

const loadModule = (relativePath, dependencies = {}, globals = {}) => {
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
    URLSearchParams,
    ...globals,
  })
  return module.exports
}

const providers = loadModule('../src/features/auth/utils/providers.ts')
const results = loadModule('../src/features/auth/utils/socialResult.ts', { './providers': providers })

// 다른 vm 컨텍스트에서 만든 객체는 원형이 달라 deepEqual 전에 옮겨 담는다.
const plain = (value) => JSON.parse(JSON.stringify(value))

test('켜진 제공자는 네이버와 환경 변수에 적은 것이다', () => {
  const cases = [
    [undefined, ['naver']],
    ['', ['naver']],
    ['kakao, google', ['naver', 'google', 'kakao']],
    ['GOOGLE,x,google', ['naver', 'google']],
    ['apple,naver', ['naver', 'apple']],
  ]
  for (const [raw, expected] of cases) assert.deepEqual(plain(providers.enabledProviders(raw)), expected, String(raw))
})

test('제공자는 정해진 네 이름만 받는다', () => {
  for (const provider of ['naver', 'google', 'apple', 'kakao']) {
    assert.equal(providers.parseProvider(provider), provider)
  }
  for (const other of [undefined, null, '', 'Google', 'constructor', 'evil', 1, ['google']]) {
    assert.equal(providers.parseProvider(other), null, String(other))
  }
})

test('이름은 정해진 순서로 잇는다', () => {
  assert.equal(providers.joinProviderNames(['kakao', 'google']), 'Google 또는 카카오')
  assert.equal(providers.joinProviderNames(['apple', 'naver']), '네이버 또는 Apple')
  assert.equal(providers.joinProviderNames(['naver']), '네이버')
  assert.equal(providers.joinProviderNames([]), '')
})

const LOGIN_NOT_COMPLETED = '소셜 로그인을 마치지 못했어요. 로그인 화면에서 다시 시도해 주세요.'
const LINK_NOT_COMPLETED = '계정을 연결하지 못했어요. 설정에서 다시 시도해 주세요.'
const ALREADY_LINKED = '이미 다른 핀잇 계정에 연결된 계정이에요.'
const PROVIDER_ALREADY_LINKED = '같은 서비스의 계정이 이미 연결되어 있어요. 바꾸려면 먼저 연결을 해제해 주세요.'

test('오류 코드마다 문구가 있다', () => {
  const messages = {
    cancelled: '로그인을 취소했어요.',
    login_not_completed: LOGIN_NOT_COMPLETED,
    account_exists: '이 이메일로 가입한 계정이 있어요. 아이디로 로그인한 뒤 설정에서 Google 계정을 연결해 주세요.',
    provider_unavailable: '지금은 Google 로그인을 쓸 수 없어요. 잠시 후 다시 시도하거나 다른 방법으로 로그인해 주세요.',
    already_linked: ALREADY_LINKED,
    provider_already_linked: PROVIDER_ALREADY_LINKED,
  }
  for (const [code, message] of Object.entries(messages)) {
    assert.equal(results.socialErrorMessage(code, 'google'), message, code)
  }
  assert.match(results.socialErrorMessage('account_exists', 'kakao'), /설정에서 카카오 계정을 연결/)
  // 제공자를 모르면 이름 자리에 '소셜'이 들어가 문장이 이어진다.
  assert.match(results.socialErrorMessage('account_exists', null), /설정에서 소셜 계정을 연결/)
  assert.match(results.socialErrorMessage('provider_unavailable', null), /^지금은 소셜 로그인을/)
})

test('모르는 코드는 일반 문구다', () => {
  for (const code of ['constructor', '__proto__', '', '<b>', 'CANCELLED']) {
    assert.equal(results.socialErrorMessage(code, 'google'), LOGIN_NOT_COMPLETED, code)
    assert.deepEqual(
      plain(results.readSettingsResult(`?error=${encodeURIComponent(code)}`)),
      { kind: 'error', message: LINK_NOT_COMPLETED },
      code,
    )
  }
})

test('설정 화면의 결과를 읽는다', () => {
  const read = (search) => plain(results.readSettingsResult(search))
  assert.deepEqual(read('?linked=google'), { kind: 'linked', provider: 'google' })
  for (const search of ['', '?', '?linked=evil', '?linked=', '?tab=account']) assert.equal(read(search), null, search)
  const messages = {
    cancelled: '연결을 취소했어요.',
    login_not_completed: LINK_NOT_COMPLETED,
    provider_unavailable: '지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요.',
    already_linked: ALREADY_LINKED,
    provider_already_linked: PROVIDER_ALREADY_LINKED,
  }
  for (const [code, message] of Object.entries(messages)) {
    assert.deepEqual(read(`?error=${code}`), { kind: 'error', message }, code)
  }
  // 손으로 만든 주소가 실패를 성공으로 보이게 하지 못한다.
  assert.equal(read('?linked=google&error=cancelled').kind, 'error')
})

test('카카오톡·네이버·인스타그램·페이스북·라인은 앱 안 브라우저다', () => {
  const android = 'Mozilla/5.0 (Linux; Android 14; SM-S921N; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/130.0.0.0 Mobile Safari/537.36'
  const iphone = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)'
  const inApp = [
    `${android};KAKAOTALK 2410730`,
    `${iphone} Mobile/15E148 KAKAOTALK 10.8.5`,
    `${iphone} Version/18.1 Mobile/15E148 Safari/604.1 NAVER(inapp; search; 2000; 12.8.51; 16PRO)`,
    `${iphone} Mobile/15E148 Instagram 355.0.0.29.88 (iPhone17,1; iOS 18_1; ko_KR)`,
    `${iphone} Mobile/15E148 [FBAN/FBIOS;FBAV/489.0.0.40.110;FBBV/660420420]`,
    `${android} [FB_IAB/FB4A;FBAV/489.0.0.50.80;]`,
    `${iphone} Mobile/15E148 Safari Line/14.18.0`,
  ]
  for (const userAgent of inApp) assert.equal(providers.isInAppBrowser(userAgent), true, userAgent)
  const browsers = [
    '',
    `${iphone} Version/18.1 Mobile/15E148 Safari/604.1`,
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
    'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Linux; Android 14; SM-S921N) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36',
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Whale/4.29.282.14 Safari/537.36',
  ]
  for (const userAgent of browsers) assert.equal(providers.isInAppBrowser(userAgent), false, userAgent)
})

// ---------------------------------------------------------------------------
// API
// ---------------------------------------------------------------------------

const API = 'https://api.example.test/v0'
const SECRETS = { password: 'pass-secret-1', code: 'code-secret-2', state: 'state-secret-3' }

const apiHarness = (respond) => {
  const logs = []
  const calls = []
  const log = (...args) =>
    logs.push(args.map((arg) => (arg instanceof Error ? `${arg.stack}` : JSON.stringify(arg))).join(' '))
  const config = {
    API_BASE_URL: 'https://api.example.test/v2',
    AUTH_BASE_URL: API,
    buildAuthUrl: (path) => `${API}${path}`,
    buildUrl: (base, path) => `${base}${path}`,
  }
  const httpClient = loadModule('../src/shared/api/httpClient.ts', {
    './config': config,
    './authTokens': {
      getAccessToken: () => 'access-jwt',
      getTokenSubject: () => 'member-1',
      isAccessTokenExpired: () => false,
      setAuthTokens() {},
    },
    './httpClientHelpers': { debugLog: log },
    './authSession': { refreshSession: async () => ({ kind: 'unauthorized' }) },
    './errorMessage': errorMessage,
  }, {
    console: { log, error: log },
    fetch: async (url, init) => {
      calls.push({ url, method: init.method, body: JSON.parse(init.body), credentials: init.credentials })
      return respond()
    },
  })
  const api = loadModule('../src/features/settings/api/loginMethods.ts', {
    '@shared/api/config': config,
    '@shared/api/httpClient': httpClient,
  })
  return { api, calls, logs }
}

const requests = {
  startLink: (api) => api.startLink('google', SECRETS.password),
  unlink: (api) => api.unlink('kakao', SECRETS.password),
  completeNaverLink: (api) => api.completeNaverLink({ code: SECRETS.code, state: SECRETS.state }),
}

test('연결·해제 요청은 정해진 주소와 본문으로 쿠키와 함께 보낸다', async () => {
  const authorizationUrl = `https://provider.test/authorize?state=${SECRETS.state}`
  const started = apiHarness(() => Response.json({ authorizationUrl }))
  assert.equal((await requests.startLink(started.api)).authorizationUrl, authorizationUrl)
  assert.deepEqual(started.calls, [{
    url: `${API}/me/login-methods/google/link`,
    method: 'POST',
    body: { currentPassword: SECRETS.password },
    credentials: 'include',
  }])

  const ended = apiHarness(() => new Response(null, { status: 204 }))
  assert.equal(await ended.api.unlink('kakao', null), undefined)
  assert.equal(await requests.completeNaverLink(ended.api), undefined)
  assert.deepEqual(ended.calls, [
    { url: `${API}/me/login-methods/kakao`, method: 'DELETE', body: { currentPassword: null }, credentials: 'include' },
    {
      url: `${API}/me/login-methods/naver/link/complete`,
      method: 'POST',
      body: { code: SECRETS.code, state: SECRETS.state },
      credentials: 'include',
    },
  ])
})

test('연결·해제 요청은 로그에 값을 남기지 않는다', async () => {
  const echoed = Object.values(SECRETS).join(' ')
  const answers = {
    success: () => Response.json({ authorizationUrl: `https://provider.test/authorize?state=${SECRETS.state}`, echoed }),
    refusal: () => Response.json({ message: '비밀번호가 맞지 않아요. 다시 입력해 주세요.', echoed }, { status: 403 }),
    'no answer': () => { throw new TypeError(`Failed to fetch ${echoed}`) },
  }
  for (const [name, request] of Object.entries(requests)) {
    for (const [answer, respond] of Object.entries(answers)) {
      const { api, calls, logs } = apiHarness(respond)
      if (answer === 'success') await request(api)
      else await assert.rejects(request(api), { status: answer === 'refusal' ? 403 : 0 })
      assert.equal(calls.length, 1, `${name} is never sent again`)
      assert.ok(logs.length > 0)
      for (const secret of [...Object.values(SECRETS), 'provider.test']) {
        assert.equal(logs.join('\n').includes(secret), false, `${name} ${answer}: ${secret}`)
      }
    }
  }
})

// ---------------------------------------------------------------------------
// 개발용 모의 API
// ---------------------------------------------------------------------------

const APP = 'http://localhost:5173'
const PASSWORD = 'demo1234'
const MINUTE = 60_000

/** 브라우저 하나. `reload()`는 목업을 새로 불러오고 저장소만 이어 쓴다. */
const mockBrowser = () => {
  const values = new Map()
  const window = {
    location: { origin: APP },
    localStorage: {
      getItem: (key) => values.get(key) ?? null,
      setItem: (key, value) => values.set(key, String(value)),
      removeItem: (key) => values.delete(key),
    },
  }
  const clock = { now: Date.now() }
  class MockDate extends Date {
    constructor(...args) { super(...(args.length ? args : [clock.now])) }
    static now() { return clock.now }
  }
  const browser = {
    values,
    clock,
    reload() {
      const mock = setup({ window, Date: MockDate })
      const social = mock.load('src/mocks/loginMethods.ts')
      Object.assign(browser, {
        api: mock.api,
        call: mock.call,
        controls: social.mockSocialControls,
        cookie: mock.load('src/mocks/refreshCookie.ts').readMockRefreshCookie,
        land: (address) => {
          const url = new URL(address, APP)
          return social.landMockAuthorization(url.pathname, url.search)
        },
      })
      return browser
    },
    async account() {
      return (await browser.api('/v0/me/account')).body
    },
    link: (provider, currentPassword = null) =>
      browser.api(`/v0/me/login-methods/${provider}/link`, 'POST', { currentPassword }),
    unlink: (provider, currentPassword = null) =>
      browser.api(`/v0/me/login-methods/${provider}`, 'DELETE', { currentPassword }),
    login: () => browser.api('/v0/login', 'POST', { username: 'demo', password: PASSWORD }),
  }
  return browser.reload()
}

const linkedProviders = async (browser) => (await browser.account()).loginMethods.map(({ provider }) => provider)

test('모의 모드에서만 로그인 주소가 같은 앱을 가리킨다', () => {
  const authApi = (USES_MOCK_API) => loadModule('../src/features/auth/api/auth.ts', {
    '@shared/api/authTokens': {},
    '@shared/api/config': { buildAuthUrl: (path) => `${API}${path}`, USES_MOCK_API },
    '@shared/api/httpClient': {},
    '@shared/api/authSession': {},
  })
  const browser = mockBrowser()
  for (const provider of providers.PROVIDERS) {
    assert.equal(authApi(false).buildAuthorizeUrl(provider), `${API}/login/oauth2/authorize/${provider}`)
    const address = authApi(true).buildAuthorizeUrl(provider)
    assert.equal(new URL(address, APP).origin, APP)
    assert.ok(browser.land(address)?.startsWith(`/login/callback/${provider}`), provider)
  }
})

test('모의 로그인은 서버처럼 쿠키를 심고 콜백 화면으로 돌아온다', () => {
  for (const provider of ['google', 'apple', 'kakao']) {
    const browser = mockBrowser()
    assert.equal(browser.land(`/__mock/authorize/${provider}`), `/login/callback/${provider}`)
    assert.equal(browser.cookie(), 1)

    const failed = mockBrowser()
    failed.controls.failNext('account_exists')
    failed.reload()
    assert.equal(failed.land(`/__mock/authorize/${provider}`), `/login/callback/${provider}?error=account_exists`)
    assert.equal(failed.cookie(), null)
    assert.equal(failed.land(`/__mock/authorize/${provider}`), `/login/callback/${provider}`, 'only the next one fails')
  }
  const browser = mockBrowser()
  for (const address of ['/', '/login/callback/google', '/__mock/authorize/evil', '/__mock/authorize/']) {
    assert.equal(browser.land(address), null, address)
  }
  assert.equal(browser.cookie(), null)
})

test('모의 네이버 로그인은 code와 state로 돌아와 기존 교환이 끝낸다', async () => {
  const exchange = (browser, landing) =>
    browser.api(`/v0/login/oauth2/code/naver${new URL(landing, APP).search}`)
  const browser = mockBrowser()
  const landing = new URL(browser.land('/__mock/authorize/naver'), APP)
  assert.equal(landing.pathname, '/login/callback/naver')
  assert.ok(landing.searchParams.get('code') && landing.searchParams.get('state'))
  assert.equal(browser.cookie(), null, 'the exchange signs in, not the way back')
  const response = await exchange(browser, landing)
  assert.equal(response.status, 200)
  assert.ok(response.body.token)
  assert.equal(browser.cookie(), 1)

  const failed = mockBrowser()
  failed.controls.failNext('login_not_completed')
  const refused = failed.land('/__mock/authorize/naver')
  // 개발 모드의 이중 실행에서도 같은 답이다.
  for (let i = 0; i < 2; i++) {
    const { status, body } = await exchange(failed, refused)
    assert.deepEqual([status, body], [400, { message: LOGIN_NOT_COMPLETED }])
  }
  failed.controls.failNext('cancelled')
  const cancelled = failed.land('/__mock/authorize/naver')
  assert.equal(new URL(cancelled, APP).searchParams.get('error'), 'access_denied')
  assert.equal((await exchange(failed, cancelled)).status, 400)
  assert.equal(failed.cookie(), null)
})

test('모의 연결은 설정 화면으로 돌아오고 새로고침해도 남는다', async () => {
  const browser = mockBrowser()
  await browser.login()
  assert.deepEqual(await browser.account(), {
    username: 'demo', nickname: '데모 유저', socialLogin: false, email: 'de***@example.com', emailRequired: false,
    hasPassword: true, loginMethods: [],
  })
  for (const provider of ['kakao', 'google']) {
    const { status, body } = await browser.link(provider, PASSWORD)
    assert.equal(status, 200)
    assert.equal(new URL(body.authorizationUrl).origin, APP)
    assert.equal((await linkedProviders(browser)).includes(provider), false, 'not linked before the way back')
    browser.reload()
    assert.equal(browser.land(body.authorizationUrl), `/app/settings?linked=${provider}`)
    browser.reload()
    // 같은 state는 한 번만 쓴다. 서버는 연결이었는지 알 수 없어 로그인 콜백으로 보낸다.
    assert.equal(browser.land(body.authorizationUrl), `/login/callback/${provider}?error=login_not_completed`)
  }
  const { loginMethods } = await browser.account()
  assert.deepEqual(loginMethods.map(({ provider }) => provider), ['google', 'kakao'], 'listed in the fixed order')
  assert.ok(loginMethods.every(({ linkedAt }) => !Number.isNaN(Date.parse(linkedAt))))
  assert.deepEqual(await browser.link('google', PASSWORD), {
    status: 400, body: { message: '이미 연결한 로그인 수단이에요.' },
  })
})

test('모의 연결의 실패는 설정 화면의 error 코드로 돌아온다', async () => {
  const browser = mockBrowser()
  await browser.login()
  browser.controls.failNext('already_linked')
  const first = await browser.link('apple', PASSWORD)
  assert.equal(browser.land(first.body.authorizationUrl), '/app/settings?error=already_linked')

  const second = await browser.link('apple', PASSWORD)
  await browser.api('/v0/logout', 'POST')
  assert.equal(
    browser.land(second.body.authorizationUrl), '/app/settings?error=login_not_completed',
    'the browser must still be signed in as the member who started',
  )
  assert.deepEqual(await linkedProviders(browser), [])
  assert.deepEqual(await browser.link('evil', PASSWORD), {
    status: 400, body: { message: '지원하지 않는 로그인 방법이에요. 설정에서 다른 방법을 선택해 주세요.' },
  })
})

test('모의 네이버 연결은 연결의 state로 한 번만 끝난다', async () => {
  const start = async (browser) => {
    const { body } = await browser.link('naver', PASSWORD)
    const state = new URL(body.authorizationUrl).searchParams.get('state')
    browser.reload()
    const landing = new URL(browser.land(body.authorizationUrl), APP)
    assert.equal(landing.pathname, '/login/callback/naver')
    assert.equal(landing.searchParams.get('state'), state)
    return { code: landing.searchParams.get('code'), state }
  }
  const complete = (browser, payload) =>
    browser.api('/v0/me/login-methods/naver/link/complete', 'POST', payload)
  const refusal = (message) => ({ status: 400, body: { message } })

  const browser = mockBrowser()
  await browser.login()
  const payload = await start(browser)
  const asLogin = await browser.api(`/v0/login/oauth2/code/naver?${new URLSearchParams(payload)}`)
  assert.equal(asLogin.status, 400, 'a link state cannot end as a login')
  assert.deepEqual(await complete(browser, { ...payload, state: 'login-1' }), refusal(LINK_NOT_COMPLETED))
  assert.deepEqual(await complete(browser, payload), { status: 204, body: null })
  assert.deepEqual(await complete(browser, payload), refusal(LINK_NOT_COMPLETED))
  assert.deepEqual((await browser.account()).loginMethods.map((method) => [method.provider, method.maskedEmail]), [['naver', null]])

  const taken = mockBrowser()
  await taken.login()
  taken.controls.failNext('already_linked')
  assert.deepEqual(
    await complete(taken, await start(taken)),
    refusal('이미 다른 핀잇 계정에 연결된 네이버 계정이에요.'),
  )
})

test('모의 해제는 비밀번호를 확인하고 연결하지 않은 수단을 거절한다', async () => {
  const browser = mockBrowser()
  await browser.login()
  const wrong = { status: 403, body: { message: '비밀번호가 맞지 않아요. 다시 입력해 주세요.' } }
  assert.deepEqual(await browser.link('google', 'nope'), wrong)
  assert.deepEqual(await browser.unlink('google'), wrong)
  assert.deepEqual(await browser.unlink('google', PASSWORD), {
    status: 400, body: { message: '연결되지 않은 로그인 수단이에요.' },
  })
  browser.land((await browser.link('google', PASSWORD)).body.authorizationUrl)
  // 비밀번호가 있으면 마지막 로그인 수단도 해제한다.
  assert.deepEqual(await browser.unlink('google', PASSWORD), { status: 204, body: null })
  assert.deepEqual(await linkedProviders(browser), [])
  const anonymous = await browser.call('/v0/me/login-methods/google', 'DELETE', {}, { headers: { Authorization: '' } })
  assert.equal(anonymous.status, 401)
})

test('모의 소셜 회원은 최근 로그인이 필요하고 마지막 수단을 해제하지 못한다', async () => {
  const browser = mockBrowser()
  browser.controls.setMember('social')
  browser.reload().land('/__mock/authorize/google')
  assert.deepEqual(await browser.account(), {
    username: null, nickname: '데모 유저', socialLogin: true, email: null, emailRequired: false,
    hasPassword: false, loginMethods: [{ provider: 'naver', maskedEmail: null, linkedAt: null }],
  })
  assert.deepEqual(await browser.unlink('naver'), {
    status: 400,
    body: { message: '마지막 로그인 수단은 연결을 해제할 수 없어요. 다른 로그인 수단을 먼저 연결해 주세요.' },
  })
  browser.land((await browser.link('kakao')).body.authorizationUrl)

  browser.clock.now += 11 * MINUTE
  assert.deepEqual(await browser.link('google'), {
    status: 403,
    body: { message: '네이버 또는 카카오로 다시 로그인한 뒤 10분 안에 연결해 주세요.' },
  })
  browser.controls.setRecentLogin(true)
  assert.equal((await browser.reload().unlink('naver')).status, 204)
  browser.controls.setRecentLogin(false)
  assert.deepEqual(await browser.reload().unlink('kakao'), {
    status: 403,
    body: { message: '카카오로 다시 로그인한 뒤 10분 안에 연결을 해제해 주세요.' },
  })
  browser.controls.setMember('local')
  assert.equal((await browser.account()).hasPassword, true)
})

test('모의 연결 시작과 해제는 합쳐 15분에 5번이고 성공도 센다', async () => {
  const browser = mockBrowser()
  await browser.login()
  await browser.link('google', PASSWORD)
  await browser.unlink('google', 'nope')
  await browser.link('kakao', PASSWORD)
  await browser.unlink('kakao', PASSWORD)
  browser.reload()
  assert.equal((await browser.link('apple', PASSWORD)).status, 200)
  const limited = await browser.call('/v0/me/login-methods/google', 'DELETE', { currentPassword: PASSWORD })
  assert.equal(limited.status, 429)
  assert.equal(limited.headers.get('Retry-After'), '900')
  assert.deepEqual(await limited.json(), { message: '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.' })
  browser.clock.now += 15 * MINUTE
  assert.equal((await browser.link('google', PASSWORD)).status, 200)
})

test('모의 상태는 비밀번호, code, state를 저장하지 않는다', async () => {
  const browser = mockBrowser()
  await browser.login()
  const { body } = await browser.link('naver', PASSWORD)
  const landing = new URL(browser.land(body.authorizationUrl), APP)
  const stored = [...browser.values.values()].join('\n')
  assert.ok(stored.length > 0)
  for (const secret of [PASSWORD, landing.searchParams.get('code'), landing.searchParams.get('state')]) {
    assert.equal(stored.includes(secret), false, secret)
  }
})

test('인가 주소로 열린 모의 앱은 결과 주소로 옮기고 화면을 그리지 않는다', async () => {
  const replaced = []
  const fetch = () => {}
  const window = {
    fetch,
    location: { origin: APP, pathname: '/__mock/authorize/google', search: '', replace: (url) => replaced.push(url) },
  }
  const { setupMockServer } = setup({ window }).load('src/mocks/mockServer.ts')
  const outcome = await Promise.race([
    setupMockServer().then(() => 'rendered'),
    new Promise((resolve) => setImmediate(() => resolve('waiting'))),
  ])
  assert.equal(outcome, 'waiting')
  assert.deepEqual(replaced, ['/login/callback/google'])
  assert.equal(window.fetch, fetch)
})
