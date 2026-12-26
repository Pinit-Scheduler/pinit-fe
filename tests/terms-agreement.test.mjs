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
const BEFORE = Date.parse('2026-12-25T23:59:59+09:00')
const AFTER = Date.parse('2026-12-26T00:00:00+09:00')
const TERMS = documents.legalDocument('/terms', AFTER)
const PRIVACY = documents.legalDocument('/privacy', AFTER)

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
  assert.equal(PRIVACY.sections.length, 14)
  const text = [...sources(TERMS), ...sources(PRIVACY)].join('\n')
  assert.match(sources(TERMS).join('\n'), /\[개인정보 처리방침\]\(\/privacy\)/)
  assert.doesNotMatch(text, /개인정보처리방침/, 'the documents spell it with a space, the screens without')
  assert.doesNotMatch(text, /초안|공개 전에|claude\.ai\/(?:artifact|public)|전화번호/)
  for (const [, href] of text.matchAll(/\]\(([^)]+)\)/g)) assert.match(href, /^(?:\/privacy|https:\/\/)/)
})

test('처리방침은 시행일 0시에 저절로 바뀌고, 두 판을 언제든 볼 수 있다', () => {
  const text = (path, now) => sources(documents.legalDocument(path, now)).join('\n')
  const oldItems = /\n작업과 일정의 내용, 이전 답변, 공간의 목적\n/
  const newItems = /\n작업과 일정의 내용, 이전 답변, 프로젝트의 이름·성과·계획, 공간의 목적\n/
  const shared = /다만 함께 쓰는 공간의 목적과 프로젝트에 쓴 글은 다른 회원이 이 기능을 쓸 때 이전될 수 있습니다\./

  const before = text('/privacy', BEFORE)
  assert.match(before, oldItems)
  assert.doesNotMatch(before, shared)
  assert.match(before, /이 방침은 2026년 12월 25일부터 시행합니다/)
  assert.match(before, /2026년 12월 26일부터 제7조가 바뀝니다\. \[바뀌는 방침 보기\]\(\/privacy\/2026-12-26\)/)

  const after = text('/privacy', AFTER)
  assert.match(after, newItems)
  assert.match(after, shared)
  assert.match(after, /이 방침은 2026년 12월 26일부터 시행합니다/)
  assert.match(after, /\[이전 방침 보기\]\(\/privacy\/2026-12-25\)/)
  assert.doesNotMatch(after, /바뀌는 방침 보기/)
  assert.match(text('/privacy/2026-12-26', BEFORE), /2026년 12월 26일부터 시행할 방침입니다\. \[지금 방침 보기\]\(\/privacy\)/)
  assert.match(text('/privacy/2026-12-25', AFTER), /2026년 12월 25일까지 시행한 이전 방침입니다\. \[지금 방침 보기\]\(\/privacy\)/)

  for (const now of [BEFORE, AFTER]) {
    assert.match(text('/privacy/2026-12-25', now), oldItems)
    assert.match(text('/privacy/2026-12-26', now), newItems)
  }
  for (const path of ['/terms', '/privacy', '/privacy/2026-12-25', '/privacy/2026-12-26']) assert.equal(documents.isLegalPath(path), true)
  assert.equal(documents.isLegalPath('/privacy/2020-01-01'), false)
})

