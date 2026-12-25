import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { completeNaverLink, completeNaverReauthentication } from '@features/settings/api/loginMethods'
import { refreshSession } from '@shared/api/authSession'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { exchangeSocialLogin } from '../api/auth'
import useNavigateAfterLogin from '../hooks/useNavigateAfterLogin'
import { forgetLoginTerms, readLoginTerms } from '../utils/loginTerms'
import { finishNaverErrand, forgetNaverErrand, readNaverErrand } from '../utils/naverLink'
import {
  callbackExit,
  finishRedirectLogin,
  isSignedIn,
  planCallback,
  REAUTH_FAILED,
  SOCIAL_LINK_FAILED,
  SOCIAL_LOGIN_FAILED,
  type CallbackPlan,
} from '../utils/socialCallback'
import '../components/AuthBoot.css'
import './LoginPage.css'

type Progress =
  | { kind: 'working' }
  | { kind: 'stopped'; message: string; canRetry: boolean }

const WORKING: Progress = { kind: 'working' }

const stopped = (message: string, canRetry = false): Progress => ({ kind: 'stopped', message, canRetry })

/** 요청하기 전에 정해지는 상태. */
const initialProgress = (plan: CallbackPlan): Progress => {
  if (plan.kind === 'unsupported') return stopped('지원하지 않는 소셜 로그인 경로예요.')
  return plan.kind === 'failed' || plan.kind === 'errand-failed' ? stopped(plan.message) : WORKING
}

const LOGIN_TITLES: Record<Progress['kind'], string> = {
  working: '로그인하고 있어요',
  stopped: '로그인하지 못했어요',
}

const LINK_TITLES: Record<Progress['kind'], string> = {
  working: '계정을 연결하고 있어요',
  stopped: '연결하지 못했어요',
}

const REAUTH_TITLES: Record<Progress['kind'], string> = {
  working: '본인을 확인하고 있어요',
  stopped: '본인을 확인하지 못했어요',
}

// 연결이었는지 본인 확인이었는지 모른다. 요청하지 않으므로 stopped만 보인다.
const ERRAND_TITLES: Record<Progress['kind'], string> = {
  working: '설정으로 돌아가고 있어요',
  stopped: '끝까지 마치지 못했어요',
}

const titlesOf = (plan: CallbackPlan) => {
  if (plan.kind === 'errand-failed') return ERRAND_TITLES
  if (plan.kind !== 'naver-errand' && plan.kind !== 'to-settings') return LOGIN_TITLES
  return plan.purpose === 'link' ? LINK_TITLES : REAUTH_TITLES
}

const ERRANDS = {
  link: { complete: completeNaverLink, done: '/app/settings?linked=naver', failed: SOCIAL_LINK_FAILED },
  reauth: {
    complete: completeNaverReauthentication,
    done: '/app/settings?reauthenticated=naver',
    failed: REAUTH_FAILED,
  },
}

const SocialCallbackPage = () => {
  const { provider } = useParams<{ provider?: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const navigateAfterLogin = useNavigateAfterLogin()
  // 완료 요청을 보내며 저장한 state를 지우므로 할 일은 처음에 한 번만 정한다. 다시 정하면 로그인으로 바뀐다.
  const [plan] = useState(() => planCallback(provider, searchParams.toString(), readNaverErrand(), isSignedIn()))
  const [progress, setProgress] = useState(() => initialProgress(plan))
  const [attempt, setAttempt] = useState(0)
  // 로그인 화면에서 시작한 로그인만 약관 버전을 보낸다. 어디서 왔는지 모르면 보내지 않는다.
  const [termsVersion] = useState(() => readLoginTerms())

  const payload = useMemo(
    () => ({
      code: searchParams.get('code') || undefined,
      state: searchParams.get('state') || undefined,
      accessToken: searchParams.get('access_token') || undefined,
      error: searchParams.get('error') || undefined,
      errorDescription: searchParams.get('error_description') || undefined,
    }),
    [searchParams]
  )

  useEffect(() => {
    let isCancelled = false
    forgetLoginTerms()

    if (plan.kind === 'refresh') {
      finishRedirectLogin(refreshSession).then((outcome) => {
        if (isCancelled) return
        if (outcome.kind !== 'done') {
          setProgress(stopped(outcome.message, outcome.kind === 'retry'))
          return
        }
        navigateAfterLogin()
      })
    } else if (plan.kind === 'naver-login') {
      // code/state/access_token 등을 백엔드로 전달해 토큰 교환
      exchangeSocialLogin('naver', { ...payload, termsVersion: termsVersion ?? undefined })
        .then((response) => {
          if (!isCancelled) navigateAfterLogin(response)
        })
        .catch((err) => {
          if (isCancelled) return
          setProgress(stopped(getRequestFailureMessage(err, SOCIAL_LOGIN_FAILED)))
        })
    } else if (plan.kind === 'naver-errand') {
      const { complete, done, failed } = ERRANDS[plan.purpose]
      finishNaverErrand({ code: plan.code, state: plan.state }, complete)
        .then(() => {
          if (!isCancelled) navigate(done, { replace: true })
        })
        .catch((err) => {
          if (isCancelled) return
          setProgress(stopped(getRequestFailureMessage(err, failed)))
        })
    } else if (plan.kind === 'to-settings') {
      forgetNaverErrand()
      navigate(plan.path, { replace: true })
    }

    return () => {
      isCancelled = true
    }
  }, [plan, payload, attempt, termsVersion, navigate, navigateAfterLogin])

  const retry = () => {
    setProgress(WORKING)
    setAttempt((count) => count + 1)
  }

  const exit = callbackExit(plan)
  const titles = titlesOf(plan)

  return (
    <div className="workspace-theme login login--callback">
      <div className="login__card">
        <div className="login__pin">
          <img src="/icons/icon.svg" alt="Pinit" width={40} height={40} />
          {progress.kind === 'working' ? <span className="auth-boot__line" aria-hidden="true" /> : null}
        </div>

        <div aria-live="polite">
          <h1>{titles[progress.kind]}</h1>
          {progress.kind === 'stopped' ? <p className="login__description">{progress.message}</p> : null}
        </div>

        {progress.kind === 'stopped' ? (
          <div className="login__actions">
            {progress.canRetry ? (
              <button type="button" className="login__btn login__btn--primary" onClick={retry}>
                다시 시도
              </button>
            ) : null}
            <button
              type="button"
              className="login__btn login__btn--secondary"
              onClick={() => navigate(exit.path, { replace: true })}
            >
              {exit.label}
            </button>
          </div>
        ) : null}
      </div>
    </div>
  )
}

export default SocialCallbackPage
