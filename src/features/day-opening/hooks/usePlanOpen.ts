import { useState, type Dispatch, type SetStateAction } from 'react'

/**
 * 폰(640px 미만)의 접이식 오늘 계획 줄을 펼쳤는지. 넓은 화면에서는 판이 늘 펼쳐 있어 이 값을 쓰지 않는다.
 * 마무리에 들어서면 늘 펼친다(처음 마친 날도, 다시 연 마친 날도). 그 밖에는 사용자가 정한 대로 둔다.
 */
export const usePlanOpen = (atFinish: boolean): [boolean, Dispatch<SetStateAction<boolean>>] => {
  const [open, setOpen] = useState(atFinish)
  const [wasFinish, setWasFinish] = useState(atFinish)
  if (atFinish !== wasFinish) {
    setWasFinish(atFinish)
    if (atFinish) setOpen(true)
  }
  return [open, setOpen]
}
