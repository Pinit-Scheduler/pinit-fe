import dayjs from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'
import duration from 'dayjs/plugin/duration'
import type { DateTimeWithZone } from '../shared/types/datetime'
import type { Task, TaskRequest } from '../features/tasks/types/task'
import type {
  ScheduleRequest,
  ScheduleResponse,
} from '../features/schedules/types/schedule'
import type { StatisticsResponse } from '../features/statistics/types/statistics'
import type { PushTokenRequest } from '../features/settings/api/notifications'
import type { OAuthDecisionRequest } from '../features/oauth/types/oauth'
import type {
  LoginPayload,
  SignupPayload,
} from '../features/auth/api/auth'
import {
  activeScheduleId,
  makeToken,
  mockOAuthAuthorizationRequests,
  mockMcpActivity,
  mockOAuthGrants,
  mockPushSubscriptions,
  mockSchedules,
  mockTasks,
  mockUsers,
  nextScheduleId,
  nextTaskId,
  setActiveScheduleId,
  vapidPublicKey,
} from './db'
import { effectiveExpectedMinutes, handleRoutinesRoute } from './planner'
import { handleReplanning } from './replanning'
import { formatIsoMinutes, toTaskResponse } from './taskResponse'
import { handleWorkspace } from './workspace'
import { handleNotices } from './notices'
import { handleTaskSplits } from './taskSplit'
import { handleSplitProposalRoutes } from './taskSplitProposal'
import { handleOnboarding } from './onboarding'
import { handleDayOpening } from './dayOpening'
import { handleMindMap } from './mindMap'
import { handleRecurrences } from './recurrences'
import { handleTrash, moveScheduleToTrash, moveTaskToTrash } from './trash'
import { handleCalibration } from './calibration'
import { handleEmailAuth, isMockEmailRequired, registerMockMemberEmail, verifyMockSignupEmail } from './emailAuth'
import { exchangeMockSocialLogin, handleLoginMethods } from './loginMethods'
import { handleTermsAgreement, recordMockSignupTerms } from './termsAgreement'
import { handleStatisticsReport } from './statisticsReport'
import { readMockRefreshCookie, readMockRefreshFailure, setMockRefreshCookie } from './refreshCookie'
import {
  handleCategories,
  inheritMockTaskScheduleCategory,
  mockCategoryOwnerId,
} from './categories'
import {
  applyMockTaskDependencies,
  recomputeMockTaskReadiness,
} from './taskDependencies'

dayjs.extend(utc)
dayjs.extend(timezone)
dayjs.extend(duration)

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })

const text = (value: string, status = 200) =>
  new Response(value, {
    status,
    headers: { 'Content-Type': 'text/plain' },
  })

const noContent = (status = 204) => new Response(null, { status })

const notFound = (message = 'Not found') => json({ message }, 404)

const readJson = async <T>(request: Request): Promise<T | null> => {
  const raw = await request.text()
  if (!raw) return null
  try {
    return JSON.parse(raw) as T
  } catch {
    return null
  }
}

const toDayKey = (date: DateTimeWithZone) =>
  dayjs.tz(date.dateTime, date.zoneId || 'UTC').format('YYYY-MM-DD')

const parseDurationMinutes = (value?: string | null) => {
  if (!value) return 0
  if (value.startsWith('P')) {
    return Math.floor(dayjs.duration(value).asMinutes())
  }
  const parts = value.split(':')
  if (parts.length >= 2) {
    const [h, m, s = '0'] = parts
    return Math.floor(Number(h) * 60 + Number(m) + Number(s) / 60)
  }
  return 0
}

const getTargetDateFromQuery = (
  searchParams: URLSearchParams,
): DateTimeWithZone => {
  const dateTime = searchParams.get('time')
  const zoneId = searchParams.get('zoneId') || 'Asia/Seoul'
  if (dateTime) {
    return { dateTime, zoneId }
  }
  const now = dayjs().tz(zoneId).format('YYYY-MM-DDTHH:mm:ss')
  return { dateTime: now, zoneId }
}

const findTask = (id: number) => mockTasks.find((task) => task.id === id)

const findSchedule = (id: number) =>
  mockSchedules.find((schedule) => schedule.id === id)

