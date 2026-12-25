import { buildAuthorizeUrl } from '@features/auth/api/auth'
import { enabledProviders, isInAppBrowser, PROVIDER_NAMES, type AuthProvider } from '@features/auth/utils/providers'
import { forgetLoginTerms } from '@features/auth/utils/loginTerms'
import { rememberReauth } from '@features/auth/utils/reauth'
import { rememberReturnTo } from '@features/auth/utils/returnTo'
import { SOCIAL_PROVIDERS } from '@shared/api/config'
import type { AccountInfo } from '../api/account'
import { loginNames, reauthProviders } from '../utils/loginMethods'

const SETTINGS_PATH = '/app/settings'

type ReauthButtonsProps = {
  account: AccountInfo
  /** 앱 안 브라우저라 Google로 가지 않았다. `GOOGLE_BLOCKED_MESSAGE`를 보인다. */
  onGoogleBlocked: () => void
}

/**
 * 비밀번호가 없는 회원이 본인을 확인하려고 다시 로그인하는 버튼. 제공자를 거쳐 설정 화면으로 돌아온다.
 * 연결한 제공자가 모두 꺼져 있으면 버튼 대신 그렇다고 알린다.
 */
const ReauthButtons = ({ account, onGoogleBlocked }: ReauthButtonsProps) => {
  const providers = reauthProviders(account, enabledProviders(SOCIAL_PROVIDERS))
  if (providers.length === 0)
    return <p className="settings__description">지금은 {loginNames(account)}로 로그인할 수 없어요.</p>

  const loginAgain = (provider: AuthProvider) => {
    if (provider === 'google' && isInAppBrowser(navigator.userAgent)) {
      onGoogleBlocked()
      return
    }
    rememberReturnTo(SETTINGS_PATH)
    rememberReauth()
    // 버려진 로그인의 약관 버전이 이 로그인에 실리지 않게 한다.
    forgetLoginTerms()
    window.location.assign(buildAuthorizeUrl(provider))
  }
  return (
    <div className="account__logins">
      {providers.map((provider) => (
        <button
          key={provider}
          type="button"
          className="account__secondary-btn"
          onClick={() => loginAgain(provider)}
        >
          {`${PROVIDER_NAMES[provider]}로 다시 로그인`}
        </button>
      ))}
    </div>
  )
}

export default ReauthButtons
