import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { test } from 'node:test'
import React from 'react'
import * as jsxRuntime from 'react/jsx-runtime'
import { renderToStaticMarkup } from 'react-dom/server'
import vm from 'node:vm'
import ts from 'typescript'
import { apiError, errorMessage } from './support/errors.mjs'
import { deferred, hookRunner, settle } from './support/hooks.mjs'
import { setup } from './support/mocks.mjs'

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
    ...globals,
  })
  return module.exports
}
const plain = (value) => JSON.parse(JSON.stringify(value))

const info = load('features/legal/legalInfo.ts')
const { readOperatorName } = load('shared/api/legalOperator.ts')
const { parseLegalText } = load('features/legal/legalText.ts')
const { TERMS_VERSION } = load('features/legal/termsVersion.ts')
const documents = load('features/legal/documents/index.ts', {
  './terms': load('features/legal/documents/terms.ts'),
  './privacy': load('features/legal/documents/privacy.ts'),
})
const TERMS = documents.LEGAL_DOCUMENTS['/terms']
const PRIVACY = documents.LEGAL_DOCUMENTS['/privacy']

const sources = (document) => document.sections.flatMap(({ title, blocks }) => [
  title,
  ...blocks.flatMap((block) => block.items ?? (block.rows ? [...block.head, ...block.rows.flat()] : [block.text])),
])

// ---------------------------------------------------------------------------
// 문서
// ---------------------------------------------------------------------------

const legalItems = (operatorName) => info.createLegalItems(readOperatorName(operatorName))

// 배포 전 확인. 빈칸이 남아 있으면 실패한다: PINIT_REQUIRE_LEGAL_TEXT=1 VITE_LEGAL_OPERATOR_NAME=… node --test tests/terms-agreement.test.mjs
test('약관과 처리방침에 정하지 않은 빈칸이 없다', {
  skip: process.env.PINIT_REQUIRE_LEGAL_TEXT === '1' ? false : 'PINIT_REQUIRE_LEGAL_TEXT=1일 때만 확인한다',
}, () => {
  assert.deepEqual(plain(info.unresolvedLegalItems(legalItems(process.env.VITE_LEGAL_OPERATOR_NAME))), [])
})

test('빈칸은 모두 상수 파일에 있고 상수는 모두 쓰인다', () => {
  const all = [...sources(TERMS), ...sources(PRIVACY)]
  const used = new Set(all.flatMap((text) => [...text.matchAll(/\{\{(\w+)\}\}/g)].map(([, key]) => key)))
  assert.deepEqual([...used].sort(), Object.keys(legalItems()).sort())
  assert.equal(all.some((text) => /[〔〕]/.test(text)), false, 'a blank typed into the text would pass the release check')
})

test('운영자 이름은 빌드 환경에서 받아 운영자와 보호책임자에 함께 쓴다', () => {
  const written = (name) => [...sources(TERMS), ...sources(PRIVACY)]
    .filter((text) => text.includes('{{operatorName}}'))
    .map((text) => parseLegalText(text, legalItems(name)).map((segment) => segment.text).join(''))
  const named = written('  가나다 상점 ')
  assert.deepEqual(named.map((text) => text.slice(0, 16)), ['이 약관은 가나다 상점(이하 ', "가나다 상점(이하 '운영자')", '성명: 가나다 상점'])
  for (const empty of [undefined, '', '  ']) {
    assert.ok(written(empty).every((text) => text.includes('〔운영자 이름 또는 상호〕')))
    assert.ok(info.unresolvedLegalItems(legalItems(empty)).includes('operatorName'))
  }
  assert.equal(info.unresolvedLegalItems(legalItems('가나다 상점')).includes('operatorName'), false)
})

test('null이나 비워 둘 수 없는 빈 값은 정하지 않은 것이다', () => {
  const unresolved = (items) => plain(info.unresolvedLegalItems(items))
  assert.deepEqual(unresolved({ operatorName: { draft: '', value: null } }), ['operatorName'])
  assert.deepEqual(unresolved({ operatorName: { draft: '', value: ' ' }, vercelRetention: { draft: '', value: '' } }), ['operatorName', 'vercelRetention'])
  assert.deepEqual(unresolved({ backupRetention: { draft: '', value: '' }, operatorName: { draft: '', value: '이름' } }), [])
})

