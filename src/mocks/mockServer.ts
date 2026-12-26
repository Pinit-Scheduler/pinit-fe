import { handleMockRequest } from './handlers'
import { mockWorkspaceRemote } from './workspace'
import {
  finishMockSplit,
  mockSplitFixtures,
  mockSplitRequests,
  mockSplitSettings,
  onMockSplitSubmitted,
} from './taskSplit'
import { mockNoticeSettings } from './notices'
import { mockDayOpeningControls } from './dayOpening'
import { mockMindMapControls } from './mindMap'
import { landMockAuthorization, mockSocialControls } from './loginMethods'
import { mockTermsControls } from './termsAgreement'
import { mockPrivacyChangeControls, prepareMockPrivacyChange } from './privacyChange'
import { failNextMockApply } from './taskSplitProposal'
import { setChangeDeliveryDelay, STREAM_POLL_MS } from './workspaceState'
import { setMockRefreshFailure, type MockRefreshFailure } from './refreshCookie'

let isInstalled = false

const LATENCY_KEY = 'pinit.mock.latency'
/** 새 쪼개기 요청이 준비됨이 되기까지(ms). `__pinitMock.split.setAutoFinish(null)`이면 저절로 끝나지 않는다. */
const SPLIT_AUTO_FINISH_MS = 5000

/**
 * 응답 지연(ms). 실제 네트워크처럼 늦게 오는 응답에서 깜빡임과 로딩 표시를 확인할 때 쓴다.
 * 개발자 도구에서 `__pinitMock.setLatency(400)`으로 바꾸면 새로고침해도 남는다. 기본은 0이다.
 */
const readLatency = () => {
  try {
    const value = Number(window.localStorage.getItem(LATENCY_KEY) ?? 0)
    return Number.isFinite(value) && value > 0 ? value : 0
  } catch {
    return 0
  }
}

const wait = (ms: number, signal?: AbortSignal | null) =>
  new Promise<void>((resolve, reject) => {
    const aborted = () =>
      reject(signal?.reason ?? new DOMException('Aborted', 'AbortError'))
    if (signal?.aborted) return aborted()
    if (ms <= 0) return resolve()
    const onAbort = () => {
      window.clearTimeout(timer)
      aborted()
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort)
      resolve()
    }, ms)
    signal?.addEventListener('abort', onAbort, { once: true })
  })

