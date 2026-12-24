import { useEffect, useMemo, useState } from 'react'
import { useNavigate, useParams, useSearchParams } from 'react-router-dom'
import { completeNaverLink } from '@features/settings/api/loginMethods'
import { refreshSession } from '@shared/api/authSession'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { exchangeSocialLogin } from '../api/auth'
import useNavigateAfterLogin from '../hooks/useNavigateAfterLogin'
import { finishNaverLink, forgetNaverLink, readNaverLinkState } from '../utils/naverLink'
import {
  callbackExit,
  finishRedirectLogin,
  planCallback,
  SOCIAL_LINK_FAILED,
  SOCIAL_LOGIN_FAILED,
  type CallbackPlan,
} from '../utils/socialCallback'
import './LoginPage.css'

type Progress =
  | { kind: 'working' }
  | { kind: 'done' }
  | { kind: 'stopped'; message: string; canRetry: boolean }

const WORKING: Progress = { kind: 'working' }

const stopped = (message: string, canRetry = false): Progress => ({ kind: 'stopped', message, canRetry })

/** 요청하기 전에 정해지는 상태. */
const initialProgress = (plan: CallbackPlan): Progress => {
  if (plan.kind === 'unsupported') return stopped('지원하지 않는 소셜 로그인 경로예요.')
  return plan.kind === 'failed' ? stopped(plan.message) : WORKING
}

const STATUS: Record<Progress['kind'], string> = {
  working: 'OP에서 받은 토큰을 전달하는 중이에요...',
  done: '로그인 완료! 이전 화면으로 이동해요.',
  stopped: '로그인을 멈췄어요.',
}

const SocialCallbackPage = () => {
  const { provider } = useParams<{ provider?: string }>()
  const [searchParams] = useSearchParams()
  const navigate = useNavigate()
  const navigateAfterLogin = useNavigateAfterLogin()
  // 연결을 끝내러 가면서 저장한 state를 지우므로 할 일은 처음에 한 번만 정한다. 다시 정하면 연결이 로그인으로 바뀐다.
  const [plan] = useState(() => planCallback(provider, searchParams.toString(), readNaverLinkState()))
  const [progress, setProgress] = useState(() => initialProgress(plan))
  const [attempt, setAttempt] = useState(0)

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

    if (plan.kind === 'refresh') {
      finishRedirectLogin(refreshSession).then((outcome) => {
        if (isCancelled) return
        if (outcome.kind !== 'done') {
          setProgress(stopped(outcome.message, outcome.kind === 'retry'))
          return
        }
        setProgress({ kind: 'done' })
        navigateAfterLogin()
      })
    } else if (plan.kind === 'naver-login') {
      // code/state/access_token 등을 백엔드로 전달해 토큰 교환
      exchangeSocialLogin('naver', payload)
        .then((response) => {
          if (isCancelled) return
          setProgress({ kind: 'done' })
          navigateAfterLogin(response)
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
  }, [plan, payload, attempt, navigate, navigateAfterLogin])

  const retry = () => {
    setProgress(WORKING)
    setAttempt((count) => count + 1)
  }

  const exit = callbackExit()

  return (
    <div className="login login--callback">
      <div className="login__card">
        <p className="login__eyebrow">소셜 로그인 처리 중</p>
        <h1>잠시만 기다려주세요</h1>
        <p className="login__description">
          OP에서 받은 access token/code/state를 백엔드로 전달해 세션을 준비하고 있어요.
        </p>

        <div className="login__status" aria-live="polite">
          <div className="login__status-item">
            <span className="login__status-dot" />
            <div>
              <p className="login__status-label">상태</p>
              <p className="login__status-value">{STATUS[progress.kind]}</p>
            </div>
          </div>
          {progress.kind === 'stopped' ? (
            <div className="login__status-item login__status-item--error">
              <span className="login__status-dot login__status-dot--amber" />
              <div>
                <p className="login__status-label">오류</p>
                <p className="login__status-value">{progress.message}</p>
              </div>
            </div>
          ) : null}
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

        <p className="login__helper">
          브라우저에 access·refresh 토큰을 안전하게 세팅한 뒤 대시보드로 이동합니다.
        </p>
      </div>
    </div>
  )
}

export default SocialCallbackPage
