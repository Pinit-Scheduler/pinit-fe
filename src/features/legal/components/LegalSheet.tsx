import { useId } from 'react'
import { createPortal } from 'react-dom'
import Modal from '@shared/components/common/Modal'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { LEGAL_DOCUMENTS, type LegalPath } from '../documents'
import LegalDocument from './LegalDocument'
import '@shared/routing/RouteSurface.css'

type LegalSheetProps = {
  path: LegalPath
  closing: boolean
  onClose: () => void
}

/** 핀잇 앱 안에서 지금 화면을 떠나지 않고 문서를 읽는 창. */
const LegalSheet = ({ path, closing, onClose }: LegalSheetProps) => {
  const titleId = useId()
  const text = LEGAL_DOCUMENTS[path]
  return createPortal(
    <Modal
      sheet
      closing={closing}
      onClose={onClose}
      labelledBy={titleId}
      backdropClassName="route-surface-backdrop legal-sheet__backdrop"
      className="route-surface"
    >
      <header className="route-surface__header">
        <h1 id={titleId}>{text.title}</h1>
        <button type="button" className="route-surface__close" onClick={onClose} aria-label="닫기">
          <WorkspaceIcon name="close" />
        </button>
      </header>
      <div className="route-surface__body">
        <LegalDocument document={text} />
      </div>
    </Modal>,
    document.querySelector('.workspace-theme') ?? document.body,
  )
}

export default LegalSheet
