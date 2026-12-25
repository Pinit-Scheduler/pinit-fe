import { useId, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { Modal } from '@shared/components/common'
import './AccountSheet.css'

type AccountSheetProps = {
  title: string
  lead?: string
  closing: boolean
  onClose: () => void
  /** 바깥을 눌러 닫을지. 여러 칸을 채우는 양식은 잘못 눌러 잃지 않게 끈다. */
  closeOnBackdrop?: boolean
  children: ReactNode
}

/** 계정 카드에서 비밀번호를 받는 창. 좁은 화면에서는 아래에서 올라오는 시트다. */
const AccountSheet = ({ title, lead, closing, onClose, closeOnBackdrop, children }: AccountSheetProps) => {
  const titleId = useId()
  const leadId = useId()
  return createPortal(
    <Modal
      sheet
      closing={closing}
      closeOnBackdrop={closeOnBackdrop}
      backdropClassName="confirm-dialog__backdrop account-sheet__backdrop"
      className="confirm-dialog account-sheet"
      labelledBy={titleId}
      describedBy={lead ? leadId : undefined}
      onClose={onClose}
    >
      <h2 id={titleId}>{title}</h2>
      {lead && (
        <p id={leadId} className="confirm-dialog__lead">
          {lead}
        </p>
      )}
      {children}
    </Modal>,
    // 보이는 영역의 높이(--workspace-viewport-*)는 .app-shell에 있다.
    document.querySelector('.app-shell') ?? document.body,
  )
}

export default AccountSheet
