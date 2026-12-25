import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { useToast } from '@contexts/ToastContext'
import { buildAuthorizeUrl } from '@features/auth/api/auth'
import ProviderMark from '@features/auth/components/ProviderMark'
import { rememberNaverLink } from '@features/auth/utils/naverLink'
import {
  enabledProviders,
  GOOGLE_BLOCKED_MESSAGE,
  isInAppBrowser,
  PROVIDER_NAMES,
  type AuthProvider,
} from '@features/auth/utils/providers'
import { rememberReturnTo } from '@features/auth/utils/returnTo'
import { SOCIAL_PROVIDERS } from '@shared/api/config'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { askConfirm } from '@shared/components/common/confirm'
import { isNativeShell } from '@shared/native/nativeShell'
import { formatDateTimeWithZone } from '@shared/utils/datetime'
import type { AccountInfo } from '../api/account'
import { startLink, unlink } from '../api/loginMethods'
import { hasPassword, loginMethodRows, type LoginMethodRow } from '../utils/loginMethods'
import './LoginMethodsSection.css'

const SETTINGS_PATH = '/app/settings'

type LoginMethodsSectionProps = {
  account: AccountInfo
  /** 해제가 끝났다. 목록에서 빼고 서버의 목록을 다시 읽는다. */
  onUnlinked: (provider: AuthProvider) => void
  refetch: () => void
}

/** 누른 행과 그때 하려던 일. 목록을 다시 읽으면 같은 행의 할 일이 바뀔 수 있다. */
type Attempt = Pick<LoginMethodRow, 'provider' | 'action'>

type Failure = Attempt & {
  message: string
  /** 최근에 로그인하지 않아 거절됐다. 다시 로그인하는 버튼을 함께 보인다. */
  needsLogin?: boolean
}

const statusOf = (error: unknown) => (error as { status?: unknown } | null)?.status

/** 'd***o@gmail.com, 2026년 12월 3일 연결'. 서버가 주지 않은 값은 빼고, 둘 다 없으면 줄을 비운다. */
const describeMethod = ({ linked, maskedEmail, linkedAt }: LoginMethodRow) => {
  if (!linked) return '연결하지 않음'
  const date = linkedAt && !Number.isNaN(Date.parse(linkedAt)) ? formatDateTimeWithZone(linkedAt, 'YYYY년 M월 D일') : null
  if (!maskedEmail && !date) return null
  return (
    <>
      {maskedEmail}
      {maskedEmail && date && ', '}
      {date && <span className="login-methods__date">{date} 연결</span>}
    </>
  )
}

/**
 * 소셜 계정의 연결과 해제. 비밀번호가 있는 회원은 누른 행 아래에서 비밀번호를 확인하고, 없는 회원은 바로 요청한다.
 * 두 요청은 비밀번호 변경·탈퇴와 합쳐 15분에 5번이고 성공도 센다. 여기서 알 수 있는 잘못은 보내기 전에 막고,
 * 실패해도 저절로 다시 보내지 않는다.
 */