test('정한 값은 문장에 들어가고, 정하지 않은 값은 눈에 띄게 남고, 더할 말이 없으면 사라진다', () => {
  const items = {
    name: { draft: '이름', value: '핀잇' },
    open: { draft: '확인', value: null },
    done: { draft: '확인', value: '' },
  }
  const parse = (text) => plain(parseLegalText(text, items))
  assert.deepEqual(parse('{{name}}(이하)'), [{ kind: 'text', text: '핀잇(이하)' }])
  assert.deepEqual(parse('1일 {{open}}'), [{ kind: 'text', text: '1일 ' }, { kind: 'pending', text: '〔확인〕' }])
  assert.deepEqual(parse('1일 {{done}}'), [{ kind: 'text', text: '1일' }])
  assert.deepEqual(parse('자세한 [글](/privacy)을'), [
    { kind: 'text', text: '자세한 ' }, { kind: 'link', text: '글', href: '/privacy' }, { kind: 'text', text: '을' },
  ])
  assert.throws(() => parse('{{typo}}'), /typo/)
})

test('약관은 처리방침으로 이어지고 초안의 흔적은 남지 않는다', () => {
  assert.equal(TERMS.sections.length, 16)
  assert.equal(PRIVACY.sections.length, 16)
  const text = [...sources(TERMS), ...sources(PRIVACY)].join('\n')
  assert.match(sources(TERMS).join('\n'), /\[개인정보 처리방침\]\(\/privacy\)/)
  assert.doesNotMatch(text, /개인정보처리방침/, 'the documents spell it with a space, the screens without')
  assert.doesNotMatch(text, /초안|공개 전에|claude\.ai\/(?:artifact|public)|전화번호/)
  for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) assert.match(href, /^(?:\/privacy|https:\/\/)/)
})

// ---------------------------------------------------------------------------
// 링크와 화면
// ---------------------------------------------------------------------------

const isElement = (node) => Boolean(node?.props)
const findIn = (node, match) => {
  if (Array.isArray(node)) return Array.from(node).flatMap((child) => findIn(child, match))
  if (!isElement(node)) return []
  return [...(match(node) ? [node] : []), ...findIn(node.props.children ?? [], match)]
}

test('문서 링크는 새 탭으로 열고, 앱 안에서는 화면을 떠나지 않고 창을 띄운다', () => {
  for (const isNative of [false, true]) {
    const runner = hookRunner()
    const Sheet = () => null
    const LegalLink = load('features/legal/components/LegalLink.tsx', {
      react: runner.react,
      'react/jsx-runtime': jsxRuntime,
      '@shared/native/nativeShell': { isNativeShell: () => isNative },
      '@shared/motion/usePresence': { usePresence: (open) => ({ mounted: open, closing: false }) },
      './LegalSheet': { default: Sheet },
    }).default
    const render = () => runner.render(() => LegalLink({ to: '/terms', children: '이용약관' }))
    const [link] = findIn(render(), (node) => node.type === 'a')
    assert.deepEqual([link.props.href, link.props.target, link.props.rel], ['/terms', '_blank', 'noopener'])
    let prevented = false
    link.props.onClick({ preventDefault: () => { prevented = true } })
    assert.equal(prevented, isNative)
    assert.equal(findIn(render(), (node) => node.type === Sheet).length, isNative ? 1 : 0)
  }
})

test('가입 문장은 정한 문구 그대로다', () => {
  const Notice = load('features/legal/components/TermsNotice.tsx', {
    react: React,
    'react/jsx-runtime': jsxRuntime,
    './LegalLink': { default: ({ to, children }) => React.createElement('a', { href: to }, children) },
  }).default
  const shown = renderToStaticMarkup(React.createElement(Notice))
  assert.equal(
    shown.replace(/<\/?p[^>]*>/g, '').replaceAll('\u00a0', ' '),
    '가입하면 <a href="/terms">이용약관</a>에 동의하게 돼요. 만 14세부터 가입할 수 있어요.<br/><a href="/privacy">개인정보처리방침</a> 보기',
  )
  const signup = readFileSync(new URL('../src/features/auth/pages/SignupPage.tsx', import.meta.url), 'utf8')
  assert.match(signup, /<TermsNotice \/>\s*<div className="login__actions">\s*<button\s+type="submit"/, 'right above the submit button')
  assert.match(signup, /termsVersion: TERMS_VERSION/)
})