export const setupMockServer = async () => {
  if (isInstalled) return
  if (typeof window === 'undefined' || typeof window.fetch !== 'function') return

  // 제공자의 인가 화면을 대신하는 주소다. 서버의 리다이렉트처럼 결과 주소로 옮기고, 그동안 화면을 그리지 않는다.
  const landing = landMockAuthorization(window.location.pathname, window.location.search)
  if (landing) {
    window.location.replace(landing)
    return new Promise<void>(() => {})
  }

  prepareMockPrivacyChange()
  const originalFetch = window.fetch.bind(window)
  let latency = readLatency()
  // 실시간 이벤트는 응답이 도착한 뒤에 온다. 서버가 기록을 주기적으로 읽어 보내는 것과 같은 순서다.
  setChangeDeliveryDelay(() => latency + STREAM_POLL_MS)

  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const request = new Request(input, init)
    const mocked = await handleMockRequest(request)
    if (mocked) {
      // 실시간 스트림은 바로 연결한다. 지연은 한 번 읽고 끝나는 응답에만 준다.
      if (!mocked.headers.get('Content-Type')?.includes('text/event-stream'))
        await wait(latency, request.signal)
      return mocked
    }
    return originalFetch(input, init)
  }

  // 브라우저에서는 알림이 처리가 끝난 뒤 조금 늦게 생겨, 종과 알림함이 바뀌는 것을 볼 수 있다.
  mockNoticeSettings.delayMs = 1500

  let splitAutoFinish: number | null = SPLIT_AUTO_FINISH_MS
  onMockSplitSubmitted((requestId) => {
    if (splitAutoFinish === null) return
    window.setTimeout(() => finishMockSplit(requestId, 'READY'), splitAutoFinish)
  })

  Object.assign(window, {
    __pinitMock: {
      /** 다른 참여자가 바꾼 것처럼 작업을 바꾸고 실시간 이벤트를 보낸다. */
      remote: mockWorkspaceRemote,
      setLatency(ms: number) {
        latency = Math.max(0, Number(ms) || 0)
        try {
          window.localStorage.setItem(LATENCY_KEY, String(latency))
        } catch {
          /* 이번 탭에만 적용한다 */
        }
        return latency
      },
      /** 마인드맵. `failNextSave('lost' | 'server' | null)`, `failNextLoad(true)`, `remoteEdit()`(다른 기기·MCP처럼 고친다). */
      mindMap: mockMindMapControls,
      /**
       * 하루 열기. `setNow(ms)`, `setSuggestionSource('AI' | 'HISTORY' | 'NONE' | null)`, `setSuggestionDelay(ms)`,
       * `setAvailable(on)`, `setConsented(on)`, `setRemainingMinutes(n | null)`(옛 남은 시간과 계산의 시간창 `[지금, 지금 + n분)`,
       * 막힌 구간 없음. "언제" 보기도 이 창 안에서만 나온다), `failNextSave('lost' | 'server' | null)`, `remoteSave()`(다른 화면이
       * 저장한 것처럼), `slotTakenOnce()`(다음 마무리 한 번을 409 SLOT_TAKEN으로, 칸은 채우지 않는다), `setWithdrawn(on)`, `resetToday()`.
       * 계산(`POST /today/evaluate`)·검색(`GET /today/pickable-tasks`)·`plan`은 `dayOpeningPlan.ts`의 규칙 사본이 서버처럼 답한다.
       */
      dayOpening: mockDayOpeningControls,
      /**
       * 작업 쪼개기 요청. `finish(requestId, 'READY' | 'READY_WITH_VIOLATION' | 'FAILED')`로 처리를 끝낸다.
       * `failNextApply('EXPIRED' | 'ADMIN_ONLY' | 'UNEXPECTED')`는 다음 만들기 한 번을 그 거부로 답한다(null이면 지운다).
       * `settings.reportEnabled = false`면 보고서와 프로젝트 만들기가 없는 서버처럼, `settings.previouslyConsented = true`면
       * 옛 안내에 동의한 회원에게처럼 답한다.
       */
      split: {
        failNextApply: failNextMockApply,
        finish: finishMockSplit,
        fixtures: mockSplitFixtures,
        requests: mockSplitRequests,
        settings: mockSplitSettings,
        setAutoFinish(ms: number | null) {
          splitAutoFinish = ms === null ? null : Math.max(0, Number(ms) || 0)
          return splitAutoFinish
        },
      },
      /**
       * 소셜 로그인과 로그인 수단. `setMember('local' | 'social')`은 demo 회원을 처음부터 다시 만들고,
       * `setRecentLogin(on)`은 소셜 회원의 최근 로그인 여부를, `failNext(code | null)`는 다음에 제공자에서 돌아올 때의
       * 오류 코드를 정한다. 새로고침해도 남는다. 계정 화면은 새로고침해야 바뀐다.
       */
      social: mockSocialControls,
      /**
       * 이용약관 동의. `setAgreed('1' | null)`은 demo 회원이 동의한 버전을, `setOmitted(on)`은 예전 서버의 응답을,
       * `failNext()`는 다음 동의의 실패를 정한다. 새로고침해도 남는다.
       */
      terms: mockTermsControls,
      /** 처리방침 변경 안내. `show()`는 demo 회원이 아직 보지 않은 것으로 한다. 새로고침하면 창이 뜬다. */
      privacyChange: mockPrivacyChangeControls,
      /** 세션 갱신이 응답 없이 실패하게 한다('network' | 'unavailable'). null이면 되돌린다. 새로고침해도 남는다. */
      setRefreshFailure(failure: MockRefreshFailure | null) {
        setMockRefreshFailure(failure)
        return failure
      },
    },
  })

  mockSplitSettings.reportEnabled = true
  isInstalled = true
  console.info(
    '[mock] Local mock API is active (VITE_USE_MOCK_API=true). __pinitMock.remote.* simulates teammate changes.',
  )
}
