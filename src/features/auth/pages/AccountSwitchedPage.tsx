import { useState } from 'react'
import { Navigate, useLocation, useNavigate } from 'react-router-dom'
import { clearAuthTokens, markLoggedOut } from '@shared/api/authTokens'
import { logout } from '../api/auth'
import useNavigateAfterLogin from '../hooks/useNavigateAfterLogin'
import { consumeReturnTo } from '../utils/returnTo'
import '../components/AuthBoot.css'
import './LoginPage.css'

type SwitchedState = { accountSwitched?: boolean; emailRequired?: boolean | null } | null

/**
 * 설정에서 다시 로그인했는데 다른 회원으로 로그인된 것을 알린다. 새로 생긴 빈 계정을 원래 계정으로 알고
 * 탈퇴하지 않게, 고르기 전에는 설정으로 보내지 않는다. 콜백 화면이 보냈을 때만 연다.
 */
const AccountSwitchedPage = () => {
  const state = useLocation().state as SwitchedState
  const navigate = useNavigate()
  const navigateAfterLogin = useNavigateAfterLogin()
  const [isLeaving, setIsLeaving] = useState(false)

  if (!state?.accountSwitched) return <Navigate to="/app" replace />

  const continueAsSwitched = () => {
    // 설정으로 돌아가려던 것은 원래 회원이다.
    consumeReturnTo()
    navigateAfterLogin({ emailRequired: state.emailRequired })
  }

  const returnToOriginal = async () => {
    setIsLeaving(true)
    try {
      await logout()
    } catch {
      /* 서버가 답하지 않아도 이 기기에서는 나간다. 다시 로그인하면 쿠키가 바뀐다. */
    }
    clearAuthTokens()
    markLoggedOut()
    navigate('/login', { replace: true })
  }

  return (
    <div className="workspace-theme login login--callback">
      <div className="login__card">
        <div className="login__pin">
          <img src="/icons/icon.svg" alt="Pinit" width={40} height={40} />
        </div>

        <div>
          <h1>다른 계정으로 로그인했어요</h1>
          <p className="login__description">
            설정에서 쓰던 계정이 아니에요. 원래 계정과 데이터는 그대로 있어요.
          </p>
        </div>

        <div className="login__actions">
          <button
            type="button"
            className="login__btn login__btn--primary"
            onClick={returnToOriginal}
            disabled={isLeaving}
          >
            원래 계정으로 로그인
          </button>
          <button
            type="button"
            className="login__btn login__btn--secondary"
            onClick={continueAsSwitched}
            disabled={isLeaving}
          >
            이 계정으로 계속
          </button>
        </div>
      </div>
    </div>
  )
}

export default AccountSwitchedPage
