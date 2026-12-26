import { useId, useState } from 'react'
import { createPortal } from 'react-dom'
import { currentTokenSubject } from '@features/auth/utils/currentTokenSubject'
import useAccount from '@features/settings/hooks/useAccount'
import Modal from '@shared/components/common/Modal'
import { usePresence } from '@shared/motion/usePresence'
import { PRIVACY_CHANGES_AT } from '../documents'
import { useStartupSettled } from '../hooks/useStartupSettled'
import { isPrivacyChangeNoticePeriod, isPrivacyChangeSeen, markPrivacyChangeSeen } from '../privacyChange'
import { isTermsPromptClosed, needsTermsAgreement } from '../termsPrompt'
import LegalLink from './LegalLink'
import '@shared/components/common/ConfirmDialog.css'
import './legal.css'

/** 처리방침이 바뀌는 것을 회원마다 한 번 알린다. 앱 셸에 한 번만 두고, 약관 동의 창과 겹치지 않게 그 뒤에 띄운다. */
const PrivacyChangeHost = ({ pathname }: { pathname: string }) => {
  const { account } = useAccount()
  const isSettled = useStartupSettled(pathname)
  const [now] = useState(() => Date.now())
  const [isSeen, setIsSeen] = useState(() => isPrivacyChangeSeen(currentTokenSubject()))
  const asksTerms = needsTermsAgreement(account) && !isTermsPromptClosed(currentTokenSubject())
  const isDue = account !== null && !account.emailRequired && !asksTerms && isPrivacyChangeNoticePeriod(now)
  const presence = usePresence(isSettled && !isSeen && isDue)
  const titleId = useId()
  const bodyId = useId()

  const close = () => {
    markPrivacyChangeSeen(currentTokenSubject())
    setIsSeen(true)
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
      onClose={close}
    >
      <h2 id={titleId}>개인정보처리방침이 {now < PRIVACY_CHANGES_AT ? '바뀌어요' : '바뀌었어요'}</h2>
      <p id={bodyId} className="confirm-dialog__lead terms-prompt__lead">
        2026년 12월 26일부터 AI 기능이 외부 AI 제공자(Anthropic)에게 보내는 내용에 프로젝트의 이름·성과·계획이 더해져요.
        함께 쓰는 스페이스에서는 다른 회원이 AI 기능을 쓸 때도 스페이스의 목적과 프로젝트에 쓴 글을 보낼 수 있어요.{' '}
        <LegalLink to="/privacy/2026-12-26">새 방침 보기</LegalLink>
      </p>
      <div className="confirm-dialog__actions terms-prompt__actions">
        <button type="button" className="workspace-button workspace-button--primary" onClick={close}>
          확인
        </button>
      </div>
    </Modal>,
    document.querySelector('.workspace-theme') ?? document.body,
  )
}

export default PrivacyChangeHost
