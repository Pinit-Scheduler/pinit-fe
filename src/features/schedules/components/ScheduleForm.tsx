import type { AllowedActions } from '@features/spaces/types'
import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import dayjs from 'dayjs'
import { useState, useId, useRef } from 'react'
import {
  useRouteSurfaceNavigation,
  RouteSurfaceActions,
} from '@shared/routing/RouteSurface'
import useScheduleForm from '../hooks/useScheduleForm'
import RecurrenceRuleFields from '@features/recurrence/components/RecurrenceRuleFields'
import {
  defaultRuleDraft,
  validateRuleDraft,
  type RuleDraft,
  type RuleDraftField,
} from '@features/recurrence/utils/recurrenceRules'
import { getTodayWithOffset, toDateKey } from '@shared/utils/datetime'
import type { ScheduleTaskType, ScheduleFormValues } from '../types/schedule'
import './ScheduleForm.css'
import { useTimePreferences } from '@contexts/TimePreferencesContext'

type ScheduleFormProps = {
  allowedActions?: AllowedActions
  initialValues?: Partial<ScheduleFormValues>
  /** rule은 "반복"을 켰을 때만 있다. 시작일은 시작 시간의 날짜다 */
  onSubmit: (
    values: ScheduleFormValues,
    rule?: RuleDraft | null,
  ) => Promise<void | boolean>
  submitLabel?: string
  /** 계획 길이 입력칸 아래 안내. 예: 새 일정은 "비워 두면 30분" */
  plannedDurationHint?: string
  /** 새 일정에서 "반복"(ADR-0019 FIXED)을 켤 수 있게 한다 */
  allowRecurrence?: boolean
  /** 반복 회차를 고치는 중이다. 자동 배치는 반복 일정을 늘 그대로 두므로 시각 고정 토글을 숨긴다 */
  recurring?: boolean
}

const scheduleTypeOptions: { value: ScheduleTaskType; label: string }[] = [
  { value: 'DEEP_WORK', label: '집중 작업' },
  { value: 'QUICK_TASK', label: '빠른 일정' },
  { value: 'ADMIN_TASK', label: '행정 작업' },
]

const formatDateTimeLocalValue = (value: Date, offsetMinutes: number) =>
  dayjs(value).utc().utcOffset(offsetMinutes).format('YYYY-MM-DDTHH:mm')

const parseDateTimeLocalValue = (value: string, offsetMinutes: number) =>
  dayjs(value).utcOffset(offsetMinutes, true).toDate()

/**
 * 일정 생성/수정 폼 컴포넌트
 * @param initialValues - 초기 값
 * @param onSubmit - 제출 핸들러
 * @param submitLabel - 제출 버튼 라벨
 * @constructor
 */
