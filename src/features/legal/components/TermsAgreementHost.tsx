import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { currentTokenSubject } from '@features/auth/utils/currentTokenSubject'
import { willAutoOpen } from '@features/day-opening/autoOpen'
import { useDayOpeningToday } from '@features/day-opening/hooks/useDayOpeningToday'
import { DAY_OPENING_PATH } from '@features/day-opening/paths'
import { useOnboarding } from '@features/onboarding'
import useAccount from '@features/settings/hooks/useAccount'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import Modal from '@shared/components/common/Modal'
import { usePresence } from '@shared/motion/usePresence'
import { isNativeShell } from '@shared/native/nativeShell'
import { agreeToTerms } from '../api/termsAgreement'
import { closeTermsPrompt, isTermsPromptClosed, needsTermsAgreement } from '../termsPrompt'
import { TERMS_VERSION } from '../termsVersion'
import LegalLink from './LegalLink'
import '@shared/components/common/ConfirmDialog.css'
import './legal.css'

const TODAY_PATH = '/app/today'

/**
 * 앱을 열 때 저절로 뜨는 다른 것이 끝났는지. 둘러보기, 하루 열기, 약관 동의 순서다.
 * 오늘 화면에서는 하루 열기가 저절로 열릴지 정해질 때까지 기다린다.
 */
const useStartupSettled = (pathname: string) => {
  const onboarding = useOnboarding()
  const waitsForDayOpening = pathname === TODAY_PATH && !isNativeShell()
  const { data, error } = useDayOpeningToday(waitsForDayOpening)
  const touring =
    onboarding.isLoading || (onboarding.tourAvailable && (onboarding.response?.pendingTour.length ?? 0) > 0)
  if (touring || pathname === DAY_OPENING_PATH) return false
  if (!waitsForDayOpening) return true
  return data ? !willAutoOpen(data) : error !== null
}

/** 이미 가입한 회원에게 이용약관 동의를 한 번 묻는다. 앱 셸에 한 번만 둔다. 답하지 않아도 앱을 쓸 수 있다. */
const TermsAgreementHost = ({ pathname }: { pathname: string }) => {
  const { account, refetch } = useAccount()
  const isSettled = useStartupSettled(pathname)
  const [isClosed, setIsClosed] = useState(() => isTermsPromptClosed(currentTokenSubject()))
  const [isSaving, setIsSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const presence = usePresence(isSettled && !isClosed && needsTermsAgreement(account))
  const titleId = useId()
  const bodyId = useId()

  const close = () => {
    closeTermsPrompt(currentTokenSubject())
    setIsClosed(true)
  }

  const later = () => {
    if (!isSaving) close()
  }

  const agree = async () => {
    if (isSaving) return
    setIsSaving(true)
    setError(null)
    try {
      await agreeToTerms(TERMS_VERSION)
      close()
      refetch()
    } catch (failure) {
      setError(getRequestFailureMessage(failure, '동의를 저장하지 못했어요.'))
    } finally {
      setIsSaving(false)
    }
  }

  if (!presence.mounted) return null
  return createPortal(
    <Modal
      closing={presence.closing}
      backdropClassName="confirm-dialog__backdrop"
      className="confirm-dialog"
      labelledBy={titleId}
      describedBy={bodyId}
      closeOnBackdrop={false}
      onClose={later}
    >
      <h2 id={titleId}>이용약관이 생겼어요</h2>
      <p id={bodyId} className="confirm-dialog__lead terms-prompt__lead">
        <LegalLink to="/terms">이용약관</LegalLink>을 읽어 보고 동의해 주세요.{' '}
        <LegalLink to="/privacy">개인정보처리방침</LegalLink>도 볼 수 있어요.
      </p>
      {error && (
        <p className="terms-prompt__error" role="alert">
          {error}
        </p>
      )}
      {/* disabled로 막으면 방금 누른 버튼이 초점을 잃는다. */}
      <div className="confirm-dialog__actions terms-prompt__actions">
        <button type="button" className="workspace-button" onClick={later} aria-disabled={isSaving || undefined}>
          나중에
        </button>
        <button
          type="button"
          className="workspace-button workspace-button--primary"
          onClick={() => void agree()}
          aria-disabled={isSaving || undefined}
        >
          동의하기
        </button>
      </div>
    </Modal>,
    document.querySelector('.workspace-theme') ?? document.body,
  )
}

export default TermsAgreementHost
