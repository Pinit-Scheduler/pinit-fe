import { useEffect, useRef, useState } from 'react'

type ProjectNameLineProps = {
  name: string
  /** 지금 이름을 고쳐야 하는 이유(서버 문구). 괜찮으면 null. */
  error: string | null
  /** 검사를 기다리거나 만드는 동안 true. */
  disabled: boolean
  /** 받아들이면 null, 거부면 서버 문구, 확인하지 못했으면 undefined */
  onRename: (name: string) => Promise<string | null | undefined>
  /** 고치는 칸이 열리고 닫힐 때. 열려 있으면 저장하지 않은 이름이 있을 수 있다. 바뀌지 않는 함수를 준다. */
  onEditing?: (editing: boolean) => void
}

const ERROR_ID = 'split-project-name-error'

/**
 * 만들 프로젝트의 이름. 화면 제목을 겸하고 그 자리에서 고친다. 쓸 수 있는 이름인지는 서버 검사가 정한다.
 * 받아들이지 않은 이름은 칸에 그대로 두어 이어 고칠 수 있게 한다.
 */
export default function ProjectNameLine({
  name,
  error,
  disabled,
  onRename,
  onEditing,
}: ProjectNameLineProps) {
  const [text, setText] = useState<string | null>(null)
  const [refusal, setRefusal] = useState<string | null>(null)
  const editButton = useRef<HTMLButtonElement>(null)
  const wasEditing = useRef(false)
  const editing = text !== null
  // 칸이 닫히면 초점이 사라진다. 눌렀던 단추로 돌려준다.
  useEffect(() => {
    if (wasEditing.current && !editing) editButton.current?.focus()
    wasEditing.current = editing
  }, [editing])
  useEffect(() => {
    onEditing?.(editing)
    return () => onEditing?.(false)
  }, [editing, onEditing])
  // 칸을 막 열었으면 지금 이름을 고쳐야 하는 이유를 이어서 보인다.
  const reason = refusal ?? (text === name ? error : null)
  const close = () => {
    setText(null)
    setRefusal(null)
  }
  const save = async () => {
    if (text === null || disabled) return
    if (text.trim() === name) {
      close()
      return
    }
    const answer = await onRename(text)
    if (answer === null) close()
    else if (answer !== undefined) setRefusal(answer)
  }

  if (!editing)
    return (
      <>
        <div className="split-project">
          <h1 className="task-page__title">{name}</h1>
          <button
            ref={editButton}
            type="button"
            className="split-piece__edit"
            disabled={disabled}
            onClick={() => setText(name)}
          >
            이름 고치기
          </button>
        </div>
        {error && (
          <p className="split-piece__problem" role="alert">
            {error}
          </p>
        )}
      </>
    )
  return (
    <form
      className="split-project split-project--editing"
      onSubmit={(event) => {
        event.preventDefault()
        return save()
      }}
    >
      <input
        autoFocus
        type="text"
        value={text}
        readOnly={disabled}
        aria-label="만들 프로젝트의 이름"
        aria-invalid={reason !== null}
        aria-describedby={reason ? ERROR_ID : undefined}
        onChange={(event) => {
          setText(event.target.value)
          setRefusal(null)
        }}
        onKeyDown={(event) => {
          // 한글 조합 중의 Esc는 조합을 끝내는 데 쓰인다. 확인을 기다리는 동안 닫으면 취소한 이름이 뒤늦게 반영된다.
          if (event.key === 'Escape' && !event.nativeEvent.isComposing && !disabled) close()
        }}
      />
      <button type="button" className="workspace-button" disabled={disabled} onClick={close}>
        취소
      </button>
      <button
        type="submit"
        className="workspace-button workspace-button--primary"
        disabled={disabled}
      >
        저장
      </button>
      {reason && (
        <p id={ERROR_ID} className="split-piece__problem" role="alert">
          {reason}
        </p>
      )}
    </form>
  )
}
