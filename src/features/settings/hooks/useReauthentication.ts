import { useEffect, useRef, useState } from 'react'
import { rememberNaverErrand } from '@features/auth/utils/naverLink'
import { GOOGLE_BLOCKED_MESSAGE, isInAppBrowser, type AuthProvider } from '@features/auth/utils/providers'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { startReauthentication } from '../api/loginMethods'

/**
 * 비밀번호가 없는 회원의 본인 확인. 제공자를 거쳐 `/app/settings`로 돌아온다. 보통 로그인이 아니라서, 다른 계정을
 * 골라도 서버가 거절하고 지금 로그인은 그대로다. 시작하지 못하면 `onFailed`에 문구를 준다.
 */
const useReauthentication = (onFailed: (message: string) => void) => {
  const [busyProvider, setBusyProvider] = useState<AuthProvider | null>(null)
  const isLocked = useRef(false)
  const isMounted = useRef(true)

  useEffect(() => {
    isMounted.current = true
    // 제공자 화면에서 뒤로 오면 브라우저가 떠날 때의 화면을 그대로 되살린다. 잠근 버튼을 푼다.
    const unlock = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      isLocked.current = false
      setBusyProvider(null)
    }
    window.addEventListener('pageshow', unlock)
    return () => {
      isMounted.current = false
      window.removeEventListener('pageshow', unlock)
    }
  }, [])

  /** 브라우저가 떠날 때까지 잠근 채로 둔다. */
  const start = async (provider: AuthProvider) => {
    if (isLocked.current) return
    if (provider === 'google' && isInAppBrowser(navigator.userAgent)) {
      onFailed(GOOGLE_BLOCKED_MESSAGE)
      return
    }
    isLocked.current = true
    setBusyProvider(provider)
    try {
      const { authorizationUrl } = await startReauthentication(provider)
      // 기다리는 동안 다른 화면으로 갔으면 끌고 가지 않는다.
      if (!isMounted.current) return
      if (provider === 'naver') rememberNaverErrand('reauth', authorizationUrl)
      window.location.assign(authorizationUrl)
    } catch (error) {
      if (!isMounted.current) return
      isLocked.current = false
      setBusyProvider(null)
      onFailed(getRequestFailureMessage(error, '본인 확인을 시작하지 못했어요.'))
    }
  }

  return { busyProvider, start }
}

export default useReauthentication
