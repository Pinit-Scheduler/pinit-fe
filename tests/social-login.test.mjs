import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import vm from 'node:vm'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { apiError, errorMessage } from './support/errors.mjs'
import { deferred, hookRunner, settle } from './support/hooks.mjs'
import { setup } from './support/mocks.mjs'

const loadModule = (relativePath, dependencies = {}, globals = {}) => {
  const source = readFileSync(new URL(relativePath, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName: relativePath,
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX },
  })
  const module = { exports: {} }
  vm.runInNewContext(outputText, {
    module,
    exports: module.exports,
    require: (name) => {
      if (name.endsWith('.css')) return {}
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
    ['kakao,naver', ['naver', 'kakao']],
  ]
  for (const [raw, expected] of cases) assert.deepEqual(plain(providers.enabledProviders(raw)), expected, String(raw))
})

test('빌드가 공식 로고를 받지 않으면 Apple은 적어도 켜지지 않는다', () => {
  const { providersWithLogo, readAppleLogoPath } = loadModule('../src/shared/api/socialProviders.ts')
  const enabled = (raw, logo) => plain(providers.enabledProviders(providersWithLogo(raw, readAppleLogoPath(logo))))
  for (const logo of [undefined, '', ' ', 'todo', '<path d="M0 0"/>', 'https://example.com/logo.svg']) {
    assert.deepEqual(enabled('google, Apple,kakao', logo), ['naver', 'google', 'kakao'], String(logo))
  }
  assert.deepEqual(enabled('google,apple,kakao', ' M1.5,2 C3,4 5,6 7,8 Z '), ['naver', 'google', 'apple', 'kakao'])
  assert.deepEqual(enabled(undefined, 'M0 0Z'), ['naver'])
  // 막는 것은 시작 버튼뿐이다. 이미 연결된 Apple의 이름과 콜백은 그대로 다룬다.
  assert.equal(providers.parseProvider('apple'), 'apple')
  assert.equal(providers.joinProviderNames(['apple', 'google']), 'Google 또는 Apple')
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
const REAUTH_NOT_COMPLETED = '본인 확인을 마치지 못했어요. 설정에서 다시 시도해 주세요.'
const ERRAND_NOT_COMPLETED = '계정 연결이나 본인 확인을 마치지 못했어요. 설정에서 다시 시도해 주세요.'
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
  const kindOf = (code) => (code === 'cancelled' ? 'cancelled' : 'error')
  for (const [code, message] of Object.entries(messages)) {
    assert.deepEqual(read(`?error=${code}`), { kind: kindOf(code), message }, code)
  }

  assert.deepEqual(read('?reauthenticated=google'), { kind: 'reauthenticated' })
  assert.equal(read('?reauthenticated=evil'), null)
  const reauthMessages = {
    cancelled: '본인 확인을 취소했어요.',
    login_not_completed: REAUTH_NOT_COMPLETED,
    different_account: '핀잇에 연결된 계정이 아니에요. 원래 쓰던 계정으로 다시 로그인해 주세요.',
    provider_unavailable: '지금은 본인을 확인할 수 없어요. 잠시 후 다시 시도해 주세요.',
  }
  for (const [code, message] of Object.entries(reauthMessages)) {
    assert.deepEqual(read(`?reauth_error=${code}`), { kind: kindOf(code), message }, code)
  }
  for (const code of ['constructor', '', '<b>'])
    assert.deepEqual(read(`?reauth_error=${encodeURIComponent(code)}`), { kind: 'error', message: REAUTH_NOT_COMPLETED }, code)
  assert.equal(read('?reauthenticated=google&reauth_error=different_account').kind, 'error')
  // 손으로 만든 주소가 실패를 성공으로 보이게 하지 못한다.
  assert.equal(read('?linked=google&error=already_linked').kind, 'error')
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
  const accountApi = loadModule('../src/features/settings/api/account.ts', {
    '@shared/api/config': config,
    '@shared/api/httpClient': httpClient,
  })
  return { api: { ...api, ...accountApi }, calls, logs }
}

const requests = {
  startLink: (api) => api.startLink('google', SECRETS.password),
  unlink: (api) => api.unlink('kakao', SECRETS.password),
  completeNaverLink: (api) => api.completeNaverLink({ code: SECRETS.code, state: SECRETS.state }),
  startReauthentication: (api) => api.startReauthentication('google'),
  completeNaverReauthentication: (api) => api.completeNaverReauthentication({ code: SECRETS.code, state: SECRETS.state }),
  changePassword: (api) => api.changePassword({ currentPassword: SECRETS.password, newPassword: `${SECRETS.password}-new` }),
  withdrawAccount: (api) => api.withdrawAccount({ password: SECRETS.password, confirmation: '탈퇴합니다' }),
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

  const reauth = apiHarness(() => Response.json({ authorizationUrl }))
  assert.equal((await requests.startReauthentication(reauth.api)).authorizationUrl, authorizationUrl)
  await requests.completeNaverReauthentication(reauth.api)
  assert.deepEqual(reauth.calls, [
    { url: `${API}/me/reauthentication/google`, method: 'POST', body: {}, credentials: 'include' },
    {
      url: `${API}/me/reauthentication/naver/complete`,
      method: 'POST',
      body: { code: SECRETS.code, state: SECRETS.state },
      credentials: 'include',
    },
  ])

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

test('연결·해제, 비밀번호 변경, 탈퇴 요청은 로그에 값을 남기지 않는다', async () => {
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
    assert.equal(
      authApi(false).buildAuthorizeUrl(provider, '1'),
      `${API}/login/oauth2/authorize/${provider}?termsVersion=1`,
      'the login page says which terms it showed',
    )
    const address = authApi(true).buildAuthorizeUrl(provider, '1')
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
    hasPassword: true, loginMethods: [], agreedTermsVersion: '1',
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

test('모의 본인 확인은 같은 회원의 로그인만 새로 하고 다른 계정은 거절한다', async () => {
  const reauth = (browser, provider) => browser.api(`/v0/me/reauthentication/${provider}`, 'POST', {})
  const browser = mockBrowser()
  await browser.login()
  browser.controls.setMember('social')
  const linked = await browser.link('google')
  browser.land(linked.body.authorizationUrl)
  browser.controls.setRecentLogin(false)
  assert.equal((await browser.link('kakao')).status, 403)

  browser.controls.failNext('different_account')
  const other = await reauth(browser, 'google')
  assert.equal(browser.land(other.body.authorizationUrl), '/app/settings?reauth_error=different_account')
  assert.equal(browser.cookie(), 1, 'still signed in')
  assert.equal((await browser.link('kakao')).status, 403, 'nothing was proved')

  const started = await reauth(browser, 'google')
  assert.equal(browser.land(started.body.authorizationUrl), '/app/settings?reauthenticated=google')
  assert.equal(browser.land(started.body.authorizationUrl), '/login/callback/google?error=login_not_completed', 'used once')
  assert.equal((await browser.link('kakao')).status, 200)
  assert.deepEqual(await reauth(browser, 'apple'), { status: 400, body: { message: '연결되지 않은 로그인 수단이에요.' } })
})

test('모의 네이버 본인 확인은 본인 확인의 state로 한 번만 끝난다', async () => {
  const browser = mockBrowser()
  await browser.login()
  browser.controls.setMember('social')
  const start = async () => {
    const { body } = await browser.api('/v0/me/reauthentication/naver', 'POST', {})
    return Object.fromEntries(new URL(browser.land(body.authorizationUrl), APP).searchParams)
  }
  const complete = (payload, path = 'reauthentication/naver/complete') => browser.api(`/v0/me/${path}`, 'POST', payload)
  const payload = await start()
  assert.equal((await browser.api(`/v0/login/oauth2/code/naver?${new URLSearchParams(payload)}`)).status, 400, 'never a login')
  assert.equal((await complete(payload, 'login-methods/naver/link/complete')).status, 400, 'never a link')
  assert.equal((await complete(payload)).status, 204)
  assert.deepEqual(await complete(payload), { status: 400, body: { message: REAUTH_NOT_COMPLETED } })
  browser.controls.failNext('different_account')
  assert.match((await complete(await start())).body.message, /^핀잇에 연결된 계정이 아니에요/)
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

test('모의 연결은 가장 최근에 시작한 연결의 state만 받는다', async () => {
  const start = async (browser, provider) => (await browser.link(provider, PASSWORD)).body.authorizationUrl

  const browser = mockBrowser()
  await browser.login()
  const abandoned = await start(browser, 'google')
  browser.reload()
  const current = await start(browser, 'google')
  assert.equal(browser.land(abandoned), '/login/callback/google?error=login_not_completed')
  assert.deepEqual(await linkedProviders(browser), [])
  assert.equal(browser.land(current), '/app/settings?linked=google', 'a stale state does not use up the current one')
  // 끝난 연결의 주소는 다음 연결이 시작되어도 다시 쓸 수 없다.
  await browser.unlink('google', PASSWORD)
  const next = await start(browser, 'google')
  for (const used of [abandoned, current]) {
    assert.equal(browser.land(used), '/login/callback/google?error=login_not_completed')
  }
  assert.equal(browser.land(next), '/app/settings?linked=google')

  const naver = mockBrowser()
  await naver.login()
  const complete = (address) => {
    const { searchParams } = new URL(naver.land(address), APP)
    return naver.api('/v0/me/login-methods/naver/link/complete', 'POST', Object.fromEntries(searchParams))
  }
  const [first, second] = [await start(naver, 'naver'), await start(naver, 'naver')]
  assert.deepEqual(await complete(first), { status: 400, body: { message: LINK_NOT_COMPLETED } })
  assert.equal((await complete(second)).status, 204)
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
    hasPassword: false, loginMethods: [{ provider: 'naver', maskedEmail: null, linkedAt: null }], agreedTermsVersion: '1',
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

// ---------------------------------------------------------------------------
// 콜백 화면
// ---------------------------------------------------------------------------

const REDIRECT_PROVIDERS = ['google', 'apple', 'kakao']
const LOGOUT_MARKER = 'pinit.logoutMarker'
const ACCESS_TOKEN = 'pinit.accessToken'
const NO_ANSWER_MESSAGE = '소셜 로그인을 마치지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'

const jwt = (sub, seconds = 3600) =>
  `h.${btoa(JSON.stringify({ sub, exp: Math.floor(Date.now() / 1000) + seconds }))}.s`

const loadNaverLink = (globals = { URL }) => loadModule('../src/features/auth/utils/naverLink.ts', {
  './returnTo': loadModule('../src/features/auth/utils/returnTo.ts', {}, globals),
}, globals)


const storageOf = (values) => ({
  getItem: (key) => values.get(key) ?? null,
  setItem: (key, value) => values.set(key, String(value)),
  removeItem: (key) => values.delete(key),
})

/**
 * 브라우저 하나의 콜백 화면. 저장소, 세션 갱신, 네이버 교환과 연결은 실제 모듈이고 서버의 답만 정한다.
 * `answers`는 /v0/refresh의 답을 차례로 준다. `open()`은 같은 문서에서 화면을 새로 마운트한다.
 * `tab`은 sessionStorage의 내용이다. 같은 `tab`으로 다시 부르면 새로고침한 화면이다.
 * `strict`는 개발 모드의 StrictMode처럼 상태를 둔 채 effect를 실행, 정리, 다시 실행한다.
 */
const callback = (address, { answers = [], stored = {}, exchange, complete, tab = new Map(), strict = false } = {}) => {
  const { pathname, search } = new URL(address, APP)
  const values = new Map(Object.entries(stored))
  const window = Object.assign(new EventTarget(), { localStorage: storageOf(values), sessionStorage: storageOf(tab) })
  const refreshes = []
  const exchanges = []
  const completions = []
  const entered = []
  const moves = []
  const logs = []
  const log = (...args) => logs.push(args.map((arg) => (arg instanceof Error ? arg.stack : JSON.stringify(arg))).join(' '))
  const globals = { window, Event, URL, atob, console: { log, warn: log, error: log } }
  const config = { buildAuthUrl: (path) => `${API}${path}`, USES_MOCK_API: false }

  const tokens = loadModule('../src/shared/api/authTokens.ts', {}, globals)
  const session = loadModule('../src/shared/api/authSession.ts', { './config': config, './authTokens': tokens }, {
    ...globals,
    AbortController,
    setTimeout,
    clearTimeout,
    fetch: async (url, init) => {
      refreshes.push({ url, method: init.method, credentials: init.credentials })
      assert.ok(answers.length > 0, 'an unexpected refresh')
      return answers.shift()()
    },
  })
  const authApi = loadModule('../src/features/auth/api/auth.ts', {
    '@shared/api/authTokens': tokens,
    '@shared/api/config': config,
    '@shared/api/httpClient': {
      httpClient: async (url, init) => {
        exchanges.push({ url, method: init.method, anonymous: init.anonymous })
        return exchange()
      },
    },
    '@shared/api/authSession': session,
  }, globals)
  const settingsApi = loadModule('../src/features/settings/api/loginMethods.ts', {
    '@shared/api/config': config,
    '@shared/api/httpClient': {
      httpClient: async (url, init) => {
        completions.push({ url, body: plain(init.json) })
        return complete()
      },
    },
  }, globals)
  const naverLink = loadNaverLink(globals)
  const returnTo = loadModule('../src/features/auth/utils/returnTo.ts', {}, globals)
  const loginTerms = loadModule('../src/features/auth/utils/loginTerms.ts', { './returnTo': returnTo }, globals)
  const social = loadModule('../src/features/auth/utils/socialCallback.ts', {
    '@shared/api/authTokens': tokens,
    '@shared/api/errorMessage': errorMessage,
    './providers': providers,
    './socialResult': results,
  }, globals)

  const navigateAfterLogin = (response) => entered.push(response)
  const navigate = (path, options) => moves.push([path, plain(options)])
  const show = (runner, Page) => {
    const render = () => runner.render(() => Page())
    const buttons = (node = render()) => {
      if (Array.isArray(node)) return Array.from(node).flatMap((child) => buttons(child))
      if (!node?.props) return []
      return node.type === 'button' ? [node] : buttons(node.props.children ?? [])
    }
    render()
    return {
      html: () => renderToStaticMarkup(render()),
      buttons: () => buttons().map((button) => button.props.children),
      click(label) {
        buttons().find((button) => button.props.children === label).props.onClick()
        render()
      },
      unmount: runner.unmount,
    }
  }
  const open = () => {
    const runner = hookRunner()
    const useEffect = (effect, deps) => runner.react.useEffect(() => {
      if (strict) effect()?.()
      return effect()
    }, deps)
    const Page = loadModule('../src/features/auth/pages/SocialCallbackPage.tsx', {
      react: { ...runner.react, useEffect },
      'react/jsx-runtime': jsxRuntime,
      'react-router-dom': {
        useParams: () => ({ provider: pathname.split('/').at(-1) }),
        useSearchParams: () => runner.react.useState(() => new URLSearchParams(search)),
        useNavigate: () => navigate,
      },
      '@shared/api/authSession': session,
      '@shared/api/errorMessage': errorMessage,
      '../api/auth': authApi,
      '../hooks/useNavigateAfterLogin': { default: () => navigateAfterLogin },
      '../utils/socialCallback': social,
      '../utils/naverLink': naverLink,
      '../utils/loginTerms': loginTerms,
      '@features/settings/api/loginMethods': settingsApi,
    }, globals).default
    return show(runner, Page)
  }
  return { open, social, naverLink, loginTerms, session, tokens, values, tab, refreshes, exchanges, completions, entered, moves, logs }
}

const signsInAs = (sub) => () => Response.json({ token: jwt(sub) })
const noSession = () => new Response(null, { status: 401 })
const offline = () => { throw new TypeError('Failed to fetch') }

test('BE가 끝낸 로그인은 갱신만 한다', async () => {
  for (const provider of REDIRECT_PROVIDERS) {
    const env = callback(`/login/callback/${provider}`, { answers: [signsInAs('7')] })
    assert.deepEqual(plain(env.social.planCallback(provider, '', null)), { kind: 'refresh' })
    // 주소에 code가 붙어 와도 이 제공자들의 code는 화면이 교환하지 않는다.
    assert.deepEqual(plain(env.social.planCallback(provider, '?code=c&state=s', { purpose: 'link', state: 's' })), { kind: 'refresh' })
    env.open()
    await settle()
    assert.deepEqual(env.refreshes, [{ url: `${API}/refresh`, method: 'POST', credentials: 'include' }])
    assert.equal(env.exchanges.length, 0)
    assert.equal(env.tokens.getTokenSubject(env.values.get(ACCESS_TOKEN)), '7')
    assert.ok(env.values.get('pinit.deviceId'))
    assert.deepEqual(env.entered, [undefined], 'enters the app once')
  }
})

test('error가 있으면 갱신하지 않는다', async () => {
  const env = callback('/login/callback/google?error=cancelled', { stored: { [LOGOUT_MARKER]: '1' } })
  const page = env.open()
  await settle()
  assert.match(page.html(), /로그인을 취소했어요\./)
  assert.deepEqual(page.buttons(), ['로그인 화면으로'], 'nothing to try again here')
  assert.equal(env.refreshes.length + env.exchanges.length, 0)
  assert.equal(env.values.get(LOGOUT_MARKER), '1')
  assert.deepEqual(env.entered, [], 'the return path is only used after a login')

  const plan = (search) => plain(env.social.planCallback('kakao', search, null))
  assert.match(plan('?error=account_exists').message, /설정에서 카카오 계정을 연결/)
  for (const search of ['?error=', '?error=evil&code=c']) {
    assert.deepEqual(plan(search), { kind: 'failed', message: LOGIN_NOT_COMPLETED, returnsMember: false }, search)
  }
})

test('제공자가 준 설명과 비밀값은 화면과 로그에 나오지 않는다', async () => {
  const query = `code=${SECRETS.code}&state=${SECRETS.state}&error_description=described-4`
  const refused = () => { throw apiError('', 400) }
  const envs = [
    callback(`/login/callback/google?error=evil-5&${query}`),
    callback(`/login/callback/google?${query}`, { answers: [offline] }),
    callback(`/login/callback/naver?error=evil-5&${query}`, { exchange: refused }),
    callback(`/login/callback/naver?${query}`, { tab: errandTab(SECRETS.state), complete: refused }),
    callback(`/login/callback/evil-5?${query}`),
  ]
  for (const env of envs) {
    const page = env.open()
    await settle()
    const shown = [page.html(), ...env.logs].join('\n')
    for (const secret of [SECRETS.code, SECRETS.state, 'described-4', 'evil-5']) {
      assert.equal(shown.includes(secret), false, secret)
    }
  }
})

test('로그아웃한 기기에서도 로그인된다', async () => {
  const env = callback('/login/callback/google', { answers: [signsInAs('7')], stored: { [LOGOUT_MARKER]: '1' } })
  env.open()
  await settle()
  assert.equal(env.refreshes.length, 1)
  assert.equal(env.tokens.getTokenSubject(env.values.get(ACCESS_TOKEN)), '7')
  assert.equal(env.values.has(LOGOUT_MARKER), false)
  assert.equal(env.entered.length, 1)
})

test('다른 회원의 토큰이 남아 있어도 새로 로그인한 회원으로 들어간다', async () => {
  for (const left of [jwt('1'), jwt('1', -60)]) {
    const env = callback('/login/callback/google', { answers: [signsInAs('7')], stored: { [ACCESS_TOKEN]: left } })
    env.open()
    await settle()
    assert.equal(env.refreshes.length, 1)
    assert.equal(env.tokens.getTokenSubject(env.values.get(ACCESS_TOKEN)), '7')
    assert.equal(env.entered.length, 1)
  }
})

const NAVER_ADDRESS = '/login/callback/naver?code=c&state=s'
const naverSignsInAs = (sub, emailRequired) => async () => ({ token: jwt(sub), emailRequired })

const sentTerms = (env) => env.exchanges.map(({ url }) => new URL(url).searchParams.get('termsVersion'))

test('로그인 화면에서 시작한 네이버 로그인만 약관 버전을 보낸다', async () => {
  const start = (env) => env.loginTerms.rememberLoginTerms('1')
  const login = callback(NAVER_ADDRESS, { exchange: naverSignsInAs('7'), strict: true })
  start(login)
  login.open()
  await settle()
  assert.ok(sentTerms(login).length > 0 && sentTerms(login).every((version) => version === '1'))
  assert.equal(login.tab.has('pinit.loginTerms'), false, 'used once')

  // 어디서 시작했는지 모르면 보내지 않는다.
  const unknown = callback(NAVER_ADDRESS, { exchange: naverSignsInAs('7') })
  unknown.open()
  await settle()
  assert.deepEqual(sentTerms(unknown), [null])

  // 버려진 로그인의 표시가 남아 있어도 본인 확인은 로그인이 아니다.
  const reauth = callback(NAVER_ADDRESS, { tab: errandTab('s', 0, 'reauth'), complete: () => undefined })
  start(reauth)
  reauth.open()
  await settle()
  assert.equal(reauth.exchanges.length, 0)
  assert.equal(reauth.tab.has('pinit.loginTerms'), false)
})

test('로그인 화면이 보여 준 약관 버전은 10분만 기억한다', () => {
  const start = 1_000_000
  const { loginTerms, tab } = callback('/login')
  assert.equal(loginTerms.readLoginTerms(), null)
  loginTerms.rememberLoginTerms('1', undefined, start)
  assert.equal(loginTerms.readLoginTerms(undefined, start + 10 * 60_000), '1')
  assert.equal(loginTerms.readLoginTerms(undefined, start + 10 * 60_000 + 1), null)
  assert.equal(loginTerms.readLoginTerms(undefined, start - 1), null)
  for (const value of ['{', 'null', '{"version":1,"savedAt":1000000}', '{"version":"1"}']) {
    tab.set('pinit.loginTerms', value)
    assert.equal(loginTerms.readLoginTerms(undefined, start), null, value)
  }
})

test('응답이 없으면 다시 시도할 수 있다', async () => {
  const env = callback('/login/callback/google', {
    answers: [offline, offline, signsInAs('7')],
    stored: { [LOGOUT_MARKER]: '1' },
  })
  const page = env.open()
  await settle()
  assert.ok(page.html().includes(NO_ANSWER_MESSAGE))
  assert.deepEqual(page.buttons(), ['다시 시도', '로그인 화면으로'])
  assert.equal(env.refreshes.length, 1, 'never retried without a click')

  for (const calls of [2, 3]) {
    page.click('다시 시도')
    assert.deepEqual(page.buttons(), [], 'one attempt at a time')
    await settle()
    assert.equal(env.refreshes.length, calls)
    assert.equal(env.entered.length, calls - 2)
  }
  assert.equal(env.tokens.getTokenSubject(env.values.get(ACCESS_TOKEN)), '7')
  assert.doesNotMatch(page.html(), /마치지 못했어요/)
})

test('갱신에 답한 서버 문구를 그대로 보여 준다', async () => {
  const { social } = callback('/login/callback/google')
  const finish = async (refresh) => plain(await social.finishRedirectLogin(refresh))
  const transient = (status, data) => async () => ({ kind: 'transient', status, data })
  assert.deepEqual(await finish(transient(503, { message: '서버 점검 중이에요.' })), { kind: 'retry', message: '서버 점검 중이에요.' })
  assert.deepEqual(await finish(transient(502, '<html>Bad Gateway</html>')), {
    kind: 'retry',
    message: '소셜 로그인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.',
  })
  assert.deepEqual(await finish(transient(0, new TypeError('Failed to fetch'))), { kind: 'retry', message: NO_ANSWER_MESSAGE })
  // 예상하지 못한 예외도 화면을 멈춰 두지 않는다.
  assert.deepEqual(await finish(async () => { throw new Error('storage') }), { kind: 'retry', message: NO_ANSWER_MESSAGE })
})

test('쿠키가 없으면 로그인을 마치지 못한 것이다', async () => {
  const env = callback('/login/callback/google', { answers: [noSession] })
  const page = env.open()
  await settle()
  assert.ok(page.html().includes(LOGIN_NOT_COMPLETED))
  assert.deepEqual(page.buttons(), ['로그인 화면으로'])
  assert.deepEqual(env.entered, [])
  assert.equal(env.values.has(LOGOUT_MARKER), false, 'a device that was not logged out stays so')

  const loggedOut = callback('/login/callback/google', { answers: [noSession], stored: { [LOGOUT_MARKER]: '1' } })
  loggedOut.open()
  await settle()
  assert.equal(loggedOut.refreshes.length, 1)
  assert.equal(loggedOut.values.get(LOGOUT_MARKER), '1')

  // 응답을 받지 못한 시도가 앞에 있어도 원래 로그아웃한 기기였다는 것을 잊지 않는다.
  const retried = callback('/login/callback/google', { answers: [offline, noSession], stored: { [LOGOUT_MARKER]: '1' } })
  const again = retried.open()
  await settle()
  again.click('다시 시도')
  await settle()
  assert.equal(retried.values.get(LOGOUT_MARKER), '1')
})

test('개발 모드의 이중 실행에도 갱신은 한 번이고 한 번만 들어간다', async () => {
  for (const [answer, entered, marker] of [[signsInAs('7'), 1, undefined], [noSession, 0, '1']]) {
    const waiting = deferred()
    const env = callback('/login/callback/google', { answers: [() => waiting.promise], stored: { [LOGOUT_MARKER]: '1' } })
    env.open().unmount()
    const page = env.open()
    waiting.resolve(answer())
    await settle()
    assert.equal(env.refreshes.length, 1)
    assert.equal(env.entered.length, entered)
    assert.equal(env.values.get(LOGOUT_MARKER), marker)
    assert.equal(page.html().includes(LOGIN_NOT_COMPLETED), entered === 0)
  }
})

test('네이버 로그인은 지금처럼 코드를 교환한다', async () => {
  const signedIn = { token: jwt('7'), emailRequired: false }
  const env = callback('/login/callback/naver?code=c&state=s', {
    exchange: () => signedIn,
    stored: { [LOGOUT_MARKER]: '1' },
  })
  env.open()
  await settle()
  assert.deepEqual(env.exchanges, [{ url: `${API}/login/oauth2/code/naver?code=c&state=s`, method: 'GET', anonymous: true }])
  assert.equal(env.refreshes.length, 0)
  assert.deepEqual(env.entered, [signedIn], 'the login response still tells whether an email is required')
  assert.equal(env.values.get(ACCESS_TOKEN), signedIn.token)
  assert.equal(env.values.has(LOGOUT_MARKER), false)

  const query = 'state=s&error=access_denied&error_description=d'
  const failed = callback(`/login/callback/naver?${query}`, { exchange: () => { throw apiError('', 400) } })
  const page = failed.open()
  await settle()
  assert.equal(failed.exchanges[0].url, `${API}/login/oauth2/code/naver?${query}`)
  assert.ok(page.html().includes('소셜 로그인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.'))
  assert.deepEqual(page.buttons(), ['로그인 화면으로'], 'a code is good for one exchange')

  const refused = callback('/login/callback/naver?code=c&state=s', {
    exchange: () => { throw apiError(LOGIN_NOT_COMPLETED, 400) },
  })
  const refusedPage = refused.open()
  await settle()
  assert.ok(refusedPage.html().includes(LOGIN_NOT_COMPLETED))
})

test('네이버의 state가 시작한 연결과 같을 때만 연결로 다룬다', () => {
  const { social } = callback('/login/callback/naver')
  for (const [purpose, param] of [['link', 'error'], ['reauth', 'reauth_error']]) {
    const plan = (search, state) => plain(social.planCallback('naver', search, state === null ? null : { purpose, state }))
    const toSettings = (reason) => ({ kind: 'to-settings', purpose, path: `/app/settings?${param}=${reason}` })
    assert.deepEqual(plan('?code=c&state=s', 's'), { kind: 'naver-errand', purpose, code: 'c', state: 's' })
    assert.deepEqual(plan('?error=access_denied&state=s', 's'), toSettings('cancelled'))
    assert.deepEqual(plan('?state=s', 's'), toSettings('login_not_completed'))
    for (const [search, state] of [
      ['?code=c&state=s', null], ['?code=c&state=s', 'other'], ['?code=c', null], ['?code=c&state=', ''],
      ['?error=access_denied&state=s', null], ['', null],
    ]) assert.deepEqual(plan(search, state), { kind: 'naver-login' }, `${search} ${state}`)
  }
})

const naverAuthorization = (state) =>
  `https://nid.naver.com/oauth2.0/authorize?response_type=code&client_id=client-6&state=${encodeURIComponent(state)}`

/** 설정에서 네이버로 나간 탭의 sessionStorage. `age`는 시작한 뒤 지난 시간(ms)이다. */
const errandTab = (state, age = 0, purpose = 'link') => {
  const tab = new Map()
  loadNaverLink().rememberNaverErrand(purpose, naverAuthorization(state), storageOf(tab), Date.now() - age)
  return tab
}

const COMPLETE_URL = `${API}/me/login-methods/naver/link/complete`

test('네이버 연결은 state만 10분 동안 기억한다', () => {
  const { rememberNaverErrand, readNaverErrand } = loadNaverLink()
  const tab = new Map()
  const storage = storageOf(tab)
  const now = 1_000_000_000
  assert.equal(readNaverErrand(storage, now), null)
  rememberNaverErrand('link', naverAuthorization('a+/b='), storage, now)
  const kept = [...tab.values()].join()
  assert.equal(kept.includes('naver.com') || kept.includes('client-6'), false, 'the address is not kept')
  assert.deepEqual(plain(readNaverErrand(storage, now)), { purpose: 'link', state: 'a+/b=' })
  assert.deepEqual(plain(readNaverErrand(storage, now + 10 * MINUTE)), { purpose: 'link', state: 'a+/b=' }, 'reading does not use it up')
  assert.equal(readNaverErrand(storage, now + 10 * MINUTE + 1), null)
  assert.equal(readNaverErrand(storage, now - 1), null)

  rememberNaverErrand('link', naverAuthorization('second'), storage, now)
  assert.deepEqual(plain(readNaverErrand(storage, now)), { purpose: 'link', state: 'second' })
  const [key] = tab.keys()
  for (const broken of ['', '{', 'null', '"second"', '{"purpose":"link","state":"second"}', `{"purpose":"link","state":"","savedAt":${now}}`,
    `{"purpose":"link","state":1,"savedAt":${now}}`, `{"state":"second","savedAt":${now}}`, `{"purpose":"x","state":"second","savedAt":${now}}`]) {
    tab.set(key, broken)
    assert.equal(readNaverErrand(storage, now), null, broken)
  }

  tab.clear()
  for (const address of ['', 'not an address', 'https://nid.naver.com/authorize', 'https://nid.naver.com/authorize?state=']) {
    rememberNaverErrand('link', address, storage, now)
    assert.equal(tab.size, 0, address)
  }
  // 저장소를 쓸 수 없는 브라우저에서도 던지지 않는다.
  const refuse = () => { throw new Error('denied') }
  const denied = { getItem: refuse, setItem: refuse, removeItem: refuse }
  for (const unusable of [null, denied]) {
    rememberNaverErrand('link', naverAuthorization('s'), unusable, now)
    assert.equal(readNaverErrand(unusable, now), null)
  }
})

test('저장한 state와 같을 때만 연결이다', async () => {
  const cases = [
    ['same', errandTab('s'), true],
    ['almost expired', errandTab('s', 9 * MINUTE), true],
    ['different', errandTab('other'), false],
    ['missing', new Map(), false],
    ['expired', errandTab('s', 11 * MINUTE), false],
  ]
  for (const [name, tab, isLink] of cases) {
    const env = callback('/login/callback/naver?code=c&state=s', {
      tab, exchange: () => ({ token: jwt('7') }), complete: () => undefined,
    })
    env.open()
    await settle()
    assert.deepEqual(env.completions, isLink ? [{ url: COMPLETE_URL, body: { code: 'c', state: 's' } }] : [], name)
    assert.deepEqual(
      env.exchanges.map(({ url }) => url),
      isLink ? [] : [`${API}/login/oauth2/code/naver?code=c&state=s`],
      name,
    )
    assert.equal(env.entered.length, isLink ? 0 : 1, name)
  }
})

test('네이버 본인 확인은 로그인하지 않고 끝낸다', async () => {
  const token = jwt('1')
  const env = callback(NAVER_ADDRESS, {
    tab: errandTab('s', 0, 'reauth'), stored: { [ACCESS_TOKEN]: token }, complete: () => undefined,
  })
  env.open()
  await settle()
  assert.deepEqual(env.completions, [{ url: `${API}/me/reauthentication/naver/complete`, body: { code: 'c', state: 's' } }])
  assert.deepEqual(env.moves, [['/app/settings?reauthenticated=naver', { replace: true }]])
  assert.equal(env.exchanges.length + env.refreshes.length + env.entered.length, 0, 'this is not a login')
  assert.deepEqual([...env.values], [[ACCESS_TOKEN, token]])
  assert.equal(env.tab.size, 0)
})

test('네이버에서 다른 계정을 고르면 서버 문구를 보이고 지금 로그인은 그대로다', async () => {
  const token = jwt('1')
  const message = '핀잇에 연결된 계정이 아니에요. 원래 쓰던 네이버 계정으로 다시 로그인해 주세요.'
  for (const [error, shown] of [
    [apiError(message, 400), message],
    [apiError('', 502), '본인 확인을 마치지 못했어요. 잠시 후 다시 시도해 주세요.'],
  ]) {
    const env = callback(NAVER_ADDRESS, {
      tab: errandTab('s', 0, 'reauth'), stored: { [ACCESS_TOKEN]: token }, complete: () => { throw error },
    })
    const page = env.open()
    await settle()
    assert.ok(page.html().includes(shown), shown)
    assert.match(page.html(), /본인을 확인하지 못했어요/)
    assert.deepEqual(page.buttons(), ['설정으로 돌아가기'])
    assert.equal(env.exchanges.length + env.entered.length, 0)
    assert.deepEqual([...env.values], [[ACCESS_TOKEN, token]])
  }
})

test('연결하다 취소하면 설정으로 간다', async () => {
  for (const [query, error] of [['error=access_denied&state=s', 'cancelled'], ['state=s', 'login_not_completed']]) {
    for (const strict of [false, true]) {
      const env = callback(`/login/callback/naver?${query}`, { tab: errandTab('s'), strict })
      const page = env.open()
      await settle()
      page.html()
      assert.ok(env.moves.length > 0)
      for (const move of env.moves) assert.deepEqual(move, [`/app/settings?error=${error}`, { replace: true }])
      assert.equal(env.exchanges.length + env.completions.length + env.refreshes.length, 0)
      assert.equal(env.tab.size, 0, 'the link is over')
    }
  }
})

test('완료 요청은 한 번만 보낸다', async () => {
  const { finishNaverErrand } = loadNaverLink()
  const tab = errandTab('s')
  const waiting = deferred()
  const sent = []
  const complete = (payload) => {
    sent.push(payload)
    return waiting.promise
  }
  const both = ['s', 's'].map((state) => finishNaverErrand({ code: 'c', state }, complete, storageOf(tab)))
  assert.equal(sent.length, 1)
  assert.equal(tab.size, 0, 'cleared before the server answers')
  waiting.resolve()
  await Promise.all(both)
  // state는 한 번만 쓸 수 있어 끝난 뒤에 불러도 다시 보내지 않는다. 다음 연결은 새 state다.
  await finishNaverErrand({ code: 'c', state: 's' }, complete, storageOf(tab))
  assert.equal(sent.length, 1)
  await finishNaverErrand({ code: 'c', state: 'next' }, complete, storageOf(tab))
  assert.equal(sent.length, 2)

  // 저장한 값이 지워진 뒤에 effect가 다시 돌거나 화면을 다시 그려도 로그인으로 바뀌지 않는다.
  for (const [answer, moves] of [[() => undefined, 1], [() => { throw apiError(LINK_NOT_COMPLETED, 400) }, 0]]) {
    const answered = deferred()
    const env = callback('/login/callback/naver?code=c&state=s', {
      tab: errandTab('s'), strict: true, complete: () => answered.promise.then(answer),
    })
    const page = env.open()
    assert.equal(env.tab.size, 0)
    page.html()
    answered.resolve()
    await settle()
    page.html()
    await settle()
    page.html()
    assert.equal(env.completions.length, 1)
    assert.equal(env.exchanges.length, 0)
    assert.equal(env.moves.length, moves)
    assert.equal(env.tab.size, 0)
  }
})

test('완료 요청이 가는 동안 새로고침해도 다시 보내지 않는다', async () => {
  const address = '/login/callback/naver?code=c&state=s'
  const tab = errandTab('s')
  const stored = { [ACCESS_TOKEN]: jwt('7') }
  let keptWhenSent
  const first = callback(address, {
    tab, stored, strict: true,
    complete: () => {
      keptWhenSent = tab.size
      return deferred().promise
    },
  })
  first.open()
  await settle()
  assert.equal(first.completions.length, 1)
  assert.equal(keptWhenSent, 0, 'cleared before the request leaves')

  // 새 문서는 모듈을 새로 불러오고 sessionStorage만 이어받는다.
  const reloaded = callback(address, {
    tab, stored, exchange: () => { throw apiError(LOGIN_NOT_COMPLETED, 400) }, complete: () => undefined,
  })
  const page = reloaded.open()
  await settle()
  assert.equal(first.completions.length + reloaded.completions.length, 1)
  assert.equal(reloaded.exchanges.length, 1, 'taken for a Naver login, which the server refuses')
  assert.deepEqual(page.buttons(), ['설정으로 돌아가기'])
})

test('저장한 state를 지우지 못해도 연결을 끝낸다', async () => {
  const { finishNaverErrand, forgetNaverErrand } = loadNaverLink()
  const storage = { ...storageOf(errandTab('s')), removeItem: () => { throw new Error('denied') } }
  assert.doesNotThrow(() => forgetNaverErrand(storage))
  const sent = []
  await finishNaverErrand({ code: 'c', state: 's' }, async (payload) => { sent.push(payload) }, storage)
  assert.deepEqual(sent, [{ code: 'c', state: 's' }])
  await assert.rejects(
    finishNaverErrand({ code: 'c', state: 'refused' }, async () => { throw apiError(LINK_NOT_COMPLETED, 400) }, storage),
    { message: LINK_NOT_COMPLETED },
  )
})

test('연결이 끝나면 설정으로 간다', async () => {
  const token = jwt('7')
  const env = callback('/login/callback/naver?code=c&state=s', {
    tab: errandTab('s'), stored: { [ACCESS_TOKEN]: token }, complete: () => undefined,
  })
  env.open()
  await settle()
  assert.deepEqual(env.moves, [['/app/settings?linked=naver', { replace: true }]])
  assert.deepEqual([...env.values], [[ACCESS_TOKEN, token]], 'the session is left as it was')
  assert.equal(env.exchanges.length + env.refreshes.length, 0)
  assert.deepEqual(env.entered, [], 'this is not a login')
  assert.equal(env.tab.size, 0)
})

test('거절은 서버 문구를 보여 준다', async () => {
  const signedIn = { [ACCESS_TOKEN]: jwt('7') }
  const address = '/login/callback/naver?code=c&state=s'
  const cases = [
    [apiError('이미 다른 핀잇 계정에 연결된 네이버 계정이에요.', 400), '이미 다른 핀잇 계정에 연결된 네이버 계정이에요.'],
    [apiError(LINK_NOT_COMPLETED, 400), LINK_NOT_COMPLETED],
    [apiError('', 502), '계정을 연결하지 못했어요. 잠시 후 다시 시도해 주세요.'],
    [apiError('Failed to fetch', 0), '계정을 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
  ]
  for (const [error, message] of cases) {
    const env = callback(address, { tab: errandTab('s'), stored: signedIn, complete: () => { throw error } })
    const page = env.open()
    await settle()
    assert.ok(page.html().includes(message), message)
    assert.deepEqual(page.buttons(), ['설정으로 돌아가기'], 'a state is good for one request')
    page.click('설정으로 돌아가기')
    assert.deepEqual(env.moves, [['/app/settings', { replace: true }]])
    assert.equal(env.exchanges.length, 0)

    // 새로고침하면 저장한 값이 없어 네이버 로그인으로 처리되고 서버가 거절한다. 그래도 설정으로 갈 수 있다.
    const reloaded = callback(address, {
      tab: env.tab, stored: signedIn, exchange: () => { throw apiError(LOGIN_NOT_COMPLETED, 400) },
    })
    const again = reloaded.open()
    await settle()
    assert.equal(reloaded.completions.length, 0)
    assert.equal(reloaded.exchanges.length, 1)
    assert.ok(again.html().includes(LOGIN_NOT_COMPLETED))
    assert.deepEqual(again.buttons(), ['설정으로 돌아가기'])
  }
})

test('모르는 제공자는 멈춘다', async () => {
  const env = callback('/login/callback/evil?code=c&state=s')
  for (const provider of [undefined, 'evil', 'Google', 'constructor']) {
    assert.deepEqual(plain(env.social.planCallback(provider, '?code=c&state=s', { purpose: 'link', state: 's' })), { kind: 'unsupported' })
  }
  const page = env.open()
  await settle()
  assert.match(page.html(), /지원하지 않는 소셜 로그인 경로예요\./)
  assert.deepEqual(page.buttons(), ['로그인 화면으로'])
  assert.equal(env.refreshes.length + env.exchanges.length, 0)
})

test('로그인한 회원의 실패 화면은 설정으로 돌아간다', async () => {
  const cases = [
    [{ [ACCESS_TOKEN]: jwt('7') }, '설정으로 돌아가기', '/app/settings'],
    [{ [ACCESS_TOKEN]: jwt('7'), [LOGOUT_MARKER]: '1' }, '로그인 화면으로', '/login'],
    // 연결의 state가 만료될 때쯤이면 토큰도 만료되어 있다. 설정으로 가면 AuthGuard가 갱신한다.
    [{ [ACCESS_TOKEN]: jwt('7', -60) }, '설정으로 돌아가기', '/app/settings'],
    [{ [ACCESS_TOKEN]: jwt('7', -60), [LOGOUT_MARKER]: '1' }, '로그인 화면으로', '/login'],
    [{}, '로그인 화면으로', '/login'],
  ]
  for (const [stored, label, path] of cases) {
    const failures = [
      callback('/login/callback/google?error=login_not_completed', { stored }),
      callback('/login/callback/google', { stored, answers: [offline] }),
      callback('/login/callback/naver?code=c&state=s', { stored, exchange: () => { throw apiError('', 400) } }),
    ]
    for (const env of failures) {
      const page = env.open()
      await settle()
      assert.deepEqual(page.buttons().filter((text) => text !== '다시 시도'), [label])
      page.click(label)
      // 뒤로 가도 끝난 콜백 주소로 돌아오지 않는다.
      assert.deepEqual(env.moves, [[path, { replace: true }]])
    }
  }
})

test('실패 문구와 나가는 길이 같은 곳을 가리킨다', async () => {
  const member = { [ACCESS_TOKEN]: jwt('7') }
  const shown = async (address, options) => {
    const page = callback(address, options).open()
    await settle()
    return { html: page.html(), exit: page.buttons().at(-1) }
  }
  for (const [stored, message, exit] of [
    [member, ERRAND_NOT_COMPLETED, '설정으로 돌아가기'],
    [{ ...member, [LOGOUT_MARKER]: '1' }, LOGIN_NOT_COMPLETED, '로그인 화면으로'],
    [{}, LOGIN_NOT_COMPLETED, '로그인 화면으로'],
  ]) {
    const failed = await shown('/login/callback/google?error=login_not_completed', { stored })
    assert.ok(failed.html.includes(message), message)
    assert.equal(failed.exit, exit)
  }
  // 연결의 실패를 서버가 이 화면으로 보내는 것은 state를 모를 때(login_not_completed)뿐이다. 나머지는 로그인한 회원에게도 로그인의 실패다.
  // 로그인한 채로 취소한 회원은 여전히 로그인되어 있으므로 설정으로 돌아간다. 아이디로 로그인하라는 문구만 로그인 화면으로 보낸다.
  const toSettings = ['설정으로 돌아가기', '/app/settings']
  const toLogin = ['로그인 화면으로', '/login']
  for (const [code, message, memberExit] of [
    ['cancelled', '로그인을 취소했어요.', toSettings],
    ['account_exists', '이 이메일로 가입한 계정이 있어요. 아이디로 로그인한 뒤 설정에서 Google 계정을 연결해 주세요.', toLogin],
    ['provider_unavailable', '지금은 Google 로그인을 쓸 수 없어요. 잠시 후 다시 시도하거나 다른 방법으로 로그인해 주세요.', toSettings],
  ]) {
    for (const [stored, [label, path]] of [
      [member, memberExit],
      [{ [ACCESS_TOKEN]: jwt('7', -60) }, memberExit],
      [{ ...member, [LOGOUT_MARKER]: '1' }, toLogin],
      [{}, toLogin],
    ]) {
      const env = callback(`/login/callback/google?error=${code}`, { stored })
      const page = env.open()
      await settle()
      assert.match(page.html(), /<h1>로그인하지 못했어요<\/h1>/, code)
      assert.ok(page.html().includes(message), code)
      assert.deepEqual(page.buttons(), [label], code)
      if (path !== '/login') assert.doesNotMatch(page.html(), /로그인 화면/, code)
      page.click(label)
      assert.deepEqual(env.moves, [[path, { replace: true }]], code)
    }
  }
  const unknown = await shown('/login/callback/google?error=evil', { stored: member })
  assert.match(unknown.html, /<h1>끝까지 마치지 못했어요<\/h1>/)
  assert.ok(unknown.html.includes(ERRAND_NOT_COMPLETED))
  assert.equal(unknown.exit, '설정으로 돌아가기')

  // 로그인은 끝났는데 쿠키가 없다. 앞서 쓰던 토큰이 있으면 설정으로 가므로 로그인 화면을 말하지 않는다.
  const noCookie = await shown('/login/callback/google', { stored: member, answers: [noSession] })
  assert.match(noCookie.html, /소셜 로그인을 마치지 못했어요\./)
  assert.doesNotMatch(noCookie.html, /로그인 화면에서/)
  assert.equal(noCookie.exit, '설정으로 돌아가기')
})

// ---------------------------------------------------------------------------
// 설정의 로그인 수단
// ---------------------------------------------------------------------------

const loginMethods = loadModule('../src/features/settings/utils/loginMethods.ts', {
  '@features/auth/utils/providers': providers,
})

const method = (provider) => ({ provider, maskedEmail: null, linkedAt: null })
/** 계정 응답. 비밀번호가 없으면 소셜로 가입한 회원이다. */
const accountWith = (linked, hasPassword) => ({
  username: hasPassword ? 'demo' : null,
  nickname: '데모',
  socialLogin: !hasPassword,
  email: null,
  emailRequired: false,
  hasPassword,
  loginMethods: linked.map(method),
})
const actions = (account, enabled = ['naver'], nativeShell = false) =>
  plain(loginMethods.loginMethodRows(account, enabled, nativeShell)).map(({ provider, linked, action }) => [provider, linked, action])

test('연결한 것과 켜진 것만 보인다', () => {
  assert.deepEqual(actions(accountWith(['kakao', 'apple'], true), ['naver', 'google']), [
    ['naver', false, 'link'],
    ['google', false, 'link'],
    ['apple', true, 'unlink'],
    ['kakao', true, 'unlink'],
  ], 'a provider that is off stays listed while linked, in the usual order')
  assert.deepEqual(actions(accountWith([], true)), [['naver', false, 'link']])
  const linked = { provider: 'google', maskedEmail: 'd***o@gmail.com', linkedAt: '2026-12-03T01:00:00Z' }
  assert.deepEqual(
    plain(loginMethods.loginMethodRows({ ...accountWith([], true), loginMethods: [linked] }, [], false)),
    [{ ...linked, linked: true, action: 'unlink' }],
  )
})

test('비밀번호가 없으면 마지막 하나는 해제할 수 없다', () => {
  assert.deepEqual(actions(accountWith(['naver'], false), ['naver', 'google']), [
    ['naver', true, 'last'],
    ['google', false, 'link'],
  ])
  assert.deepEqual(actions(accountWith(['naver', 'google'], false)), [
    ['naver', true, 'unlink'],
    ['google', true, 'unlink'],
  ])
})

test('비밀번호가 있으면 하나뿐이어도 해제할 수 있다', () => {
  assert.deepEqual(actions(accountWith(['naver'], true)), [['naver', true, 'unlink']])
  // 소셜로 가입했어도 비밀번호가 있다고 답하면 그 값을 따른다. 값이 없으면 소셜 회원만 비밀번호가 없다.
  assert.deepEqual(actions({ ...accountWith(['naver'], true), socialLogin: true }), [['naver', true, 'unlink']])
  assert.equal(loginMethods.hasPassword({ ...accountWith([], true), hasPassword: undefined }), true)
  assert.equal(loginMethods.hasPassword({ ...accountWith([], false), hasPassword: undefined }), false)
})

test('다시 로그인할 제공자는 연결했고 켜져 있는 것이다', () => {
  const reauth = (account, enabled) => plain(loginMethods.reauthProviders(account, enabled))
  assert.deepEqual(reauth(accountWith(['kakao', 'google', 'line'], false), ['naver', 'google', 'kakao']), ['google', 'kakao'])
  assert.deepEqual(reauth(accountWith(['apple'], false), ['naver', 'google']), [])
  assert.deepEqual(reauth({ ...accountWith([], false), loginMethods: undefined }, ['naver', 'google']), ['naver'])
})

test('앱 안에서는 목록만 보인다', () => {
  assert.deepEqual(actions(accountWith(['naver'], false), ['naver', 'google'], true), [
    ['naver', true, 'none'],
    ['google', false, 'none'],
  ])
})

test('옛 응답이면 영역을 숨긴다', () => {
  assert.deepEqual(actions({ ...accountWith([], true), loginMethods: undefined }, ['naver', 'google']), [])
})

test('모르는 제공자는 건너뛴다', () => {
  assert.deepEqual(actions(accountWith(['line', 'google'], true), []), [['google', true, 'unlink']])
  // 보여 주지 않아도 로그인할 수 있는 수단이다. 마지막인지는 서버가 답한 수로 센다.
  assert.deepEqual(actions(accountWith(['line', 'google'], false), []), [['google', true, 'unlink']])
})
