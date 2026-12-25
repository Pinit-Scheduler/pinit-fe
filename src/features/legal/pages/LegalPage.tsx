import { useEffect } from 'react'
import { Link } from 'react-router-dom'
import { useAuthPageScroll } from '@features/auth/hooks/useAuthPageLayout'
import LegalDocument from '../components/LegalDocument'
import { LEGAL_DOCUMENTS, type LegalPath } from '../documents'

/** 로그인하지 않아도 볼 수 있는 이용약관(/terms)과 개인정보 처리방침(/privacy). */
const LegalPage = ({ path }: { path: LegalPath }) => {
  const text = LEGAL_DOCUMENTS[path]
  useAuthPageScroll()

  useEffect(() => {
    const previous = document.title
    document.title = `${text.title} | Pinit`
    return () => {
      document.title = previous
    }
  }, [text.title])

  return (
    <div className="workspace-theme legal">
      <main className="legal__card">
        <Link to="/" className="legal__brand">
          <img src="/icons/icon.svg" alt="" />
          Pinit
        </Link>
        <h1>{text.title}</h1>
        <LegalDocument document={text} />
      </main>
    </div>
  )
}

export default LegalPage
