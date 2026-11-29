import { useState } from 'react'
import SavedMark from '@shared/components/motion/SavedMark'
import { currentAccountScope } from '@shared/hooks/useRevalidatingQuery'
import { accountStorageKey, readText, STORAGE_KEYS, writeText } from '@shared/utils/safeStorage'
import useSavedFlash from '@features/settings/hooks/useSavedFlash'
import { LABELS } from '../model/labels'

const remove = (key: string) => {
  try {
    window.localStorage.removeItem(key)
  } catch {
    // 지우지 못해도 화면은 동작한다.
  }
}

/** 지금 계정의 거절 기억. 다른 계정의 거절은 보이지도 지우지도 않는다. */
const declinedKey = () => accountStorageKey(STORAGE_KEYS.dayOpeningAiDeclined, currentAccountScope())

/** 설정의 하루 열기 카드: 아침 자동 열기(이 기기에만), 이 계정이 거절한 AI 제안 동의를 다시 묻기. */
const DayOpeningSettingsCard = () => {
  const [autoOpen, setAutoOpen] = useState(() => readText(STORAGE_KEYS.dayOpeningAutoOpen) !== '0')
  const [declined, setDeclined] = useState(() => readText(declinedKey()) !== null)
  const { flash, isFlashing } = useSavedFlash()

  const toggle = () => {
    const next = !autoOpen
    writeText(STORAGE_KEYS.dayOpeningAutoOpen, next ? '1' : '0')
    setAutoOpen(next)
    flash('dayOpeningAutoOpen')
  }

  return (
    <section className="settings__card" aria-label={LABELS.settings.title}>
      <h2>{LABELS.settings.title}</h2>
      <div className="settings__row">
        <div>
          <p className="settings__label">{LABELS.settings.autoOpen}</p>
          <p className="settings__description">{LABELS.settings.autoOpenBody}</p>
        </div>
        <div className="settings__actions">
          <SavedMark visible={isFlashing('dayOpeningAutoOpen')} />
          <button
            type="button"
            className={['settings__toggle', autoOpen && 'is-active'].filter(Boolean).join(' ')}
            aria-pressed={autoOpen}
            aria-label={LABELS.settings.autoOpen}
            onClick={toggle}
          >
            <span />
          </button>
        </div>
      </div>
      {declined && (
        <div className="settings__row">
          <div>
            <p className="settings__label">{LABELS.settings.askAgain}</p>
            <p className="settings__description">{LABELS.settings.askAgainBody}</p>
          </div>
          <div className="settings__actions">
            <button
              type="button"
              className="workspace-button"
              style={{ whiteSpace: 'nowrap' }}
              onClick={() => {
                remove(declinedKey())
                setDeclined(false)
              }}
            >
              {LABELS.settings.askAgainCta}
            </button>
          </div>
        </div>
      )}
    </section>
  )
}

export default DayOpeningSettingsCard