test('두 판은 제7조와 시행일, 서로를 가리키는 링크만 다르다', () => {
  const lines = (path) => sources(documents.legalDocument(path, AFTER))
  const [old, next] = [lines('/privacy/2026-12-25'), lines('/privacy/2026-12-26')]
  assert.equal(old.filter((line) => !next.includes(line)).length, 4)
  assert.equal(next.filter((line) => !old.includes(line)).length, 4)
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
    '../hooks/useStartupSettled': load('features/legal/hooks/useStartupSettled.ts', {
      '@features/day-opening/autoOpen': { willAutoOpen: () => state.autoOpens },
      '@features/day-opening/hooks/useDayOpeningToday': { useDayOpeningToday: (enabled) => (enabled ? state.today : { data: null, error: null }) },
      '@features/day-opening/paths': { DAY_OPENING_PATH: '/app/day-opening' },
      '@features/onboarding': {
        useOnboarding: () => ({
          isLoading: state.isLoading, tourAvailable: true, response: { pendingTour: state.touring ? ['a'] : [] },
        }),
      },
      '@shared/native/nativeShell': { isNativeShell: () => state.native },
    }),
    '@features/settings/hooks/useAccount': { default: () => ({ account: state.account, refetch: () => { refetches += 1 } }) },
    '@shared/api/errorMessage': errorMessage,
    '@shared/components/common/Modal': { default: Modal },
    '@shared/motion/usePresence': { usePresence: (open) => ({ mounted: open, closing: false }) },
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
// 처리방침이 바뀌는 것을 알리는 창
// ---------------------------------------------------------------------------

const agreed = () => member({ agreedTermsVersion: TERMS_VERSION })

const changeHost = ({ account = agreed(), now = BEFORE, seen = new Map(), subject = '7', settled = true, termsClosed = false } = {}) => {
  const runner = hookRunner()
  const window = {
    localStorage: { getItem: (key) => seen.get(key) ?? null, setItem: (key, value) => seen.set(key, value) },
    sessionStorage: { getItem: () => (termsClosed ? `${subject}|${TERMS_VERSION}` : null), setItem: () => {} },
  }
  const Modal = 'x-modal'
  const Host = load('features/legal/components/PrivacyChangeHost.tsx', {
    react: { ...runner.react, useId: () => 'id' },
    'react/jsx-runtime': jsxRuntime,
    'react-dom': { createPortal: (node) => node },
    '@features/auth/utils/currentTokenSubject': { currentTokenSubject: () => subject },
    '@features/settings/hooks/useAccount': { default: () => ({ account, refetch: () => {} }) },
    '@shared/components/common/Modal': { default: Modal },
    '@shared/motion/usePresence': { usePresence: (open) => ({ mounted: open, closing: false }) },
    '../documents': documents,
    '../hooks/useStartupSettled': { useStartupSettled: () => settled },
    '../privacyChange': load('features/legal/privacyChange.ts', { './documents': documents }, { window }),
    '../termsPrompt': load('features/legal/termsPrompt.ts', { './termsVersion': { TERMS_VERSION } }, { window }),
    './LegalLink': { default: ({ to, children }) => React.createElement('a', { href: to }, children) },
  }, { document: { querySelector: () => null, body: null }, Date: { now: () => now } }).default
  const render = () => runner.render(() => Host({ pathname: '/app/tasks' }))
  return {
    seen, render,
    isOpen: () => render() !== null,
    html: () => renderToStaticMarkup(render()),
    confirm: () => findIn(render(), (node) => node.type === 'button')[0].props.onClick(),
  }
}

test('처리방침이 바뀌기 전에 회원마다 한 번 알린다', () => {
  const page = changeHost()
  const shown = page.html()
  assert.match(shown, /개인정보처리방침이 바뀌어요/)
  assert.match(shown, /2026년 12월 26일부터/)
  assert.match(shown, /프로젝트의 이름·성과·계획/)
  assert.match(shown, /href="\/privacy\/2026-12-26"/)
  page.confirm()
  assert.equal(page.isOpen(), false)
  assert.equal(changeHost({ seen: page.seen }).isOpen(), false, 'the next time the app opens')
  assert.equal(changeHost({ seen: page.seen, subject: '8' }).isOpen(), true, 'another member')
})

test('시행한 뒤에도 30일 동안은 못 본 회원에게 알린다', () => {
  const day = 24 * 60 * 60 * 1000
  assert.match(changeHost({ now: AFTER }).html(), /개인정보처리방침이 바뀌었어요/)
  assert.equal(changeHost({ now: AFTER + 30 * day - 1 }).isOpen(), true)
  assert.equal(changeHost({ now: AFTER + 30 * day }).isOpen(), false)
})

test('약관 동의와 앞선 창이 끝난 뒤에 알린다', () => {
  assert.equal(changeHost({ account: null }).isOpen(), false)
  assert.equal(changeHost({ settled: false }).isOpen(), false)
  assert.equal(changeHost({ account: member() }).isOpen(), false, 'the terms dialog is open')
  assert.equal(changeHost({ account: member(), termsClosed: true }).isOpen(), true, 'the member put the terms off')
  assert.equal(changeHost({ account: member({ emailRequired: true }) }).isOpen(), false)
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
