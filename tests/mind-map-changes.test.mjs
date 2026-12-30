import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { loadModules } from './support/mocks.mjs'

const load = loadModules()
const { diffTrees, applyChanges } = load('src/features/mind-map/model/changes.ts')
const { saveRequest } = load('src/features/mind-map/model/saveRequest.ts')
const plain = (value) => JSON.parse(JSON.stringify(value))
const node = (id, children = [], text = id) => ({ id, text, collapsed: false, check: 'NONE', children })
const applied = (before, changes) => plain(applyChanges(before, changes))

test('BE와 함께 쓰는 예시: 적용한 결과가 같고, 비교한 변경도 같은 결과를 낸다', () => {
  const cases = JSON.parse(readFileSync(new URL('./fixtures/mind-map-change-cases.json', import.meta.url), 'utf8'))
  assert.ok(cases.length >= 10)
  for (const { name, before, patch, after } of cases) {
    assert.deepEqual(applied(before, patch), { root: after }, name)
    assert.deepEqual(applied(before, diffTrees(before, after)), { root: after }, name)
  }
})

/** 씨앗이 같으면 같은 수가 나온다. */
const random = (seed) => () => {
  seed = (seed + 0x6d2b79f5) | 0
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed)
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296
}

test('임의의 두 나무: 비교한 변경을 적용하면 늘 뒤의 나무가 된다', () => {
  const next = random(20261230)
  const pick = (n) => Math.floor(next() * n)
  /** 가지 id 열둘 가운데 일부를 골라 임의의 모양으로 엮는다. 두 나무는 가지를 많이 나눠 갖지만 모양은 상관없다. */
  const tree = () => {
    const root = node('r', [], pick(4) ? 'r' : '주제')
    const all = [root]
    const ids = Array.from({ length: 12 }, (_, i) => 'n' + i).filter(() => next() < 0.7).sort(() => next() - 0.5)
    for (const id of ids) {
      const made = { ...node(id, [], pick(4) ? id : id + '!'), collapsed: pick(5) === 0, check: ['NONE', 'OPEN', 'DONE'][pick(3)] }
      const { children } = all[pick(all.length)]
      children.splice(pick(children.length + 1), 0, made)
      all.push(made)
    }
    return root
  }
  for (let i = 0; i < 5000; i++) {
    const [before, after] = [tree(), tree()]
    const changes = plain(diffTrees(before, after))
    assert.deepEqual(applied(before, changes), { root: after }, JSON.stringify({ before, after, changes }))
  }
})

test('같은 나무면 변경이 없다', () => {
  const map = node('r', [node('a', [node('b')]), node('c')])
  assert.deepEqual(plain(diffTrees(map, map)), { removed: [], changed: [] })
})

test('차례를 바꾸면 자리를 지키는 형제는 싣지 않는다', () => {
  const map = (ids) => node('r', [...ids].map((id) => node(id)))
  const moved = (ids) => plain(diffTrees(map('abcdef'), map(ids))).changed.map(({ id, place }) => [id, place.afterId])
  assert.deepEqual(moved('fabcde'), [['f', null]])
  assert.deepEqual(moved('bcdefa'), [['a', 'f']])
  assert.deepEqual(moved('abedcf').length, 2)
})

test('적용할 수 없는 변경은 걸린 가지를 돌려준다', () => {
  const map = node('r', [node('a', [node('a1')]), node('b')])
  const put = (id, place) => ({ id, text: id, collapsed: false, check: 'NONE', place })
  const at = (parentId, afterId = null) => ({ parentId, afterId })
  for (const [id, removed, changed] of [
    ['x', ['x'], []],
    ['x', [], [put('x', null)]],
    ['b', ['b', 'b'], []],
    ['b', ['b'], [put('b', at('a'))]],
    ['a1', ['a', 'a1'], []],
    ['r', ['r'], []],
    ['r', [], [put('r', at('a'))]],
    ['a', [], [put('a', at('x'))]],
    ['a', [], [put('a', at('a1'))]],
    ['a', [], [put('a', at('b')), put('b', at('a'))]],
    ['b', [], [put('b', at('a', 'r'))]],
  ])
    assert.deepEqual(applied(map, { removed, changed }), { rejectedId: id }, JSON.stringify({ removed, changed }))
})

const uuid = () => crypto.randomUUID()
const full = () => node(uuid(), Array.from({ length: 27 }, () => node(uuid(), Array.from({ length: 36 }, () => node(uuid(), [], '가'.repeat(100))), '가'.repeat(100))))
const pending = (before, after) => ({
  saveId: uuid(), expectedVersion: 7, baseJson: JSON.stringify(before), json: JSON.stringify(after),
})

test('꽉 찬 맵에서 글 하나를 고치면 1KB 아래로, 가지 하나를 옮기면 한 줄로 보낸다', () => {
  const before = full()
  const edited = plain(before)
  edited.children[3].children[5].text = '새 글'
  const save = pending(before, edited)
  const { request, bytes } = saveRequest(save)
  assert.ok(bytes < 1024, `${bytes}바이트`)
  assert.equal(bytes, new TextEncoder().encode(JSON.stringify(request)).length)
  assert.ok(new TextEncoder().encode(save.json).length > 390_000)
  assert.deepEqual(plain(request), {
    expectedVersion: 7, saveId: save.saveId, removed: [],
    changed: [{ id: edited.children[3].children[5].id, text: '새 글', collapsed: false, check: 'NONE', place: null }],
  })
  const moved = plain(before)
  moved.children.unshift(moved.children.pop())
  assert.equal(saveRequest(pending(before, moved)).request.changed.length, 1)
})

test('바뀐 가지가 나무 전체보다 작지 않으면 나무 전체를 보낸다', () => {
  const before = node('r')
  const after = node('r', Array.from({ length: 5 }, (_, i) => node('a' + i)))
  const save = pending(before, after)
  assert.deepEqual(plain(saveRequest(save).request), { expectedVersion: 7, saveId: save.saveId, root: after })
})
