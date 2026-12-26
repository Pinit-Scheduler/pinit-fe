import { PRIVACY_CHANGES_AT } from '@features/legal/documents/privacy'

/**
 * 처리방침 변경 안내의 개발용 준비. demo는 이미 본 회원으로 시작해 다른 화면의 확인을 가로막지 않는다.
 * `show()`를 부른 탭에서는 새로고침한 뒤 창이 한 번 뜬다.
 */
const DEMO_SEEN_KEY = 'pinit.privacyChangeSeen.1'
const SHOW_KEY = 'pinit.mock.showPrivacyChange'

export const prepareMockPrivacyChange = () => {
  try {
    if (window.sessionStorage.getItem(SHOW_KEY)) return
    window.localStorage.setItem(DEMO_SEEN_KEY, String(PRIVACY_CHANGES_AT))
  } catch {
    /* 저장소를 쓸 수 없으면 창이 뜬다 */
  }
}

export const mockPrivacyChangeControls = {
  show() {
    window.sessionStorage.setItem(SHOW_KEY, '1')
    window.localStorage.removeItem(DEMO_SEEN_KEY)
  },
}
