import assert from 'node:assert/strict'
import { existsSync, readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

// 하루 열기 규칙은 서버가 갖는다. 규칙 사본은 `src/mocks/`에만 남고, 그 밖의 `src/`에는 규칙 이름이 하나도 없어야 한다.
const root = fileURLToPath(new URL('..', import.meta.url))
const RULE_WORDS = ['MAX_ITEMS', 'pickedCount', 'pickFull', 'togglePick', 'applyPick', 'catalogFromToday', 'catalogOf', 'rememberSearched',
  'searchView', 'searchedDefaultMinutes', 'isTaskItem', 'activeItems', 'minutesOf', 'stepsOf', 'tailFor', 'missingSteps', 'reschedulable',
  'todayStart', 'draftFromOpening', 'firstKeyOf', 'keepFirst', 'clearOverlapsAfter', 'askClearedWhens', 'hasUntimedTask', 'budgetOf',
  'budgetWith', 'budgetRows', 'toggleDefer', 'showBudgetList', 'applyDeferrals', 'applyShrink', 'remainingOf', 'freeOf', 'activeKeysOf',
  'orderedActive', 'byTime', 'previewed', 'planPanelView', 'pendingAnswer', 'takenBefore', 'whenOptions', 'startFits', 'savedStart',
  'whenViewOf', 'timeChips', 'adjustByFactor', 'calibrationOffer', 'cardState', 'shouldAutoOpen', 'completionTarget', 'shouldAskConsent',
  'streakTransition', 'refreshSearchedVersions', 'failedKeys', 'TIME_CHIPS', 'DEFAULT_MINUTES', 'SEARCHED_DEFAULT_MINUTES',
  'MEANINGFUL_FACTOR_GAP', 'freeIntervals', 'remainingMinutes', 'scheduleCandidates']
// 서버 칸 budget.deferChanged는 남고, 함수 정의·부름만 없어야 한다.
const RULE_CALLS = ['deferChanged']
// 검사 범위(R3): `['status','OPEN']`는 하루 열기 기능 폴더만 본다(할 일·할 일 지도 기능은 이 조건을 정당하게 쓴다).
// `.candidates`와 `mocks/dayOpeningPlan`은 mock을 뺀 src 전체를 본다.
const OTHER = [
  { pattern: /\.candidates\b/, scope: 'src' },
  { pattern: /['"]status['"]\s*,\s*['"]OPEN['"]/, scope: 'day-opening' },
  { pattern: /mocks\/dayOpeningPlan/, scope: 'src' },
]

const walk = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    if (entry.isDirectory()) return walk(path)
    return /\.(ts|tsx)$/.test(entry.name) ? [path] : []
  })

const srcDir = join(root, 'src')
const mocksDir = join(srcDir, 'mocks')
const files = walk(srcDir)
  .filter((path) => !path.startsWith(mocksDir + sep))
  .map((path) => ({ rel: relative(root, path).split(sep).join('/'), lines: readFileSync(path, 'utf8').split('\n') }))

const hits = (matches) => {
  const found = []
  for (const { rel, lines } of files) {
    lines.forEach((line, index) => {
      for (const { name, regex } of matches(rel)) if (regex.test(line)) found.push(`${rel}:${index + 1} ${name}`)
    })
  }
  return found
}

test('하루_열기_규칙_함수와_상수가_mock_밖_src에_없다', () => {
  const words = RULE_WORDS.map((name) => ({ name, regex: new RegExp(`\\b${name}\\b`) }))
  const calls = RULE_CALLS.map((name) => ({ name, regex: new RegExp(`\\b${name}\\s*\\(|(?:const|function|let)\\s+${name}\\b`) }))
  const found = hits(() => [...words, ...calls])
  assert.deepEqual(found, [], `규칙 이름이 남았다:\n${found.join('\n')}`)
})

test('옛_R1_칸과_FE_검색_조건과_mock_규칙_사본을_제품_코드가_쓰지_않는다', () => {
  const found = hits((rel) =>
    OTHER.filter(({ scope }) => scope === 'src' || rel.startsWith('src/features/day-opening/')).map(({ pattern }) => ({
      name: String(pattern),
      regex: pattern,
    })),
  )
  assert.deepEqual(found, [], `옛 칸이나 규칙 사본을 쓴다:\n${found.join('\n')}`)
})

test('지운_규칙_파일이_없다', () => {
  for (const path of ['src/features/day-opening/model/flow.ts', 'src/features/day-opening/model/streak.ts']) {
    assert.equal(existsSync(join(root, path)), false, `${path}가 남았다`)
  }
})
