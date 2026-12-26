import { Outlet, useLocation, useNavigate } from 'react-router-dom'
import { useEffect, useLayoutEffect, useRef } from 'react'
import WorkspaceSidebar from './WorkspaceSidebar'
import TopBar from './TopBar'
import BottomTabBar from './BottomTabBar'
import { InstallBanner, OfflineBanner, UpdateBanner } from './AppBanners'
import MiniPlayerBar from '@features/schedules/components/MiniPlayerBar'
import { OnboardingTourProvider } from '@features/onboarding'
import { ConfirmHost } from '@shared/components/common'
import SplitStartHost from '@features/task-split/components/SplitStartHost'
import CompletionCheckHost from '@features/day-opening/components/CompletionCheckHost'
import PrivacyChangeHost from '@features/legal/components/PrivacyChangeHost'
import TermsAgreementHost from '@features/legal/components/TermsAgreementHost'
import NoticeButton from '@features/notices/components/NoticeButton'
import { refreshSession } from '@shared/api/authSession'
import { startSessionRestore } from '@features/auth/utils/sessionRestore'
import {
  clearAuthTokens,
  getAccessToken,
  isLoggedOut,
} from '@shared/api/authTokens'
import { useMemberZoneSync } from '@features/settings/hooks/useMemberZoneSync'
import { useTimePreferences } from '@contexts/TimePreferencesContext'
import './AppShell.css'
import { SpaceContextBar, SpaceSwitcher } from '@features/spaces/SpaceChrome'
import { useSpaces } from '@features/spaces/store'
import { scopeLabelFor } from '@features/spaces/scope'
import { prefersReducedMotion } from '@shared/motion/tokens'
import { playRise } from '@shared/motion/playRise'
import { backTarget } from '@shared/routing/backTarget'
import { isNativeShell, postToNative } from '@shared/native/nativeShell'
import { DAY_OPENING_PATH } from '@features/day-opening/paths'

const TAB_TITLES: Record<string, string> = {
  '/app/today': '오늘의 내 작업',
  '/app/mind-map': '마인드맵',
  '/app/day-opening': '하루 열기',
  '/app/spaces': '스페이스',
  '/app/plan': '하루 계획',
  '/app/deadline-risk': '마감 위험 예보',
  '/app/schedules': '일정',
  '/app/schedules/new': '일정 추가',
  '/app/new': '일정 추가',
  '/app/tasks': '작업',
  '/app/task-map': '작업 맵',
  '/app/statistics': '통계',
  '/app/settings': '설정',
  '/app/settings/routines': '생활 시간',
  '/app/settings/recurrences': '반복 관리',
  '/app/settings/trash': '휴지통',
  '/app/settings/onboarding': '온보딩',
}

const getPageTitle = (pathname: string): string => {
  if (pathname.includes('/edit')) {
    if (pathname.startsWith('/app/tasks/')) return '작업 수정'
    return '일정 수정'
  }
  if (pathname.startsWith('/app/schedules/')) {
    return '일정 상세'
  }
  if (pathname === '/app/tasks/splits') return '쪼개기 보관함'
  if (pathname.startsWith('/app/tasks/splits/')) return '쪼개기 제안'
  if (pathname.startsWith('/app/tasks/')) {
    return '작업 상세'
  }
  return TAB_TITLES[pathname] ?? '일정'
}

/**
 * 앱의 골격(껍데기) 컴포넌트
 * 다음과 같은 것들을 포함한다.
 * - 항상 고정으로 나오는 부분
 *   - 상단 바(TopBar)
 *   - 사이드바 / 탭 바 / 하단 네비게이션
 *   - 전역 모달, 토스트, 공통 컨텍스트(provider) 등
 * - 라우터에 따라 바뀌는 내용이 들어갈 자리
 * @constructor
 */
