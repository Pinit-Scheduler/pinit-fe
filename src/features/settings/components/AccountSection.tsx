import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { useNavigate } from 'react-router-dom'
import { useToast } from '@contexts/ToastContext'
import { StatusPanel } from '@shared/components/common'
import { clearAuthTokens, markLoggedOut } from '@shared/api/authTokens'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { SOCIAL_PROVIDERS } from '@shared/api/config'
import {
  WITHDRAWAL_CONFIRMATION,
  isWithdrawalConfirmed,
  validatePassword,
} from '@features/auth/utils/accountRules'
import { usePresence } from '@shared/motion/usePresence'
import { enabledProviders, joinProviderNames } from '@features/auth/utils/providers'
import { changePassword, withdrawAccount, type AccountInfo } from '../api/account'
import useAccount from '../hooks/useAccount'
import useReauthentication from '../hooks/useReauthentication'
import { hasPassword, loginNames, reauthProviders } from '../utils/loginMethods'
import AccountSheet from './AccountSheet'
import LoginMethodsSection from './LoginMethodsSection'
import ReauthButtons from './ReauthButtons'
import './AccountSection.css'

type AccountSectionProps = {
  onLogout: () => void
  isLoggingOut: boolean
}

type PasswordForm = {
  currentPassword: string
  newPassword: string
  confirmPassword: string
}

const EMPTY_PASSWORD_FORM: PasswordForm = { currentPassword: '', newPassword: '', confirmPassword: '' }

// 탈퇴하면 지워지는 것(ADR-0022 §6과 소셜 계정 연결). 사용자에게 그대로 보여 준다.
const WITHDRAWAL_DELETES = [
  '작업, 일정, 반복, 의존 관계, 태그, 통계',
  '생활 시간, 온보딩 진행, 프로필 설정',
  '일정·마감 알림, 알림 설정, 푸시 알림 구독',
  'AI 연결(MCP)과 AI 사용 이력',
  '소셜 계정 연결, 모든 로그인 세션',
]

/** 시트가 열리면 지워지는 것부터 읽게 한다. 두지 않으면 첫 입력란이 포커스를 받는다. */
const focusOnMount = (element: HTMLElement | null) => element?.focus()

// 탈퇴하면 서버의 구독 정보는 지워지지만 브라우저의 푸시 구독은 남는다. 이미 보낸 알림이 도착하지 않게
// 브라우저 쪽 구독도 해지한다. 서버 API는 탈퇴 뒤라 부를 수 없으므로 브라우저 구독만 해지하고, 실패해도 무시한다.
const unsubscribeBrowserPush = async () => {
  try {
    const registration = await navigator.serviceWorker?.getRegistration()
    const subscription = await registration?.pushManager.getSubscription()
    await subscription?.unsubscribe()
  } catch (error) {
    console.warn('[Push] Failed to unsubscribe the browser after withdrawal:', error)
  }
}