const LoginMethodsSection = ({ account, onUnlinked, refetch }: LoginMethodsSectionProps) => {
  const { addToast } = useToast()
  const [openForm, setOpenForm] = useState<Attempt | null>(null)
  const [password, setPassword] = useState('')
  const [busyProvider, setBusyProvider] = useState<AuthProvider | null>(null)
  const [failure, setFailure] = useState<Failure | null>(null)
  // 방금 끝났거나 닫은 행. 그 자리에 다시 생기는 버튼이, 버튼이 없으면 제목이 포커스를 받는다.
  const [closedProvider, setClosedProvider] = useState<AuthProvider | null>(null)
  const isLocked = useRef(false)
  const isMounted = useRef(true)
  const headingRef = useRef<HTMLHeadingElement>(null)
  const passwordRef = useRef<HTMLInputElement>(null)

  const enabled = enabledProviders(SOCIAL_PROVIDERS)
  const rows = loginMethodRows(account, enabled, isNativeShell())
  const needsPassword = hasPassword(account)
  // 연결할 것이 없으면(네이버만 켠 배포) 먼저 연결하라고 하지 않는다.
  const canLinkMore = rows.some(({ action }) => action === 'link')
  const loginProviders = rows.filter(({ provider, linked }) => linked && enabled.includes(provider))

  useEffect(() => {
    isMounted.current = true
    // 제공자 화면에서 뒤로 오면 브라우저가 떠날 때의 화면을 그대로 되살린다. 잠근 버튼을 푼다.
    const unlock = (event: PageTransitionEvent) => {
      if (!event.persisted) return
      isLocked.current = false
      setBusyProvider(null)
      setOpenForm(null)
      setPassword('')
    }
    window.addEventListener('pageshow', unlock)
    return () => {
      isMounted.current = false
      window.removeEventListener('pageshow', unlock)
    }
  }, [])

  const close = (provider: AuthProvider) => {
    setClosedProvider(provider)
    setOpenForm(null)
    setPassword('')
    setFailure(null)
  }

  // 해제는 됐는데 답만 잃었으면 다시 읽은 목록에서 같은 행이 '연결'이 된다. 해제하려던 양식과 실패 문구를 닫는다.
  const attempt = openForm ?? failure
  if (attempt && busyProvider === null && rows.find(({ provider }) => provider === attempt.provider)?.action !== attempt.action)
    close(attempt.provider)

  const isFocusLost =
    closedProvider !== null &&
    !rows.some(({ provider, action }) => provider === closedProvider && (action === 'link' || action === 'unlink'))
  useEffect(() => {
    if (isFocusLost) headingRef.current?.focus()
  }, [isFocusLost])

  /** 연결은 브라우저가 떠날 때까지 잠근 채로 둔다. */
  const send = async ({ provider, action }: LoginMethodRow, currentPassword: string | null) => {
    if (action === 'link') {
      const { authorizationUrl } = await startLink(provider, currentPassword)
      // 기다리는 동안 다른 화면으로 갔으면 끌고 가지 않는다.
      if (!isMounted.current) return
      setPassword('')
      if (provider === 'naver') rememberNaverLink(authorizationUrl)
      window.location.assign(authorizationUrl)
      return
    }
    await unlink(provider, currentPassword)
    close(provider)
    onUnlinked(provider)
    addToast(`${PROVIDER_NAMES[provider]} 연결을 해제했어요.`, 'success')
    isLocked.current = false
    setBusyProvider(null)
  }

  const run = async (row: LoginMethodRow, currentPassword: string | null) => {
    const { provider, action } = row
    const name = PROVIDER_NAMES[provider]
    isLocked.current = true
    setFailure(null)
    if (action === 'unlink') {
      const isConfirmed = await askConfirm({
        title: `${name} 연결을 해제할까요?`,
        body: '다른 기기에서는 모두 로그아웃돼요. 이 기기에서는 계속 쓸 수 있어요.',
        confirmLabel: '해제',
        cancelLabel: '취소',
      })
      if (!isConfirmed || !isMounted.current) {
        isLocked.current = false
        return
      }
    }
    setBusyProvider(provider)
    try {
      await send(row, currentPassword)
    } catch (error) {
      const status = statusOf(error)
      setPassword('')
      setFailure({
        provider,
        action,
        message: getRequestFailureMessage(
          error,
          action === 'link' ? `${name} 계정을 연결하지 못했어요.` : `${name} 연결을 해제하지 못했어요.`,
        ),
        needsLogin: status === 403 && !needsPassword,
      })
      isLocked.current = false
      setBusyProvider(null)
      passwordRef.current?.focus()
      // 다른 곳에서 먼저 바꿨거나 응답만 오지 않았을 수 있다. 목록을 서버에 맞춘다.
      if (status !== 403 && status !== 429) refetch()
    }
  }

  /** Google은 다른 앱 안에서 열린 브라우저의 로그인을 막는다. 가서 막히는 대신 누른 행에서 알린다. */
  const isBlockedHere = (provider: AuthProvider, { provider: row, action }: LoginMethodRow, needsLogin = false) => {
    if (provider !== 'google' || !isInAppBrowser(navigator.userAgent)) return false
    setFailure({ provider: row, action, message: GOOGLE_BLOCKED_MESSAGE, needsLogin })
    return true
  }

  const handleAction = (row: LoginMethodRow) => {
    if (isLocked.current) return
    setOpenForm(null)
    setClosedProvider(null)
    setPassword('')
    setFailure(null)
    if (row.action === 'link' && isBlockedHere(row.provider, row)) return
    if (needsPassword) setOpenForm({ provider: row.provider, action: row.action })
    else void run(row, null)
  }

  const handleSubmit = (event: FormEvent, row: LoginMethodRow) => {
    event.preventDefault()
    if (isLocked.current) return
    if (!password) {
      setFailure({ provider: row.provider, action: row.action, message: '현재 비밀번호를 입력해 주세요.' })
      passwordRef.current?.focus()
      return
    }
    void run(row, password)
  }

  const handleLoginAgain = (provider: AuthProvider, row: LoginMethodRow) => {
    // 안내로 바뀌어도 다른 제공자로 다시 로그인하는 버튼은 남긴다.
    if (isBlockedHere(provider, row, true)) return
    rememberReturnTo(SETTINGS_PATH)
    window.location.assign(buildAuthorizeUrl(provider))
  }

  // disabled로 막으면 누른 버튼이 포커스를 잃는다. 막힌 것은 aria-disabled로 알리고 처리기가 무시한다.
  const locked = busyProvider !== null || undefined

  const renderFailure = ({ provider }: LoginMethodRow) => {
    if (failure?.provider !== provider) return null
    return (
      <p id={`login-method-${provider}-error`} className="account__error" role="alert">
        {failure.message}
      </p>
    )
  }

  const renderPasswordForm = (row: LoginMethodRow) => {
    const { provider, action } = row
    const isBusy = busyProvider === provider
    const isLink = action === 'link'
    return (
      <form
        className="account__form login-methods__below"
        aria-label={`${PROVIDER_NAMES[provider]} ${isLink ? '연결' : '연결 해제'}`}
        onSubmit={(event) => handleSubmit(event, row)}
      >
        <label className="account__field">
          <span>현재 비밀번호</span>
          <input
            ref={passwordRef}
            type="password"
            autoComplete="current-password"
            autoFocus
            value={password}
            readOnly={isBusy}
            aria-invalid={failure?.provider === provider || undefined}
            aria-describedby={failure?.provider === provider ? `login-method-${provider}-error` : undefined}
            onChange={(event) => setPassword(event.target.value)}
          />
        </label>
        {renderFailure(row)}
        <div className="account__actions">
          <button
            type="button"
            className="account__secondary-btn"
            aria-disabled={locked}
            onClick={() => {
              if (!isLocked.current) close(provider)
            }}
          >
            취소
          </button>
          <button type="submit" className="account__primary-btn" aria-disabled={locked}>
            {isLink ? (isBusy ? '연결 중...' : '연결하기') : isBusy ? '해제 중...' : '해제하기'}
          </button>
        </div>
      </form>
    )
  }

  const renderAction = (row: LoginMethodRow) => {
    const { provider, action } = row
    if (action === 'none') return null
    if (action === 'last')
      return canLinkMore ? <p className="login-methods__hint">다른 로그인 수단을 먼저 연결해 주세요</p> : null
    const isBusy = busyProvider === provider
    const isLink = action === 'link'
    const progress = isBusy ? ' 중...' : ''
    return (
      <button
        type="button"
        className="account__secondary-btn"
        aria-label={`${PROVIDER_NAMES[provider]} ${isLink ? '연결' : '연결 해제'}${progress}`}
        aria-disabled={locked}
        aria-busy={isBusy || undefined}
        autoFocus={closedProvider === provider}
        onClick={() => handleAction(row)}
      >
        {`${isLink ? '연결' : '해제'}${progress}`}
      </button>
    )
  }

  if (rows.length === 0) return null
  return (
    <section className="settings__row settings__row--stack login-methods" aria-labelledby="login-methods-title">
      <h3 id="login-methods-title" ref={headingRef} tabIndex={-1} className="settings__label">
        로그인 수단
      </h3>
      <ul className="login-methods__list">
        {rows.map((row) => {
          const { provider } = row
          const isOpen = openForm?.provider === provider
          const detail = describeMethod(row)
          return (
            <li key={provider} className="login-methods__row">
              <span className={`login-methods__tile login-methods__tile--${provider}`} aria-hidden="true">
                <ProviderMark provider={provider} />
              </span>
              <div className="login-methods__main">
                <p className="login-methods__name">{PROVIDER_NAMES[provider]}</p>
                {detail && <p className="settings__description">{detail}</p>}
              </div>
              {isOpen ? renderPasswordForm(row) : renderAction(row)}
              {!isOpen && failure?.provider === provider && (
                <div className="login-methods__below login-methods__failure">
                  {renderFailure(row)}
                  {failure.needsLogin && (
                    <div className="login-methods__logins">
                      {loginProviders.map((method) => (
                        <button
                          key={method.provider}
                          type="button"
                          className="account__secondary-btn"
                          onClick={() => handleLoginAgain(method.provider, row)}
                        >
                          {`${PROVIDER_NAMES[method.provider]}로 다시 로그인`}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default LoginMethodsSection