const ScheduleForm = ({
  initialValues,
  allowedActions,
  onSubmit,
  submitLabel = '일정 저장',
  plannedDurationHint,
  allowRecurrence,
  recurring = false,
}: ScheduleFormProps) => {
  const formId = useId()
  const submissionLock = useRef(false)
  const { close } = useRouteSurfaceNavigation()
  const [rule, setRule] = useState<RuleDraft | null>(null)
  // 반복 일정에는 시각 고정 토글이 없다. 시작 시각을 바꿔도 보이지 않는 고정을 켜지 않는다.
  const form = useScheduleForm({
    initialValues,
    pinOnDateChange: !recurring && rule === null,
  })
  const { offsetMinutes } = useTimePreferences()
  const [ruleErrors, setRuleErrors] = useState<
    Partial<Record<RuleDraftField, string>>
  >({})

  const handleSubmit = async (event: React.FormEvent) => {
    event.preventDefault()
    const valid = form.validate()
    const ruleWithStart = rule
      ? { ...rule, startDate: toDateKey(form.values.date) }
      : null
    const nextRuleErrors = ruleWithStart
      ? validateRuleDraft(
          ruleWithStart,
          getTodayWithOffset().format('YYYY-MM-DD'),
        )
      : {}
    setRuleErrors(nextRuleErrors)
    if (!valid || Object.keys(nextRuleErrors).length) {
      if (typeof requestAnimationFrame === 'function')
        requestAnimationFrame(() =>
          document
            .getElementById(formId)
            ?.querySelector<HTMLElement>('[aria-invalid="true"]')
            ?.focus(),
        )
      return
    }
    if (submissionLock.current) return
    submissionLock.current = true
    form.setSubmitting(true)
    try {
      const saved = await onSubmit(form.values, ruleWithStart)
      if (saved === false) return
      form.reset(initialValues)
      setRule(null)
    } catch (error) {
      console.error('일정 저장 중 오류가 발생했습니다.', error)
    } finally {
      submissionLock.current = false
      form.setSubmitting(false)
    }
  }

  return (
    <form id={formId} className="schedule-form" onSubmit={handleSubmit}>
      <label className="schedule-form__field">
        <span>일정 제목</span>
        <input
          id={`${formId}-title`}
          aria-invalid={Boolean(form.errors.title)}
          aria-describedby={
            form.errors.title ? `${formId}-title-error` : undefined
          }
          value={form.values.title}
          onChange={(event) => form.onChange('title', event.target.value)}
          placeholder="예: 마케팅 전략 미팅"
        />
        {form.errors.title && (
          <small id={`${formId}-title-error`}>{form.errors.title}</small>
        )}
      </label>

      <label className="schedule-form__field">
        <span>설명</span>
        <textarea
          id={`${formId}-description`}
          aria-invalid={Boolean(form.errors.description)}
          aria-describedby={
            form.errors.description ? `${formId}-description-error` : undefined
          }
          value={form.values.description}
          onChange={(event) => form.onChange('description', event.target.value)}
          placeholder="세부 설명을 입력해 주세요"
          rows={3}
        />
        {form.errors.description && (
          <small id={`${formId}-description-error`}>
            {form.errors.description}
          </small>
        )}
      </label>

      <label className="schedule-form__field">
        <span>일정 타입</span>
        <select
          value={form.values.scheduleType}
          onChange={(event) =>
            form.onChange(
              'scheduleType',
              event.target.value as ScheduleTaskType,
            )
          }
        >
          {scheduleTypeOptions.map((option) => (
            <option key={option.value} value={option.value}>
              {option.label}
            </option>
          ))}
        </select>
      </label>

      <label className="schedule-form__field">
        <span>시작 시간</span>
        <input
          type="datetime-local"
          value={formatDateTimeLocalValue(form.values.date, offsetMinutes)}
          onChange={(event) =>
            form.onChange(
              'date',
              parseDateTimeLocalValue(event.target.value, offsetMinutes),
            )
          }
        />
      </label>

      {/* 자동 배치는 반복 일정을 늘 그대로 둔다. 반복을 켜거나 반복 회차를 고칠 때는 고정이 하는 일이 없어 숨긴다. */}
      {!recurring && rule === null && (
        <div className="schedule-form__field schedule-form__pin">
          <span id={`${formId}-timePinned-label`} className="schedule-form__pin-label">
            <WorkspaceIcon name="pin" />
            시각 고정
          </span>
          <button
            type="button"
            id={`${formId}-timePinned`}
            className="schedule-form__pin-toggle"
            aria-pressed={form.values.timePinned}
            aria-labelledby={`${formId}-timePinned-label`}
            aria-describedby={`${formId}-timePinned-hint`}
            onClick={() => form.onChange('timePinned', !form.values.timePinned)}
          >
            {form.values.timePinned ? '켜짐' : '꺼짐'}
          </button>
          <small id={`${formId}-timePinned-hint`}>
            자동 배치가 옮기지 않아요. 시작 시각을 바꾸면 저절로 켜져요
          </small>
        </div>
      )}

      <label className="schedule-form__field">
        <span>계획 길이 (분, 선택)</span>
        <input
          type="number"
          inputMode="numeric"
          min={5}
          max={1440}
          id={`${formId}-plannedDurationMinutes`}
          aria-invalid={Boolean(form.errors.plannedDurationMinutes)}
          aria-describedby={
            form.errors.plannedDurationMinutes
              ? `${formId}-plannedDurationMinutes-error`
              : undefined
          }
          value={form.values.plannedDurationMinutes ?? ''}
          onChange={(event) =>
            form.onChange('plannedDurationMinutes', event.target.value)
          }
          placeholder="예: 45"
        />
        {plannedDurationHint && (
          <p className="schedule-form__hint">{plannedDurationHint}</p>
        )}
        {form.errors.plannedDurationMinutes && (
          <small id={`${formId}-plannedDurationMinutes-error`}>
            {form.errors.plannedDurationMinutes}
          </small>
        )}
      </label>

      {allowRecurrence && (
        <div className="schedule-form__field">
          <label className="recurrence-toggle">
            <input
              type="checkbox"
              checked={rule !== null}
              onChange={(event) =>
                setRule(
                  event.target.checked
                    ? defaultRuleDraft(toDateKey(form.values.date))
                    : null,
                )
              }
            />
            <span>
              <WorkspaceIcon name="repeat" /> 반복
            </span>
          </label>
          {rule && (
            <>
              <RecurrenceRuleFields
                draft={rule}
                onChange={setRule}
                errors={ruleErrors}
                hideStartDate
              />
              <p className="schedule-form__hint">
                시작 시간의 날짜부터 정한 시각에 일정이 생겨요. 오늘부터 28일
                치를 먼저 만들고 이어서 만들어요.
              </p>
            </>
          )}
        </div>
      )}

      <RouteSurfaceActions className="schedule-form__actions">
        <button
          type="button"
          onClick={() => close('/app/schedules')}
          disabled={form.isSubmitting || allowedActions?.edit === false}
        >
          취소
        </button>
        <button
          type="submit"
          form={formId}
          className="is-primary"
          disabled={form.isSubmitting || allowedActions?.edit === false}
        >
          {form.isSubmitting ? '저장 중...' : submitLabel}
        </button>
      </RouteSurfaceActions>
    </form>
  )
}

export default ScheduleForm
