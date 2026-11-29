# 하루 열기 실제 BE 확인

`qa/day-opening/`(mock)은 FE 안에서 서버를 흉내 내 화면을 본다. 이 하네스는 같은 화면을 **실제 BE**(`pinit-monolith`의 시험용 launcher `:modules:task:replanBrowserFixture`, 로컬 전용 H2·고정 시계)에 붙여, REST 계약과 화면이 맞는지 본다. FE에만 두는 파일이다(BE fixture와 빌드한 `dist/`가 있어야 돈다. ui-design에는 두지 않는다). 틀은 `qa/replanning/`과 같다.

## 무엇을 실제로 보내고 무엇을 하네스가 답하나

로컬 서버 `http://127.0.0.1:5187`이 `dist/`를 주고(확장자 없는 경로는 `index.html`), 아래 앞머리의 요청을 본문 그대로 fixture로 넘긴다. 장면의 회원을 `X-Member-Id`로 붙이고 `Authorization`은 버린다.

`/v2/day-openings`, `/v2/plans`, `/v2/tasks`, `/v2/schedules`, `/v2/workspace`(`/v2/workspace/events` 제외), `/v2/spaces`, `/v2/projects`, `/v2/categories`, `/v2/statistics`, `/v2/time-calibration`, `/v2/routines`, `/v2/members`, `/v2/recurrences`, `/v2/tags`, `/v2/trash`, `/v2/task-splits`, `/v2/mind-map`

넘긴 요청마다 `{method, path, search, status, body, response}`를 `native[]`에 남긴다(단언과 `real-contract`가 쓴다). `failNext = 'lost'`는 다음 쓰기 요청을 fixture로 넘겨 반영한 뒤 503을 준다(응답을 잃은 저장).

하네스가 답하는 것(`context.route`): `/v0/me/account`, `/v2/notifications/notices/unread-count`, `/v2/onboarding`(`pendingTour: []`, 자동 열기가 둘러보기를 기다리지 않게), `/v2/workspace/events`(로컬 서버가 SSE 한 줄을 주고 닫지 않는다. 닫으면 앱이 "실시간 연결을 다시 시도하고 있어요" 알림을 띄워 캡처를 가린다). 그 밖의 `/v0`·`/v1`·`/v2`는 `fallbacks[]`에 남기고 `[]`을 준다. 바깥 출처는 `abort`하고 `escaped[]`에 남긴다. 끝에서 `fallbacks`에 `/v2/day-openings`·`/v2/plans`로 시작하는 것이 있거나 `escaped`가 비어 있지 않으면 실패한다.

모든 단계는 가로 넘침·기대 밖 console error를 본다. 단계가 일부러 내는 400·409·503만 기대한 것으로 센다. 두 가지는 하네스 환경 탓이라 모든 단계에서 허용한다: `serviceWorkers: 'block'`이면 `register()`가 undefined를 줘 앱의 등록 후 로그가 실패하고, 앱의 `httpClient`는 새 질의가 앞선 요청을 취소(AbortError)해도 `Network Error`로 남긴다.

## 돌리는 법

뷰포트마다 fixture를 **새로** 띄운다. 이유: `/replan-fixture/reset`이 하루 열기 표를 지우지 않고(reset 뒤에도 오늘 기록이 남는다), 회원 설정이 9801(ACTOR)·9802(CREATOR) 둘에게만 있어 다른 회원을 만들 수 없고, fixture는 15분 뒤 저절로 닫힌다. 하네스는 시작에서 두 회원의 R1 `opening`이 `null`인지 보고 아니면 아무것도 쓰지 않고 멈춘다.

```bash
# 1. FE를 로컬 서버 주소로 빌드한다(VITE_USE_MOCK_API는 주지 않는다: 빌드에 mock이 들어가지 않는다)
VITE_API_BASE_URL=http://127.0.0.1:5187 VITE_AUTH_BASE_URL=http://127.0.0.1:5187 \
VITE_NOTIFICATION_API_BASE_URL=http://127.0.0.1:5187 npm run build

# 2. BE fixture를 띄운다(pinit-monolith 체크아웃에서, 소스는 바꾸지 않는다). 기동 약 11초, 15분 뒤 저절로 닫힌다.
#    로케일을 주지 않으면(기본 POSIX) compileTestJava가 한글 중첩 클래스 이름으로 실패한다.
LC_ALL=C.UTF-8 LANG=C.UTF-8 ./gradlew --no-daemon :modules:task:replanBrowserFixture --offline --max-workers=2 --console=plain
#    `REPLAN_BROWSER_FIXTURE_READY …`가 나오면:

# 3. 하네스(뷰포트 하나)
REAL_VIEWPORT=desktop node qa/day-opening-real/local.mjs      # 마지막 줄: day-opening real QA: 모든 단계 통과

# 4. fixture를 닫고(`{"fixture":true,"closing":true}`) 다른 두 뷰포트(`tablet`, `mobile`)도 새 fixture로 한 번씩 더 한다
curl -s --noproxy '*' -X POST http://127.0.0.1:18086/replan-fixture/shutdown
```

환경 변수: `REAL_FIXTURE_ORIGIN`(기본 `http://127.0.0.1:18086`, `127.0.0.1`·`http:`·경로 `/`만 받는다), `REAL_VIEWPORT=desktop|tablet|mobile`(필수, desktop 1280×860 · tablet 768×1024 · mobile 390×800), `REAL_CHROMIUM_PATH`(선택). 하네스를 마친 뒤에는 기본 설정 `npm run build`로 `dist/`를 다시 만든다(위 빌드는 로컬 서버 주소가 박혀 있다). 캡처와 `report.json`은 `.runtime/`(커밋하지 않는다, 매번 비운다)에 남고, 실패하면 `failure.{png,html,json}`도 남는다.

