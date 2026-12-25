import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { isNativeShell } from '@shared/native/nativeShell'
import { accountStorageKey, readText, STORAGE_KEYS, writeText } from '@shared/utils/safeStorage'
import type { DayOpeningToday } from './api/dayOpeningApi'
import { autoOpenNow, openedOnValue } from './model/today'

const openedKeyOf = (account: string) => accountStorageKey(STORAGE_KEYS.dayOpeningAutoOpenedOn, account)

/** 지금 오늘 화면에 있으면 하루 열기가 저절로 열리는지. */
export const willAutoOpen = (data: DayOpeningToday) => {
  const account = currentAccountScope()
  return autoOpenNow({
    eligible: data.autoOpen.eligible,
    enabled: readText(STORAGE_KEYS.dayOpeningAutoOpen) !== '0',
    nativeShell: isNativeShell(),
    openedOn: readText(openedKeyOf(account)),
    account,
    date: data.date,
  })
}

/** 오늘은 저절로 열었다. 하루에 한 번만 연다. */
export const markAutoOpened = (data: DayOpeningToday) => {
  const account = currentAccountScope()
  writeText(openedKeyOf(account), openedOnValue(account, data.date))
}