// ---------------------------------------------------------------------------
// 이미 가입한 회원
// ---------------------------------------------------------------------------

const member = (extra) => ({ username: 'demo', emailRequired: false, agreedTermsVersion: null, ...extra })

/** 앱 셸의 동의 대화상자. `state`를 바꾸고 `html()`을 부르면 그 상태로 다시 그린다. */
const host = ({ account = member(), put = async () => {}, tab = new Map(), subject = '7', ...rest } = {}) => {
  const state = {
    account, pathname: '/app/tasks', touring: false, isLoading: false, native: false,
    today: { data: null, error: null }, autoOpens: false, ...rest,
  }
  const puts = []
  let refetches = 0
  const window = {
    sessionStorage: { getItem: (key) => tab.get(key) ?? null, setItem: (key, value) => tab.set(key, value) },
  }
  const runner = hookRunner()
  const Modal = 'x-modal'
  const Host = load('features/legal/components/TermsAgreementHost.tsx', {
    react: { ...runner.react, useId: () => 'id' },
    'react/jsx-runtime': jsxRuntime,
    'react-dom': { createPortal: (node) => node },
    '@features/auth/utils/currentTokenSubject': { currentTokenSubject: () => subject },
    '@features/day-opening/autoOpen': { willAutoOpen: () => state.autoOpens },
    '@features/day-opening/hooks/useDayOpeningToday': { useDayOpeningToday: (enabled) => (enabled ? state.today : { data: null, error: null }) },
    '@features/day-opening/paths': { DAY_OPENING_PATH: '/app/day-opening' },
    '@features/onboarding': {
      useOnboarding: () => ({
        isLoading: state.isLoading, tourAvailable: true, response: { pendingTour: state.touring ? ['a'] : [] },
      }),
    },
    '@features/settings/hooks/useAccount': { default: () => ({ account: state.account, refetch: () => { refetches += 1 } }) },
    '@shared/api/errorMessage': errorMessage,
    '@shared/components/common/Modal': { default: Modal },
    '@shared/motion/usePresence': { usePresence: (open) => ({ mounted: open, closing: false }) },
    '@shared/native/nativeShell': { isNativeShell: () => state.native },
    '../api/termsAgreement': { agreeToTerms: (version) => { puts.push(version); return put() } },
    '../termsPrompt': load('features/legal/termsPrompt.ts', { './termsVersion': { TERMS_VERSION } }, { window }),
    '../termsVersion': { TERMS_VERSION },
    './LegalLink': { default: ({ to, children }) => React.createElement('a', { href: to }, children) },
  }, { document: { querySelector: () => null, body: null } }).default
  const render = () => runner.render(() => Host({ pathname: state.pathname }))
  const buttons = () => findIn(render(), (node) => node.type === 'button')
  return {
    state, puts, tab, render,
    refetches: () => refetches,
    isOpen: () => render() !== null,
    text: () => findIn(render(), (node) => typeof node.type === 'string').length && renderToStaticMarkup(render()).replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim(),
    alert: () => findIn(render(), (node) => node.props.role === 'alert')[0]?.props.children ?? null,
    modal: () => findIn(render(), (node) => node.type === Modal)[0],
    buttons,
    click: (label) => buttons().find((button) => button.props.children === label).props.onClick(),
  }
}

test('동의하지 않은 회원에게만 묻고, 모르면 묻지 않는다', () => {
  assert.equal(host().isOpen(), true)
  assert.equal(host({ account: member({ agreedTermsVersion: '0' }) }).isOpen(), true, 'an older version')
  assert.equal(host({ account: member({ agreedTermsVersion: TERMS_VERSION }) }).isOpen(), false)
  assert.equal(host({ account: member({ agreedTermsVersion: undefined }) }).isOpen(), false, 'an old server')
  assert.equal(host({ account: null }).isOpen(), false, 'loading or failed')
  assert.equal(host({ account: member({ emailRequired: true }) }).isOpen(), false, 'the email screen comes first')
})

