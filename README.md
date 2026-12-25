# Pinit FE

## 개발 서버 실행
```bash
npm install
npm run dev
```

`.env` 파일에 `VITE_API_BASE_URL` 환경변수를 지정하면 로컬 프록시 없이 API 호출을 테스트할 수 있습니다.

`VITE_SOCIAL_PROVIDERS`에는 네이버 말고 더 켤 소셜 로그인을 쉼표로 적습니다(예: `google,kakao`). 비어 있으면 네이버만 켜집니다. `apple`은 공식 로고의 path를 `VITE_APPLE_LOGO_PATH`로 함께 주어야 켜집니다([Apple 로고](docs/social-login.md#apple-로고)). 빌드할 때 정해지므로 바꾸려면 다시 빌드합니다. 켜고 끄는 순서는 [소셜 로그인](docs/social-login.md#제공자-켜기)을 봅니다.

`VITE_LEGAL_OPERATOR_NAME`은 이용약관과 개인정보 처리방침에 적을 운영자 이름입니다. 저장소가 공개라 코드에 적지 않습니다. 빈칸이 남아 있으면 Vercel의 운영 빌드가 실패합니다([배포 전 확인](docs/terms-agreement.md#배포-전-확인)).

## 기능 변경 문서

- [마감 위험 예보: 읽기 전용 화면·API 계약·로컬 검증](docs/deadline-risk.md) — `/app/deadline-risk`, 7일/14일 예보. 운영 배포 상태와 구분합니다.
- [로그인 세션 갱신: 끝난 세션과 일시적 실패 구분](docs/auth-session-refresh.md) — `/v0/refresh`의 401/403만 로그아웃, 그 밖의 실패는 토큰을 두고 재시도. 운영 배포 상태와 구분합니다.
- [작업 쪼개기: 맡기기·잠긴 원본·보관함(A단계)](docs/task-split.md) — `/v2/task-splits…`, 동의·확인 창·접수, 보관함에서 취소·버리기. mock에서 확인했고 운영 배포 상태와 구분합니다.
- [마인드맵: 페이지·홈 카드·저장과 충돌](docs/mind-map.md) — `/app/mind-map`, 계정당 한 장. mock에서 확인했고 운영 배포 상태와 구분합니다.
- [하루 열기: 흐름·오늘 카드·완료 확인·다짐 회고](docs/day-opening.md) — `/app/day-opening`, 하루 한 번. mock과 로컬 BE fixture에서 확인했고 운영 배포 상태와 구분합니다.
- [소셜 로그인과 로그인 수단: 켜기·콜백·연결·Apple 로고](docs/social-login.md) — `VITE_SOCIAL_PROVIDERS`, `/login/callback/{provider}`, 설정의 로그인 수단. mock에서 확인했고 실제 제공자 확인·운영 배포 상태와 구분합니다.
- [핀잇 앱(iOS·Android): 기본 화면은 네이티브, 깊은 화면은 웹뷰](docs/native-app.md) — 웹의 앱 내 동작(`src/shared/native/`). 앱 코드는 `pinit-ios`·`pinit-android` 저장소에 있습니다. 기기에서는 실행해 보지 않았고 스토어 배포도 없습니다.
- [약관 동의: 공개 문서·가입 문장·기존 회원 대화상자](docs/terms-agreement.md) — `/terms`, `/privacy`, `termsVersion`. 빈칸이 남아 있으면 Vercel의 운영 빌드가 실패합니다. mock에서 확인했고 운영 배포 상태와 구분합니다.

## Mock API (OpenAPI 기반 요약)
- `.github/openapi-*.json` 스펙을 기반으로 인증(v0), 작업/일정/통계(v1), 알림(v0) 엔드포인트를 프런트 내부에서 가로채는 모크를 추가했습니다.
- 개발 모드에서만 동작하며 `VITE_USE_MOCK_API=true`를 `.env.local` 등에 추가한 뒤 `npm run dev`를 실행하면 활성화됩니다.
- 기본 계정: `demo / demo1234` (토큰은 클라이언트에서 생성된 JWT 모양 문자열), 초기 일정/작업/통계/푸시 구독 플로우가 포함되어 있습니다.
- 이메일 인증 코드는 메일 대신 브라우저 콘솔(`[mock] … 인증 코드`)에 남습니다. `demo`는 이메일(`demo@example.com`)이 등록돼 있고, `pinit / pinit`은 없어 로그인하면 이메일 등록 화면으로 갑니다. 모크 상태는 새로고침하면 처음으로 돌아갑니다(refresh 쿠키와 로그인 수단은 남습니다).
- 로그인하면 모크 refresh 쿠키가 남고 로그아웃하면 지워집니다. `__pinitMock.setRefreshFailure('network' | 'unavailable')`로 세션 갱신 실패를 재현하고 `null`로 되돌립니다([세션 갱신](docs/auth-session-refresh.md#모크-api)).
- 소셜 로그인과 로그인 수단 연결은 제공자로 나가지 않고 `/__mock/authorize/{provider}`를 거쳐 같은 앱의 콜백·설정 화면으로 돌아옵니다. 소셜 로그인은 언제나 `demo`로 끝납니다. 로그인 수단 상태는 `localStorage`에 남고 `__pinitMock.social`로 바꿉니다: `setMember('local' | 'social')`은 `demo`를 비밀번호 회원이나 네이버로 가입한 회원으로 처음부터 만들고(시도 횟수도 지웁니다), `setRecentLogin(true | false)`는 소셜 회원의 최근 로그인 여부를, `failNext('cancelled' | 'account_exists' | …)`는 다음에 돌아올 때의 오류 코드를 정합니다([소셜 로그인](docs/social-login.md#모의-api)).
- 이용약관은 `demo`가 동의한 상태로 시작합니다. `__pinitMock.terms.setAgreed(null)` 뒤 새로고침하면 동의를 묻는 대화상자가 뜹니다([약관 동의](docs/terms-agreement.md#모의-api)).
- 작업 쪼개기(`/v2/task-splits…`)는 요청 상태마다 fixture 작업을 깔아 둡니다. `__pinitMock.split`(`fixtures`, `requests`, `finish`, `settings`, `setAutoFinish`)으로 요청을 끝내고 스위치·동의·횟수를 바꿉니다([작업 쪼개기](docs/task-split.md#mock)).
- 쪼개기 제안 만들기의 거부는 `__pinitMock.split.failNextApply('EXPIRED' | 'ADMIN_ONLY' | 'UNEXPECTED')`로 다음 한 번을 재현합니다. 알림함(`/v2/notifications/notices…`)은 준비·실패 알림을 깔아 두고, 요청이 끝나면 1.5초 뒤 새 알림을 만듭니다([작업 쪼개기](docs/task-split.md#mock)).
- 마인드맵(`/v2/mind-map…`)은 demo 계정에 예시 맵을 깔아 둡니다. `__pinitMock.mindMap`(`failNextSave`, `failNextLoad`, `remoteEdit`, `withdraw`)으로 저장 실패·응답 잃음·다른 기기의 변경·탈퇴한 회원의 처음 저장을 재현합니다([마인드맵](docs/mind-map.md#mock-사용법)).
- 하루 열기(`/v2/day-openings…`)는 demo 계정에 지난 12일의 기록을 깔아 둡니다. `__pinitMock.dayOpening`(`setNow`, `failNextSave`, `remoteSave`, `setSuggestionSource` 등)으로 날짜 바뀜·저장 실패·다른 화면의 변경·AI 대체를 재현합니다([하루 열기](docs/day-opening.md#mock-사용법)).
- 실서버를 사용하려면 플래그를 제거하거나 `false`로 두면 됩니다.

## 기능 변경 문서

- [오늘 남은 일정 다시 짜기](docs/day-replanning.md): 기존 일정의 변경 전후 미리보기와 선택 적용, 보호·실패·캐시 갱신 정책.
