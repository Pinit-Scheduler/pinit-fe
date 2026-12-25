import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import { test } from 'node:test'
import vm from 'node:vm'
import React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import { apiError, errorMessage } from './support/errors.mjs'
import { deferred, hookRunner, settle } from './support/hooks.mjs'

const load = (path, dependencies = {}, globals = {}) => {
  const { outputText } = ts.transpileModule(readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8'), {
    fileName: path,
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

const ui = { react: React, 'react/jsx-runtime': jsxRuntime }
const Link = ({ to, children, ...props }) => React.createElement('a', { href: to, ...props }, children)

const providers = load('features/auth/utils/providers.ts')
/** 공식 로고가 아닌 시험용 모양. 진짜 로고는 저장소에 두지 않는다. */
const TEST_LOGO = 'M16 16h24v24z'
const providerMark = (APPLE_LOGO_PATH) => load('features/auth/components/ProviderMark.tsx', {
  ...ui, '@shared/api/config': { APPLE_LOGO_PATH },
})
const ProviderMark = providerMark(TEST_LOGO)
const ProviderButton = load('features/auth/components/ProviderButton.tsx', {
  ...ui, '../utils/providers': providers, './ProviderMark': ProviderMark,
}).default
const motionTokens = load('shared/motion/tokens.ts', {}, { window: undefined })
const presence = load('shared/motion/presence.ts')
const AuthMessage = load('features/auth/components/AuthMessage.tsx', {
  ...ui,
  '@shared/motion/usePresence': load('shared/motion/usePresence.ts', {
    react: React, './presence': presence, './tokens': motionTokens,
  }, { setTimeout, clearTimeout }),
})

const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36'
const KAKAOTALK = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 KAKAOTALK 10.8.5'
const GOOGLE_BLOCKED = '이 브라우저에서는 Google 로그인을 쓸 수 없어요. Safari나 Chrome에서 핀잇을 열어 주세요.'

const LegalLink = ({ to, children }) => React.createElement('a', { href: to }, children)
const TermsNotice = load('features/legal/components/TermsNotice.tsx', { ...ui, './LegalLink': { default: LegalLink } }).default

/** 로그인 화면. 이동한 주소는 `moves`에 남는다. */
const loginPage = ({ enabled, userAgent = CHROME, login = async () => ({}) } = {}) => {
  const moves = []
  const terms = []
  const window = Object.assign(new EventTarget(), {
    location: { set href(address) { moves.push(address) } },
    navigator: { userAgent },
  })
  const runner = hookRunner()
  const Page = load('features/auth/pages/LoginPage.tsx', {
    react: { ...runner.react, Fragment: React.Fragment },
    'react/jsx-runtime': jsxRuntime,
    'react-router-dom': { Link },
    '../api/auth': {
      buildAuthorizeUrl: (provider, termsVersion) => {
        terms.push([provider, termsVersion])
        return `/authorize/${provider}`
      },
      login,
    },
    '../utils/loginTerms': { rememberLoginTerms: (version) => terms.push(['remember', version]) },
    '@features/legal/components/TermsNotice': { default: TermsNotice },
    '@features/legal/termsVersion': { TERMS_VERSION: '1' },
    '@shared/api/authTokens': { clearLogoutMarker() {} },
    '@shared/api/config': { SOCIAL_PROVIDERS: enabled },
    '@shared/api/errorMessage': errorMessage,
    '@contexts/ToastContext': { useToast: () => ({ addToast() {} }) },
    '../hooks/useNavigateAfterLogin': { default: () => () => {} },
    '../hooks/useAuthPageLayout': { standaloneFocusProps: {}, useAuthPageScroll() {} },
    '../utils/authPaths': load('features/auth/utils/authPaths.ts'),
    '../utils/providers': providers,
    '../components/AuthMessage': AuthMessage,
    '../components/ProviderButton': { default: ProviderButton },
  }, { window, navigator: window.navigator }).default
  const render = () => runner.render(() => Page())
  const find = (match, node = render()) => {
    if (Array.isArray(node)) return Array.from(node).flatMap((child) => find(match, child))
    if (!node?.props) return []
    return [...(match(node) ? [node] : []), ...find(match, node.props.children ?? [])]
  }
  render()
  const html = () => renderToStaticMarkup(render())
  return {
    html,
    moves,
    /** 인가 주소에 실은 약관 버전과 네이버를 위해 기억한 버전. */
    terms,
    window,
    /** 제공자 버튼의 여는 태그와 보이는 글자. */
    buttons: () => [...html().matchAll(/<button([^>]*login__btn--provider[^>]*)>(.*?)<\/button>/g)]
      .map(([, attributes, content]) => ({ attributes, text: content.replace(/<[^>]*aria-hidden[^>]*>.*?<\/(?:span|svg)>/g, '').replace(/<[^>]+>/g, '') })),
    press(provider) {
      find((node) => node.type === ProviderButton && node.props.provider === provider)[0].props.onClick()
      render()
    },
    submit() {
      for (const field of find((node) => node.type === 'input')) field.props.onChange({ target: { value: 'demo1234' } })
      find((node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
    },
    unmount: runner.unmount,
  }
}

const labels = (page) => page.buttons().map(({ text }) => text)
const html = (Component, props) => renderToStaticMarkup(React.createElement(Component, props))

test('켜진 제공자만 순서대로 보인다', () => {
  assert.deepEqual(labels(loginPage()), ['네이버로 계속하기'])
  assert.deepEqual(labels(loginPage({ enabled: 'kakao,google' })), [
    '네이버로 계속하기', 'Google 계정으로 계속하기', '카카오 로그인',
  ])
})

test('카카오와 Google의 문구는 규정과 같다', () => {
  const text = (provider) => html(ProviderButton, { provider, onClick() {} }).replace(/<span[^>]*aria-hidden.*?<\/span>|<[^>]+>/g, '')
  assert.equal(text('kakao'), '카카오 로그인')
  assert.equal(text('google'), 'Google 계정으로 계속하기')
  assert.equal(text('apple'), 'Apple로 계속하기')
  assert.match(html(ProviderButton, { provider: 'google', label: '다른 문구', onClick() {} }), /다른 문구/)
})

test('로고는 바깥 주소에서 불러오지 않고 읽어 주지 않는다', () => {
  for (const provider of ['naver', 'google', 'apple', 'kakao']) {
    const mark = html(ProviderMark.default, { provider })
    assert.match(mark, /^<span[^>]*aria-hidden="true"/, provider)
    assert.doesNotMatch(mark, /https?:|<image/, provider)
  }
  assert.doesNotMatch(
    readFileSync(new URL('../src/features/auth/components/ProviderMark.css', import.meta.url), 'utf8'),
    /url\(['"]?(?:https?:)?\/\//,
  )
  assert.match(html(ProviderMark.default, { provider: 'apple' }), new RegExp(`<path d="${TEST_LOGO}" fill="currentColor"`))
  // 로고를 받지 않은 빌드. 비슷하게 그린 것을 대신 넣지 않는다.
  assert.equal(html(providerMark(null).default, { provider: 'apple' }), '')
})

test('이동 중에는 누른 버튼만 바쁨으로 표시한다', () => {
  const page = loginPage({ enabled: 'google,kakao' })
  assert.ok(page.buttons().every(({ attributes }) => !/disabled|aria-busy/.test(attributes)))
  page.press('google')
  assert.deepEqual(page.moves, ['/authorize/google'])
  const buttons = page.buttons()
  assert.deepEqual(buttons.map(({ attributes }) => attributes.includes('aria-busy="true"')), [false, true, false])
  assert.ok(buttons.every(({ attributes }) => attributes.includes('disabled=""')))
  assert.deepEqual(labels(page), ['네이버로 계속하기', 'Google 계정으로 계속하기', '카카오 로그인'], 'brand texts stay')

  const naver = loginPage()
  naver.press('naver')
  assert.deepEqual(naver.moves, ['/authorize/naver'])
  assert.deepEqual(labels(naver), ['네이버로 이동 중...'])
})

test('소셜 로그인 버튼 아래에 약관 문장을 두고 보여 준 버전을 보낸다', () => {
  const page = loginPage({ enabled: 'google,kakao' })
  const after = page.html().split('카카오 로그인').at(-1).replace(/<br\/>/g, '\n').replace(/<[^>]+>/g, '').replaceAll('\u00a0', ' ')
  assert.ok(after.startsWith(
    '처음 로그인하면 가입돼요. 가입하면 이용약관에 동의하게 돼요. 만 14세부터 가입할 수 있어요.\n개인정보처리방침 보기',
  ), after)
  page.press('kakao')
  assert.deepEqual(page.terms, [['kakao', '1']])

  const naver = loginPage()
  naver.press('naver')
  assert.deepEqual(naver.terms, [['remember', '1'], ['naver', '1']], 'the callback screen sends it for naver')
})

test('되살아난 화면에서는 버튼이 다시 눌린다', () => {
  const page = loginPage({ enabled: 'google' })
  const show = (persisted) => page.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))
  page.press('google')
  show(false)
  assert.match(page.html(), /aria-busy="true"/, 'a first load is not a restored page')
  show(true)
  assert.doesNotMatch(page.html(), /disabled|aria-busy/)
  page.press('naver')
  assert.deepEqual(page.moves, ['/authorize/google', '/authorize/naver'])
  page.unmount()
  show(true)
  assert.match(page.html(), /aria-busy="true"/, 'an unmounted page no longer listens')
})

test('앱 안 브라우저의 Google은 이동하지 않고 안내한다', () => {
  const page = loginPage({ enabled: 'google,kakao', userAgent: KAKAOTALK })
  assert.equal(page.html().includes(GOOGLE_BLOCKED), false)
  page.press('google')
  assert.deepEqual(page.moves, [])
  const shown = page.html()
  assert.match(shown, new RegExp(`Google 계정으로 계속하기</span></button><p[^>]*role="alert"[^>]*>${GOOGLE_BLOCKED}</p>`), 'right under the button')
  assert.doesNotMatch(shown, /disabled|aria-busy/)
  page.press('kakao')
  assert.deepEqual(page.moves, ['/authorize/kakao'], 'the others still work here')
  assert.equal(page.html().includes(GOOGLE_BLOCKED), false)
})

test('회원가입과 비밀번호 찾기는 링크로 간다', () => {
  const shown = loginPage().html()
  assert.match(shown, /<a href="\/signup"[^>]*>회원가입<\/a>/)
  assert.match(shown, /<a href="\/forgot-password"[^>]*>비밀번호 찾기<\/a>/)
})

test('로그인하거나 이동하는 동안에는 회원가입으로 가지 못한다', async () => {
  const signup = (page) => /<a href="\/signup"([^>]*)>/.exec(page.html())[1]
  const answered = deferred()
  const submitting = loginPage({ login: () => answered.promise })
  assert.doesNotMatch(signup(submitting), /inert/)
  submitting.submit()
  assert.match(signup(submitting), /inert=""/)
  answered.reject(apiError('', 400))
  await settle()
  assert.doesNotMatch(signup(submitting), /inert/, 'a failed login gives the link back')

  const leaving = loginPage()
  leaving.press('naver')
  assert.match(signup(leaving), /inert=""/)
})

const jargon = ['OP', 'token', '토큰', 'code', 'state', '백엔드', '세션', 'SSO']

/** 콜백 화면. 저장소는 `token`뿐이고 서버의 답은 `answer`로 정한다. */
const callbackPage = (address, { token = null, errand = null, answer = () => deferred().promise } = {}) => {
  const { pathname, search } = new URL(address, 'http://localhost:5173')
  const runner = hookRunner()
  const social = load('features/auth/utils/socialCallback.ts', {
    '@shared/api/authTokens': {
      clearLogoutMarker() {}, ensureDeviceId() {}, getAccessToken: () => token, isLoggedOut: () => false, markLoggedOut() {},
    },
    '@shared/api/errorMessage': errorMessage,
    './providers': providers,
    './socialResult': load('features/auth/utils/socialResult.ts', { './providers': providers }),
  })
  const Page = load('features/auth/pages/SocialCallbackPage.tsx', {
    react: runner.react,
    'react/jsx-runtime': jsxRuntime,
    'react-router-dom': {
      useParams: () => ({ provider: pathname.split('/').at(-1) }),
      useSearchParams: () => runner.react.useState(() => new URLSearchParams(search)),
      useNavigate: () => () => {},
    },
    '@features/settings/api/loginMethods': { completeNaverLink: 1, completeNaverReauthentication: 1 },
    '@shared/api/authSession': { refreshSession: answer },
    '@shared/api/errorMessage': errorMessage,
    '../api/auth': { exchangeSocialLogin: answer },
    '../utils/loginTerms': { forgetLoginTerms() {}, readLoginTerms: () => null },
    '../hooks/useNavigateAfterLogin': { default: () => () => {} },
    '../utils/naverLink': { finishNaverErrand: answer, forgetNaverErrand() {}, readNaverErrand: () => errand },
    '../utils/socialCallback': social,
  }).default
  runner.render(() => Page())
  return () => renderToStaticMarkup(runner.render(() => Page()))
}

const heading = (shown) => /<h1[^>]*>(.*?)<\/h1>/.exec(shown)[1]
const refuse = async () => { throw apiError('', 400) }

test('콜백 화면에 개발자 말이 없다', async () => {
  const NAVER = '/login/callback/naver?code=c&state=s'
  const link = { purpose: 'link', state: 's' }
  const reauth = { purpose: 'reauth', state: 's' }
  const cases = [
    ['/login/callback/google', {}, '로그인하고 있어요', false],
    [NAVER, {}, '로그인하고 있어요', false],
    [NAVER, { errand: link, token: 't' }, '계정을 연결하고 있어요', false],
    ['/login/callback/google?error=cancelled', {}, '로그인하지 못했어요', true],
    ['/login/callback/google', { answer: async () => ({ kind: 'transient', status: 0, data: null }) }, '로그인하지 못했어요', true],
    [NAVER, { answer: refuse }, '로그인하지 못했어요', true],
    [NAVER, { errand: link, token: 't', answer: refuse }, '연결하지 못했어요', true],
    [NAVER, { errand: reauth, token: 't' }, '본인을 확인하고 있어요', false],
    [NAVER, { errand: reauth, token: 't', answer: refuse }, '본인을 확인하지 못했어요', true],
    ['/login/callback/google?error=login_not_completed', { token: 't' }, '끝까지 마치지 못했어요', true],
    ['/login/callback/evil', {}, '로그인하지 못했어요', true],
  ]
  for (const [address, options, title, isStopped] of cases) {
    const page = callbackPage(address, options)
    await settle()
    const shown = page()
    assert.equal(heading(shown), title, address)
    assert.equal(shown.includes('<button'), isStopped, 'a way out only once it stopped')
    assert.equal(shown.includes('auth-boot__line'), !isStopped, 'the line is drawn only while waiting')
    for (const word of jargon) assert.equal(shown.includes(word), false, `${address}: ${word}`)
  }
})

test('이 화면들은 앱 안과 같은 색을 쓰고 흐린 색 덩어리를 두지 않는다', () => {
  for (const page of ['LoginPage', 'SignupPage', 'ForgotPasswordPage', 'EmailRegistrationPage', 'SocialCallbackPage']) {
    const source = readFileSync(new URL(`../src/features/auth/pages/${page}.tsx`, import.meta.url), 'utf8')
    assert.match(source, /className="workspace-theme login/, page)
    assert.doesNotMatch(source, /login__glow|login__badge/, page)
  }
  const css = readFileSync(new URL('../src/features/auth/pages/LoginPage.css', import.meta.url), 'utf8')
  assert.doesNotMatch(css, /gradient|blur\(|box-shadow|uppercase|font-weight: [7-9]00/)
})

// ---------------------------------------------------------------------------
// 설정의 로그인 수단
// ---------------------------------------------------------------------------

const require = createRequire(import.meta.url)
const datetime = load('shared/utils/datetime.ts', Object.fromEntries(
  ['dayjs', 'dayjs/plugin/utc', 'dayjs/plugin/timezone', 'dayjs/plugin/isoWeek', 'dayjs/plugin/weekday', 'dayjs/locale/ko']
    .map((name) => [name, { default: require(name) }]),
))
const loginMethodRules = load('features/settings/utils/loginMethods.ts', { '@features/auth/utils/providers': providers })

const linkedTo = (provider, maskedEmail = null, linkedAt = null) => ({ provider, maskedEmail, linkedAt })
const local = (...loginMethods) => ({ username: 'demo', nickname: '데모', socialLogin: false, email: null, emailRequired: false, hasPassword: true, loginMethods })
const social = (...loginMethods) => ({ ...local(...loginMethods), username: null, socialLogin: true, hasPassword: false })
const AUTHORIZATION_URL = 'https://provider.test/authorize?state=s'

/** 화면에서 조건에 맞는 요소. 훅을 쓰지 않는 작은 컴포넌트는 펼쳐서 안까지 본다. */
const findIn = (node, match) => {
  if (Array.isArray(node)) return Array.from(node).flatMap((child) => findIn(child, match))
  if (!node?.props) return []
  if (typeof node.type === 'function') return findIn(node.type(node.props), match)
  return [...(match(node) ? [node] : []), ...findIn(node.props.children ?? [], match)]
}
/** 버튼을 읽어 주는 이름. */
const buttonNames = (shown) => [...shown.matchAll(/<button([^>]*)>(.*?)<\/button>/g)]
  .map(([, attributes, text]) => /aria-label="([^"]*)"/.exec(attributes)?.[1] ?? text)

/** 시트는 껍데기 없이 안쪽만 그린다. 닫는 움직임은 기다리지 않는다. */
const sheet = {
  '@shared/motion/usePresence': { usePresence: (value) => ({ mounted: Boolean(value), closing: false, value: value || undefined }) },
  './AccountSheet': { default: ({ title, lead, children }) => React.createElement('div', { role: 'dialog', 'aria-label': title }, lead, children) },
}

const reauthButtons = (enabled) => load('features/settings/components/ReauthButtons.tsx', {
  ...ui,
  '@features/auth/utils/providers': providers,
  '@shared/api/config': { SOCIAL_PROVIDERS: enabled },
  '../utils/loginMethods': loginMethodRules,
})

/** 두 영역이 함께 쓰는 본인 확인. 보낸 요청과 이동은 `events`에 남는다. */
const reauthentication = (react, events, { window, userAgent, startReauth }) => load('features/settings/hooks/useReauthentication.ts', {
  react,
  '@features/auth/utils/naverLink': { rememberNaverErrand: (...args) => events.push(['remember', ...args]) },
  '@features/auth/utils/providers': providers,
  '@shared/api/errorMessage': errorMessage,
  '../api/loginMethods': {
    startReauthentication: (provider) => { events.push(['reauth', provider]); return startReauth() },
  },
}, { window, navigator: { userAgent } })
const startsReauth = async () => ({ authorizationUrl: AUTHORIZATION_URL })

/** 로그인 수단 영역. 보낸 요청과 그 뒤에 한 일은 순서대로 `events`에 남는다. */
const loginMethodsSection = (account, {
  enabled = 'google,kakao', userAgent = CHROME, nativeShell = false, confirm = true,
  startLink = async () => ({ authorizationUrl: AUTHORIZATION_URL }), unlink = async () => {}, startReauth = startsReauth,
} = {}) => {
  const events = []
  const asked = []
  const window = Object.assign(new EventTarget(), {
    location: { assign: (address) => events.push(['go', address]), set href(address) { events.push(['go', address]) } },
  })
  const runner = hookRunner()
  const Section = load('features/settings/components/LoginMethodsSection.tsx', {
    react: runner.react,
    'react/jsx-runtime': jsxRuntime,
    '@contexts/ToastContext': { useToast: () => ({ addToast: (message, type) => events.push(['toast', message, type]) }) },
    '@features/auth/components/ProviderMark': ProviderMark,
    '@features/auth/utils/naverLink': { rememberNaverErrand: (...args) => events.push(['remember', ...args]) },
    '@features/auth/utils/providers': providers,
    '@shared/api/config': { SOCIAL_PROVIDERS: enabled },
    '@shared/api/errorMessage': errorMessage,
    '@shared/components/common/confirm': { askConfirm: async (ask) => { asked.push(ask); return confirm } },
    ...sheet,
    '@shared/native/nativeShell': { isNativeShell: () => nativeShell },
    '@shared/utils/datetime': datetime,
    '../api/loginMethods': {
      startLink: (...args) => { events.push(['link', ...args]); return startLink(...args) },
      unlink: (...args) => { events.push(['unlink', ...args]); return unlink(...args) },
    },
    '../utils/loginMethods': loginMethodRules,
    '../hooks/useReauthentication': reauthentication(runner.react, events, { window, userAgent, startReauth }),
    './ReauthButtons': reauthButtons(enabled),
  }, { window, navigator: { userAgent } }).default
  const props = {
    account,
    onUnlinked(provider) {
      events.push(['unlinked', provider])
      props.account = { ...props.account, loginMethods: props.account.loginMethods.filter((method) => method.provider !== provider) }
    },
    refetch: () => events.push(['refetch']),
  }
  const render = () => runner.render(() => Section(props))
  const find = (match) => findIn(render(), match)
  const html = () => renderToStaticMarkup(render())
  render()
  return {
    html,
    events,
    asked,
    window,
    unmount: runner.unmount,
    /** 서버의 목록을 다시 읽었다. */
    reload: (next) => { props.account = next },
    text: () => html().replace(/<span[^>]*aria-hidden.*?<\/span>/g, '').replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'),
    buttons: () => buttonNames(html()),
    /** 이름이 같은 버튼을 누른다. 잠겨 있어도 눌러 본다. */
    async press(name) {
      const [button] = find((node) => node.type === 'button' && (node.props['aria-label'] ?? node.props.children) === name)
      assert.ok(button, `no button ${name}`)
      button.props.onClick()
      await settle()
    },
    type: (password) => find((node) => node.type === 'input')[0].props.onChange({ target: { value: password } }),
    async submit(password) {
      if (password !== undefined) this.type(password)
      find((node) => node.type === 'form')[0].props.onSubmit({ preventDefault() {} })
      await settle()
    },
    password: () => /<input[^>]*value="([^"]*)"/.exec(html())?.[1] ?? null,
    alert: () => /role="alert"[^>]*>(.*?)<\/p>/.exec(html())?.[1] ?? null,
  }
}

test('연결한 수단은 이메일과 날짜를, 아닌 것은 연결하지 않음을 보인다', () => {
  const page = loginMethodsSection(local(linkedTo('google', 'd***o@gmail.com', '2026-12-03T01:00:00Z')))
  assert.match(page.text(), /네이버\|연결하지 않음/)
  assert.match(page.text(), /Google\|d\*\*\*o@gmail\.com, \|2026년 12월 3일 연결/)
  assert.deepEqual(page.buttons(), ['네이버 연결', 'Google 연결 해제', '카카오 연결'])
})

test('값이 없으면 줄을 비운다', () => {
  const shown = loginMethodsSection(local(linkedTo('naver'), linkedTo('google', null, 'soon')), { enabled: '' }).text()
  assert.doesNotMatch(shown, /null|undefined|Invalid|NaN|\d년|연결하지 않음/)
  assert.match(loginMethodsSection(local(linkedTo('google', 'd***o@gmail.com'))).text(), /d\*\*\*o@gmail\.com\|/)
  assert.match(loginMethodsSection(local(linkedTo('google', null, '2026-12-03T01:00:00Z'))).text(), /Google\|2026년 12월 3일 연결/)
})

test('마지막 수단에는 해제 버튼 대신 할 일을 보인다', () => {
  const page = loginMethodsSection(social(linkedTo('naver')))
  assert.match(page.html(), /다른 로그인 수단을 먼저 연결해 주세요/)
  assert.deepEqual(page.buttons(), ['Google 연결', '카카오 연결'])
  assert.doesNotMatch(loginMethodsSection(local(linkedTo('naver'))).html(), /먼저 연결해 주세요/)
  const alone = loginMethodsSection(social(linkedTo('naver')), { enabled: '' })
  assert.doesNotMatch(alone.html(), /먼저 연결해 주세요/, 'nothing else can be linked')
  assert.deepEqual(alone.buttons(), [])
})

test('옛 응답이면 로그인 수단을 그리지 않고, 앱 안에서는 버튼 없이 그린다', () => {
  assert.equal(loginMethodsSection({ ...local(), loginMethods: undefined }).html(), '')
  const inApp = loginMethodsSection(social(linkedTo('naver')), { nativeShell: true })
  assert.match(inApp.text(), /네이버.*Google\|연결하지 않음/)
  assert.deepEqual(inApp.buttons(), [])
})

test('Apple은 켜져 있으면 연결할 수 있고, 꺼져 있어도 연결돼 있으면 해제할 수 있다', () => {
  assert.deepEqual(loginMethodsSection(local(), { enabled: 'apple' }).buttons(), ['네이버 연결', 'Apple 연결'])
  assert.doesNotMatch(loginMethodsSection(local(), { enabled: '' }).html(), /Apple/)
  assert.deepEqual(loginMethodsSection(local(linkedTo('apple')), { enabled: '' }).buttons(), ['네이버 연결', 'Apple 연결 해제'])
})

test('비밀번호가 있는 회원은 비밀번호를 입력해야 연결을 시작한다', async () => {
  const page = loginMethodsSection(local())
  await page.press('네이버 연결')
  assert.deepEqual(page.events, [])
  assert.match(page.html(), /<input[^>]*type="password"[^>]*autofocus=""|<input[^>]*autofocus=""[^>]*type="password"/)
  await page.submit()
  assert.equal(page.alert(), '현재 비밀번호를 입력해 주세요.')
  assert.deepEqual(page.events, [], 'an empty password never spends one of the five tries')
  await page.submit('pw')
  // 네이버는 떠나기 전에 state를 기억한다.
  assert.deepEqual(page.events, [['link', 'naver', 'pw'], ['remember', 'link', AUTHORIZATION_URL], ['go', AUTHORIZATION_URL]])
  assert.equal(page.password(), '')

  const google = loginMethodsSection(local())
  await google.press('Google 연결')
  await google.submit('pw')
  assert.deepEqual(google.events, [['link', 'google', 'pw'], ['go', AUTHORIZATION_URL]])
})

test('닫거나 다른 행을 열거나 거절되면 입력한 비밀번호를 지운다', async () => {
  const page = loginMethodsSection(local(), {
    startLink: async () => { throw apiError('비밀번호가 맞지 않아요. 다시 입력해 주세요.', 403) },
  })
  await page.press('네이버 연결')
  await page.submit('wrong')
  assert.equal(page.alert(), '비밀번호가 맞지 않아요. 다시 입력해 주세요.')
  assert.equal(page.password(), '')
  assert.deepEqual(page.buttons(), ['네이버 연결', 'Google 연결', '카카오 연결', '취소', '연결하기'], 'a password member is not sent to log in again')
  await page.press('취소')
  assert.equal(page.password(), null)
  assert.equal(page.alert(), null)
  assert.equal(page.events.length, 1, 'never sent again on its own')
})

test('비밀번호가 없는 회원은 바로 요청하고 403일 때만 다시 로그인한다', async () => {
  const message = '네이버 또는 Google로 다시 로그인한 뒤 10분 안에 연결해 주세요.'
  const stale = loginMethodsSection(social(linkedTo('naver'), linkedTo('google'), linkedTo('apple')), {
    startLink: async () => { throw apiError(message, 403) },
  })
  await stale.press('카카오 연결')
  assert.deepEqual(stale.events, [['link', 'kakao', null]])
  assert.equal(stale.alert(), message)
  assert.deepEqual(stale.buttons(), [
    '네이버 연결 해제', 'Google 연결 해제', 'Apple 연결 해제', '카카오 연결', '네이버로 다시 로그인', 'Google로 다시 로그인',
  ], 'only the providers whose login is on')
  await stale.press('Google로 다시 로그인')
  assert.deepEqual(stale.events.slice(1), [['reauth', 'google'], ['go', AUTHORIZATION_URL]])

  const limited = '요청이 너무 많습니다. 잠시 후 다시 시도해 주세요.'
  for (const [error, shown] of [
    [apiError(limited, 429), limited],
    [apiError('이미 연결한 로그인 수단이에요.', 400), '이미 연결한 로그인 수단이에요.'],
    [new TypeError('Failed to fetch'), '카카오 계정을 연결하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
  ]) {
    const page = loginMethodsSection(social(linkedTo('naver')), { startLink: async () => { throw error } })
    await page.press('카카오 연결')
    assert.equal(page.alert(), shown)
    assert.equal(page.html().includes('다시 로그인'), false)
    assert.equal(page.events.filter(([kind]) => kind === 'link').length, 1)
  }
})

test('앱 안 브라우저에서 Google로 다시 로그인할 수 없으면 다른 버튼은 남는다', async () => {
  const page = loginMethodsSection(social(linkedTo('naver'), linkedTo('google')), {
    userAgent: KAKAOTALK, startLink: async () => { throw apiError('네이버 또는 Google로 다시 로그인한 뒤 10분 안에 연결해 주세요.', 403) },
  })
  await page.press('카카오 연결')
  const before = page.buttons()
  await page.press('Google로 다시 로그인')
  assert.equal(page.alert(), GOOGLE_BLOCKED)
  assert.deepEqual(page.buttons(), before)
  assert.deepEqual(page.events.slice(1), [], 'stays on the page')
  await page.press('네이버로 다시 로그인')
  assert.deepEqual(page.events.slice(1), [['reauth', 'naver'], ['remember', 'reauth', AUTHORIZATION_URL], ['go', AUTHORIZATION_URL]])
})

test('다시 로그인할 제공자가 모두 꺼져 있으면 로그인 수단도 안내를 보인다', async () => {
  const page = loginMethodsSection(social(linkedTo('apple')), {
    startLink: async () => { throw apiError('Apple로 다시 로그인한 뒤 10분 안에 연결해 주세요.', 403) },
  })
  await page.press('네이버 연결')
  assert.match(page.text(), /지금은 Apple로 로그인할 수 없어요/)
  assert.deepEqual(page.buttons(), ['네이버 연결', 'Google 연결', '카카오 연결'])
})

test('해제한 답을 잃어도 열린 양식이 연결로 바뀌지 않는다', async () => {
  const lost = { unlink: async () => { throw new TypeError('Failed to fetch') } }
  const page = loginMethodsSection(local(linkedTo('google')), lost)
  await page.press('Google 연결 해제')
  await page.submit('pw')
  assert.deepEqual(page.events, [['unlink', 'google', 'pw'], ['refetch']])
  page.reload(local(linkedTo('google'), linkedTo('kakao')))
  assert.match(page.alert(), /Google 연결을 해제하지 못했어요/)
  assert.ok(page.buttons().includes('해제하기'), 'still linked, so the form stays')
  page.reload(local())
  assert.equal(page.password(), null)
  assert.equal(page.alert(), null)
  assert.deepEqual(page.buttons(), ['네이버 연결', 'Google 연결', '카카오 연결'])
  await page.press('Google 연결')
  assert.equal(page.password(), '')

  const member = loginMethodsSection(social(linkedTo('naver'), linkedTo('google')), lost)
  await member.press('Google 연결 해제')
  assert.match(member.alert(), /해제하지 못했어요/)
  member.reload(social(linkedTo('naver')))
  assert.equal(member.alert(), null)
})

test('해제는 다른 기기가 로그아웃된다고 확인받고 목록을 다시 읽는다', async () => {
  const page = loginMethodsSection(local(linkedTo('google')))
  await page.press('Google 연결 해제')
  assert.match(page.html(), /role="dialog" aria-label="Google 연결 해제">[^<]*다른 기기[^<]*로그아웃/)
  await page.submit('pw')
  assert.equal(page.asked.length, 0, 'the sheet already said it')
  assert.deepEqual(page.events, [['unlink', 'google', 'pw'], ['unlinked', 'google'], ['toast', 'Google 연결을 해제했어요.', 'success']])
  assert.equal(page.password(), null, 'the row closes')
  assert.deepEqual(page.buttons(), ['네이버 연결', 'Google 연결', '카카오 연결'])

  const kept = loginMethodsSection(social(linkedTo('naver'), linkedTo('google')), { confirm: false })
  await kept.press('네이버 연결 해제')
  assert.equal(kept.asked.length, 1)
  assert.match(kept.asked[0].title, /네이버/)
  assert.match(kept.asked[0].body, /다른 기기.*로그아웃/)
  assert.deepEqual(kept.events, [])
})

test('요청하는 동안에는 다시 눌러도 보내지 않는다', async () => {
  const answered = deferred()
  const page = loginMethodsSection(social(linkedTo('naver')), { startLink: () => answered.promise })
  await page.press('Google 연결')
  assert.match(page.html(), /<button[^>]*aria-label="Google 연결 중\.\.\."[^>]*aria-disabled="true"/)
  await page.press('Google 연결 중...')
  await page.press('카카오 연결')
  assert.deepEqual(page.events, [['link', 'google', null]])
  answered.reject(apiError('', 500))
  await settle()
  assert.doesNotMatch(page.html(), /aria-disabled/)

  const ending = loginMethodsSection(social(linkedTo('naver'), linkedTo('google')), { unlink: () => deferred().promise })
  await ending.press('Google 연결 해제')
  assert.ok(ending.buttons().includes('Google 연결 해제 중...'), 'the name read aloud says what the button shows')
})

test('설정 화면을 떠난 뒤에 온 답은 제공자로 보내지 않는다', async () => {
  const answered = deferred()
  const page = loginMethodsSection(social(linkedTo('naver')), { startLink: () => answered.promise })
  await page.press('Google 연결')
  page.unmount()
  answered.resolve({ authorizationUrl: AUTHORIZATION_URL })
  await settle()
  assert.deepEqual(page.events, [['link', 'google', null]])
})

test('제공자 화면에서 뒤로 오면 다시 연결할 수 있다', async () => {
  const page = loginMethodsSection(social(linkedTo('naver')))
  await page.press('Google 연결')
  assert.match(page.html(), /aria-disabled="true"/, 'locked until the browser leaves')
  page.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  assert.doesNotMatch(page.html(), /aria-disabled/)
  await page.press('Google 연결')
  assert.equal(page.events.filter(([kind]) => kind === 'link').length, 2)
})

test('브라우저가 되살린 화면에는 연결하려고 입력한 비밀번호가 없다', async () => {
  const page = loginMethodsSection(local())
  await page.press('Google 연결')
  page.type('pw')
  page.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: false }))
  assert.equal(page.password(), 'pw', 'a first load is not a restored page')
  page.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  assert.equal(page.password(), null)
  await page.press('Google 연결')
  assert.equal(page.password(), '')
  assert.deepEqual(page.events, [])
})

test('앱 안 브라우저의 Google 연결은 시작하지 않고 안내한다', async () => {
  for (const account of [local(), social(linkedTo('naver'))]) {
    const page = loginMethodsSection(account, { userAgent: KAKAOTALK })
    await page.press('Google 연결')
    assert.equal(page.alert(), GOOGLE_BLOCKED)
    assert.equal(page.password(), null)
    assert.deepEqual(page.events, [])
  }
})

/** 계정 영역. 탈퇴할 때 보낸 요청과 그 뒤에 한 일은 순서대로 `events`에 남는다. */
const accountSection = (account, {
  enabled = 'google,kakao', userAgent = CHROME, withdraw = async () => {}, startReauth = startsReauth,
} = {}) => {
  const events = []
  const window = Object.assign(new EventTarget(), {
    confirm: () => { events.push(['confirm']); return true },
    location: { assign: (address) => events.push(['go', address]) },
  })
  const navigator = {
    userAgent,
    serviceWorker: { getRegistration: async () => ({ pushManager: { getSubscription: async () => ({ unsubscribe: async () => events.push(['unsubscribe']) }) } }) },
  }
  const runner = hookRunner()
  const Section = load('features/settings/components/AccountSection.tsx', {
    react: runner.react,
    'react/jsx-runtime': jsxRuntime,
    'react-router-dom': { useNavigate: () => (path, options) => events.push(['navigate', path, options.replace]) },
    '@contexts/ToastContext': { useToast: () => ({ addToast: (_, type) => events.push(['toast', type]) }) },
    '@shared/components/common': { StatusPanel: () => null },
    '@shared/api/authTokens': { clearAuthTokens: () => events.push(['clear tokens']), markLoggedOut: () => events.push(['mark logged out']) },
    '@shared/api/errorMessage': errorMessage,
    '@features/auth/utils/accountRules': load('features/auth/utils/accountRules.ts'),
    '@features/auth/utils/providers': providers,
    '@shared/api/config': { SOCIAL_PROVIDERS: enabled },
    '../api/account': { withdrawAccount: (payload) => { events.push(['withdraw', { ...payload }]); return withdraw() } },
    '../hooks/useAccount': { default: () => ({ account, isLoading: false, error: null, refetch() {}, dropLoginMethod() {} }) },
    '../utils/loginMethods': loginMethodRules,
    './LoginMethodsSection': { default: () => null },
    ...sheet,
    '../hooks/useReauthentication': reauthentication(runner.react, events, { window, userAgent, startReauth }),
    './ReauthButtons': reauthButtons(enabled),
  }, { window, navigator, console: { warn() {} } }).default
  const render = () => runner.render(() => Section({ onLogout() {}, isLoggingOut: false }))
  const html = () => renderToStaticMarkup(render())
  const press = (name) => {
    const [button] = findIn(render(), (node) => node.type === 'button' && (node.props['aria-label'] ?? node.props.children) === name)
    assert.ok(button, `no button ${name}`)
    button.props.onClick()
  }
  const withdrawalForm = () => findIn(render(), (node) => node.type === 'form')
  const fields = () => findIn(withdrawalForm(), (node) => node.type === 'input')
  render()
  return {
    html,
    events,
    press,
    window,
    unmount: runner.unmount,
    /** 탈퇴 양식의 칸에 남은 값. */
    values: () => fields().map((node) => node.props.value),
    submitButton: () => /<button type="submit"([^>]*)>/.exec(html())[1],
    text: () => html().replace(/<[^>]+>/g, '|').replace(/\|+/g, '|'),
    buttons: () => buttonNames(html()),
    alert: () => /role="alert"[^>]*>(.*?)<\/p>/.exec(html())?.[1] ?? null,
    openWithdrawal() {
      press('탈퇴')
      return this
    },
    /** 칸을 채운다. 비밀번호 칸이 없으면 확인 문구만 쓴다. */
    fill({ password, confirmation = '탈퇴합니다' } = {}) {
      if (password !== undefined) fields().find((node) => node.props.type === 'password').props.onChange({ target: { value: password } })
      fields().find((node) => node.props.type !== 'password').props.onChange({ target: { value: confirmation } })
    },
    /** 채운 양식을 그대로 보낸다. */
    async submit() {
      withdrawalForm()[0].props.onSubmit({ preventDefault() {} })
      await settle()
    },
    async withdraw(values) {
      this.fill(values)
      await this.submit()
    },
  }
}

test('네이버만 연결한 회원의 안내는 네이버를 말한다', async () => {
  // 로그인 수단을 모르는 예전 서버의 소셜 회원도 네이버로 가입했다.
  for (const account of [social(linkedTo('naver')), { ...social(), hasPassword: undefined, loginMethods: undefined }]) {
    const page = accountSection(account).openWithdrawal()
    assert.match(page.text(), /비밀번호\|네이버로 로그인하는 계정이라 비밀번호가 없어요/)
    assert.match(page.text(), /네이버로 다시 로그인한 뒤 10분 안에 탈퇴할 수 있어요/)
    assert.doesNotMatch(page.text(), /Google|Apple|카카오/)
    assert.ok(page.buttons().includes('네이버로 다시 로그인'))
    page.press('네이버로 다시 로그인')
    await settle()
    assert.deepEqual(page.events, [['reauth', 'naver'], ['remember', 'reauth', AUTHORIZATION_URL], ['go', AUTHORIZATION_URL]])
  }
})

test('여러 개면 하나를 골라 다시 로그인한다', async () => {
  const page = accountSection(social(linkedTo('google'), linkedTo('apple'), linkedTo('kakao'))).openWithdrawal()
  assert.match(page.text(), /Google 또는 Apple 또는 카카오로 로그인하는 계정이라/)
  assert.match(page.text(), /Google 또는 카카오로 다시 로그인한 뒤/, 'only the ones there is a button for')
  assert.deepEqual(page.buttons().filter((name) => name.includes('다시 로그인')), ['Google로 다시 로그인', '카카오로 다시 로그인'])
  page.press('카카오로 다시 로그인')
  await settle()
  assert.deepEqual(page.events, [['reauth', 'kakao'], ['go', AUTHORIZATION_URL]])
})

test('본인 확인을 시작하는 동안에는 다시 눌러도 한 번만 보낸다', async () => {
  const answered = deferred()
  const page = accountSection(social(linkedTo('google'), linkedTo('kakao')), { startReauth: () => answered.promise }).openWithdrawal()
  page.press('Google로 다시 로그인')
  assert.ok(page.buttons().includes('Google로 이동 중...'))
  page.press('Google로 이동 중...')
  page.press('카카오로 다시 로그인')
  assert.deepEqual(page.events, [['reauth', 'google']])
  answered.resolve({ authorizationUrl: AUTHORIZATION_URL })
  await settle()
  assert.deepEqual(page.events.at(-1), ['go', AUTHORIZATION_URL])
  // 제공자 화면에서 뒤로 와 되살아난 화면에서는 다시 누를 수 있다.
  page.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted: true }))
  assert.ok(page.buttons().includes('Google로 다시 로그인'))
})

