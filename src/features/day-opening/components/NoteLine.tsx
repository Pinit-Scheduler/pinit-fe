import type { ReactNode } from 'react'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'

type NoteLineProps = {
  tone: 'info' | 'warn'
  title?: string
  children?: ReactNode
  role?: 'status' | 'alert'
  className?: string
}

/** 차분한 안내 줄. 틀렸거나 거절·주의일 때도 흔들지 않고 아이콘과 글로만 알린다. */
const NoteLine = ({ tone, title, children, role, className }: NoteLineProps) => (
  <div className={`day-opening-note day-opening-note--${tone}${className ? ` ${className}` : ''}`} role={role}>
    <WorkspaceIcon name={tone === 'info' ? 'info' : 'warning'} width={16} height={16} aria-hidden="true" />
    <div className="day-opening-note__text">
      {title && <b>{title}</b>}
      {children && <div className="day-opening-note__body">{children}</div>}
    </div>
  </div>
)

export default NoteLine