test('대화상자의 문구는 정한 그대로다', () => {
  const page = host()
  assert.equal(
    page.text(),
    '이용약관이 생겼어요 이용약관 을 읽어 보고 동의해 주세요. 개인정보처리방침 도 볼 수 있어요. 나중에 동의하기',
  )
  assert.equal(page.modal().props.closeOnBackdrop, false)
})

test('둘러보기와 하루 열기가 끝난 뒤에 묻는다', () => {
  const page = host({ isLoading: true, pathname: '/app/today' })
  assert.equal(page.isOpen(), false, 'the tour is not known yet')
  Object.assign(page.state, { isLoading: false, touring: true })
  assert.equal(page.isOpen(), false, 'the tour is running')
  page.state.touring = false
  assert.equal(page.isOpen(), false, 'the day opening is not known yet')
  Object.assign(page.state, { today: { data: {}, error: null }, autoOpens: true })
  assert.equal(page.isOpen(), false, 'the day opening is about to open')
  Object.assign(page.state, { pathname: '/app/day-opening', autoOpens: false })
  assert.equal(page.isOpen(), false, 'the day opening is open')
  page.state.pathname = '/app/today'
  assert.equal(page.isOpen(), true)

  assert.equal(host({ pathname: '/app/today', today: { data: null, error: '실패' } }).isOpen(), true)
  assert.equal(host({ pathname: '/app/today', native: true }).isOpen(), true, 'the app never opens the day by itself')
})

test('나중에를 누르면 이 탭에서 이 회원에게만 더 묻지 않는다', () => {
  const page = host()
  page.click('나중에')
  assert.equal(page.isOpen(), false)
  assert.deepEqual(page.puts, [])
  assert.equal(host({ tab: page.tab }).isOpen(), false, 'a reload in the same tab')
  assert.equal(host({ tab: page.tab, subject: '8' }).isOpen(), true, 'another member')
  assert.equal(host().isOpen(), true, 'the next time the app opens')
})

test('동의하면 보여 준 버전을 보내고 닫는다', async () => {
  const answer = deferred()
  const page = host({ put: () => answer.promise })
  page.click('동의하기')
  assert.deepEqual(page.puts, ['1'])
  assert.ok(page.buttons().every((button) => button.props['aria-disabled'] === true && !button.props.disabled), 'the pressed button keeps focus')
  page.click('동의하기')
  page.click('나중에')
  assert.deepEqual([page.puts.length, page.isOpen()], [1, true])
  answer.resolve()
  await settle()
  assert.equal(page.isOpen(), false, 'even before the account is read again')
  assert.equal(page.refetches(), 1)
})

test('동의를 저장하지 못하면 서버 문구를 보여 주고 다시 누를 수 있다', async () => {
  let fails = true
  const page = host({ put: async () => { if (fails) throw apiError('알 수 없는 약관 버전이에요.', 400) } })
  page.click('동의하기')
  await settle()
  assert.equal(page.isOpen(), true)
  assert.equal(page.alert(), '알 수 없는 약관 버전이에요.')
  fails = false
  page.click('동의하기')
  await settle()
  assert.equal(page.isOpen(), false)
})

// ---------------------------------------------------------------------------
// 모의 API
// ---------------------------------------------------------------------------

const storage = () => {
  const values = new Map()
  return {
    getItem: (key) => values.get(key) ?? null,
    setItem: (key, value) => values.set(key, String(value)),
    removeItem: (key) => values.delete(key),
  }
}

test('모의 서버도 아는 버전만 기록한다', async () => {
  const mock = setup({ window: { localStorage: storage(), sessionStorage: storage() } })
  const { mockTermsControls } = mock.load('src/mocks/termsAgreement.ts')
  const agreed = async () => (await mock.api('/v0/me/account')).body.agreedTermsVersion
  const put = (version) => mock.api('/v0/me/terms-agreement', 'PUT', { version })
  assert.equal(await agreed(), '1')
  mockTermsControls.setAgreed(null)
  assert.equal(await agreed(), null)
  const refused = await put('9')
  assert.equal(refused.status, 400)
  assert.ok(refused.body.message)
  assert.equal(await agreed(), null)
  assert.equal((await put('1')).status, 204)
  assert.equal(await agreed(), '1')
  mockTermsControls.setOmitted(true)
  assert.equal(await agreed(), undefined)
})
