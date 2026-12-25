import { useEffect, useRef } from 'react'
import { useLocation, useNavigate } from 'react-router-dom'
import { useToast } from '@contexts/ToastContext'
import { PROVIDER_NAMES } from '@features/auth/utils/providers'
import { readSettingsResult } from '@features/auth/utils/socialResult'

/**
 * 연결을 마치고 돌아온 주소의 결과(`?linked=`, `?error=`)를 한 번 알리고 주소에서 지운다.
 * 새로고침하거나 뒤로 와도 다시 알리지 않게 지금 기록을 바꿔 쓴다. 다른 검색 값은 남긴다.
 */
const useSettingsResult = () => {
  const { pathname, search, hash, state, key } = useLocation()
  const navigate = useNavigate()
  const { addToast } = useToast()
  // 개발 모드는 effect를 두 번 실행한다.
  const shownKey = useRef<string | null>(null)

  useEffect(() => {
    const params = new URLSearchParams(search)
    if ((!params.has('linked') && !params.has('error')) || shownKey.current === key) return
    shownKey.current = key
    const result = readSettingsResult(search)
    if (result?.kind === 'linked') addToast(`${PROVIDER_NAMES[result.provider]} 계정을 연결했어요.`, 'success')
    // 스스로 취소한 것은 오류가 아니다.
    if (result?.kind === 'error') addToast(result.message, params.get('error') === 'cancelled' ? 'info' : 'error')
    params.delete('linked')
    params.delete('error')
    navigate({ pathname, search: params.toString(), hash }, { replace: true, state })
  }, [addToast, hash, key, navigate, pathname, search, state])
}

export default useSettingsResult
