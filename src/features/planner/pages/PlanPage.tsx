import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import { useEffect, useMemo, useRef, useState } from 'react'
import { Link } from 'react-router-dom'
import { getRequestFailureMessage } from '@shared/api/errorMessage'
import { getTodayWithOffset } from '@shared/utils/datetime'
import { dispatchScheduleChanged } from '@shared/utils/events'
import { NUDGE_KEYS, readFlag, writeFlag } from '@shared/utils/safeStorage'
import { tabLinkClick } from '@shared/routing/viewTransitionNavigation'
import { usePresence } from '@shared/motion/usePresence'
import { useTimePreferences } from '@contexts/TimePreferencesContext'
import { useToast } from '@contexts/ToastContext'
import { useScheduleCache } from '@contexts/ScheduleCacheContext'
import { fetchRoutines } from '@features/routines/api/routines'
import {
  fetchTimeCalibration,
  updateTimeCalibration,
} from '@features/calibration/api/calibration'
import type { TimeCalibrationResponse } from '@features/calibration/types/calibration'
import { hasUsableFactor } from '@features/calibration/utils/calibrationView'
import DayReplanningPanel from '../components/DayReplanningPanel'
import './PlanPage.css'

/**
 * 하루 계획 탭: 오늘 일정 자동 배치. 오늘만 다루고 URL 파라미터를 읽지 않는다.
 * 스페이스와 상관없는 내 화면이라 고른 스페이스·프로젝트를 쓰지 않는다.
 */
