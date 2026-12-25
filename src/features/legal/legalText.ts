import type { LegalItem } from './legalInfo'

export type LegalBlock =
  | { kind: 'text'; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'list'; ordered: boolean; items: string[] }
  /** `label`은 화면 낭독기가 읽는 표의 이름이다. */
  | { kind: 'table'; label: string; head: string[]; rows: string[][] }

export type LegalSection = { title: string; blocks: LegalBlock[] }
export type LegalDocumentText = { title: string; sections: LegalSection[] }

export type LegalSegment =
  | { kind: 'text'; text: string }
  | { kind: 'link'; text: string; href: string }
  /** 아직 정하지 않은 빈칸 */
  | { kind: 'pending'; text: string }

const MARKUP = /\{\{(\w+)\}\}|\[([^\]]+)\]\(([^)\s]+)\)/g

/** 문장의 `{{키}}`를 정한 값으로, `[글자](주소)`를 링크로 나눈다. 정하지 않은 값은 〔 〕로 남긴다. */
export const parseLegalText = (source: string, items: Record<string, LegalItem>): LegalSegment[] => {
  const segments: LegalSegment[] = []
  const addText = (text: string) => {
    const last = segments.at(-1)
    if (last?.kind === 'text') last.text += text
    else if (text) segments.push({ kind: 'text', text })
  }
  let end = 0
  for (const match of source.matchAll(MARKUP)) {
    const [whole, key, label, href] = match
    const before = source.slice(end, match.index)
    end = match.index + whole.length
    if (href) {
      addText(before)
      segments.push({ kind: 'link', text: label, href })
      continue
    }
    const item = items[key]
    if (!item) throw new Error(`Unknown legal item: ${key}`)
    if (item.value === null) {
      addText(before)
      segments.push({ kind: 'pending', text: `〔${item.draft}〕` })
    } else {
      // 더할 말이 없으면 앞의 빈칸도 지운다.
      addText(item.value ? before + item.value : before.trimEnd())
    }
  }
  addText(source.slice(end))
  return segments
}