const handleAuth = async (path: string, method: string, request: Request) => {
  if (method === 'POST' && path === '/v0/login') {
    const body = await readJson<LoginPayload>(request)
    const user = mockUsers.find(
      (candidate) =>
        candidate.username === body?.username &&
        candidate.password === body?.password,
    )
    if (!user)
      return json({ message: '아이디 또는 비밀번호가 잘못되었습니다.' }, 401)
    setMockRefreshCookie(user.id)
    return json({
      token: makeToken(user.id),
      refreshToken: 'mock-refresh',
      emailRequired: isMockEmailRequired(user.id),
    })
  }

  if (method === 'POST' && path === '/v0/signup') {
    const body = await readJson<SignupPayload>(request)
    if (!body?.username || !body.password || !body.nickname) {
      return json(
        { message: 'username, password, nickname이 필요합니다.' },
        400,
      )
    }
    // 서버처럼 아이디 중복은 코드를 쓰기 전에 400으로 거절한다.
    if (mockUsers.some((user) => user.username === body.username)) {
      return json({ message: '이미 존재하는 사용자입니다.' }, 400)
    }
    const emailRejection = verifyMockSignupEmail(body.email, body.code)
    if (emailRejection) return emailRejection
    const nextId = mockUsers[mockUsers.length - 1]?.id + 1 || 1
    mockUsers.push({
      id: nextId,
      username: body.username,
      password: body.password,
      nickname: body.nickname,
      zoneOffset: 'UTC+09:00',
    })
    registerMockMemberEmail(nextId, body.email)
    recordMockSignupTerms(nextId, body.termsVersion)
    return noContent(201)
  }

  if (method === 'POST' && path === '/v0/logout') {
    setMockRefreshCookie(null)
    return noContent(204)
  }

  if (method === 'POST' && path === '/v0/refresh') {
    // __pinitMock.setRefreshFailure('network' | 'unavailable') replays a refresh without an answer.
    const failure = readMockRefreshFailure()
    if (failure === 'network') throw new TypeError('Failed to fetch')
    if (failure === 'unavailable')
      return new Response('<html>Bad Gateway</html>', { status: 502 })
    const memberId = readMockRefreshCookie()
    if (memberId === null) return noContent(401)
    return json({ token: makeToken(memberId), refreshToken: 'mock-refresh' })
  }

  if (method === 'GET' && /^\/v0\/login\/oauth2\/code\/[^/]+$/.test(path))
    return exchangeMockSocialLogin(new URL(request.url).searchParams)

  return null
}

const handleNotifications = async (
  path: string,
  method: string,
  request: Request,
  searchParams: URLSearchParams,
) => {
  if (method === 'GET' && path === '/v0/push/vapid') {
    return text(vapidPublicKey)
  }

  if (method === 'POST' && path === '/v0/push/subscribe') {
    const body = await readJson<PushTokenRequest>(request)
    if (!body?.deviceId || !body.token) {
      return json({ message: 'deviceId와 token이 필요합니다.' }, 400)
    }
    const existing =
      mockPushSubscriptions.get(body.deviceId) ?? new Set<string>()
    existing.add(body.token)
    mockPushSubscriptions.set(body.deviceId, existing)
    return noContent(204)
  }

  if (method === 'POST' && path === '/v0/push/unsubscribe') {
    const body = await readJson<PushTokenRequest>(request)
    if (!body?.deviceId || !body.token) {
      return json({ message: 'deviceId와 token이 필요합니다.' }, 400)
    }
    const existing = mockPushSubscriptions.get(body.deviceId)
    existing?.delete(body.token)
    return noContent(204)
  }

  if (method === 'GET' && path === '/v0/push/subscribed') {
    const deviceId = searchParams.get('deviceId')
    const tokens = deviceId ? mockPushSubscriptions.get(deviceId) : null
    return json(tokens ? tokens.size > 0 : false)
  }

  return null
}