const PlanPage = () => {
  const { offsetMinutes, zoneId } = useTimePreferences()
  const { addToast } = useToast()
  const { invalidateSchedules } = useScheduleCache()
  const today = useMemo(
    () => getTodayWithOffset(offsetMinutes).format('YYYY-MM-DD'),
    [offsetMinutes],
  )

  /** 등록한 생활 시간 수. 모르면(불러오기 실패) null이고 안내 카드를 띄우지 않는다 */
  const [routineCount, setRoutineCount] = useState<number | null>(null)
  /** ADR-0018: the persisted server setting is authoritative; no automatic opt-in. */
  const [calibration, setCalibration] =
    useState<TimeCalibrationResponse | null>(null)
  const [isUpdatingCalibration, setIsUpdatingCalibration] = useState(false)
  const [isLoadingCalibration, setIsLoadingCalibration] = useState(true)
  const [calibrationError, setCalibrationError] = useState<string | null>(null)
  const [calibrationRetryValue, setCalibrationRetryValue] = useState<
    boolean | null
  >(null)
  const [calibrationRefresh, setCalibrationRefresh] = useState(0)
  /**
   * 저장한 보정 변경 횟수. 미리보기는 보정 설정까지 담아 만들어져서 설정이 바뀌면 그대로 적용할 수 없다(서버가 거절한다).
   * 패널 key에 넣어, 저장되면 화면의 미리보기를 지우고 새 미리보기를 받게 한다.
   */
  const [calibrationRevision, setCalibrationRevision] = useState(0)
  /** 패널이 보정 변경으로 다시 마운트돼도 회원이 넣은 "시작까지 여유"는 이어 간다. */
  const [replanDelay, setReplanDelay] = useState('0')
  /** 패널이 적용·시각 고정을 저장하는 중이다. 그동안 보정 설정을 바꾸지 못한다(미리보기와 저장이 엇갈린다). */
  const [replanBusy, setReplanBusy] = useState(false)
  const calibrationRequest = useRef(0)
  const calibrationMutation = useRef(false)
  /** 설정을 한 번 받았으면, 다시 확인하는 동안에도 그 값을 보여 주고 조작할 수 있게 둔다 */
  const hasCalibration = useRef(false)
  const [dismissed, setDismissed] = useState(() => ({
    calibrationCard: readFlag(NUDGE_KEYS.planCalibrationCardDismissed),
    routinesCard: readFlag(NUDGE_KEYS.planRoutinesCardDismissed),
  }))

  const dismiss = (name: keyof typeof dismissed, key: string) => {
    writeFlag(key)
    setDismissed((prev) => ({ ...prev, [name]: true }))
  }

  useEffect(() => {
    let cancelled = false
    fetchRoutines()
      .then((response) => {
        if (!cancelled) setRoutineCount(response?.routines?.length ?? 0)
      })
      .catch(() => {
        if (!cancelled) setRoutineCount(null)
      })
    return () => {
      cancelled = true
    }
  }, [])

  useEffect(() => {
    let cancelled = false
    const requestId = ++calibrationRequest.current
    const background = hasCalibration.current
    const load = async () => {
      if (!background) {
        setIsLoadingCalibration(true)
        setCalibrationError(null)
        setCalibrationRetryValue(null)
      }
      try {
        const response = await fetchTimeCalibration()
        if (!cancelled && requestId === calibrationRequest.current) {
          hasCalibration.current = Boolean(response)
          setCalibration(response ?? null)
          setCalibrationError(null)
          setCalibrationRetryValue(null)
        }
      } catch (err) {
        if (!cancelled && requestId === calibrationRequest.current) {
          // 다시 확인하다 실패하면 마지막으로 받은 설정을 그대로 두고 오류만 알린다.
          if (!background) setCalibration(null)
          setCalibrationRetryValue(null)
          setCalibrationError(
            getRequestFailureMessage(
              err,
              '보정 설정을 불러오지 못했어요.',
            ),
          )
        }
      } finally {
        if (!cancelled && requestId === calibrationRequest.current)
          setIsLoadingCalibration(false)
      }
    }
    void load()
    return () => {
      cancelled = true
    }
  }, [calibrationRefresh])

  const changeCalibration = async (enabled: boolean) => {
    if (calibrationMutation.current || isLoadingCalibration || replanBusy) return
    calibrationMutation.current = true
    ++calibrationRequest.current
    setIsUpdatingCalibration(true)
    setCalibrationError(null)
    setCalibrationRetryValue(null)
    try {
      const saved = await updateTimeCalibration(enabled)
      hasCalibration.current = Boolean(saved)
      setCalibration(saved)
      setCalibrationRevision((value) => value + 1)
      addToast(
        enabled
          ? '기록 기반 보정을 켰어요. 새 미리보기를 받아 주세요.'
          : '기록 기반 보정을 껐어요. 새 미리보기를 받아 주세요.',
        'success',
      )
    } catch (err) {
      setCalibrationError(
        getRequestFailureMessage(
          err,
          '보정 설정을 저장하지 못했어요.',
        ),
      )
      setCalibrationRetryValue(enabled)
    } finally {
      calibrationMutation.current = false
      setIsUpdatingCalibration(false)
    }
  }

  const calibrationNudge = usePresence(
    Boolean(
      calibration?.enabled === false &&
        hasUsableFactor(calibration) &&
        !dismissed.calibrationCard,
    ),
  )
  const routinesNudge = usePresence(
    routineCount === 0 && !dismissed.routinesCard,
  )

  return (
    <section className="plan-page">
      <header className="plan-page__header">
        <p className="plan-page__eyebrow">하루 계획</p>
        <h1 className="plan-page__title">오늘 일정 자동 배치</h1>
        <p className="plan-page__description">
          오늘 시작 전 일정을 지금부터 빈 시간으로 앞당겨 다시 놓아요. 시각
          고정이 켜진 일정은 그대로예요.
        </p>
        <Link
          to="/app/deadline-risk"
          onClick={tabLinkClick('/app/deadline-risk')}
        >
          마감 전에 시간이 충분한지 예보 보기
        </Link>
      </header>

      <div
        className="plan-page__controls"
        data-onboarding-anchor="plan.controls"
      >
        <DayReplanningPanel
          key={`${today}@${zoneId}#${calibrationRevision}`}
          date={today}
          zoneId={zoneId}
          disabled={isUpdatingCalibration}
          initialDelay={replanDelay}
          onDelayChange={setReplanDelay}
          onBusyChange={setReplanBusy}
          onApplied={(ids, reason) => {
            invalidateSchedules(ids)
            ids.forEach((scheduleId) =>
              dispatchScheduleChanged({ scheduleId, reason }),
            )
          }}
        />
      </div>

      <section
        className="plan-page__calibration-option"
        aria-busy={isLoadingCalibration || isUpdatingCalibration}
      >
        <div className="plan-page__calibration-option-head">
          <label htmlFor="plan-calibration-enabled">
            <input
              id="plan-calibration-enabled"
              type="checkbox"
              checked={calibration?.enabled ?? false}
              disabled={
                !calibration ||
                isLoadingCalibration ||
                isUpdatingCalibration ||
                replanBusy
              }
              aria-describedby="plan-calibration-description"
              onChange={(event) => void changeCalibration(event.target.checked)}
            />
            <span>기록 기반 보정</span>
          </label>
          <span className="plan-page__calibration-state" role="status">
            {isUpdatingCalibration
              ? '저장 중…'
              : isLoadingCalibration
                ? '설정 확인 중…'
                : calibration
                  ? calibration.enabled
                    ? '켜짐'
                    : '꺼짐 · 기본값'
                  : '설정 확인 필요'}
          </span>
        </div>
        <p id="plan-calibration-description">
          최근 {calibration?.windowDays ?? 90}일의 유효한 실행 기록이{' '}
          {calibration?.minSamples ?? 5}개 이상 쌓이면 다시 놓는 일정의 길이를
          보정합니다. 작업에 입력한 예상 시간 자체는 바꾸지 않습니다.
        </p>
        {calibration?.enabled &&
          !hasUsableFactor(calibration) &&
          !isLoadingCalibration && (
            <p className="plan-page__hint">
              아직 기록이 부족해 현재는 기본 예상 시간을 사용해요.
            </p>
          )}
        <p className="plan-page__hint">
          설정을 바꾸면 화면의 미리보기를 지워요. 새 미리보기를 받아 주세요.
        </p>
        {calibrationError && (
          <div className="plan-page__calibration-error" role="alert">
            <span>{calibrationError}</span>
            <button
              type="button"
              disabled={
                isLoadingCalibration || isUpdatingCalibration || replanBusy
              }
              onClick={() => {
                if (calibrationRetryValue === null)
                  setCalibrationRefresh((value) => value + 1)
                else void changeCalibration(calibrationRetryValue)
              }}
            >
              다시 시도
            </button>
          </div>
        )}
      </section>

      {(calibrationNudge.mounted || routinesNudge.mounted) && (
        <div className="plan-page__content">
          {calibrationNudge.mounted && (
            <div
              className="plan-page__nudge"
              role="note"
              data-state={calibrationNudge.closing ? 'closing' : undefined}
              inert={calibrationNudge.closing || undefined}
            >
              <p>
                <WorkspaceIcon name="clock" /> 지난 기록으로 보면 예상과 실제
                걸린 시간이 달라요. 보정하면 다시 놓는 일정의 길이를 기록에
                맞춰요.
              </p>
              <div className="plan-page__nudge-actions">
                <button
                  type="button"
                  onClick={() => void changeCalibration(true)}
                  disabled={
                    isUpdatingCalibration || isLoadingCalibration || replanBusy
                  }
                >
                  {isUpdatingCalibration ? '저장 중...' : '보정 적용하기'}
                </button>
                <Link
                  to="/app/statistics"
                  onClick={tabLinkClick('/app/statistics')}
                >
                  주간 리뷰 보기
                </Link>
                <button
                  type="button"
                  aria-label="보정 안내 닫기"
                  onClick={() =>
                    dismiss(
                      'calibrationCard',
                      NUDGE_KEYS.planCalibrationCardDismissed,
                    )
                  }
                >
                  <WorkspaceIcon name="close" />
                </button>
              </div>
            </div>
          )}

          {routinesNudge.mounted && (
            <div
              className="plan-page__nudge"
              role="note"
              data-state={routinesNudge.closing ? 'closing' : undefined}
              inert={routinesNudge.closing || undefined}
            >
              <p>
                <span aria-hidden>
                  <WorkspaceIcon name="meal" />
                  <WorkspaceIcon name="moon" />{' '}
                </span>
                식사·수면 시간을 알려 주시면 그 시간은 비워 두고 배치해요.
              </p>
              <div className="plan-page__nudge-actions">
                <Link
                  to="/app/settings/routines"
                  onClick={tabLinkClick('/app/settings/routines')}
                >
                  생활 시간 설정하기
                </Link>
                <button
                  type="button"
                  aria-label="생활 시간 안내 닫기"
                  onClick={() =>
                    dismiss('routinesCard', NUDGE_KEYS.planRoutinesCardDismissed)
                  }
                >
                  <WorkspaceIcon name="close" />
                </button>
              </div>
            </div>
          )}
        </div>
      )}
    </section>
  )
}

export default PlanPage
