import { enabledProviders, PROVIDER_NAMES, type AuthProvider } from '@features/auth/utils/providers'
import { SOCIAL_PROVIDERS } from '@shared/api/config'
import type { AccountInfo } from '../api/account'
import { loginNames, reauthProviders } from '../utils/loginMethods'

type ReauthButtonsProps = {
  account: AccountInfo
  /** 제공자로 떠나는 중인 버튼. `useReauthentication`이 준다. */
  busyProvider: AuthProvider | null
  onStart: (provider: AuthProvider) => void
}

/**
 * 비밀번호가 없는 회원이 본인을 확인하려고 다시 로그인하는 버튼.
 * 연결한 제공자가 모두 꺼져 있으면 버튼 대신 그렇다고 알린다.
 */
const ReauthButtons = ({ account, busyProvider, onStart }: ReauthButtonsProps) => {
  const providers = reauthProviders(account, enabledProviders(SOCIAL_PROVIDERS))
  if (providers.length === 0)
    return <p className="settings__description">지금은 {loginNames(account)}로 로그인할 수 없어요.</p>

  return (
    <div className="account__logins">
      {providers.map((provider) => (
        // disabled로 막으면 누른 버튼이 포커스를 잃는다.
        <button
          key={provider}
          type="button"
          className="account__secondary-btn"
          aria-disabled={busyProvider !== null || undefined}
          aria-busy={busyProvider === provider || undefined}
          onClick={() => onStart(provider)}
        >
          {busyProvider === provider
            ? `${PROVIDER_NAMES[provider]}로 이동 중...`
            : `${PROVIDER_NAMES[provider]}로 다시 로그인`}
        </button>
      ))}
    </div>
  )
}

export default ReauthButtons