const handleOAuth = async (path: string, method: string, request: Request) => {
  const requestMatch = path.match(/^\/oauth\/authorize\/requests\/([^/]+)$/)
  if (requestMatch && method === 'GET') {
    const pending =
      mockOAuthAuthorizationRequests[decodeURIComponent(requestMatch[1])]
    if (!pending) return notFound('인가 요청을 찾을 수 없습니다.')
    // redirectUri는 서버 내부 값이라 동의 화면 응답에는 넣지 않는다.
    // eslint-disable-next-line @typescript-eslint/no-unused-vars
    const { redirectUri, ...summary } = pending
    return json(summary)
  }

  if (path === '/oauth/authorize/decision' && method === 'POST') {
    const body = await readJson<OAuthDecisionRequest>(request)
    const pending = body
      ? mockOAuthAuthorizationRequests[body.requestId]
      : undefined
    if (!body || !pending) return notFound('인가 요청을 찾을 수 없습니다.')
    // pending authorization은 1회용이다.
    delete mockOAuthAuthorizationRequests[body.requestId]
    const target = new URL(pending.redirectUri)
    if (body.approve) {
      target.searchParams.set('code', `mock-code-${Date.now()}`)
      const scopes = [...new Set(['mcp:read', ...body.scopes])]
      const grantId =
        Math.max(0, ...mockOAuthGrants.map((grant) => Number(grant.grantId))) +
        1
      // 백엔드처럼 같은 client의 grant는 한 항목으로 묶고 연결(기기) 수만 늘린다.
      const existing = mockOAuthGrants.find(
        (grant) => grant.clientId === pending.clientId,
      )
      if (existing) {
        existing.grantId = grantId
        existing.scopes = [...new Set([...existing.scopes, ...scopes])]
        existing.connectionCount = (existing.connectionCount ?? 1) + 1
      } else {
        mockOAuthGrants.unshift({
          grantId,
          clientName: pending.clientName,
          clientId: pending.clientId,
          scopes,
          createdAt: new Date().toISOString(),
          lastUsedAt: null,
          connectionCount: 1,
        })
      }
    } else {
      target.searchParams.set('error', 'access_denied')
    }
    target.searchParams.set('state', 'mock-state')
    return json({ redirectUri: target.toString() })
  }

  if (path === '/v2/oauth/activity' && method === 'GET') {
    const params = new URL(request.url).searchParams
    const size = Number(params.get('size') ?? 20)
    const cursor = params.get('cursor')
    const changesOnly = params.get('changesOnly') === 'true'
    const matching = mockMcpActivity.filter(
      (activity) =>
        (!changesOnly || activity.access !== 'READ') &&
        (cursor == null || activity.id < Number(cursor)),
    )
    const items = matching.slice(0, size)
    return json({
      items,
      nextCursor: matching.length > size ? items[items.length - 1].id : null,
    })
  }

  if (path === '/v2/oauth/grants' && method === 'GET') {
    return json(mockOAuthGrants)
  }

  const grantMatch = path.match(/^\/v2\/oauth\/grants\/([^/]+)$/)
  if (grantMatch && method === 'DELETE') {
    const index = mockOAuthGrants.findIndex(
      (grant) => String(grant.grantId) === decodeURIComponent(grantMatch[1]),
    )
    if (index < 0) return notFound('연결된 앱을 찾을 수 없습니다.')
    mockOAuthGrants.splice(index, 1)
    return noContent()
  }

  return null
}

// ADR-0028 회원 설정. 실제 서버처럼 준 값만 바꾼다.
const mockProfileSettings = { zoneId: 'Asia/Seoul', dailyObjectiveWork: 'PT4H' }

