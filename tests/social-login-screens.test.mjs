import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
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
const ProviderMark = load('features/auth/components/ProviderMark.tsx', ui)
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

/** 로그인 화면. 이동한 주소는 `moves`에 남는다. */
const loginPage = ({ enabled, userAgent = CHROME, login = async () => ({}) } = {}) => {
  const moves = []
  const window = Object.assign(new EventTarget(), {
    location: { set href(address) { moves.push(address) } },
    navigator: { userAgent },
  })
  const runner = hookRunner()
  const Page = load('features/auth/pages/LoginPage.tsx', {
    react: { ...runner.react, Fragment: React.Fragment },
    'react/jsx-runtime': jsxRuntime,
    'react-router-dom': { Link },
    '../api/auth': { buildAuthorizeUrl: (provider) => `/authorize/${provider}`, login },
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

test('로고는 저장소의 파일로 그리고 읽어 주지 않는다', () => {
  for (const provider of ['naver', 'google', 'kakao']) {
    const mark = html(ProviderMark.default, { provider })
    assert.match(mark, /^<span[^>]*aria-hidden="true"/, provider)
    assert.doesNotMatch(mark, /https?:|<image/, provider)
  }
  assert.doesNotMatch(
    readFileSync(new URL('../src/features/auth/components/ProviderMark.css', import.meta.url), 'utf8'),
    /url\(['"]?(?:https?:)?\/\//,
  )
  // 공식 파일이 저장소에 없다. 비슷하게 그린 것을 대신 넣지 않는다.
  assert.equal(html(ProviderMark.default, { provider: 'apple' }), '')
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
const callbackPage = (address, { token = null, linkState = null, answer = () => deferred().promise } = {}) => {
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
    '@features/settings/api/loginMethods': {},
    '@shared/api/authSession': { refreshSession: answer },
    '@shared/api/errorMessage': errorMessage,
    '../api/auth': { exchangeSocialLogin: answer },
    '../hooks/useNavigateAfterLogin': { default: () => () => {} },
    '../utils/naverLink': { finishNaverLink: answer, forgetNaverLink() {}, readNaverLinkState: () => linkState },
    '../utils/socialCallback': social,
  }).default
  runner.render(() => Page())
  return () => renderToStaticMarkup(runner.render(() => Page()))
}

const heading = (shown) => /<h1[^>]*>(.*?)<\/h1>/.exec(shown)[1]
const refuse = async () => { throw apiError('', 400) }

test('콜백 화면에 개발자 말이 없다', async () => {
  const NAVER = '/login/callback/naver?code=c&state=s'
  const cases = [
    ['/login/callback/google', {}, '로그인하고 있어요', false],
    [NAVER, {}, '로그인하고 있어요', false],
    [NAVER, { linkState: 's', token: 't' }, '계정을 연결하고 있어요', false],
    ['/login/callback/google?error=cancelled', {}, '로그인하지 못했어요', true],
    ['/login/callback/google', { answer: async () => ({ kind: 'transient', status: 0, data: null }) }, '로그인하지 못했어요', true],
    [NAVER, { answer: refuse }, '로그인하지 못했어요', true],
    [NAVER, { linkState: 's', token: 't', answer: refuse }, '연결하지 못했어요', true],
    ['/login/callback/google?error=login_not_completed', { token: 't' }, '연결하지 못했어요', true],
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
