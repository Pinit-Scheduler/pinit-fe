/** 흐름 페이지의 키. Enter는 켜진 단추를 누른 것과 같고, Esc는 닫는다. 한글 조합 중에는 아무것도 하지 않는다. */

export type KeyLike = { key: string; isComposing?: boolean; keyCode?: number }

const COMPOSING_KEY_CODE = 229

export const keyIntent = (event: KeyLike, ctaEnabled: boolean): 'confirm' | 'close' | null => {
  if (event.isComposing || event.keyCode === COMPOSING_KEY_CODE) return null
  if (event.key === 'Escape') return 'close'
  if (event.key === 'Enter') return ctaEnabled ? 'confirm' : null
  return null
}
