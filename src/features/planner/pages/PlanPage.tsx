import WorkspaceIcon from '@shared/components/common/WorkspaceIcon'
import StatusPanel from '@shared/components/common/StatusPanel'
import {
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from 'react'
import { Link, useSearchParams } from 'react-router-dom'
import dayjs from 'dayjs'
import { ApiError } from '@shared/api/httpClient'
import {
  getRequestFailureMessage,
  readFailureMessage,
} from '@shared/api/errorMessage'
import { getTodayWithOffset } from '@shared/utils/datetime'
import {
  dispatchScheduleChanged,
  dispatchTaskChanged,
} from '@shared/utils/events'
import {
  formatIsoDurationLabel,
  formatMinutesLabel,
  parseIsoDurationMinutes,
} from '@shared/utils/isoDuration'
import { NUDGE_KEYS, readFlag, writeFlag } from '@shared/utils/safeStorage'
import { useRouteSurfaceNavigation } from '@shared/routing/RouteSurface'
import { surfaceLinkClick } from '@shared/routing/linkClick'
import { tabLinkClick } from '@shared/routing/viewTransitionNavigation'
import {
  presenceProps,
  useListPresence,
} from '@shared/motion/useListPresence'
import { usePresence } from '@shared/motion/usePresence'
import { useTweenedNumber } from '@shared/motion/useTweenedNumber'
import { MOTION_FLASH_MS, prefersReducedMotion } from '@shared/motion/tokens'
import { useTimePreferences } from '@contexts/TimePreferencesContext'
import { useToast } from '@contexts/ToastContext'
import { useScheduleCache } from '@contexts/ScheduleCacheContext'
import { scheduleTypeLabel } from '@constants/schedules'
import type {
  ScheduleResponse,
  ScheduleTaskType,
} from '@features/schedules/types/schedule'
import { fetchRoutines } from '@features/routines/api/routines'
import type { RoutineKind } from '@features/routines/types/routine'
import {
  KIND_LABEL,
  mealHintFor,
  routineName,
} from '@features/routines/utils/routineRules'
import {
  fetchTimeCalibration,
  updateTimeCalibration,
} from '@features/calibration/api/calibration'
import type { TimeCalibrationResponse } from '@features/calibration/types/calibration'
import {
  blockCalibrationNote,
  hasUsableFactor,
} from '@features/calibration/utils/calibrationView'
import { plannedMinutesFor, readFocus } from '@features/day-opening/model/planFocus'
import { LABELS as DAY_OPENING_LABELS, planFocusBand } from '@features/day-opening/model/labels'
import { applyDayPlan } from '../api/plans'
import useDayPlan from '../hooks/useDayPlan'
import PlanTimeline from '../components/PlanTimeline'
import DayReplanningPanel from '../components/DayReplanningPanel'
import type { PlanTimelineItem } from '../components/PlanTimeline'
import type {
  DayPlanResponse,
  PlanApplyBlock,
  PlannedBlock,
} from '../types/plan'
import {
  MAX_APPLY_BLOCKS,
  findRoutineConflicts,
  mapRejectionsToBlocks,
  parsePlanRejections,
  unplacedReasonLabel,
  validatePlanSelection,
} from '../utils/planMapping'
import type {
  BlockIssue,
  RoutineSpan,
  SelectionObstacle,
} from '../utils/planMapping'
import { blocksPlacement, withCreatedSchedules } from '../utils/planData'
import { movedSuggestions, staggerIndex } from '../utils/planMotion'
import './PlanPage.css'

type DraftBlock = {
  expectedVersion?: number
  taskId: number
  title: string
  /** 제안이 정한 길이. 승인 전 수정할 수 없다 */
  durationMinutes: number
  mustTier: boolean
  selected: boolean
  /** datetime-local 값(YYYY-MM-DDTHH:mm), 계획 시간대 기준 */
  startLocal: string
  scheduleType: ScheduleTaskType
  suggestedStartLocal: string
  suggestedType: ScheduleTaskType
  /** ADR-0018: 보정으로 길이가 바뀌었으면 그 설명 */
  calibrationNote: string | null
  /** ADR-0019: 반복 작업의 회차인지 */
  recurring: boolean
  /** 이번 승인으로 일정이 됐다. 새 제안이 오면 목록에서 빠진다 */
  applied: boolean
}

type PlanDrafts = {
  /** 이 편집 상태를 만든 제안. 새 제안이 오면 편집 상태를 제안 그대로 되돌린다 */
  plan: DayPlanResponse | null
  planKey: string | null
  drafts: DraftBlock[]
  /** 다시 제안받은 뒤 시각이나 유형이 바뀐 블록, 또는 타임라인에서 고른 블록. 잠깐 강조한다 */
  flashed: ReadonlySet<number>
  /** 이 조건의 첫 제안이다. 블록이 차례로 들어온다 */
  arrival: boolean
}

const NO_IDS: ReadonlySet<number> = new Set()

const HORIZON_OPTIONS = [0, 1, 3, 7, 14, 30]
const DEFAULT_HORIZON_DAYS = 7
const SCHEDULE_TYPES = Object.keys(scheduleTypeLabel) as ScheduleTaskType[]
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/

/** 계획 시간대의 로컬 시각 문자열을 epoch ms로. 읽을 수 없으면 null */
const toMs = (localDateTime: string, zoneId: string): number | null => {
  if (!localDateTime) return null
  try {
    const parsed = dayjs.tz(localDateTime, zoneId)
    return parsed.isValid() ? parsed.valueOf() : null
  } catch {
    return null
  }
}

const toDraft = (block: PlannedBlock, zoneId: string): DraftBlock => {
  const startLocal = block.start.dateTime.slice(0, 16)
  const startMs = toMs(block.start.dateTime, block.start.zoneId || zoneId) ?? 0
  const endMs = toMs(block.end.dateTime, block.end.zoneId || zoneId) ?? startMs
  return {
    taskId: block.taskId,
    expectedVersion: block.expectedVersion,
    title: block.title,
    durationMinutes:
      parseIsoDurationMinutes(block.duration) ??
      Math.round((endMs - startMs) / 60000),
    mustTier: block.mustTier,
    selected: true,
    startLocal,
    scheduleType: block.scheduleType,
    suggestedStartLocal: startLocal,
    suggestedType: block.scheduleType,
    calibrationNote: blockCalibrationNote(block),
    recurring: Boolean(block.recurrenceSeriesId),
    applied: false,
  }
}

const stagger = (name: string, index: number) =>
  ({ [name]: index }) as CSSProperties

/**
 * The footer count and minutes. They glide when the selection changes while the footer is on
 * screen. The footer mounts with the first proposal of a request, so that value shows as is
 * instead of counting up from 0.
 */
const SelectionSummary = ({
  count,
  minutes,
}: {
  count: number
  minutes: number
}) => {
  const shownCount = Math.round(useTweenedNumber(count))
  const shownMinutes = Math.round(useTweenedNumber(minutes))
  return (
    <span>
      {shownCount}개 선택 · {formatMinutesLabel(shownMinutes)}
    </span>
  )
}

const scheduleSpan = (schedule: ScheduleResponse) => {
  const startMs = toMs(schedule.date.dateTime, schedule.date.zoneId)
  if (startMs === null) return null
  // 계획 길이를 모르는 응답이면 서버의 Task 없는 일정 기본값(30분)으로 그린다.
  const minutes = parseIsoDurationMinutes(schedule.plannedDuration) ?? 30
  return { startMs, endMs: startMs + minutes * 60000 }
}

const PlanPage = () => {
  const { offsetMinutes, zoneId } = useTimePreferences()
  const { addToast } = useToast()
  const { upsertSchedule, invalidateSchedules } = useScheduleCache()
  const { open } = useRouteSurfaceNavigation()
  const [searchParams, setSearchParams] = useSearchParams()
  const today = useMemo(
    () => getTodayWithOffset(offsetMinutes).format('YYYY-MM-DD'),
    [offsetMinutes],
  )

  const requestedDate = searchParams.get('date')
  const date =
    requestedDate && DATE_PATTERN.test(requestedDate) && requestedDate >= today
      ? requestedDate
      : today
  // 하루 열기의 "하루 계획에 배치하기"가 넘긴 고른 일(ADR-0038 §5). 오늘이고 두 값의 모양이 맞을 때만.
  const focus = date === today ? readFocus(searchParams) : null
  const showAllTasks = () => {
    const next = new URLSearchParams(searchParams)
    next.delete('taskIds')
    next.delete('minutes')
    setSearchParams(next, { replace: true })
  }
  const [horizonDays, setHorizonDays] = useState(DEFAULT_HORIZON_DAYS)
  // Routines and the calibration setting reload with the plan.
  const [refreshKey, setRefreshKey] = useState(0)
  const {
    plan,
    planKey,
    schedules,
    isLoading,
    isRefreshing,
    isInitialLoading,
    error,
    refetch: refetchPlan,
  } = useDayPlan({ date, zoneId, horizonDays, focus })
  const reload = () => {
    refetchPlan()
    setRefreshKey((key) => key + 1)
  }

  const [editing, setEditing] = useState<PlanDrafts>({
    plan: null,
    planKey: null,
    drafts: [],
    flashed: NO_IDS,
    arrival: false,
  })
  const [serverIssues, setServerIssues] = useState<
    Record<number, BlockIssue[]>
  >({})
  const [applyError, setApplyError] = useState<string | null>(null)
  const [isApplying, setIsApplying] = useState(false)
  /** 승인으로 만든 일정과 그 계획일 */
  const [created, setCreated] = useState<{
    date: string
    /** 승인한 제안. 이 제안이 화면에 있는 동안만 만든 일정을 타임라인과 겹침 검사에 더한다 */
    plan: DayPlanResponse
    schedules: ScheduleResponse[]
  } | null>(null)
  const [now, setNow] = useState(() => Date.now())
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
  const calibrationRequest = useRef(0)
  const calibrationMutation = useRef(false)
  /** 설정을 한 번 받았으면, 다시 확인하는 동안에도 그 값을 보여 주고 조작할 수 있게 둔다 */
  const hasCalibration = useRef(false)
  const [dismissed, setDismissed] = useState(() => ({
    calibrationCard: readFlag(NUDGE_KEYS.planCalibrationCardDismissed),
    routinesCard: readFlag(NUDGE_KEYS.planRoutinesCardDismissed),
    mealHint: readFlag(NUDGE_KEYS.planMealHintDismissed),
    windowHint: readFlag(NUDGE_KEYS.planWindowHintDismissed),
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
  }, [refreshKey])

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
  }, [refreshKey, calibrationRefresh])

  const changeCalibration = async (enabled: boolean) => {
    if (
      calibrationMutation.current ||
      isLoadingCalibration ||
      isApplying ||
      isLoading
    )
      return
    calibrationMutation.current = true
    ++calibrationRequest.current
    setIsUpdatingCalibration(true)
    setCalibrationError(null)
    setCalibrationRetryValue(null)
    try {
      const saved = await updateTimeCalibration(enabled)
      hasCalibration.current = Boolean(saved)
      setCalibration(saved)
      addToast(
        enabled
          ? '기록 기반 보정을 켰어요. 다시 제안해요.'
          : '기록 기반 보정을 껐어요. 기본 예상 시간으로 다시 제안해요.',
        'success',
      )
      reload()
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

  // 새 제안을 받으면 편집 상태를 제안 그대로 되돌린다. 렌더 중에 맞춰서, 새 제안과 지난
  // 블록이 한 번이라도 같이 그려지거나 빈 목록이 잠깐 보이는 일이 없게 한다.
  let current = editing
  if (editing.plan !== plan) {
    const nextDrafts = plan
      ? plan.blocks.map((block) => toDraft(block, plan.zoneId))
      : []
    const sameRequest =
      editing.plan !== null && plan !== null && editing.planKey === planKey
    current = {
      plan,
      planKey,
      drafts: nextDrafts,
      flashed: sameRequest
        ? movedSuggestions(editing.drafts, nextDrafts)
        : NO_IDS,
      arrival: plan !== null && !sameRequest,
    }
    setEditing(current)
    setServerIssues({})
    setApplyError(null)
  }
  const drafts = current.drafts
  const setDrafts = (update: (prev: DraftBlock[]) => DraftBlock[]) =>
    setEditing((prev) => ({ ...prev, drafts: update(prev.drafts) }))

  const flashed = current.flashed
  useEffect(() => {
    if (flashed.size === 0) return
    const timer = window.setTimeout(
      () =>
        setEditing((prev) =>
          prev.flashed === flashed ? { ...prev, flashed: NO_IDS } : prev,
        ),
      MOTION_FLASH_MS,
    )
    return () => window.clearTimeout(timer)
  }, [flashed])

  useEffect(() => {
    setCreated(null)
  }, [date])

  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 60_000)
    return () => window.clearInterval(timer)
  }, [])

  const planZoneId = plan?.zoneId ?? zoneId

  // 방금 승인해 만든 일정은 다시 불러오기 전에도 기존 일정으로 그리고 겹침 검사에 넣는다.
  // 다시 불러온 제안(또는 다른 조건의 제안)이 오면 서버가 읽은 일정만 쓴다.
  const knownSchedules = useMemo(
    () =>
      withCreatedSchedules(
        schedules,
        created && created.plan === plan ? created : null,
        plan?.date ?? null,
      ),
    [schedules, created, plan],
  )

  const obstacles = useMemo<SelectionObstacle[]>(
    () =>
      knownSchedules.flatMap((schedule) => {
        // 진행 중 일정의 점유(지금 + 남은 시간)는 서버만 정확히 안다. 승인할 때 서버가 검사한다.
        if (schedule.state === 'IN_PROGRESS') return []
        // 완료한 일정은 계획 시간이 남아 있어도 자리를 차지하지 않는다. 서버도 그 자리에 제안하고 승인한다.
        if (!blocksPlacement(schedule)) return []
        const span = scheduleSpan(schedule)
        return span ? [{ title: schedule.title, ...span }] : []
      }),
    [knownSchedules],
  )

  const draftSpans = useMemo(
    () =>
      drafts.map((draft) => {
        const startMs = toMs(draft.startLocal, planZoneId)
        return {
          draft,
          startMs,
          endMs:
            startMs === null ? null : startMs + draft.durationMinutes * 60000,
        }
      }),
    [drafts, planZoneId],
  )

  const selectedSpans = useMemo(
    () => draftSpans.filter(({ draft }) => draft.selected),
    [draftSpans],
  )

  const clientIssues = useMemo(
    () =>
      validatePlanSelection(
        selectedSpans.map(({ draft, startMs, endMs }) => ({
          taskId: draft.taskId,
          expectedVersion: draft.expectedVersion,
          title: draft.title,
          startMs,
          endMs,
        })),
        obstacles,
        now,
      ),
    [selectedSpans, obstacles, now],
  )

  // ADR-0016: 생활 시간 구간. 서버는 승인 때 검사하지 않으므로 겹치면 경고만 한다.
  const routineSpans = useMemo<
    (RoutineSpan & { key: string; kind: RoutineKind })[]
  >(
    () =>
      (plan?.routines ?? []).flatMap((routine, index) => {
        const startMs = toMs(routine.start.dateTime, routine.start.zoneId)
        const endMs = toMs(routine.end.dateTime, routine.end.zoneId)
        if (startMs === null || endMs === null) return []
        const name = routine.overridden
          ? `${routineName(routine)} · 날짜 예외`
          : routineName(routine)
        return [
          {
            key: `routine-${routine.routineId}-${index}`,
            kind: routine.kind,
            name,
            startMs,
            endMs,
          },
        ]
      }),
    [plan],
  )

  const routineWarnings = useMemo(
    () =>
      findRoutineConflicts(
        selectedSpans.map(({ draft, startMs, endMs }) => ({
          taskId: draft.taskId,
          expectedVersion: draft.expectedVersion,
          title: draft.title,
          startMs,
          endMs,
        })),
        routineSpans,
      ),
    [selectedSpans, routineSpans],
  )

  const registeredKinds = useMemo(
    () => new Set(routineSpans.map((routine) => routine.kind)),
    [routineSpans],
  )
  const planDayStartMs = plan
    ? toMs(`${plan.date}T00:00:00`, plan.zoneId)
    : null

  const selectedCount = selectedSpans.length
  const selectedMinutes = selectedSpans.reduce(
    (sum, { draft }) => sum + draft.durationMinutes,
    0,
  )
  const hasClientIssues = selectedSpans.some(
    ({ draft }) => (clientIssues[draft.taskId]?.length ?? 0) > 0,
  )
  const tooMany = selectedCount > MAX_APPLY_BLOCKS
  // 다시 불러오는 동안에는 승인하지 않는다. 화면의 제안이 이미 지난 제안일 수 있다.
  const canApply =
    selectedCount > 0 &&
    !hasClientIssues &&
    !tooMany &&
    !isApplying &&
    !isRefreshing

  const calibrationNudge = usePresence(
    Boolean(
      plan &&
        plan.calibrationApplied === false &&
        calibration?.enabled === false &&
        hasUsableFactor(calibration) &&
        !dismissed.calibrationCard,
    ),
  )
  const routinesNudge = usePresence(
    routineCount === 0 && !dismissed.routinesCard,
  )

  const draftRows = useListPresence(
    plan ? draftSpans : undefined,
    ({ draft }) => draft.taskId,
    { resetKey: planKey },
  )

  const updateDraft = (taskId: number, patch: Partial<DraftBlock>) => {
    setDrafts((prev) =>
      prev.map((draft) =>
        draft.taskId === taskId ? { ...draft, ...patch } : draft,
      ),
    )
    // 고친 블록의 지난 거부 사유는 지운다. 다시 승인하면 서버가 새로 판단한다.
    setServerIssues((prev) => {
      if (!prev[taskId]) return prev
      const next = { ...prev }
      delete next[taskId]
      return next
    })
  }

  const setAllSelected = (selected: boolean) => {
    setDrafts((prev) =>
      prev.map((draft) => (draft.applied ? draft : { ...draft, selected })),
    )
  }

  const handleDateChange = (value: string) => {
    if (!value) return
    if (value < today) {
      addToast('지난 날짜는 계획할 수 없어요.', 'error')
      return
    }
    setSearchParams(value === today ? {} : { date: value }, { replace: true })
  }

  const handleApply = async () => {
    if (!plan || !canApply) return
    const appliedPlan = plan
    const submitted = drafts.filter((draft) => draft.selected)
    const blocks: PlanApplyBlock[] = submitted.map((draft) => {
      const plannedMinutes = plannedMinutesFor(focus, draft.taskId)
      return {
        taskId: draft.taskId,
        expectedVersion: draft.expectedVersion,
        startTime: `${draft.startLocal}:00`,
        scheduleType: draft.scheduleType,
        ...(plannedMinutes !== undefined ? { plannedMinutes } : {}),
      }
    })
    setIsApplying(true)
    setApplyError(null)
    setServerIssues({})
    try {
      const response = await applyDayPlan({
        date: plan.date,
        zoneId: plan.zoneId,
        blocks,
      })
      const schedulesCreated = response?.schedules ?? []
      schedulesCreated.forEach((schedule) => {
        upsertSchedule(schedule)
        dispatchScheduleChanged({ schedule, reason: 'plan-applied' })
      })
      submitted.forEach((draft) =>
        dispatchTaskChanged({ taskId: draft.taskId, reason: 'plan-applied' }),
      )
      // 승인한 블록은 새 제안이 올 때까지 일정이 된 모습으로 남고, 다시 고를 수 없다.
      // 승인하는 동안 날짜·범위가 바뀌어 다른 제안이 들어왔다면 그 제안의 블록은 건드리지 않는다.
      const appliedIds = new Set(submitted.map((draft) => draft.taskId))
      setEditing((prev) =>
        prev.plan !== appliedPlan
          ? prev
          : {
              ...prev,
              drafts: prev.drafts.map((draft) =>
                appliedIds.has(draft.taskId)
                  ? { ...draft, selected: false, applied: true }
                  : draft,
              ),
            },
      )
      setCreated({
        date: appliedPlan.date,
        plan: appliedPlan,
        schedules: schedulesCreated,
      })
      addToast(`${schedulesCreated.length}개 일정을 만들었어요.`, 'success')
      reload()
    } catch (err) {
      const rejections =
        err instanceof ApiError && err.status === 409
          ? parsePlanRejections(err.data)
          : null
      if (rejections) {
        setServerIssues(
          mapRejectionsToBlocks(
            rejections,
            submitted.map((draft) => draft.taskId),
          ),
        )
        const message = readFailureMessage(err)
        setApplyError(
          message ??
            '일정은 하나도 만들어지지 않았어요. 표시된 블록을 고치거나 선택을 빼고 다시 승인해 주세요.',
        )
        addToast(
          message ?? '승인하지 못했어요. 표시된 블록을 확인해 주세요.',
          'error',
        )
      } else {
        const message = getRequestFailureMessage(err, '계획을 승인하지 못했어요.')
        setApplyError(message)
        addToast(message, 'error')
      }
    } finally {
      setIsApplying(false)
    }
  }

  const scrollToBlock = (key: string) => {
    document.getElementById(`plan-block-${key}`)?.scrollIntoView({
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
      block: 'center',
    })
    // 타임라인에서 고른 블록이 목록의 어느 줄인지 잠깐 강조한다.
    const taskId = Number(key)
    // The arrival ends here, so the row does not replay its entrance once the highlight is over.
    if (Number.isFinite(taskId))
      setEditing((prev) => ({
        ...prev,
        flashed: new Set([taskId]),
        arrival: false,
      }))
  }

  const windowStartMs = plan
    ? toMs(plan.window.start.dateTime, plan.window.start.zoneId)
    : null
  const windowEndMs = plan
    ? toMs(plan.window.end.dateTime, plan.window.end.zoneId)
    : null
  const isWindowEmpty =
    windowStartMs !== null &&
    windowEndMs !== null &&
    windowEndMs <= windowStartMs

  const timelineItems: PlanTimelineItem[] = [
    ...knownSchedules.flatMap((schedule) => {
      const span = scheduleSpan(schedule)
      return span
        ? [
            {
              key: `schedule-${schedule.id}`,
              kind: 'schedule' as const,
              title: schedule.title,
              done: !blocksPlacement(schedule),
              ...span,
            },
          ]
        : []
    }),
    ...draftSpans.flatMap(({ draft, startMs, endMs }) =>
      // 승인한 블록 자리에는 만든 일정이 들어선다.
      startMs === null || endMs === null || draft.applied
        ? []
        : [
            {
              key: String(draft.taskId),
              kind: 'block' as const,
              title: draft.title,
              startMs,
              endMs,
              selected: draft.selected,
              hasIssue:
                draft.selected &&
                ((clientIssues[draft.taskId]?.length ?? 0) > 0 ||
                  (serverIssues[draft.taskId]?.length ?? 0) > 0),
            },
          ],
    ),
    ...routineSpans.map((routine) => ({
      key: routine.key,
      kind: 'routine' as const,
      title: routine.name,
      startMs: routine.startMs,
      endMs: routine.endMs,
    })),
  ]

  const formatTime = (ms: number) => dayjs(ms).tz(planZoneId).format('HH:mm')
  // 시간창 끝이 다음 날이면(수면 기준 하루 전체, 자정을 넘는 취침) 00:00 대신 24:00 또는 "다음 날"로 적는다.
  const formatWindowEnd = (ms: number) => {
    const end = dayjs(ms).tz(planZoneId)
    if (!plan || end.format('YYYY-MM-DD') <= plan.date)
      return end.format('HH:mm')
    return end.format('HH:mm') === '00:00'
      ? '24:00'
      : `다음 날 ${end.format('HH:mm')}`
  }
  const formatDuration = (value: string) =>
    formatIsoDurationLabel(value) ?? value

  return (
    <section className="plan-page">
      <header className="plan-page__header">
        <p className="plan-page__eyebrow">하루 계획</p>
        <h1 className="plan-page__title">자동으로 하루 시간표 제안받기</h1>
        <p className="plan-page__description">
          마감·중요도·난이도·선후관계로 배치한 제안이에요. 고른 블록만 승인하면
          일정이 되고, 그 전에는 아무것도 저장되지 않아요.
        </p>
        <Link
          to="/app/deadline-risk"
          onClick={tabLinkClick('/app/deadline-risk')}
        >
          마감 전에 시간이 충분한지 예보 보기
        </Link>
      </header>

      {focus && (
        <div className="plan-page__focus" role="status">
          <p>{planFocusBand(focus.taskIds.length)}</p>
          <button type="button" className="plan-page__focus-reset" onClick={showAllTasks}>
            {DAY_OPENING_LABELS.plan.showAll}
          </button>
        </div>
      )}

      {date === today && (
        <DayReplanningPanel
          key={`${today}@${zoneId}`}
          date={today}
          zoneId={zoneId}
          disabled={isApplying || isUpdatingCalibration}
          onApplied={(ids) => {
            invalidateSchedules(ids)
            ids.forEach((scheduleId) => dispatchScheduleChanged({ scheduleId, reason: 'day-replanned' }))
            reload()
          }}
        />
      )}

      <div
        className="plan-page__controls"
        data-onboarding-anchor="plan.controls"
      >
        <label className="plan-page__control">
          <span>계획일</span>
          <input
            type="date"
            value={date}
            min={today}
            onChange={(event) => handleDateChange(event.target.value)}
          />
        </label>
        <label className="plan-page__control">
          <span>마감 범위</span>
          <select
            value={horizonDays}
            onChange={(event) => setHorizonDays(Number(event.target.value))}
          >
            {HORIZON_OPTIONS.map((days) => (
              <option key={days} value={days}>
                {days === 0 ? '계획일 마감까지' : `${days}일 안 마감`}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className="plan-page__refresh"
          onClick={reload}
          disabled={isLoading || isApplying || isUpdatingCalibration}
        >
          다시 제안받기
        </button>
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
                isApplying ||
                isLoading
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
          {calibration?.minSamples ?? 5}개 이상 쌓이면 제안 블록의 길이를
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
          설정을 바꾸면 현재 편집 중인 제안이 새 제안으로 바뀝니다.
        </p>
        {calibrationError && (
          <div className="plan-page__calibration-error" role="alert">
            <span>{calibrationError}</span>
            <button
              type="button"
              disabled={
                isLoadingCalibration ||
                isUpdatingCalibration ||
                isApplying ||
                isLoading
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
                걸린 시간이 달라요. 보정하면 블록 길이를 기록에 맞춰요.
              </p>
              <div className="plan-page__nudge-actions">
                <button
                  type="button"
                  onClick={() => void changeCalibration(true)}
                  disabled={
                    isUpdatingCalibration ||
                    isLoadingCalibration ||
                    isApplying ||
                    isLoading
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
              식사·수면 시간을 알려 주시면 그 시간은 비워 두고 계획해요.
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

        {created && (
          <div
            className="plan-page__banner plan-page__banner--success"
            role="status"
          >
            <p>
              <strong>{created.schedules.length}개 일정을 만들었어요.</strong>
            </p>
            <ul>
              {created.schedules.map((schedule) => {
                const span = scheduleSpan(schedule)
                return (
                  <li key={schedule.id}>
                    {schedule.title}
                    {span &&
                      ` · ${formatTime(span.startMs)}–${formatTime(span.endMs)}`}
                  </li>
                )
              })}
            </ul>
            <Link
              to={`/app/schedules?date=${created.date}`}
              onClick={tabLinkClick(`/app/schedules?date=${created.date}`)}
            >
              일정 탭에서 보기
            </Link>
          </div>
        )}

        {isInitialLoading ? (
          <StatusPanel variant="loading" title="계획을 만드는 중..." />
        ) : error && !plan ? (
          <div role="alert">
            <StatusPanel variant="error" title={error} />
          </div>
        ) : plan ? (
          <div
            className="plan-page__result"
            aria-busy={isLoading || undefined}
            data-arrive={current.arrival || undefined}
          >
            {error && (
              <p className="plan-page__refresh-error" role="alert">
                {error}
              </p>
            )}
            <section
              className="plan-page__section"
              style={stagger('--plan-order', 0)}
            >
              <h2>하루 목표</h2>
              <p className="plan-page__objective">
                목표 {formatDuration(plan.objective.dailyObjectiveWork)} · 기존
                일정 {formatDuration(plan.objective.existingTaskWork)} + 제안{' '}
                {formatDuration(plan.objective.plannedWork)} ={' '}
                <strong>{formatDuration(plan.objective.used)}</strong>
              </p>
              {windowStartMs !== null && windowEndMs !== null && (
                <p className="plan-page__hint">
                  {isWindowEmpty
                    ? plan.windowSource === 'SLEEP_ROUTINE'
                      ? '이 날은 남은 배치 가능 시간이 없어요.'
                      : '이 날은 남은 배치 가능 시간이 없어요. (기상~취침 시간이 지났어요)'
                    : `배치 가능 시간 ${formatTime(windowStartMs)}–${formatWindowEnd(windowEndMs)}`}
                  {plan.windowSource === 'SLEEP_ROUTINE' && ' · 수면 시간 기준'}
                </p>
              )}
              {plan.calibrationApplied && (
                <p className="plan-page__hint">
                  블록 길이에 내 예상 대비 실제 기록을 반영했어요 ·{' '}
                  <Link
                    to="/app/statistics"
                    onClick={tabLinkClick('/app/statistics')}
                  >
                    주간 리뷰에서 끄기
                  </Link>
                </p>
              )}
              {plan.windowSource === 'PROFILE' && !dismissed.windowHint && (
                <p className="plan-page__hint plan-page__hint--nudge">
                  기본값 07:00–23:00 ·{' '}
                  <Link
                    to="/app/settings/routines"
                    onClick={tabLinkClick('/app/settings/routines')}
                  >
                    수면 시간 설정하기
                  </Link>
                  <button
                    type="button"
                    className="plan-page__dismiss"
                    aria-label="시간창 안내 닫기"
                    onClick={() =>
                      dismiss('windowHint', NUDGE_KEYS.planWindowHintDismissed)
                    }
                  >
                    <WorkspaceIcon name="close" />
                  </button>
                </p>
              )}
            </section>

            {(timelineItems.length > 0 || !isWindowEmpty) &&
              windowStartMs !== null &&
              windowEndMs !== null && (
                <section
                  className="plan-page__section"
                  style={stagger('--plan-order', 1)}
                >
                  <h2>타임라인</h2>
                  <PlanTimeline
                    resetKey={planKey}
                    zoneId={planZoneId}
                    items={timelineItems}
                    windowStartMs={windowStartMs}
                    windowEndMs={windowEndMs}
                    onSelectBlock={scrollToBlock}
                  />
                </section>
              )}

            <section
              className="plan-page__section"
              style={stagger('--plan-order', 2)}
            >
              <div className="plan-page__section-head">
                <h2>제안 블록 ({drafts.length})</h2>
                {drafts.length > 0 && (
                  <div className="plan-page__bulk">
                    <button type="button" onClick={() => setAllSelected(true)}>
                      전체 선택
                    </button>
                    <button type="button" onClick={() => setAllSelected(false)}>
                      전체 해제
                    </button>
                  </div>
                )}
              </div>
              {draftRows.length === 0 ? (
                <p className="plan-page__placeholder">
                  제안할 블록이 없어요. 아직 일정이 없는 미완료 작업 중 마감이
                  범위 안에 있는 작업만 후보가 돼요.
                </p>
              ) : (
                <ul className="plan-page__blocks">
                  {draftRows.map(({ key, item, phase }, index) => {
                    const { draft, startMs, endMs } = item
                    const issues = draft.selected
                      ? [
                          ...(clientIssues[draft.taskId] ?? []),
                          ...(serverIssues[draft.taskId] ?? []),
                        ]
                      : (serverIssues[draft.taskId] ?? [])
                    const warnings = draft.selected
                      ? (routineWarnings[draft.taskId] ?? [])
                      : []
                    const mealHint =
                      !dismissed.mealHint &&
                      startMs !== null &&
                      endMs !== null &&
                      planDayStartMs !== null
                        ? mealHintFor(
                            (startMs - planDayStartMs) / 60000,
                            (endMs - planDayStartMs) / 60000,
                            registeredKinds,
                          )
                        : null
                    const isEdited =
                      draft.startLocal !== draft.suggestedStartLocal ||
                      draft.scheduleType !== draft.suggestedType
                    return (
                      <li
                        key={key}
                        id={
                          phase === 'exit'
                            ? undefined
                            : `plan-block-${draft.taskId}`
                        }
                        className={[
                          'plan-page__block',
                          draft.selected ? 'is-selected' : '',
                          draft.applied ? 'is-applied' : '',
                          issues.length > 0 ? 'has-issue' : '',
                        ]
                          .filter(Boolean)
                          .join(' ')}
                        style={stagger('--plan-stagger', staggerIndex(index))}
                        data-flash={
                          (phase !== 'exit' && flashed.has(draft.taskId)) ||
                          undefined
                        }
                        {...presenceProps(phase)}
                      >
                        <label className="plan-page__block-head">
                          <input
                            type="checkbox"
                            aria-label={`${draft.title} 승인에 포함`}
                            checked={draft.selected}
                            disabled={draft.applied}
                            onChange={(event) =>
                              updateDraft(draft.taskId, {
                                selected: event.target.checked,
                              })
                            }
                          />
                          <span className="plan-page__block-title">
                            <span
                              className="motion-strike"
                              data-done={draft.applied || undefined}
                            >
                              {draft.title}
                            </span>
                          </span>
                          {draft.recurring && (
                            <span
                              className="plan-page__badge"
                              title="반복 작업의 오늘 회차예요. 그날이 마감이에요"
                            >
                              <WorkspaceIcon name="repeat" /> 반복
                            </span>
                          )}
                          {draft.mustTier && (
                            <span
                              className="plan-page__badge plan-page__badge--must"
                              title="마감이 지났거나 계획일이 마감이에요"
                            >
                              필수
                            </span>
                          )}
                        </label>
                        <p className="plan-page__block-meta">
                          {startMs !== null && endMs !== null
                            ? `${formatTime(startMs)}–${formatTime(endMs)}`
                            : '시작 시각 미정'}{' '}
                          · {formatMinutesLabel(draft.durationMinutes)}
                          {isEdited && ' · 수정함'}
                        </p>
                        {draft.calibrationNote && (
                          <p className="plan-page__calibration">
                            {draft.calibrationNote}
                          </p>
                        )}
                        <div className="plan-page__block-fields">
                          <label>
                            <span>시작</span>
                            <input
                              type="datetime-local"
                              aria-label={`${draft.title} 시작 시각`}
                              value={draft.startLocal}
                              disabled={draft.applied}
                              onChange={(event) =>
                                updateDraft(draft.taskId, {
                                  startLocal: event.target.value,
                                })
                              }
                            />
                          </label>
                          <label>
                            <span>유형</span>
                            <select
                              aria-label={`${draft.title} 일정 유형`}
                              value={draft.scheduleType}
                              disabled={draft.applied}
                              onChange={(event) =>
                                updateDraft(draft.taskId, {
                                  scheduleType: event.target
                                    .value as ScheduleTaskType,
                                })
                              }
                            >
                              {SCHEDULE_TYPES.map((type) => (
                                <option key={type} value={type}>
                                  {scheduleTypeLabel[type]}
                                  {type === draft.suggestedType
                                    ? ' (제안)'
                                    : ''}
                                </option>
                              ))}
                            </select>
                          </label>
                          {isEdited && !draft.applied && (
                            <button
                              type="button"
                              className="plan-page__reset"
                              onClick={() =>
                                updateDraft(draft.taskId, {
                                  startLocal: draft.suggestedStartLocal,
                                  scheduleType: draft.suggestedType,
                                })
                              }
                            >
                              제안대로
                            </button>
                          )}
                        </div>
                        {warnings.length > 0 && (
                          <ul className="plan-page__issues plan-page__issues--warning">
                            {warnings.map((warning, index) => (
                              <li key={`warning-${index}`}>
                                {warning.message}
                              </li>
                            ))}
                          </ul>
                        )}
                        {mealHint && (
                          <p className="plan-page__meal-hint">
                            {KIND_LABEL[mealHint]}시간이에요.{' '}
                            {KIND_LABEL[mealHint]}을 등록하면 피해서 배치해요.{' '}
                            <Link
                              to="/app/settings/routines"
                              onClick={tabLinkClick('/app/settings/routines')}
                            >
                              등록하기
                            </Link>
                            <button
                              type="button"
                              className="plan-page__dismiss"
                              aria-label="식사 시간 안내 그만 보기"
                              onClick={() =>
                                dismiss(
                                  'mealHint',
                                  NUDGE_KEYS.planMealHintDismissed,
                                )
                              }
                            >
                              <WorkspaceIcon name="close" />
                            </button>
                          </p>
                        )}
                        {issues.length > 0 && (
                          <ul className="plan-page__issues" role="alert">
                            {issues.map((issue, index) => (
                              <li key={`${issue.reason ?? 'client'}-${index}`}>
                                {issue.message}
                                {issue.detail && <small>{issue.detail}</small>}
                              </li>
                            ))}
                          </ul>
                        )}
                      </li>
                    )
                  })}
                </ul>
              )}
            </section>

            <section
              className="plan-page__section"
              style={stagger('--plan-order', 3)}
            >
              <h2>배치하지 못한 작업 ({plan.unplaced.length})</h2>
              {plan.unplaced.length === 0 ? (
                <p className="plan-page__hint">배치하지 못한 작업이 없어요.</p>
              ) : (
                <ul className="plan-page__unplaced">
                  {plan.unplaced.map((task) => (
                    <li key={task.taskId}>
                      <div>
                        <Link
                          to={`/app/tasks/${task.taskId}`}
                          className="plan-page__unplaced-title"
                          onClick={surfaceLinkClick(
                            open,
                            `/app/tasks/${task.taskId}`,
                          )}
                        >
                          {task.title}
                        </Link>
                        {task.mustTier && (
                          <span
                            className="plan-page__badge plan-page__badge--must"
                            title="마감이 지났거나 계획일이 마감이에요"
                          >
                            필수
                          </span>
                        )}
                      </div>
                      <p>{unplacedReasonLabel(task.reason)}</p>
                    </li>
                  ))}
                </ul>
              )}
            </section>
          </div>
        ) : null}
      </div>

      {plan && drafts.length > 0 && (
        <footer className="plan-page__footer">
          {applyError && (
            <p className="plan-page__apply-error" role="alert">
              {applyError}
            </p>
          )}
          {tooMany && (
            <p className="plan-page__apply-error">
              한 번에 {MAX_APPLY_BLOCKS}개까지 승인할 수 있어요.
            </p>
          )}
          {hasClientIssues && (
            <p className="plan-page__apply-error">
              표시된 블록의 시각을 고치거나 선택을 빼면 승인할 수 있어요.
            </p>
          )}
          <div className="plan-page__footer-row">
            <SelectionSummary count={selectedCount} minutes={selectedMinutes} />
            <button
              type="button"
              className="plan-page__apply"
              onClick={handleApply}
              disabled={!canApply}
            >
              {isApplying
                ? '승인하는 중...'
                : isRefreshing
                  ? '제안을 확인하는 중...'
                  : '선택한 블록으로 일정 만들기'}
            </button>
          </div>
        </footer>
      )}
    </section>
  )
}

export default PlanPage