test('본인 확인을 시작하지 못하면 이동하지 않고 알린다', async () => {
  const refused = '연결되지 않은 로그인 수단이에요.'
  for (const [error, message] of [
    [apiError(refused, 400), refused],
    [new TypeError('Failed to fetch'), '본인 확인을 시작하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
  ]) {
    const page = accountSection(social(linkedTo('google')), { startReauth: async () => { throw error } }).openWithdrawal()
    page.press('Google로 다시 로그인')
    await settle()
    assert.equal(page.alert(), message)
    assert.deepEqual(page.events, [['reauth', 'google']])
    assert.ok(page.buttons().includes('Google로 다시 로그인'), 'can be tried again')
  }
})

test('기다리는 동안 설정을 떠나면 제공자로 보내지 않는다', async () => {
  const answered = deferred()
  const page = accountSection(social(linkedTo('google')), { startReauth: () => answered.promise }).openWithdrawal()
  page.press('Google로 다시 로그인')
  page.unmount()
  answered.resolve({ authorizationUrl: AUTHORIZATION_URL })
  await settle()
  assert.deepEqual(page.events, [['reauth', 'google']])
})

test('로컬 회원은 소셜을 연결해도 비밀번호로 탈퇴한다', async () => {
  for (const account of [
    local(linkedTo('google')),
    { ...local(linkedTo('google')), hasPassword: undefined },
    // 비밀번호가 있다고 답하면 소셜로 가입했어도 비밀번호로 확인한다.
    { ...local(linkedTo('google')), socialLogin: true },
  ]) {
    const page = accountSection(account).openWithdrawal()
    assert.doesNotMatch(page.html(), /다시 로그인한 뒤|로 다시 로그인</)
    assert.ok(page.buttons().includes('비밀번호 변경'))
    await page.withdraw()
    assert.deepEqual(page.events, [], 'needs the password')
    await page.withdraw({ password: 'pw' })
    assert.deepEqual(page.events, [
      ['confirm'], ['withdraw', { password: 'pw', confirmation: '탈퇴합니다' }],
      ['unsubscribe'], ['clear tokens'], ['mark logged out'], ['toast', 'info'], ['navigate', '/login', true],
    ])
  }
})

test('비밀번호가 없는 회원은 거절되면 서버 문구와 다시 로그인하는 버튼을 본다', async () => {
  const message = '네이버로 다시 로그인한 뒤 10분 안에 탈퇴해 주세요.'
  const page = accountSection(social(linkedTo('naver')), { withdraw: async () => { throw apiError(message, 403) } }).openWithdrawal()
  await page.withdraw({ confirmation: ' 탈퇴합니다 ' })
  assert.deepEqual(page.events, [['confirm'], ['withdraw', { password: null, confirmation: '탈퇴합니다' }]], 'sent once, still signed in')
  assert.equal(page.alert(), message)
  assert.ok(page.buttons().includes('네이버로 다시 로그인'))
})

test('다시 로그인할 제공자가 모두 꺼져 있으면 버튼 대신 안내 하나를 보인다', () => {
  // 이 화면이 모르는 제공자만 연결한 회원에게도 문장이 완성된다.
  for (const [provider, name] of [['apple', 'Apple'], ['line', '소셜 서비스']]) {
    const page = accountSection(social(linkedTo(provider))).openWithdrawal()
    assert.ok(page.text().includes(`|탈퇴하려면 ${name}로 다시 로그인해야 하는데, 지금은 ${name}로 로그인할 수 없어요.|`))
    assert.doesNotMatch(page.text(), /탈퇴할 수 있어요/, 'does not promise what cannot be done now')
    assert.equal(page.text().split('로그인할 수 없어요').length, 2, 'said once')
    assert.deepEqual(page.buttons().filter((label) => label.includes('다시 로그인')), [])
  }
})

test('탈퇴가 거절되거나 실패하면 비밀번호만 지우고 누른 버튼은 막지 않는다', async () => {
  for (const [error, message] of [
    [apiError('비밀번호가 맞지 않아요. 다시 입력해 주세요.', 403), '비밀번호가 맞지 않아요. 다시 입력해 주세요.'],
    [new TypeError('Failed to fetch'), '탈퇴하지 못했어요. 인터넷 연결을 확인한 뒤 다시 시도해 주세요.'],
  ]) {
    const page = accountSection(local(), { withdraw: async () => { throw error } }).openWithdrawal()
    await page.withdraw({ password: 'wrong' })
    assert.equal(page.alert(), message)
    assert.deepEqual(page.values(), ['', '탈퇴합니다'])
    // disabled가 되면 방금 누른 버튼이 포커스를 잃는다.
    assert.doesNotMatch(page.submitButton(), / disabled/)
    assert.match(page.submitButton(), /aria-disabled="true"/)
    await page.submit()
    assert.deepEqual(page.events, [['confirm'], ['withdraw', { password: 'wrong', confirmation: '탈퇴합니다' }]], 'an empty password is never sent')
  }
})

test('탈퇴를 요청하는 동안 다시 보내도 요청은 하나다', async () => {
  const answered = deferred()
  const page = accountSection(local(), { withdraw: () => answered.promise }).openWithdrawal()
  await page.withdraw({ password: 'pw' })
  await page.submit()
  await page.submit()
  assert.deepEqual(page.events, [['confirm'], ['withdraw', { password: 'pw', confirmation: '탈퇴합니다' }]])
  answered.resolve()
  await settle()
  assert.deepEqual(page.events.at(-1), ['navigate', '/login', true])
})

test('브라우저가 되살린 화면에는 탈퇴하려고 입력한 비밀번호가 없다', () => {
  const page = accountSection(local()).openWithdrawal()
  const show = (persisted) => page.window.dispatchEvent(Object.assign(new Event('pageshow'), { persisted }))
  page.fill({ password: 'pw' })
  show(false)
  assert.deepEqual(page.values(), ['pw', '탈퇴합니다'], 'a first load is not a restored page')
  show(true)
  assert.deepEqual(page.values(), ['', '탈퇴합니다'])
  page.fill({ password: 'pw' })
  page.unmount()
  show(true)
  assert.deepEqual(page.values(), ['pw', '탈퇴합니다'], 'an unmounted page no longer listens')
})

test('앱 안 브라우저의 Google 재로그인은 이동하지 않고 안내한다', () => {
  const page = accountSection(social(linkedTo('naver'), linkedTo('google')), { userAgent: KAKAOTALK }).openWithdrawal()
  page.press('Google로 다시 로그인')
  assert.equal(page.alert(), GOOGLE_BLOCKED)
  assert.deepEqual(page.events, [])
  assert.ok(page.buttons().includes('네이버로 다시 로그인'))
  page.press('취소')
  page.press('탈퇴')
  assert.equal(page.alert(), null)
})

test('탈퇴 양식은 지워지는 것에 소셜 계정 연결을 적고 취소하면 닫힌다', () => {
  const page = accountSection(social(linkedTo('naver'))).openWithdrawal()
  assert.match(page.html(), /<li>[^<]*소셜 계정 연결[^<]*<\/li>/)
  page.press('취소')
  assert.doesNotMatch(page.html(), /role="dialog"/)
})

/** 설정 화면이 주소의 결과를 읽는 훅. `address`는 지금 주소다. */
const settingsResult = (address) => {
  const toasts = []
  const page = { address, state: { from: 'x' }, key: 'first', toasts }
  const runner = hookRunner()
  const useSettingsResult = load('features/settings/hooks/useSettingsResult.ts', {
    react: runner.react,
    'react-router-dom': {
      useLocation: () => {
        const { pathname, search, hash } = new URL(page.address, 'http://localhost:5173')
        return { pathname, search, hash, state: page.state, key: page.key }
      },
      useNavigate: () => ({ pathname, search, hash }, { replace, state }) => {
        assert.equal(replace, true)
        Object.assign(page, { address: `${pathname}${search && `?${search}`}${hash}`, state, key: 'next' })
      },
    },
    '@contexts/ToastContext': { useToast: () => ({ addToast: (...toast) => toasts.push(toast) }) },
    '@features/auth/utils/providers': providers,
    '@features/auth/utils/socialResult': load('features/auth/utils/socialResult.ts', { './providers': providers }),
  }).default
  page.render = () => runner.render(() => useSettingsResult())
  page.render()
  page.render()
  return page
}

test('돌아온 결과는 한 번 알리고 주소에서 지운다', () => {
  const linked = settingsResult('/app/settings?tab=account&linked=google#me')
  assert.deepEqual(linked.toasts, [['Google 계정을 연결했어요.', 'success']])
  assert.equal(linked.address, '/app/settings?tab=account#me')
  assert.deepEqual(linked.state, { from: 'x' })

  const cancelled = settingsResult('/app/settings?error=cancelled')
  assert.deepEqual(cancelled.toasts, [['연결을 취소했어요.', 'info']])
  assert.equal(cancelled.address, '/app/settings')

  const failed = settingsResult('/app/settings?error=%3Cb%3E&linked=google')
  assert.deepEqual(failed.toasts, [['계정을 연결하지 못했어요. 설정에서 다시 시도해 주세요.', 'error']])
  assert.equal(failed.address, '/app/settings')

  const reauthenticated = settingsResult('/app/settings?reauthenticated=google')
  assert.deepEqual(reauthenticated.toasts, [['본인을 확인했어요. 하려던 일을 10분 안에 마쳐 주세요.', 'success']])
  assert.equal(reauthenticated.address, '/app/settings')

  const different = settingsResult('/app/settings?reauth_error=different_account')
  assert.deepEqual(different.toasts, [['핀잇에 연결된 계정이 아니에요. 원래 쓰던 계정으로 다시 로그인해 주세요.', 'error']])
  assert.equal(different.address, '/app/settings')
  assert.deepEqual(settingsResult('/app/settings?reauth_error=cancelled').toasts, [['본인 확인을 취소했어요.', 'info']])

  const unknown = settingsResult('/app/settings?linked=evil')
  assert.deepEqual(unknown.toasts, [])
  assert.equal(unknown.address, '/app/settings')
  assert.deepEqual(settingsResult('/app/settings?tab=1').toasts, [])
})

test('계정 카드에서 붉은 것은 탈퇴뿐이고 로그아웃은 보통 버튼이다', () => {
  const source = readFileSync(new URL('../src/features/settings/components/AccountSection.tsx', import.meta.url), 'utf8')
  assert.doesNotMatch(source, /settings__card--danger|settings__logout-btn/)
  assert.match(source, /className="account__secondary-btn"[^>]*onClick=\{onLogout\}/)
  for (const file of ['AccountSection', 'LoginMethodsSection']) {
    const css = readFileSync(new URL(`../src/features/settings/components/${file}.css`, import.meta.url), 'utf8')
    // 제공자 칸의 색만 회사가 정한 값이다.
    assert.doesNotMatch(css.replace(/\.login-methods__tile--[^}]*\}/g, ''), /#[0-9a-f]{3,8}\b|font-weight: [7-9]00/i, file)
  }
})
