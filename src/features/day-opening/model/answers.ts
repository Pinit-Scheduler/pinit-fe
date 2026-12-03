import type { SuggestionSource, SuggestionsResponse } from '../api/dayOpeningApi'

/**
 * 왜·어디까지의 선택지와 대체(AI → 지난 답 → 없음), 늦게 온 제안.
 * 화면은 받은 글의 개수·길이를 판단하지 않고 앞의 셋만 보인다.
 */

export type { SuggestionSource, SuggestionsResponse }

export type Suggestions =
  | { status: 'loading'; requestId: number }
  | { status: 'ready'; requestId: number; response: SuggestionsResponse }

export type Field = 'impact' | 'doneCondition'

export type Option = { text: string; source: 'AI' | 'HISTORY' | 'TYPED' }

export type OptionsView = { loading: boolean; options: Option[]; note: 'history' | 'none' | null }

const SHOWN_OPTIONS = 3

export const startSuggestions = (requestId: number): Suggestions => ({ status: 'loading', requestId })

/** 기다리던 요청의 응답만 받는다. 다른 요청 번호이거나 이미 받았으면(끊은 뒤 포함) 그대로. */
export const receiveSuggestions = (state: Suggestions, requestId: number, response: SuggestionsResponse): Suggestions =>
  state.status === 'loading' && state.requestId === requestId ? { status: 'ready', requestId, response } : state

/** 기다리다 끊으면 제안 없음으로 본다. */
export const timeoutSuggestions = (state: Suggestions, requestId: number): Suggestions =>
  receiveSuggestions(state, requestId, { source: 'NONE', items: [] })

const normalizeSpaces = (text: string): string => text.trim().replace(/\s+/g, ' ')

/** 앞뒤 공백과 이어진 공백을 무시하고 같음. */
export const sameText = (a: string, b: string): boolean => normalizeSpaces(a) === normalizeSpaces(b)

/**
 * 그 항목·칸의 선택지. 할 일이 있는 항목(할 일이 붙은 오늘 일정 포함)은 할 일 id로, 할 일 없는 일정 항목은 일정 id로
 * 응답을 찾는다(R3는 할 일 없는 일정만 일정 id로 받고 그때 `taskId`가 null이다).
 * 지금 고른 답이 목록에 없으면 맨 앞에 넣는다(늦게 온 제안이 고른 답을 바꾸지 않게).
 */
export const optionsFor = (
  state: Suggestions,
  ref: { taskId: number | null; scheduleId: number | null },
  field: Field,
  chosen: { text: string; source: Option['source'] } | null,
): OptionsView => {
  if (state.status === 'loading') return { loading: true, options: chosen ? [chosen] : [], note: null }
  const { source, items } = state.response
  const entry =
    source === 'NONE'
      ? undefined
      : items.find((candidate) =>
          ref.taskId !== null
            ? candidate.taskId === ref.taskId
            : ref.scheduleId !== null && candidate.taskId === null && candidate.scheduleId === ref.scheduleId,
        )
  const texts = entry ? (field === 'impact' ? entry.impacts : entry.doneConditions) : []
  const listed: Option[] = []
  for (const text of texts.slice(0, SHOWN_OPTIONS)) {
    if (listed.some((option) => sameText(option.text, text))) continue
    listed.push({ text, source: source === 'HISTORY' ? 'HISTORY' : 'AI' })
  }
  const others = chosen ? listed.filter((option) => !sameText(option.text, chosen.text)) : listed
  const note = listed.length === 0 ? 'none' : source === 'HISTORY' ? 'history' : null
  return { loading: false, options: chosen ? [chosen, ...others] : listed, note }
}

const idList = (ids: readonly number[]): string => [...new Set(ids)].sort((a, b) => a - b).join(',')

/** 같은 날·같은 고른 목록이면 같은 열쇠: '2026-11-28|1,4,5', 일정이 있으면 '…|s7,9'(id 오름차순, 겹침 하나). */
export const suggestionsKey = (date: string, taskIds: readonly number[], scheduleIds: readonly number[] = []): string =>
  `${date}|${idList(taskIds)}${scheduleIds.length > 0 ? `|s${idList(scheduleIds)}` : ''}`
