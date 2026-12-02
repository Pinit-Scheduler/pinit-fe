import { useMemo, useState } from 'react'
import { getTodayWithOffset } from '@shared/utils/datetime'
import { parseDurationInput } from '@shared/utils/isoDuration'
import type { ScheduleFormValues } from '../types/schedule'
import { useTimePreferences } from '@contexts/TimePreferencesContext'

const buildDefaultDate = (offsetMinutes: number) => getTodayWithOffset(offsetMinutes).minute(0).second(0)

const createInitialValues = (offsetMinutes: number, overrides?: Partial<ScheduleFormValues>): ScheduleFormValues => {
  const base = buildDefaultDate(offsetMinutes)
  const defaultValues: ScheduleFormValues = {
    title: '',
    description: '',
    date: base.toDate(),
    scheduleType: 'DEEP_WORK',
    timePinned: false,
  }
  return { ...defaultValues, ...overrides }
}

type UseScheduleFormOptions = {
  initialValues?: Partial<ScheduleFormValues>
  /**
   * 시작 시각을 직접 바꾸면 시각 고정을 켠다. 기본은 켠다.
   * 반복 일정(반복 규칙을 켠 새 일정, 반복 회차 수정)에서는 토글이 없으므로 false로 두어 보이지 않는 고정을 만들지 않는다.
   */
  pinOnDateChange?: boolean
}

type UseScheduleFormReturn = {
  values: ScheduleFormValues
  errors: Partial<Record<keyof ScheduleFormValues, string>>
  isSubmitting: boolean
  onChange: <K extends keyof ScheduleFormValues>(key: K, value: ScheduleFormValues[K]) => void
  validate: () => boolean
  setSubmitting: (value: boolean) => void
  reset: (nextValues?: Partial<ScheduleFormValues>) => void
}

const useScheduleForm = ({ initialValues, pinOnDateChange = true }: UseScheduleFormOptions = {}): UseScheduleFormReturn => {
  const { offsetMinutes } = useTimePreferences()
  const baseOffset = useMemo(() => Number.isFinite(offsetMinutes) ? offsetMinutes : 0, [offsetMinutes])
  const [values, setValues] = useState<ScheduleFormValues>(() => createInitialValues(baseOffset, initialValues))
  const [errors, setErrors] = useState<Partial<Record<keyof ScheduleFormValues, string>>>({})
  const [isSubmitting, setIsSubmitting] = useState(false)

  const validate = () => {
    const nextErrors: Partial<Record<keyof ScheduleFormValues, string>> = {}
    if (!values.title.trim()) nextErrors.title = '제목을 입력해 주세요.'
    if (!values.description.trim()) nextErrors.description = '설명을 입력해 주세요.'
    const plannedDuration = parseDurationInput(values.plannedDurationMinutes ?? '')
    if (plannedDuration.kind === 'invalid') nextErrors.plannedDurationMinutes = plannedDuration.message
    setErrors(nextErrors)
    return Object.keys(nextErrors).length === 0
  }

  const onChange = <K extends keyof ScheduleFormValues>(key: K, value: ScheduleFormValues[K]) => {
    // 시작 시간을 사용자가 직접 바꾸면 같은 호출에서 시각 고정을 켠다. 미리 채운 값은 onChange를 거치지 않는다.
    setValues((prev) => ({ ...prev, [key]: value, ...(key === 'date' && pinOnDateChange ? { timePinned: true } : {}) }))
  }

  const reset = (nextValues?: Partial<ScheduleFormValues>) => {
    setValues(createInitialValues(baseOffset, nextValues))
    setErrors({})
  }

  return {
    values,
    errors,
    isSubmitting,
    onChange,
    validate,
    setSubmitting: setIsSubmitting,
    reset,
  }
}

export default useScheduleForm
