import { APPLE_LOGO_PATH } from '@shared/api/config'
import type { AuthProvider } from '../utils/providers'
import './ProviderMark.css'

/*
 * 각 회사의 로고. 모양과 색을 바꾸지 않고, 바깥 주소에서 불러오지 않는다(2026-12-25에 공식 사이트에서 받음).
 * - Google: https://developers.google.com/static/identity/images/signin-assets.zip 의 Android + Web, PNG @4x,
 *   글자 없는 사각 버튼. 파일은 그대로 두고 가운데의 "G"만 보이게 한다(ProviderMark.css). 같은 묶음의 SVG는
 *   foreignObject로 색을 그려 브라우저마다 다르게 보일 수 있어 쓰지 않는다.
 * - 카카오: https://developers.kakao.com/tool/images/resource/preview/login-simple-ko.svg 의 말풍선.
 * - Apple: 빌드 환경에서 받는다. 공식 파일(Logo - SIWA - Logo-only)의 가운데 24px이고, 44px 버튼에서 파일과 같은
 *   크기와 자리가 된다. 흰 로고와 검은 로고는 path가 같아 버튼의 글자색으로 그린다.
 */
const KAKAO_SYMBOL =
  'm33.501 16.5225c-3.5788 0-6.4785 2.4812-6.4785 5.5416 0 1.9671 1.1994 3.6955 3.0067 4.6782l-.6111 2.469c-.0227.0737-.0049.1527.0438.2071.0356.0386.0842.0596.1312.0596.0406 0 .0811-.014.1151-.0439l2.6258-1.9197c.3777.0579.7667.0895 1.1654.0895 3.5773 0 6.4786-2.4813 6.4786-5.5416s-2.8997-5.5398-6.477-5.5398z'

type ProviderMarkProps = {
  provider: AuthProvider
}

/** 제공자의 로고. 이름을 옆에 글자로 쓰므로 읽어 주지 않는다. */
const ProviderMark = ({ provider }: ProviderMarkProps) => {
  if (provider === 'apple' && !APPLE_LOGO_PATH) return null
  return (
    <span className={`provider-mark provider-mark--${provider}`} aria-hidden="true">
      {provider === 'naver' && 'N'}
      {provider === 'kakao' && (
        <svg viewBox="27 16.5 13 13" width="20" height="20">
          <path d={KAKAO_SYMBOL} fill="#000" />
        </svg>
      )}
      {provider === 'apple' && APPLE_LOGO_PATH && (
        <svg viewBox="16 16 24 24" width="24" height="24">
          <path d={APPLE_LOGO_PATH} fill="currentColor" />
        </svg>
      )}
    </span>
  )
}

export default ProviderMark