const handleMember = async (path: string, method: string, request: Request) => {
  const normalizedPath = path.replace(/^\/v[0-9]+\//, '/')

  if (normalizedPath === '/members/settings' && method === 'GET') {
    return json(mockProfileSettings)
  }

  if (normalizedPath === '/members/settings' && method === 'PATCH') {
    const change = await readJson<Partial<typeof mockProfileSettings>>(request)
    if (!change || (!change.zoneId && !change.dailyObjectiveWork)) {
      return json(
        {
          message:
            '바꿀 설정(zoneId, dailyObjectiveWork)이 하나 이상 있어야 합니다.',
        },
        400,
      )
    }
    Object.assign(mockProfileSettings, change)
    return json(mockProfileSettings)
  }

  if (method === 'GET' && normalizedPath === '/members/zone-id') {
    return text(mockProfileSettings.zoneId)
  }

  if (method === 'GET' && normalizedPath === '/members/zone-offset') {
    const offset = mockUsers[0]?.zoneOffset ?? 'UTC+00:00'
    return text(offset)
  }

  if (method === 'GET' && normalizedPath === '/members/now') {
    return json(activeScheduleId ?? null)
  }

  return null
}

const handleTasks = async (
  path: string,
  method: string,
  searchParams: URLSearchParams,
  request: Request,
) => {
  const normalizedPath = path.replace(/^\/v[0-9]+\//, '/')
  const today = dayjs().format('YYYY-MM-DD')

  const isCompletedTask = (task: Task) =>
    task.completed ?? task.isCompleted ?? false
  const isOverdue = (task: Task) => {
    const due = task.dueDate?.date
    if (!due) return false
    return due < today
  }

  const visibleTaskFilter = (task: Task, readyOnly: boolean) => {
    if (
      readyOnly &&
      ((task.completed ?? task.isCompleted) === true ||
        (task.inboundDependencyCount ?? 0) > 0)
    )
      return false
    const completed = isCompletedTask(task)
    const overdue = isOverdue(task)
    // Show: not overdue OR not completed; i.e., hide completed+overdue
    if (completed && overdue) return false
    return true
  }

  const sortAscByDeadline = (a: Task, b: Task) => {
    const aDate = a.dueDate?.date ?? '9999-12-31'
    const bDate = b.dueDate?.date ?? '9999-12-31'
    if (aDate !== bDate) return aDate.localeCompare(bDate)
    return a.id - b.id
  }

  const sortArchiveDesc = (a: Task, b: Task) => {
    const aDate = a.dueDate?.date ?? '0000-01-01'
    const bDate = b.dueDate?.date ?? '0000-01-01'
    if (aDate !== bDate) return bDate.localeCompare(aDate)
    return b.id - a.id
  }

  if (method === 'GET' && normalizedPath === '/tasks') {
    const page = Number(searchParams.get('page') ?? 0)
    const size = Number(searchParams.get('size') ?? 20)
    const readyOnly = searchParams.get('readyOnly') === 'true'
    let items = mockTasks.filter((task) => visibleTaskFilter(task, readyOnly))
    items = items.sort(sortAscByDeadline)
    const start = page * size
    const paged = items.slice(start, start + size)
    const totalPages = Math.max(1, Math.ceil(items.length / size))
    const response = {
      content: paged.map(toTaskResponse),
      number: page,
      size,
      totalElements: items.length,
      totalPages,
      numberOfElements: paged.length,
      first: page === 0,
      last: page >= totalPages - 1,
      empty: paged.length === 0,
    }
    return json(response)
  }

  // ADR-0023 검색: 개발용 목업은 검색어와 기본 상태만 흉내 낸다.
  if (method === 'GET' && normalizedPath === '/tasks/search') {
    const page = Number(searchParams.get('page') ?? 0)
    const size = Number(searchParams.get('size') ?? 20)
    const query = (searchParams.get('q') ?? '').toLowerCase()
    const status = searchParams.get('status') ?? 'CURRENT'
    let items = mockTasks.filter((task) =>
      status === 'CURRENT' ? visibleTaskFilter(task, false) : true,
    )
    if (status === 'OPEN' || status === 'READY')
      items = items.filter((task) => !isCompletedTask(task))
    if (status === 'READY')
      items = items.filter((task) => (task.inboundDependencyCount ?? 0) === 0)
    if (status === 'COMPLETED') items = items.filter(isCompletedTask)
    if (query)
      items = items.filter((task) =>
        `${task.title} ${task.description}`.toLowerCase().includes(query),
      )
    items = items.sort(sortAscByDeadline)
    const start = page * size
    const paged = items.slice(start, start + size)
    const totalPages = Math.max(1, Math.ceil(items.length / size))
    return json({
      content: paged.map(toTaskResponse),
      number: page,
      size,
      totalElements: items.length,
      totalPages,
      numberOfElements: paged.length,
      first: page === 0,
      last: page >= totalPages - 1,
      empty: paged.length === 0,
    })
  }

  if (method === 'GET' && normalizedPath === '/tasks/by-deadline') {
    const date = searchParams.get('date')
    return json(
      mockTasks
        .filter((task) => task.dueDate?.date === date)
        .sort(sortAscByDeadline)
        .map(toTaskResponse),
    )
  }

  if (method === 'GET' && normalizedPath === '/tasks/cursor') {
    const size = Number(searchParams.get('size') ?? 20)
    const cursorValue = searchParams.get('cursor')
    const readyOnly = searchParams.get('readyOnly') === 'true'
    const items = mockTasks
      .filter((task) => visibleTaskFilter(task, readyOnly))
      .sort(sortAscByDeadline)
    const start = cursorValue ? Number(cursorValue) || 0 : 0
    const slice = items.slice(start, start + size)
    const nextCursor = start + size < items.length ? String(start + size) : null
    const response = {
      data: slice.map(toTaskResponse),
      hasNext: nextCursor !== null,
      nextCursor,
    }
    return json(response)
  }

  if (method === 'GET' && normalizedPath === '/tasks/completed') {
    const size = Math.max(
      1,
      Math.min(100, Number(searchParams.get('size') ?? 20)),
    )
    const cursorValue = searchParams.get('cursor')
    const archived = mockTasks
      .filter((task) => isCompletedTask(task) && isOverdue(task))
      .sort(sortArchiveDesc)
    let startIndex = 0
    if (cursorValue) {
      const [datePart, idPart] = cursorValue.split('|')
      const cursorId = Number(idPart)
      const idx = archived.findIndex(
        (task) => task.dueDate?.date === datePart && task.id === cursorId,
      )
      startIndex = idx >= 0 ? idx + 1 : 0
    }
    const slice = archived.slice(startIndex, startIndex + size)
    const next = archived[startIndex + size]
    const nextCursor = next ? `${next.dueDate?.date ?? ''}|${next.id}` : null
    const response = {
      data: slice.map(toTaskResponse),
      hasNext: Boolean(nextCursor),
      nextCursor,
    }
    return json(response)
  }

  const completeMatch = normalizedPath.match(/^\/tasks\/(\d+)\/complete$/)
  if (method === 'POST' && completeMatch) {
    const id = Number(completeMatch[1])
    const task = findTask(id)
    if (!task) return notFound('Task not found')
    task.isCompleted = true
    task.completed = true
    recomputeMockTaskReadiness(mockTasks)
    return noContent(204)
  }

  const reopenMatch = normalizedPath.match(/^\/tasks\/(\d+)\/reopen$/)
  if (method === 'POST' && reopenMatch) {
    const id = Number(reopenMatch[1])
    const task = findTask(id)
    if (!task) return notFound('Task not found')
    task.isCompleted = false
    task.completed = false
    recomputeMockTaskReadiness(mockTasks)
    return noContent(204)
  }

  const assignMatch = normalizedPath.match(/^\/tasks\/(\d+)\/schedules$/)
  if (method === 'POST' && assignMatch) {
    const id = Number(assignMatch[1])
    const body = await readJson<{
      date: DateTimeWithZone
      scheduleType: ScheduleResponse['scheduleType']
      title?: string
      description?: string
    }>(request)
    const task = findTask(id)
    if (!task) return notFound('Task not found')
    const newId = nextScheduleId()
    mockSchedules.push({
      id: newId,
      ownerId: task.ownerId ?? 1,
      title: body?.title ?? task.title,
      description: body?.description ?? task.description,
      date: body?.date ?? {
        dateTime: dayjs().utc().format('YYYY-MM-DDTHH:mm:ss'),
        zoneId: 'UTC',
      },
      scheduleType: body?.scheduleType ?? 'DEEP_WORK',
      state: 'NOT_STARTED',
      taskId: id,
      duration: '01:00:00',
      plannedDuration: formatIsoMinutes(effectiveExpectedMinutes(task)),
    })
    inheritMockTaskScheduleCategory(task.id, newId)
    return noContent(201)
  }

  const detailMatch = normalizedPath.match(/^\/tasks\/(\d+)$/)
  if (detailMatch && method === 'GET') {
    const id = Number(detailMatch[1])
    const task = findTask(id)
    if (!task) return notFound('Task not found')
    return json(toTaskResponse(task))
  }

  if (detailMatch && method === 'PATCH') {
    const id = Number(detailMatch[1])
    const task = findTask(id)
    if (!task) return notFound('Task not found')
    const body = await readJson<Partial<TaskRequest>>(request)
    const dependencyResult = applyMockTaskDependencies(
      mockTasks,
      task.id,
      body ?? {},
    )
    if (!dependencyResult.ok)
      return json(
        { message: dependencyResult.message },
        dependencyResult.status,
      )
    const fields = { ...body }
    delete fields.addDependencies
    delete fields.removeDependencies
    Object.assign(task, fields)
    task.updatedAt = new Date().toISOString()
    return json(toTaskResponse(task))
  }

  if (detailMatch && method === 'DELETE') {
    // 서버(ADR-0024)처럼 지운 작업은 휴지통으로 간다.
    if (
      !moveTaskToTrash(
        Number(detailMatch[1]),
        searchParams.get('deleteSchedules') === 'true',
      )
    ) {
      return notFound('Task not found')
    }
    return noContent(204)
  }

  if (method === 'POST' && normalizedPath === '/tasks') {
    const body = await readJson<TaskRequest>(request)
    if (!body?.title || !body.description || !body.dueDate) {
      return json({ message: 'title, description, dueDate가 필요합니다.' }, 400)
    }
    const newTask: Task = {
      id: nextTaskId(),
      ownerId: mockCategoryOwnerId(request) ?? 1,
      title: body.title,
      description: body.description,
      dueDate: body.dueDate,
      importance: body.importance ?? 5,
      difficulty: body.difficulty ?? 1,
      expectedDuration: body.expectedDuration ?? null,
      isCompleted: false,
      completed: false,
      inboundDependencyCount: body.addDependencies?.length ?? 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    }
    const dependencyResult = applyMockTaskDependencies(
      [...mockTasks, newTask],
      newTask.id,
      body,
    )
    if (!dependencyResult.ok)
      return json(
        { message: dependencyResult.message },
        dependencyResult.status,
      )
    mockTasks.push(newTask)
    return json(toTaskResponse(newTask), 201)
  }

  return null
}

const handleSchedules = async (
  path: string,
  method: string,
  searchParams: URLSearchParams,
  request: Request,
) => {
  const normalizedPath = path.replace(/^\/v[0-9]+\//, '/')

  if (method === 'GET' && normalizedPath === '/schedules/week') {
    const target = getTargetDateFromQuery(searchParams)
    const base = dayjs.tz(target.dateTime, target.zoneId || 'UTC')
    const start = base.startOf('week')
    const end = start.add(7, 'day')
    const list = mockSchedules.filter((schedule) => {
      const date = dayjs.tz(
        schedule.date.dateTime,
        schedule.date.zoneId || 'UTC',
      )
      return (
        date.isSame(start, 'week') ||
        (date.isAfter(start) && date.isBefore(end))
      )
    })
    return json(list)
  }

  if (method === 'GET' && normalizedPath === '/schedules') {
    const target = getTargetDateFromQuery(searchParams)
    const key = toDayKey(target)
    const list = mockSchedules.filter(
      (schedule) => toDayKey(schedule.date) === key,
    )
    return json(list)
  }

  const startMatch = normalizedPath.match(/^\/schedules\/(\d+)\/start$/)
  if (method === 'POST' && startMatch) {
    const id = Number(startMatch[1])
    const schedule = findSchedule(id)
    if (!schedule) return notFound('Schedule not found')
    if (schedule.state !== 'NOT_STARTED' && schedule.state !== 'SUSPENDED')
      return json({ message: '이 상태에서는 시작할 수 없습니다.' }, 409)
    if (activeScheduleId !== null && activeScheduleId !== id)
      return json({ message: '이미 실행 중인 일정이 존재합니다.' }, 409)
    const task = schedule.taskId == null ? undefined : findTask(schedule.taskId)
    if (task && (task.inboundDependencyCount ?? 0) > 0)
      return json({ message: '이전 작업을 먼저 완료해 주세요.' }, 409)
    setActiveScheduleId(id, 'IN_PROGRESS')
    return noContent(204)
  }

  const suspendMatch = normalizedPath.match(/^\/schedules\/(\d+)\/suspend$/)
  if (method === 'POST' && suspendMatch) {
    const id = Number(suspendMatch[1])
    const schedule = findSchedule(id)
    if (!schedule) return notFound('Schedule not found')
    if (schedule.state !== 'IN_PROGRESS')
      return json({ message: '진행 중인 일정만 일시정지할 수 있습니다.' }, 409)
    schedule.state = 'SUSPENDED'
    return noContent(204)
  }

  const completeMatch = normalizedPath.match(/^\/schedules\/(\d+)\/complete$/)
  if (method === 'POST' && completeMatch) {
    const id = Number(completeMatch[1])
    const schedule = findSchedule(id)
    if (!schedule) return notFound('Schedule not found')
    schedule.state = 'COMPLETED'
    if (activeScheduleId === id) setActiveScheduleId(null)
    const task = schedule.taskId == null ? undefined : findTask(schedule.taskId)
    if (task) {
      task.completed = true
      task.isCompleted = true
      recomputeMockTaskReadiness(mockTasks)
    }
    return noContent(204)
  }

  const cancelMatch = normalizedPath.match(/^\/schedules\/(\d+)\/cancel$/)
  if (method === 'POST' && cancelMatch) {
    const id = Number(cancelMatch[1])
    const schedule = findSchedule(id)
    if (!schedule) return notFound('Schedule not found')
    schedule.state = 'NOT_STARTED'
    if (activeScheduleId === id) setActiveScheduleId(null)
    const task = schedule.taskId == null ? undefined : findTask(schedule.taskId)
    if (task) {
      task.completed = false
      task.isCompleted = false
      recomputeMockTaskReadiness(mockTasks)
    }
    return noContent(204)
  }

  const detailMatch = normalizedPath.match(/^\/schedules\/(\d+)$/)
  if (detailMatch && method === 'GET') {
    const id = Number(detailMatch[1])
    const schedule = findSchedule(id)
    if (!schedule) return notFound('Schedule not found')
    return json(schedule)
  }

  if (detailMatch && method === 'PATCH') {
    const id = Number(detailMatch[1])
    const schedule = findSchedule(id)
    if (!schedule) return notFound('Schedule not found')
    const body = await readJson<Partial<ScheduleRequest>>(request)
    Object.assign(schedule, body ?? {})
    return json(schedule)
  }

  if (detailMatch && method === 'DELETE') {
    if (!moveScheduleToTrash(Number(detailMatch[1])))
      return notFound('Schedule not found')
    return noContent(204)
  }

  if (method === 'POST' && normalizedPath === '/schedules') {
    const body = await readJson<ScheduleRequest>(request)
    if (!body?.title || !body.description || !body.date || !body.scheduleType) {
      return json(
        { message: 'title, description, date, scheduleType가 필요합니다.' },
        400,
      )
    }
    const newSchedule: ScheduleResponse = {
      id: nextScheduleId(),
      ownerId: mockCategoryOwnerId(request) ?? 1,
      title: body.title,
      description: body.description,
      date: body.date,
      scheduleType: body.scheduleType,
      state: 'NOT_STARTED',
      taskId: body.taskId,
      duration: '01:00:00',
      plannedDuration:
        (body as { plannedDuration?: string }).plannedDuration ?? 'PT30M',
    }
    mockSchedules.push(newSchedule)
    if (newSchedule.taskId != null)
      inheritMockTaskScheduleCategory(newSchedule.taskId, newSchedule.id)
    return json(newSchedule, 201)
  }

  return null
}

const handleStatistics = (
  path: string,
  method: string,
  searchParams: URLSearchParams,
) => {
  const normalizedPath = path.replace(/^\/v[0-9]+\//, '/')
  if (method !== 'GET' || normalizedPath !== '/statistics') return null
  const target = getTargetDateFromQuery(searchParams)
  const zoneId = target.zoneId || 'UTC'
  const startOfWeek = dayjs.tz(target.dateTime, zoneId).startOf('week')

  const deepMinutes = mockSchedules
    .filter((item) => item.scheduleType === 'DEEP_WORK')
    .reduce((sum, item) => sum + parseDurationMinutes(item.duration), 0)

  const adminMinutes = mockSchedules
    .filter((item) => item.scheduleType === 'ADMIN_TASK')
    .reduce((sum, item) => sum + parseDurationMinutes(item.duration), 0)

  const totalMinutes = mockSchedules.reduce(
    (sum, item) => sum + parseDurationMinutes(item.duration),
    0,
  )

  const response: StatisticsResponse = {
    memberId: 1,
    startOfWeek: {
      dateTime: startOfWeek.format('YYYY-MM-DDTHH:mm:ss'),
      zoneId,
    },
    deepWorkElapsedTime: formatIsoMinutes(deepMinutes),
    adminWorkElapsedTime: formatIsoMinutes(adminMinutes),
    totalWorkElapsedTime: formatIsoMinutes(totalMinutes),
  }

  return json(response)
}

export const handleMockRequest = async (
  request: Request,
): Promise<Response | null> => {
  const url = new URL(request.url)
  const searchParams = url.searchParams
  const method = request.method.toUpperCase()
  const path = url.pathname.replace(/\/+$/, '') || '/'

  if (
    !path.startsWith('/v0/') &&
    !path.startsWith('/v1/') &&
    !path.startsWith('/v2/') &&
    !path.startsWith('/oauth/')
  ) {
    return null
  }

  const auth = await handleAuth(path, method, request)
  if (auth) return auth

  const emailAuth = await handleEmailAuth(path, method, request)
  if (emailAuth) return emailAuth

  const loginMethods = await handleLoginMethods(path, method, request)
  if (loginMethods) return loginMethods

  const termsAgreement = await handleTermsAgreement(path, method, request)
  if (termsAgreement) return termsAgreement

  // 작업 쪼개기 경로(ADR-0035). 제안 상세·검사를 먼저 보고, 나머지와 작업 응답의 잠금은 taskSplit이 정한다.
  const splitProposals = await handleSplitProposalRoutes(path, method, request)
  if (splitProposals) return splitProposals
  const taskSplits = await handleTaskSplits(path, method, request)
  if (taskSplits) return taskSplits

  // 스페이스·워크스페이스 경로. 작업·일정 화면은 모두 이 경로로 읽고 쓴다.
  const workspace = await handleWorkspace(path, method, searchParams, request)
  if (workspace) return workspace

  const categories = await handleCategories(path, method, request)
  if (categories) return categories

  const notices = await handleNotices(path, method, request)
  if (notices) return notices

  const notification = await handleNotifications(
    path,
    method,
    request,
    searchParams,
  )
  if (notification) return notification

  const oauth = await handleOAuth(path, method, request)
  if (oauth) return oauth

  const member = await handleMember(path, method, request)
  if (member) return member

  const mindMap = await handleMindMap(path, method, request)
  if (mindMap) return mindMap

  const dayOpening = await handleDayOpening(path, method, request, mockProfileSettings.zoneId)
  if (dayOpening) return dayOpening

  const onboarding = await handleOnboarding(path, method, request)
  if (onboarding) return onboarding

  const replanning = await handleReplanning(path, method, request, mockProfileSettings.zoneId)
  if (replanning) return replanning

  const routines = await handleRoutinesRoute(path, method, request)
  if (routines) return routines

  const recurrences = await handleRecurrences(
    path,
    method,
    searchParams,
    request,
  )
  if (recurrences) return recurrences

  // 휴지통의 일정은 부른 회원의 것만 다룬다(ADR-0037 §5).
  const trash = handleTrash(path, method, mockCategoryOwnerId(request) ?? undefined)
  if (trash) return trash

  const calibration = await handleCalibration(
    path,
    method,
    searchParams,
    request,
  )
  if (calibration) return calibration

  const statisticsReport = handleStatisticsReport(path, method, searchParams)
  if (statisticsReport) return statisticsReport

  // ADR-0023 태그: 목업은 빈 목록만 돌려준다.
  if (path === '/v2/tags' && method === 'GET') return json([])

  const tasks = await handleTasks(path, method, searchParams, request)
  if (tasks) return tasks

  const schedules = await handleSchedules(path, method, searchParams, request)
  if (schedules) return schedules

  const stats = handleStatistics(path, method, searchParams)
  if (stats) return stats

  return null
}
