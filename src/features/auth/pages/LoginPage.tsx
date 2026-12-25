import { Fragment, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { Link } from 'react-router-dom'
import { buildAuthorizeUrl, login } from '../api/auth'
import { clearLogoutMarker } from '@shared/api/authTokens'
import TermsNotice from '@features/legal/components/TermsNotice'
import { TERMS_VERSION } from '@features/legal/termsVersion'
import { SOCIAL_PROVIDERS } from '@shared/api/config'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { useToast } from '@contexts/ToastContext'
import useNavigateAfterLogin from '../hooks/useNavigateAfterLogin'
import { standaloneFocusProps, useAuthPageScroll } from '../hooks/useAuthPageLayout'
import { FORGOT_PASSWORD_PATH } from '../utils/authPaths'
import { rememberLoginTerms } from '../utils/loginTerms'
import { enabledProviders, GOOGLE_BLOCKED_MESSAGE, isInAppBrowser, type AuthProvider } from '../utils/providers'
import AuthMessage from '../components/AuthMessage'
import ProviderButton from '../components/ProviderButton'
import './LoginPage.css'

const LoginPage = () => {
  const [activeProvider, setActiveProvider] = useState<AuthProvider | null>(null)
  const [isGoogleBlocked, setIsGoogleBlocked] = useState(false)
  const [credentials, setCredentials] = useState({ username: '', password: '' })
  const [errors, setErrors] = useState<Partial<Record<'username' | 'password' | 'form', string>>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)
  const { addToast } = useToast()
  const navigateAfterLogin = useNavigateAfterLogin()
  useAuthPageScroll()

  // 제공자 화면에서 뒤로 오면 브라우저가 떠날 때의 화면을 그대로 되살린다. 잠근 버튼을 푼다.
  useEffect(() => {
    const unlock = (event: PageTransitionEvent) => {
      if (event.persisted) setActiveProvider(null)
    }
    window.addEventListener('pageshow', unlock)
    return () => window.removeEventListener('pageshow', unlock)
  }, [])

  const validate = () => {
    const nextErrors: Partial<Record<'username' | 'password', string>> = {}
    if (!credentials.username.trim()) nextErrors.username = '아이디를 입력해 주세요.'
    if (!credentials.password) nextErrors.password = '비밀번호를 입력해 주세요.'
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault()
    if (!validate()) return
    setIsSubmitting(true)
    setErrors({})
    try {
      const response = await login({
        username: credentials.username.trim(),
        password: credentials.password,
      })
      clearLogoutMarker()
      addToast('로그인에 성공했어요.', 'success')
      navigateAfterLogin(response)
    } catch (error) {
      const message = getRequestFailureMessage(error, '로그인하지 못했어요.')
      setErrors({ form: message })
      addToast(message, 'error')
    } finally {
      setIsSubmitting(false)
    }
  }

  const handleProviderLogin = (provider: AuthProvider) => {
    // Google은 다른 앱 안에서 열린 브라우저의 로그인을 막는다. 가서 막히는 대신 여기서 알린다.
    const isBlocked = provider === 'google' && isInAppBrowser(navigator.userAgent)
    setIsGoogleBlocked(isBlocked)
    if (isBlocked) return
    setActiveProvider(provider)

    // 실제 백엔드 소셜 로그인 인가 엔드포인트로 이동
    // 네이버만 콜백 화면이 약관 버전을 보낸다. 나머지는 서버가 이 주소의 값을 들고 있는다.
    if (provider === 'naver') rememberLoginTerms(TERMS_VERSION)
    window.location.href = buildAuthorizeUrl(provider, TERMS_VERSION)
  }

  return (
    <div className="workspace-theme login">
      <div className="login__card">
        <div className="login__brand">
          <img src="/icons/icon.svg" alt="" className="login__logo" />
          Pinit
        </div>

        <h1>로그인</h1>

        <form className="login__form" onSubmit={handleSubmit}>
          <label className="login__field">
            <span>아이디</span>
            <input
              value={credentials.username}
              onChange={(event) => setCredentials((prev) => ({ ...prev, username: event.target.value }))}
              placeholder="아이디를 입력하세요"
              autoComplete="username"
              {...standaloneFocusProps}
              disabled={isSubmitting || !!activeProvider}
              aria-invalid={errors.username ? true : undefined}
            />
            <AuthMessage message={errors.username} />
          </label>

          <label className="login__field">
            <span>비밀번호</span>
            <input
              type="password"
              value={credentials.password}
              onChange={(event) => setCredentials((prev) => ({ ...prev, password: event.target.value }))}
              placeholder="비밀번호를 입력하세요"
              autoComplete="current-password"
              {...standaloneFocusProps}
              disabled={isSubmitting || !!activeProvider}
              aria-invalid={errors.password ? true : undefined}
            />
            <AuthMessage message={errors.password} />
          </label>

          <AuthMessage as="p" className="login__form-error" message={errors.form} />

          <p className="login__links">
            <Link to={FORGOT_PASSWORD_PATH}>비밀번호 찾기</Link>
          </p>

          <div className="login__actions">
            <button
              type="submit"
              className="login__btn login__btn--primary"
              disabled={isSubmitting || !!activeProvider}
              aria-busy={isSubmitting || undefined}
            >
              {isSubmitting ? '로그인 중...' : '로그인'}
            </button>
          </div>
        </form>

        <div className="login__divider">
          <span />
          <p>또는</p>
          <span />
        </div>

        <div className="login__providers">
          {enabledProviders(SOCIAL_PROVIDERS).map((provider) => (
            <Fragment key={provider}>
              <ProviderButton
                provider={provider}
                // 카카오와 Google은 규정의 문구만 쓴다. 이동 중이라는 것은 버튼의 선이 알린다.
                label={provider === 'naver' && activeProvider === 'naver' ? '네이버로 이동 중...' : undefined}
                busy={activeProvider === provider}
                disabled={!!activeProvider}
                onClick={() => handleProviderLogin(provider)}
              />
              {provider === 'google' && (
                <AuthMessage
                  as="p"
                  className="login__provider-note"
                  role="alert"
                  message={isGoogleBlocked ? GOOGLE_BLOCKED_MESSAGE : null}
                />
              )}
            </Fragment>
          ))}
        </div>

        <TermsNotice firstLogin />

        <p className="login__switch">
          계정이 없으신가요?{' '}
          <Link to="/signup" inert={isSubmitting || !!activeProvider}>
            회원가입
          </Link>
        </p>
      </div>
    </div>
  )
}

export default LoginPage