## 장면(한 fixture 안에서 차례로)

`seed` → `real-auto-open`(9802) → `real-flow`(9801: 시작·몸풀기·고르기(검색의 `status=OPEN`)·왜(R3 `NONE`)·`rejected`(400, 서버 문구 그대로)·`close-resume`·`conflict`(409)·`save-lost`(503 뒤 재시도의 409)·남은 답·오늘 가능한가(시간 안이고 미룬 일이 없으면 줄 목록 `li.day-opening__budget-row`가 없다)·`real-back`(위 막대의 ← `이전 단계`가 마지막 일의 `오늘 이 일에 몇 분 쓸까요?`로 돌아가 저장된 분을 고른 채 들어가고 R2 `PUT`을 보내지 않는다. 시간 안에 남는 다른 칩을 골라 확인·계속하면 R1의 그 항목 `plannedMinutes`가 새 값이다. 이어서 `page.goBack()` 한 번이 막아 주는 기록을 걷어 같은 주소 `/app/day-opening`에서 한 단계 앞으로 가고, 다시 계속해 오늘 가능한가로 온다)·첫 순서·마무리 R4 — 마무리 뒤 오늘 계획 판의 줄 수·첫 줄·합계 글과 꽂힌 핀, 폰은 펼친 판) → `real-start-first`(09:20 `NOT_STARTED` 일정이 `IN_PROGRESS`) → `real-plan`(다시 연 날은 핀이 꽂힌 채·색종이 없음·마무리 연출 없음, 고른 일만, 일정 없는 개인 할 일 A만 저장된 분 길이의 블록(`real-back`이 마지막 일의 분을 바꾸므로 45분이 아니라 R1에서 읽은 값. 이번 실행에서는 마지막 일이 A였고 30분이 됐다), apply 201) → `real-today-share`(`TODAY_SHARE` R5 204) → `real-complete`(`COMPLETION` R5, `나중에`는 보내지 않음, 고르지 않은 할 일은 묻지 않음) → `real-redecide-kept`(R4b, 완료한 할 일도 고른 채, PUT 200) → `real-day-finished`(다른 화면이 마침 → 409 `DAY_FINISHED`) → `real-review`(주간 리뷰 `GET /v2/statistics/weekly-review`의 `commitments`·`misses`의 키 모음을 견주고, 같은 주 R6 응답에서 하네스가 ADR §7대로 따로 센 값과 `deepEqual`로 맞춘 뒤, 화면의 `다짐 회고` 제목·`하루를 연 날 N/7일`·결과별 띠의 수를 본다) → `real-contract`(하루 열기 응답마다 키 모음을 `src/features/day-opening/api/dayOpeningApi.ts` 타입에서 옮겨 적은 목록과 견준다. 모자라거나 남는 키가 있으면 실패하고 이름을 낸다. R6 `GET /v2/day-openings?from&to`와 `PUT /v2/day-openings/consent`의 409 `CONSENT_OUTDATED`는 하네스가 직접 불러 같이 견준다).

후보는 8개까지다(BE `DayOpeningPolicy.MAX_CANDIDATES`). 하네스는 `seed`에서 오늘 마감인 일정 없는 할 일 넷(`채움 할 일 1~4`)을 더 만들어 개인 할 일 A·B가 후보 밖에 있게 하고, 고르기에서 `다른 할 일 찾기`로 A를 더한다(검색은 후보에 이미 있는 할 일을 빼고 보인다).

## 실제 BE로 보지 않는 것

fixture가 보여 줄 수 없는 것은 mock 장면(`qa/day-opening/local.mjs`의 `midnight`·`ai-history`·`ai-slow`·`review` 등)과 `docs/day-opening.md`의 계약 대조표로만 본다.

- 자정(`DAY_CHANGED` 화면): 시계가 고정이다.
- AI 동의 카드·AI 선택지·`CONSENT_OUTDATED`: AI 스위치가 꺼져 있고 키가 없다(`suggestions.available: false`). `CONSENT_OUTDATED`는 키 모음만 직접 불러 견준다.
- `MEMBER_WITHDRAWN`: 탈퇴 표시를 쓰는 fixture 경로가 없다.
- 다짐 회고의 여러 날·미룬 항목·실제 시간을 아는 값: fixture는 하루뿐이고 시계가 고정이라 이 흐름의 일정은 1분 이상 돌지 않는다. BE는 1분 미만이면 실제 시간을 모름(`null`)으로 둔다(ADR §7, D5-R2). 하네스의 `expectedCommitments`도 같은 규칙이고, `real-review`는 R6 항목에 `actualMinutes: 0`이 없음을 본다. 센 값의 규칙은 `real-review`가 R6 응답과 견주지만 이 한 날의 값만 본다(순수 함수 `expectedCommitments`는 여러 날도 세도록 썼으나 여러 날 입력으로는 돌려 보지 않았다).
- 인증·알림·SSE·온보딩: 화면 표시용 대역이다(합성한 앱 전체의 인증 E2E가 아니다).

## 운영 주소에는 쓰지 않는다

이 하네스는 `127.0.0.1`이고 `/replan-fixture/info`가 `fixture:true`일 때만 요청을 보낸다. 쓰기(할 일 만들기·저장·마침)는 모두 쓰고 버리는 H2에 간다. `/replan-fixture/*`는 시험용 launcher의 경로이고 운영 앱에 없다. 위 단언을 풀거나 `REAL_FIXTURE_ORIGIN`을 다른 주소로 돌리지 않는다.