const AppShell = () => {
  const location = useLocation()
  const navigate = useNavigate()
  const pathname = location.pathname
  const contentRef = useRef<HTMLElement>(null)
  const shownPath = useRef(pathname)
  useMemberZoneSync()
  // A new display zone remounts only the page (see AppContent in App.tsx). The shell stays.
  const { zoneKey } = useTimePreferences()

  // A new page starts at the top. Without this the next page opens at the previous page's
  // scroll offset and jumps when its content arrives. Opening a surface keeps this pathname
  // (it is the background location), so the page behind a surface keeps its scroll.
  useLayoutEffect(() => {
    if (shownPath.current === pathname) return
    shownPath.current = pathname
    const content = contentRef.current
    if (!content) return
    content.scrollTop = 0
    // Tab links use a view transition (motion.css). Where the browser has none, fade the new
    // page in on its own so the swap is never a hard cut.
    if (!('startViewTransition' in document) && !prefersReducedMotion())
      playRise(content, { fromOpacity: 0.4 })
  }, [pathname])
  const { selectedSpace, selectedProject, spaces, defaultSpaceId } = useSpaces()

  useEffect(() => {
    const shell = document.querySelector<HTMLElement>('.app-shell')
    if (!shell) return
    const measure = () => {
      const player = document.querySelector('.mini-player-wrapper')
      shell.style.setProperty(
        '--workspace-player-height',
        `${player?.getBoundingClientRect().height ?? 0}px`,
      )
      shell.style.setProperty(
        '--workspace-viewport-height',
        `${window.visualViewport?.height ?? window.innerHeight}px`,
      )
      // iOS는 키보드가 열리면 보이는 영역을 아래로 민다(offsetTop). 캔버스 화면은 틀을 그 자리에 맞춘다(AppShell.css).
      shell.style.setProperty('--workspace-viewport-top', `${window.visualViewport?.offsetTop ?? 0}px`)
    }
    const resize = new ResizeObserver(measure)
    const observe = () => {
      resize.disconnect()
      const player = document.querySelector('.mini-player-wrapper')
      if (player) resize.observe(player)
      measure()
    }
    const mutation = new MutationObserver(observe)
    mutation.observe(shell, { childList: true, subtree: true })
    window.visualViewport?.addEventListener('resize', measure)
    window.visualViewport?.addEventListener('scroll', measure)
    window.addEventListener('resize', measure)
    observe()
    return () => {
      resize.disconnect()
      mutation.disconnect()
      window.visualViewport?.removeEventListener('resize', measure)
      window.visualViewport?.removeEventListener('scroll', measure)
      window.removeEventListener('resize', measure)
    }
  }, [])

  useEffect(() => {
    if (isLoggedOut()) {
      clearAuthTokens()
      navigate('/login', { replace: true })
      return
    }
    if (getAccessToken()) return
    // Only an answered 401/403 ends the session. Without an answer the page stays and the
    // refresh is retried in the background (AuthGuard shows the retry state before this mounts).
    const session = startSessionRestore(refreshSession, {
      onRefreshed: () => {},
      onUnauthorized: () => {
        console.warn('⚠️ 로그인 세션이 끝나 로그인 페이지로 이동합니다.')
        clearAuthTokens()
        navigate('/login', { replace: true })
      },
    })
    return () => session.stop()
  }, [navigate])

  const title = getPageTitle(pathname)
  const personalSpace =
    spaces.find((space) => space.id === defaultSpaceId) ?? null
  // 마인드맵은 스페이스와 상관없는 내 화면이고 본문 전체를 캔버스로 쓴다. 범위 표시를 두지 않는다.
  const isCanvasPage = pathname === '/app/mind-map'
  // 하루 열기는 카드 흐름만 보이는 화면이다. 사이드바·위 막대·미니 플레이어·아래 탭을 그리지 않는다.
  const isFocusPage = pathname === DAY_OPENING_PATH
  // 일정도 스페이스와 상관없는 내 화면이다. 범위 표시를 두지 않는다(scopeLabelFor).
  const scopeLabel = scopeLabelFor(
    pathname,
    personalSpace,
    selectedSpace,
    selectedProject,
  )
  const showSettingsButton = !pathname.startsWith('/app/settings')
  const isScheduleDetail =
    pathname.startsWith('/app/schedules/') && pathname.split('/').length > 3
  const isTaskDetail =
    pathname.startsWith('/app/tasks/') && pathname.split('/').length > 3
  const isNewPage =
    pathname === '/app/new' ||
    pathname === '/app/schedules/new' ||
    pathname === '/app/tasks/new'
  const isSettingsPage = pathname.startsWith('/app/settings')
  const isPlanPage = pathname === '/app/plan'
  const isOnboardingGuide = pathname === '/app/settings/onboarding'
  // Inside the Pinit app every web page is a pushed screen, so each one needs a way back.
  const showBackButton =
    isNativeShell() ||
    isScheduleDetail ||
    isTaskDetail ||
    isSettingsPage ||
    isNewPage ||
    isPlanPage ||
    isOnboardingGuide

  const handleBack = () => {
    const historyIdx = (window.history.state as { idx?: number } | null)?.idx
    // 핀잇 앱 안에서 이 WebView의 첫 화면이면 돌아갈 곳은 앱 화면이다. WebView를 닫아 달라고 알린다.
    if (!(historyIdx !== undefined && historyIdx > 0) && postToNative({ type: 'close' })) return
    // 딥링크로 열어 앱 안에 돌아갈 history가 없으면 상위 화면으로 간다.
    const target = backTarget(pathname, historyIdx)
    if (target) navigate(target, { replace: true })
    else navigate(-1)
  }

  return (
    <div
      className={`app-shell${isNewPage || /\/edit$/.test(pathname) ? ' app-shell--editing' : ''}${isCanvasPage ? ' app-shell--canvas' : ''}${isFocusPage ? ' app-shell--focus' : ''}`}
    >
      <OnboardingTourProvider>
        <ConfirmHost />
        <SplitStartHost />
        <CompletionCheckHost />
        <TermsAgreementHost pathname={pathname} />
        <PrivacyChangeHost pathname={pathname} />
        {!isFocusPage && <WorkspaceSidebar />}
        {!isFocusPage && (
          <TopBar
            title={title}
            scopeLabel={scopeLabel}
            leading={<SpaceSwitcher variant="bar" />}
            tools={<NoticeButton />}
            showBackButton={showBackButton}
            onBack={handleBack}
            onSettings={() => navigate('/app/settings')}
            showSettingsButton={showSettingsButton}
          />
        )}
        {/*  리액트 라우터 호출: app-shell__content */}
        <main className="app-shell__content" ref={contentRef}>
          <OfflineBanner />
          <UpdateBanner />
          {pathname === '/app/today' && <InstallBanner />}
          {!isFocusPage && <SpaceContextBar />}
          <Outlet key={zoneKey} />
        </main>
        {!isFocusPage && <MiniPlayerBar />}
        {!isFocusPage && <BottomTabBar activePath={pathname} />}
      </OnboardingTourProvider>
    </div>
  )
}

export default AppShell
