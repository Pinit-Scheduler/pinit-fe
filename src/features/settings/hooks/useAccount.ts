import { useCallback } from 'react'
import useRevalidatingQuery from '@shared/hooks/useRevalidatingQuery'
import { fetchAccount, type AccountInfo } from '../api/account'
import { memberStore } from './memberStore'

type UseAccountReturn = {
  account: AccountInfo | null
  isLoading: boolean
  error: string | null
  refetch: () => void
  /** 해제한 로그인 수단을 바로 빼고 서버의 목록을 다시 읽는다. */
  dropLoginMethod: (provider: string) => void
}

/** 계정 정보. 마지막으로 받은 값이 있으면 바로 보여 주고, 다시 읽는 동안에도 그대로 둔다. */
const useAccount = (): UseAccountReturn => {
  const { data, error, isInitialLoading, isFetching, refetch, setData } = useRevalidatingQuery<AccountInfo | null>(
    'settings/account',
    fetchAccount,
    { store: memberStore, errorMessage: '계정 정보를 불러오지 못했어요.' },
  )
  const dropLoginMethod = useCallback(
    (provider: string) => {
      setData(
        (previous) =>
          previous && {
            ...previous,
            loginMethods: previous.loginMethods?.filter((method) => method.provider !== provider),
          },
      )
      refetch()
    },
    [refetch, setData],
  )
  const account = data ?? null
  // 보이던 계정 정보 없이 다시 시도하는 동안에는 지난 실패 대신 로딩을 보인다.
  const isRetrying = account === null && isFetching
  return {
    account,
    isLoading: isInitialLoading || isRetrying,
    error: isRetrying ? null : error,
    refetch,
    dropLoginMethod,
  }
}

export default useAccount
