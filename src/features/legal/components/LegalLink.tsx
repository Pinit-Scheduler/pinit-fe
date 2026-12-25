import { useState, type MouseEvent, type ReactNode } from 'react'
import { isNativeShell } from '@shared/native/nativeShell'
import { usePresence } from '@shared/motion/usePresence'
import type { LegalPath } from '../documents'
import LegalSheet from './LegalSheet'

type LegalLinkProps = {
  to: LegalPath
  className?: string
  children: ReactNode
}

/**
 * 이용약관·개인정보 처리방침으로 가는 링크. 입력하던 내용을 잃지 않게 새 탭으로 연다.
 * 핀잇 앱의 WebView에는 탭이 없어 새 탭 링크가 지금 화면을 바꿔 버린다. 앱 안에서는 화면 위에 문서를 띄운다.
 */
const LegalLink = ({ to, className, children }: LegalLinkProps) => {
  const [isOpen, setIsOpen] = useState(false)
  const sheet = usePresence(isOpen)

  const openInApp = (event: MouseEvent) => {
    if (!isNativeShell()) return
    event.preventDefault()
    setIsOpen(true)
  }

  return (
    <>
      <a href={to} target="_blank" rel="noopener" className={className} onClick={openInApp}>
        {children}
      </a>
      {sheet.mounted && <LegalSheet path={to} closing={sheet.closing} onClose={() => setIsOpen(false)} />}
    </>
  )
}

export default LegalLink
