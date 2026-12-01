import { buildApiUrl } from '@shared/api/config'
import { httpClient } from '@shared/api/httpClient'
import type {
  DayReplanApplyRequest,
  DayReplanApplyResponse,
  DayReplanPreview,
  DayReplanRequest,
} from '../types/replan'

export const previewDayReplan = (payload: DayReplanRequest, signal?: AbortSignal) =>
  httpClient<DayReplanPreview>(buildApiUrl('/plans/replan', 'v2'), {
    method: 'POST',
    json: payload,
    signal,
  })

export const applyDayReplan = (payload: DayReplanApplyRequest) =>
  httpClient<DayReplanApplyResponse>(buildApiUrl('/plans/replan/apply', 'v2'), {
    method: 'POST',
    json: payload,
  })

/**
 * 일정의 시각 고정만 바꾼다. 일정은 늘 내 것이라(ADR-0037) 개인 경로를 쓰고 버전을 보내지 않는다.
 * 미리보기에서 유지·이동 일정 모두 쓰는데, 유지 일정에는 버전이 실려 오지 않는다.
 */
export const setScheduleTimePinned = (scheduleId: number, timePinned: boolean) =>
  httpClient<unknown>(buildApiUrl(`/schedules/${scheduleId}`, 'v2'), {
    method: 'PATCH',
    json: { timePinned },
  })
