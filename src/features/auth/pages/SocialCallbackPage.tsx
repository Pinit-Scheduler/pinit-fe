import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { completeNaverLink } from '@features/settings/api/loginMethods'
import { refreshSession } from '@shared/api/authSession'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { exchangeSocialLogin } from '../api/auth'
import useNavigateAfterLogin from '../hooks/useNavigateAfterLogin'
import { ACCOUNT_SWITCHED_PATH } from '../utils/authPaths'
import { currentTokenSubject } from '../utils/currentTokenSubject'
import { readEmailRequired } from '../utils/emailRequirement'
import { forgetLoginTerms, readLoginTerms } from '../utils/loginTerms'
import { finishNaverLink, forgetNaverLink, readNaverLinkState } from '../utils/naverLink'
import { forgetReauth, readReauthSubject } from '../utils/reauth'
import {
  callbackExit,
  finishRedirectLogin,
  isSignedIn,
  planCallback,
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
  return plan.kind === 'failed' || plan.kind === 'link-failed' ? stopped(plan.message) : WORKING
}

const LOGIN_TITLES: Record<Progress['kind'], string> = {
  working: '로그인하고 있어요',
  stopped: '로그인하지 못했어요',
}

const LINK_TITLES: Record<Progress['kind'], string> = {
  working: '계정을 연결하고 있어요',
  stopped: '연결하지 못했어요',
}

const LINK_PLANS: ReadonlyArray<CallbackPlan['kind']> = ['naver-link', 'to-settings', 'link-failed']

const SocialCallbackPage = () => {
  const { provider } = useParams<{ provider?: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const navigateAfterLogin = useNavigateAfterLogin()
  // 연결을 끝내러 가면서 저장한 state를 지우므로 할 일은 처음에 한 번만 정한다. 다시 정하면 연결이 로그인으로 바뀐다.
  const [plan] = useState(() => planCallback(provider, searchParams.toString(), readNaverLinkState(), isSignedIn()))
  const [progress, setProgress] = useState(() => initialProgress(plan))
  const [attempt, setAttempt] = useState(0)
  // 새 토큰을 받으면 누가 시작했는지 알 수 없으므로 처음에 한 번만 읽는다.
  const [reauthSubject] = useState(() => readReauthSubject())
  // 로그인 화면에서 시작한 로그인만 약관 버전을 보낸다. 다시 로그인이거나 어디서 왔는지 모르면 보내지 않는다.
  const [termsVersion] = useState(() => (reauthSubject === null ? readLoginTerms() : null))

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
    forgetReauth()
    forgetLoginTerms()

    // 다른 계정으로 바뀐 것을 모르고 설정에서 탈퇴하지 않게, 설정으로 보내기 전에 알린다. 회원이 바뀌면 App이
    // 화면을 모두 새로 만들어 여기의 상태는 사라진다. 그래서 다른 주소로 간다.
    const enter = (response?: unknown) => {
      if (reauthSubject !== null && currentTokenSubject() !== reauthSubject) {
        navigate(ACCOUNT_SWITCHED_PATH, {
          replace: true,
          state: { accountSwitched: true, emailRequired: readEmailRequired(response) },
        })
        return
      }
      navigateAfterLogin(response)
    }

    if (plan.kind === 'refresh') {
      finishRedirectLogin(refreshSession).then((outcome) => {
        if (isCancelled) return
        if (outcome.kind !== 'done') {
          setProgress(stopped(outcome.message, outcome.kind === 'retry'))
          return
        }
        enter()
      })
    } else if (plan.kind === 'naver-login') {
      // code/state/access_token 등을 백엔드로 전달해 토큰 교환
      exchangeSocialLogin('naver', { ...payload, termsVersion: termsVersion ?? undefined })
        .then((response) => {
          if (!isCancelled) enter(response)
        })
        .catch((err) => {
          if (isCancelled) return
          setProgress(stopped(getRequestFailureMessage(err, SOCIAL_LOGIN_FAILED)))
        })
    } else if (plan.kind === 'naver-link') {
      finishNaverLink({ code: plan.code, state: plan.state }, completeNaverLink)
        .then(() => {
          if (!isCancelled) navigate('/app/settings?linked=naver', { replace: true })
        })
        .catch((err) => {
          if (isCancelled) return
          setProgress(stopped(getRequestFailureMessage(err, SOCIAL_LINK_FAILED)))
        })
    } else if (plan.kind === 'to-settings') {
      forgetNaverLink()
      navigate(plan.path, { replace: true })
    }

    return () => {
      isCancelled = true
    }
  }, [plan, payload, attempt, reauthSubject, termsVersion, navigate, navigateAfterLogin])

  const retry = () => {
    setProgress(WORKING)
    setAttempt((count) => count + 1)
  }

  const exit = callbackExit(plan)
  const titles = LINK_PLANS.includes(plan.kind) ? LINK_TITLES : LOGIN_TITLES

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
