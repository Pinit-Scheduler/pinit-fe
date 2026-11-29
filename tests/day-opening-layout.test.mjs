import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'

const css = readFileSync(new URL('../src/features/day-opening/day-opening.css', import.meta.url), 'utf8')

/** `head`로 시작하는 블록마다 [시작, 끝) 자리와 안쪽 글. 중괄호 깊이를 센다. */
const blocks = (source, head) => {
  const found = []
  for (let from = source.indexOf(head); from >= 0; from = source.indexOf(head, from + 1)) {
    const open = source.indexOf('{', from)
    let depth = 0
    for (let i = open; i < source.length; i += 1) {
      if (source[i] === '{') depth += 1
      else if (source[i] === '}' && (depth -= 1) === 0) {
        found.push({ start: from, end: i + 1, body: source.slice(open + 1, i) })
        break
      }
    }
  }
  return found
}
/** 블록들을 뺀 나머지 글. */
const outside = (source, cut) =>
  cut.reduceRight((rest, block) => rest.slice(0, block.start) + rest.slice(block.end), source)

test('흐름 배치는 container query 두 단계로만 바뀐다', () => {
  assert.ok(css.includes('container: day-opening / inline-size'))
  const tablet = blocks(css, '@container day-opening (min-width: 640px)')
  const desktop = blocks(css, '@container day-opening (min-width: 1024px)')
  assert.equal(tablet.length, 1)
  assert.equal(desktop.length, 1)
  assert.ok(!css.includes('@media (min-width'))
  assert.ok(!css.includes('max-width: 440px'))
  assert.ok(!css.includes('.day-opening__column'))

  for (const value of ['grid-template-columns: minmax(0, 1fr) 360px', 'position: sticky', 'top: 16px', 'max-width: 640px']) {
    assert.ok(desktop[0].body.includes(value), `1024 블록에 ${value}`)
  }
  // 640 이상은 스크롤 상자를 좁히지 않고 안의 칸만 672px(= 720 − 여백 24 × 2)로 가운데 둔다.
  for (const value of ['grid-template-columns: minmax(0, 672px)', 'justify-content: center', 'repeat(6, 1fr)', 'min-width: 160px']) {
    assert.ok(tablet[0].body.includes(value), `640 블록에 ${value}`)
  }
  assert.ok(!css.includes('max-width: 720px'), '스크롤 상자를 좁히지 않는다')
  const base = outside(css, [...tablet, ...desktop].sort((a, b) => a.start - b.start))
  assert.ok(base.includes('repeat(3, 1fr)'), '기본에 시간 칩 세 칸')
})

test('단추 띠는 폰에서만 아래에 붙고 넓으면 질문 바로 아래에 있다', () => {
  const tablet = blocks(css, '@container day-opening (min-width: 640px)')
  const desktop = blocks(css, '@container day-opening (min-width: 1024px)')
  const base = outside(css, [...tablet, ...desktop].sort((a, b) => a.start - b.start))
  const rule = (source, selector) => blocks(source, `${selector} {`).map((block) => block.body).join('\n')
  assert.match(rule(base, '\n.day-opening__foot'), /position: sticky;[\s\S]*bottom: 0;/, '폰은 아래에 붙는다')
  assert.match(rule(tablet[0].body, '.day-opening__foot--good'), /position: static;/, '640 이상은 붙지 않는다')
  assert.ok(!/\.day-opening__foot[^{]*\{[^}]*position: sticky/.test(desktop[0].body), '1024 블록이 다시 붙이지 않는다')
})

test('plan-panel.css의 시간은 finale.ts와 같다', async () => {
  const { loadModules } = await import('./support/mocks.mjs')
  const { FINALE } = loadModules()('src/features/day-opening/model/finale.ts')
  const panelCss = readFileSync(new URL('../src/features/day-opening/components/plan-panel.css', import.meta.url), 'utf8')
  const animations = (name) =>
    [...panelCss.matchAll(/animation:\s*([^;]+);/g)].map((match) => match[1]).filter((value) => value.startsWith(`${name} `))
  const has = (name, ...parts) =>
    assert.ok(
      animations(name).some((value) => parts.every((part) => value.includes(part))),
      `${name}의 animation에 ${parts.join(', ')}`,
    )
  has('day-opening-pin-drop', `${FINALE.pinDropMs}ms`, FINALE.pinEase)
  has('day-opening-pin-shadow', `${FINALE.shadowMs}ms`)
  has('day-opening-pin-ring', `${FINALE.ringMs}ms ${FINALE.ringDelayMs}ms`)
  has('day-opening-panel-press', `${FINALE.pressMs}ms ${FINALE.pressDelayMs}ms`)
  has('day-opening-num-pop', `${FINALE.numberMs}ms`, 'var(--day-opening-n-delay')

  const keyframes = (name) => blocks(panelCss, `@keyframes ${name} `).map((block) => block.body).join('\n')
  const drop = keyframes('day-opening-pin-drop')
  for (const value of ['translateY(-120px) rotate(-18deg)', 'translateY(4px) rotate(4deg)', 'translateY(-3px) rotate(-2deg)']) {
    assert.ok(drop.includes(value), `핀 떨어짐에 ${value}`)
  }
  const pin = blocks(panelCss, '\n.day-opening-panel__pin {').map((block) => block.body).join('\n')
  assert.ok(pin.includes('top: -24px') && pin.includes('right: 22px'), '핀 자리는 판 오른쪽 위')
  const confetti = blocks(css, '\n.day-opening__confetti {').map((block) => block.body).join('\n')
  assert.match(confetti, /z-index: 5;/, '색종이 캔버스는 흐름 전체 위')
})

test('움직임 줄이기 규칙은 판의 움직임 규칙마다 같은 선택자로 이긴다', () => {
  const panelCss = readFileSync(new URL('../src/features/day-opening/components/plan-panel.css', import.meta.url), 'utf8')
  const reduced = blocks(panelCss, '@media (prefers-reduced-motion: reduce)')
  assert.equal(reduced.length, 1)
  const rest = outside(panelCss, reduced)
  const moving = [...rest.matchAll(/([^{}]+)\{[^{}]*animation:\s*(?!none)[^;]+;[^{}]*\}/g)]
    .flatMap((match) => match[1].split(','))
    .map((selector) => selector.replace(/\/\*[\s\S]*?\*\//g, '').trim())
    .filter((selector) => selector && !selector.startsWith('from') && !selector.startsWith('to') && !/^\d/.test(selector))
  assert.ok(moving.length >= 6, `움직이는 규칙 ${moving.length}개`)
  const selectors = reduced[0].body
    .split('{')[0]
    .split(',')
    .map((selector) => selector.trim())
  assert.ok(reduced[0].body.includes('animation: none'))
  for (const selector of moving) assert.ok(selectors.includes(selector), `움직임 줄이기에 ${selector}`)
})