const AccountSection = ({ onLogout, isLoggingOut }: AccountSectionProps) => {
  const { addToast } = useToast()
  const navigate = useNavigate()
  const { account, isLoading, error, refetch, dropLoginMethod } = useAccount()

  const [isPasswordOpen, setIsPasswordOpen] = useState(false)
  const passwordSheet = usePresence(isPasswordOpen)
  const [passwordForm, setPasswordForm] = useState<PasswordForm>(EMPTY_PASSWORD_FORM)
  const [passwordError, setPasswordError] = useState<string | null>(null)
  const [isChangingPassword, setIsChangingPassword] = useState(false)

  const [isWithdrawalOpen, setIsWithdrawalOpen] = useState(false)
  const withdrawalSheet = usePresence(isWithdrawalOpen)
  const [withdrawalPassword, setWithdrawalPassword] = useState('')
  const [confirmation, setConfirmation] = useState('')
  const [withdrawalError, setWithdrawalError] = useState<string | null>(null)
  const [isWithdrawing, setIsWithdrawing] = useState(false)
  const [reauthError, setReauthError] = useState<string | null>(null)
  const reauthentication = useReauthentication(setReauthError)

  useEffect(() => {
    // 뒤로 와서 브라우저가 떠날 때의 화면을 그대로 되살리면 입력한 비밀번호도 남아 있다.
    const forgetPassword = (event: PageTransitionEvent) => {
      if (event.persisted) setWithdrawalPassword('')
    }
    window.addEventListener('pageshow', forgetPassword)
    return () => window.removeEventListener('pageshow', forgetPassword)
  }, [])

  // 비밀번호가 없는 회원. 비밀번호가 있으면 소셜 계정을 연결했어도 비밀번호로 확인한다.
  const isPasswordless = account !== null && !hasPassword(account)
  const canSubmitWithdrawal = isWithdrawalConfirmed(confirmation) && (isPasswordless || withdrawalPassword.length > 0)

  const closePasswordForm = () => {
    setIsPasswordOpen(false)
    setPasswordForm(EMPTY_PASSWORD_FORM)
    setPasswordError(null)
  }

  // 보낸 뒤에 닫으면 실패를 알릴 자리가 없다.
  const cancelPasswordChange = () => {
    if (!isChangingPassword) closePasswordForm()
  }

  const handleChangePassword = async (event: FormEvent) => {
    event.preventDefault()
    if (isChangingPassword) return
    const ruleError = validatePassword(passwordForm.newPassword)
    if (!passwordForm.currentPassword) {
      setPasswordError('현재 비밀번호를 입력해 주세요.')
      return
    }
    if (ruleError) {
      setPasswordError(ruleError)
      return
    }
    if (passwordForm.newPassword !== passwordForm.confirmPassword) {
      setPasswordError('새 비밀번호가 서로 달라요.')
      return
    }
    setIsChangingPassword(true)
    setPasswordError(null)
    try {
      await changePassword({
        currentPassword: passwordForm.currentPassword,
        newPassword: passwordForm.newPassword,
      })
      closePasswordForm()
      addToast('비밀번호를 바꿨어요. 다른 기기에서는 다시 로그인해야 해요.', 'success')
    } catch (err) {
      setPasswordError(getRequestFailureMessage(err, '비밀번호를 바꾸지 못했어요.'))
    } finally {
      setIsChangingPassword(false)
    }
  }

  const closeWithdrawal = () => {
    if (isWithdrawing) return
    setIsWithdrawalOpen(false)
    setWithdrawalPassword('')
    setConfirmation('')
    setWithdrawalError(null)
    setReauthError(null)
  }

  const handleWithdraw = async (event: FormEvent) => {
    event.preventDefault()
    if (!canSubmitWithdrawal || isWithdrawing) return
    if (!window.confirm('정말 탈퇴하시겠습니까?\n모든 데이터가 바로 지워지고 되돌릴 수 없어요.')) return
    setIsWithdrawing(true)
    setWithdrawalError(null)
    try {
      await withdrawAccount({
        password: isPasswordless ? null : withdrawalPassword,
        confirmation: confirmation.trim(),
      })
      await unsubscribeBrowserPush()
      clearAuthTokens()
      markLoggedOut()
      addToast('탈퇴가 끝났어요. 그동안 핀잇을 써 주셔서 고마워요.', 'info')
      navigate('/login', { replace: true })
    } catch (err) {
      setWithdrawalPassword('')
      setWithdrawalError(getRequestFailureMessage(err, '탈퇴하지 못했어요.'))
      setIsWithdrawing(false)
    }
  }

  // 비밀번호가 있는 계정의 등록 이메일(서버가 일부 가린 값). 이메일 변경은 아직 없다.
  const renderEmailRow = () => {
    if (!account || isPasswordless) return null
    return (
      <div className="settings__row">
        <div>
          <p className="settings__label">이메일</p>
          {account.email ? (
            <>
              <p className="settings__value account__email">{account.email}</p>
              <p className="settings__description">비밀번호를 잊으면 이 이메일로 찾을 수 있어요.</p>
            </>
          ) : (
            <p className="settings__description">등록한 이메일이 없어요.</p>
          )}
        </div>
      </div>
    )
  }

  const renderPasswordRow = () => {
    if (isLoading && !account) return <StatusPanel variant="loading" title="계정 정보를 불러오는 중..." />
    // 이미 보이는 계정 정보가 있으면 다시 읽기에 실패해도 그대로 둔다.
    if (error && !account) {
      return (
        <StatusPanel
          variant="error"
          title={error}
          action={
            <button type="button" onClick={refetch}>
              다시 시도
            </button>
          }
        />
      )
    }
    if (isPasswordless) {
      return (
        <div className="settings__row">
          <div>
            <p className="settings__label">비밀번호</p>
            <p className="settings__description">{loginNames(account)}로 로그인하는 계정이라 비밀번호가 없어요.</p>
          </div>
        </div>
      )
    }
    return (
      <div className="settings__row account__block">
        <div className="account__block-header">
          <div>
            <p className="settings__label">비밀번호</p>
            <p className="settings__description">
              {account?.username ? `${account.username} 계정의 ` : ''}비밀번호를 바꾸면 다른 기기는 로그아웃돼요.
            </p>
          </div>
          <button
            type="button"
            className="account__secondary-btn"
            aria-label="비밀번호 변경"
            onClick={() => setIsPasswordOpen(true)}
          >
            변경
          </button>
        </div>
        {passwordSheet.mounted && (
          <AccountSheet
            title="비밀번호 변경"
            closing={passwordSheet.closing}
            closeOnBackdrop={false}
            onClose={cancelPasswordChange}
          >
            <form className="account__form" onSubmit={handleChangePassword}>
              <label className="account__field">
                <span>현재 비밀번호</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  autoFocus
                  value={passwordForm.currentPassword}
                  onChange={(event) => setPasswordForm((prev) => ({ ...prev, currentPassword: event.target.value }))}
                />
              </label>
              <label className="account__field">
                <span>새 비밀번호</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  placeholder="영문과 숫자를 포함해 8자 이상"
                  value={passwordForm.newPassword}
                  onChange={(event) => setPasswordForm((prev) => ({ ...prev, newPassword: event.target.value }))}
                />
              </label>
              <label className="account__field">
                <span>새 비밀번호 확인</span>
                <input
                  type="password"
                  autoComplete="new-password"
                  value={passwordForm.confirmPassword}
                  onChange={(event) => setPasswordForm((prev) => ({ ...prev, confirmPassword: event.target.value }))}
                />
              </label>
              {passwordError && (
                <p className="account__error" role="alert">
                  {passwordError}
                </p>
              )}
              <div className="account__actions">
                <button
                  type="button"
                  className="account__secondary-btn"
                  onClick={cancelPasswordChange}
                  aria-disabled={isChangingPassword || undefined}
                >
                  취소
                </button>
                <button type="submit" className="account__primary-btn" aria-disabled={isChangingPassword || undefined}>
                  {isChangingPassword ? '바꾸는 중...' : '비밀번호 바꾸기'}
                </button>
              </div>
            </form>
          </AccountSheet>
        )}
      </div>
    )
  }

  /** 본인 확인. 누를 수 있는 제공자의 이름을 말한다. 하나도 없으면 지금은 할 수 없다고만 알린다. */
  const renderReauth = (member: AccountInfo) => {
    const names = joinProviderNames(reauthProviders(member, enabledProviders(SOCIAL_PROVIDERS)))
    if (!names) {
      const linked = loginNames(member)
      return (
        <p className="settings__description">
          탈퇴하려면 {linked}로 다시 로그인해야 하는데, 지금은 {linked}로 로그인할 수 없어요.
        </p>
      )
    }
    return (
      <div className="account__reauth">
        <p className="settings__description">
          본인 확인을 위해 {names}로 다시 로그인한 뒤 10분 안에 탈퇴할 수 있어요.
        </p>
        <ReauthButtons
          account={member}
          busyProvider={reauthentication.busyProvider}
          onStart={reauthentication.start}
        />
        {reauthError && (
          <p className="account__error" role="alert">
            {reauthError}
          </p>
        )}
      </div>
    )
  }

  const renderWithdrawal = () => (
    <div className="settings__row account__block">
      <div className="account__block-header">
        <div>
          <p className="settings__label">회원 탈퇴</p>
          <p className="settings__description">계정과 모든 데이터를 지워요. 되돌릴 수 없어요.</p>
        </div>
        <button
          type="button"
          className="account__danger-outline-btn"
          onClick={() => setIsWithdrawalOpen(true)}
          disabled={isLoading || Boolean(error)}
        >
          탈퇴
        </button>
      </div>
      {withdrawalSheet.mounted && (
        <AccountSheet
          title="회원 탈퇴"
          closing={withdrawalSheet.closing}
          closeOnBackdrop={false}
          onClose={closeWithdrawal}
        >
          <form className="account__form" onSubmit={handleWithdraw}>
            <div
              ref={focusOnMount}
              className="account__notice"
              role="group"
              aria-labelledby="withdrawal-notice"
              tabIndex={-1}
            >
              <p id="withdrawal-notice">탈퇴하면 아래 데이터가 바로 지워지고 복구할 수 없어요.</p>
              <ul>
                {WITHDRAWAL_DELETES.map((item) => (
                  <li key={item}>{item}</li>
                ))}
              </ul>
            </div>
            {isPasswordless ? (
              renderReauth(account)
            ) : (
              <label className="account__field">
                <span>비밀번호</span>
                <input
                  type="password"
                  autoComplete="current-password"
                  value={withdrawalPassword}
                  onChange={(event) => setWithdrawalPassword(event.target.value)}
                />
              </label>
            )}
            <label className="account__field">
              <span>
                확인을 위해 <strong>{WITHDRAWAL_CONFIRMATION}</strong>를 입력해 주세요
              </span>
              <input
                value={confirmation}
                onChange={(event) => setConfirmation(event.target.value)}
                placeholder={WITHDRAWAL_CONFIRMATION}
                autoComplete="off"
              />
            </label>
            {withdrawalError && (
              <p className="account__error" role="alert">
                {withdrawalError}
              </p>
            )}
            <div className="account__actions">
              <button
                type="button"
                className="account__secondary-btn"
                onClick={closeWithdrawal}
                aria-disabled={isWithdrawing || undefined}
              >
                취소
              </button>
              {/* 보내는 동안이나 실패해 비밀번호를 지웠을 때 disabled로 막으면 포커스를 잃는다. 막힌 것은 aria-disabled로 알린다. */}
              <button
                type="submit"
                className="account__danger-btn"
                aria-disabled={!canSubmitWithdrawal || isWithdrawing || undefined}
              >
                {isWithdrawing ? '탈퇴하는 중...' : '탈퇴하기'}
              </button>
            </div>
          </form>
        </AccountSheet>
      )}
    </div>
  )

  return (
    <section className="settings__card account" aria-label="계정">
      <h2>계정</h2>
      {renderEmailRow()}
      {renderPasswordRow()}
      {account && <LoginMethodsSection account={account} onUnlinked={dropLoginMethod} refetch={refetch} />}
      <div className="settings__row settings__row--between">
        <div>
          <p className="settings__label">로그아웃</p>
          <p className="settings__description">이 기기의 로그인을 끝내요. 서버에서도 로그인 정보가 폐기돼요.</p>
        </div>
        <button type="button" className="account__secondary-btn" onClick={onLogout} disabled={isLoggingOut}>
          {isLoggingOut ? '로그아웃 중...' : '로그아웃'}
        </button>
      </div>
      {renderWithdrawal()}
    </section>
  )
}

export default AccountSection
