# 오늘 일정 자동 배치 (오늘 남은 일정 다시 짜기)

2026-11-09 기능 변경 문서이고, 2026-12-02 A2 변경으로 사용자 흐름·정책·REST 계약을 아래처럼 고쳤다. 변경 요약과 확인 범위는 [오늘 일정 자동 배치 (A2 FE)](day-arrangement.md)에 있다. 2026-11-27(ADR-0037) 이전의 공간·프로젝트 범위 설명은 이 문서에서 걷어 냈고, 아래 "검증"의 옛 실행 기록에만 이력으로 남아 있다. 이 문서는 운영 배포 완료를 뜻하지 않는다. BE는 pinit-monolith PR #271(`claude/day-arrangement-a1`)의 `docs/planner/day-replanning.md`가 원본이고, 이 FE는 아직 그 서버에 붙여 보지 않았다.

## 사용자 흐름

하루 계획(`/app/plan`)은 오늘 일정 자동 배치 화면이다(제목 "오늘 일정 자동 배치"). 공간·프로젝트와 상관없이 **내 오늘 일정 전체**를 다룬다. 이 화면은 오늘만 다루고 URL 파라미터를 읽지 않는다. 장애물은 완료하지 않은 내 모든 일정이고, 시작까지 여유는 "시작까지 여유" 입력(뒤에 단위 "분")으로 0~240분의 정수만 받으며 기본값은 0이다.

1. 화면을 열면 미리보기를 한 번 받는다. 그 뒤로는 **미리보기**를 누르면 서버가 오늘 남은 일정의 변경 전후를 제안한다. 이 요청은 일정을 저장하지 않는다. 결과는 시간표와 줄 목록으로 보인다.
2. 변경 전후 시각, 배치하지 못한 이유, 그대로 두는 일정을 확인한다. 제안된 변경은 처음에 모두 선택된다. 개별 체크를 해제할 수 있고 시간·길이를 직접 편집하는 기능은 없다. 체크를 풀어도 줄 순서는 유지한다.
3. 바뀜·못 놓음·`TIME_PINNED` 줄에는 "시각 고정" 토글이 있다. 바꾸면 `PATCH /v2/schedules/{id}`(`{ "timePinned": bool }`, 버전 없음)로 저장하고 곧바로 새 미리보기를 받는다. 옛 미리보기로는 적용하지 못한다. 보정 설정을 바꾸면 패널이 다시 열려 그 설정으로 새 미리보기를 받는다(입력한 "시작까지 여유"는 남는다).
   - 고정 뒤 저절로 받은 새 미리보기에서도, 회원이 이번 미리보기에서 체크를 푼 바뀜은 풀린 채로 둔다. 고르지 않은 일정이 옮겨지지 않게 하기 위해서다. 회원이 **미리보기**를 직접 누르면(여유를 바꾼 뒤 포함) 처음처럼 모두 고른다.
   - 저장 결과는 상태 줄(`role="status"`)로 "시각 고정을 켰어요"·"시각 고정을 껐어요"·"시각 고정을 바꾸지 못했어요"라고 알린다(실패 이유는 오류 줄에 따로 보인다). 저장하는 동안 토글이 꺼져 포커스를 잃으므로, 다 끝나면 새 미리보기에서 같은 일정의 토글로 포커스를 돌려준다(토글이 없는 줄이면 그 줄, 줄이 없으면 "미리보기" 제목, 미리보기를 받지 못했으면 **미리보기** 버튼).
4. **N개 적용**을 누르면 체크한 기존 일정의 시간을 바꾼다. 새 일정을 만들거나 작업을 여러 일정으로 나누지 않는다. 미리보기 그대로이고, 선택하지 않은 일정과 겹치면 서버가 전체를 거부한다.
5. 성공하면 해당 ID의 중앙 일정 캐시를 무효화하고 `schedule:changed`로 날짜 목록 캐시를 무효화한다. 성공한 스냅샷은 지우므로 화면 갱신 실패 때문에 같은 적용을 다시 보내지 않는다.

`DayReplanningPanel`·`useDayReplan`·`api/replanning.ts`가 전용 구현이다. 회원·시간대가 바뀌면 패널을 다시 마운트하고, 응답을 반영하기 전에 actor·요청 sequence를 비교해 이전 요청의 지연 응답이 새 화면을 채우지 않게 한다. 하루 계획에서 하던 제안 만들기·승인 화면(`/v2/plans`)은 없어졌다.

## 정책과 서버 책임

- 서버는 내 오늘의 시작 전 일정 가운데 시각 고정이 꺼진 것을 옮길 후보로 본다. 일정은 늘 내 것이라 공간 구분이 없다(ADR-0037). 작업이 연결되지 않은 일정도 후보다.
- **시각 고정**이 켜진 일정, 반복 회차, 진행 중·일시정지·완료 일정은 그대로 두고 장애물로 남는다. 보호 이유 `TIME_PINNED`인 줄은 켜진 시각 고정 핀과 "고정" 꼬리표(핀 아이콘)를 보인다. 다른 회원의 일정은 응답에 나오지 않는다.
- 마감·선행 관계·생활 시간/날짜 예외·회원 시간대·보정 설정·10분 버퍼를 서버가 계산한다. 옮길 일정의 시작 하한은 `max(지금 + 시작까지 여유, 선행 작업 일정의 끝 + 10분)`이다. 원래 시작은 하한이 아니어서, 빈 시간이 있으면 일정이 원래 시작보다 **앞으로** 옮겨진다(앞당김). 오늘 날짜를 넘기지 않는다.
- 길이는 저장된 일정 길이와 현재 작업의 보정 예상 시간 중 큰 값이다. 저장된 길이를 줄이거나 계수를 거듭 곱하지 않는다. 옮길 줄의 "기록 기반 길이"는 보정 설정으로 길이를 계산했다는 표시이며 실제 길이가 늘었다는 뜻은 아니다.
- 사용자가 일정 시각을 직접 바꾸는 경로(일정 만들기·수정, 끌어 옮기기, 시간 이동)는 `timePinned: true`를 함께 보내 자동 배치가 그 시각을 다시 옮기지 않게 한다.
- 선택하지 않은 변경과 배치하지 못한 일정은 원래 시각에 남는다. 전체 미리보기에는 맞는 제안도 일부만 고르면 원래 자리·선행 순서와 겹칠 수 있고, 이때 서버가 409로 전체를 거부한다. FE는 함께 골라야 하는 일정을 안내하며 자동으로 대신 고르지 않는다.
- 적용은 서버가 소유권·상태·버전·시간 충돌·생활 시간·선행 관계를 다시 검증하는 원자적 요청이다. 하나라도 거부되면 전체가 적용되지 않는다. FE 검증은 서버 검증을 대체하지 않는다.

도메인·잠금·트랜잭션 규칙의 원본은 BE의 `docs/planner/day-replanning.md`다. 회원 설정의 시간대를 요청 `zoneId`로 쓰며 서버는 다른 시간대 요청을 거부한다.

## REST 계약

| 경로 | 본문 | 응답 |
| --- | --- | --- |
| `POST /v2/plans/replan` | `{ date, zoneId, delayMinutes }` | `{ date, zoneId, delayMinutes, plannedAt, snapshotToken, windowStart, windowEnd, changes, protectedSchedules, unplaced }` |
| `POST /v2/plans/replan/apply` | `{ date, zoneId, delayMinutes, plannedAt, snapshotToken, selectedScheduleIds }` | `{ appliedScheduleIds }` |
| `PATCH /v2/schedules/{id}` | `{ timePinned }` | 일정 응답(FE는 본문을 쓰지 않는다) |

- 요청에 `spaceId`·`projectId`를 보내지 않는다. `date`는 회원 시간대의 오늘이다. 모든 응답 시각은 ISO instant 문자열(`...Z`)이며 FE는 응답 `zoneId`로 표시한다.
- `changes`: `{ scheduleId, taskId, title, expectedVersion, beforeStart, beforeEnd, afterStart, afterEnd, calibrationApplied }`에 관계 필드 `taskTitle, predecessorTaskIds, successorTaskIds`가 붙는다. 작업이 없는 일정이면 `taskId`·`taskTitle`이 null이고 관계 목록은 비어 있다. 관계는 같은 응답에 나오는 작업만 담는다.
- `protectedSchedules`: `{ scheduleId, title, start, end, reason }`와 같은 관계 필드. 이유는 `TIME_PINNED`, `RECURRING_SCHEDULE`, `IN_PROGRESS`, `SUSPENDED`, `COMPLETED`, `TASK_UNAVAILABLE`, `OUTSIDE_TODAY`다. 공간 범위가 없어졌으므로 `NOT_ASSIGNED_TO_YOU`·`OUTSIDE_SPACE`·`OUTSIDE_PROJECT`·`INDEPENDENT_APPOINTMENT`는 서버가 더 보내지 않는다(앞의 셋은 FE에 옛 서버 응답용 문구가 방어로 남아 있고, `INDEPENDENT_APPOINTMENT` 문구는 지웠다).
- `unplaced`: `{ scheduleId, taskId, title, reason }`와 같은 관계 필드. 이유는 `DEADLINE_PASSED`, `PREDECESSOR_NOT_PLACED`, `NO_FITTING_SLOT`다. 유지·못 옮김 이유는 마침표 없는 짧은 꼬리표("진행 중", "마감 안에 못 끝냄" 등)로 보이고, 알 수 없는 이유는 "옮길 수 없음"으로 보인다.
- 미리보기는 15분 유효하다. FE도 만료된 적용 버튼을 막고 서버가 최종 유효성을 검사한다. `plannedAt`·`snapshotToken`은 받은 값을 그대로 보내며 FE가 변경된 시간을 만들지 않는다.

인증·재발급·오류 본문은 기존 `httpClient`를 쓴다. 409(`error: REPLAN_CONFLICT`)는 공통 문구와 서버 메시지를 보이고 선택·미리보기를 유지한다. 함께 골라야 하는 일정이 있으면 알려 주며, 선택을 조정하거나 새 미리보기로 다시 시도할 수 있다. 네트워크 단절·5xx처럼 적용 결과가 불확실하면 같은 스냅샷의 재적용을 막고 새 미리보기를 요구한다. 미리보기 갱신 실패도 예전 스냅샷의 적용을 다시 허용하지 않는다. 403/404/410은 미리보기·선택을 지우고 재전송을 막는다. 일시 네트워크 오류를 권한 박탈로 처리하지 않는다.

## 검증

2026-12-02 A2 변경의 실행 기록과 확인하지 못한 범위(실제 BE·브라우저)는 [day-arrangement.md](day-arrangement.md)에 있다. 아래 기록은 공간·프로젝트 범위를 보내던 **옛 계약**(2026-11) 기준의 이력이며 현재 코드의 성공 증거로 쓰지 않는다. 특히 `qa/replanning`의 브라우저·H2 검증은 `spaceId`·`projectId`를 보내던 시점의 것이다.

`tests/day-replanning.test.mjs`는 실제 API·hook·패널 모듈을 로드하는 모의 React/API 하네스를 사용한다. 입력 범위, 원래 ID와 서버 토큰의 선택 전송, 지연 응답 취소, unmount/계정 변경, 중복 적용 차단, 409 선택 보존, 결과 불확실 시 재적용 차단, 성공 후 갱신 실패, 15분 만료, 회원 시간대 표시, 중앙 캐시의 선택 ID 제거를 검사한다. BE 배치 알고리즘·소유권·동시성·롤백의 증거는 BE 테스트와 별도로 읽는다.

### 2026-11-09 최초 구현 실행 기록 — 공간 모델 merge 이전

- `npm test -- --test-reporter=tap`: **231개 통과, 실패·건너뜀 0**. 이 기능의 신규 테스트는 13개다.
- `npm run lint`: 통과. 기존 `baseline-browser-mapping` 갱신 안내는 남아 있다.
- `npm run build`: TypeScript·Vite 통과. JS 번들 679.45 kB(압축 211.28 kB)와 기존 500 kB 청크 경고를 확인했다.
- `git diff --check`: 통과.
- 실제 로컬 PlanPage를 Chrome headless/Playwright에서 열고 **30분 → 미리보기 → 일부 선택 → 409 선택 유지 → 같은 선택 재시도 성공 → 새 미리보기**를 검증했다. 선택한 기존 ID `101`만 적용 요청에 포함됐고, 성공 후 적용 가능한 예전 미리보기가 제거됐다.
- 1365×1000 데스크톱 및 390×844 모바일 화면을 캡처해 확인했다. 모바일 가로 넘침 0, 입력/미리보기 버튼의 키보드 포커스 이동, page error 0을 확인했다.

브라우저 검증은 모든 API 응답을 별도 Playwright route fixture로 제공하고 외부 네트워크를 차단한 화면·전송 계약 검증이다. 기존 `VITE_USE_MOCK_API` 내장 mock에는 새 재배치 경로를 추가하지 않았다. 실제 BE·DB·인증을 연결한 E2E, 실제 기기·스크린 리더·운영 배포는 미확인이다. BE의 도메인·컨트롤러·롤백 테스트 결과와 이 기록을 구분한다.

### 목적 공간 모델 통합 검증 — c064 기준의 기록

- 기본 브랜치 `c064de4a2a3a66bd190671e7853810c7d242996c`를 feature merge commit `c711c98dcfcd7538ce0388d572bb1163bb9060df`로 반영했다. 기존 workspace 캐시의 접근·버전·이동 응답 차단과 CI/브라우저 fixture 계약을 보존했다.
- `node --test --test-concurrency=1`: **275개 통과, 실패·건너뜀 0**. 재배치 전용 20개 검사에는 공간·프로젝트 전환의 지연 응답, 적용 중 전환, 리소스 제거/참여 해제, 이벤트 없는 revision 변경, preview/apply 403/404/410, canonical 범위 거부가 포함된다.
- `npm run lint`, `npm run build`: 통과. 349개 모듈, JS 735.37 kB(압축 227.14 kB), 기존 청크 크기·baseline 안내 유지.
- 이 단락의 `c064`/`436bcf8ef08dc73f8cba86e96a227d81f0529f5e` 시점에는 기존 `Workspace browser QA` 승인 브랜치 조건을 유지해 해당 운영 쓰기 job이 skipped였다. 최신 `3baa`에서 그 workflow가 제거된 사실은 아래 최종 재확인 기록과 구분한다.

### 폐기 가능한 Task/H2를 연결한 실제 재배치 REST 브라우저 검증

BE `Pinit-Scheduler/pinit-monolith@048c72dce2bce486d987639722b60febb76f38e6`의 [test-only launcher](https://github.com/Pinit-Scheduler/pinit-monolith/blob/048c72dce2bce486d987639722b60febb76f38e6/modules/task/src/test/java/me/gg/pinit/browserfixture/ReplanBrowserFixture.java#L28)와 [Gradle 실행 task](https://github.com/Pinit-Scheduler/pinit-monolith/blob/048c72dce2bce486d987639722b60febb76f38e6/modules/task/build.gradle)를 사용했다. launcher는 현재 KST 날짜의 09:00 고정 clock, 별도 H2 메모리 DB, localhost bind, test identity, 15분 종료 제한을 사용한다. 운영 app JAR에 포함하지 않는다.

FE의 [로컬 브라우저 harness](../qa/replanning/README.md)는 실제 빌드된 PlanPage를 열고 두 재배치 경로만 로컬 proxy를 통해 **실제 Spring REST controller → DayReplanningService → H2 SQL**로 전송한다. 재배치 응답을 route fixture로 대신 만들지 않았다. 다른 공간 UI·인증 표시 API는 로컬 fixture이므로 composed app/authentication/SSE 전체 E2E와 구분한다.

최종 고정 clock fixture에서 다음을 확인했다.

- 프로젝트 선택을 유지한 A 미리보기 응답을 지연시킨 뒤 B 공간으로 이동해도 A의 제목·선택이 되살아나지 않았다. B의 실제 응답에 A 일정이 없었다.
- 다시 A의 프로젝트를 선택하면 preview/apply가 모두 같은 `spaceId`·`projectId`를 보냈다.
- 실제 DB 버전을 바꿔 받은 409에서 체크 상태가 유지됐다. 새 미리보기 뒤 **선택한 기존 Schedule 하나**를 적용했다.
- 별도 실제 fixture 조회와 다음 실제 미리보기의 `beforeStart`에서 적용한 시작 시각이 영속됐고, 선택하지 않은 일정의 시작은 그대로임을 확인했다.
- 실제 H2 참여 관계를 제거하고 SSE/공간 표시 fixture를 갱신하지 않은 상태에서도 적용의 404가 미리보기·선택을 지우고 재전송을 막았다. 409·404에서 audit/outbox 행 수가 늘지 않았으며 거부된 적용이 시간을 바꾸지 않았다.
- page error 0, 외부 네트워크 요청 0, 모바일 390×844 가로 넘침 0. 데스크톱과 접근 거부 후 모바일 화면을 캡처해 확인했다.

재현 코드는 `qa/replanning/local.mjs`, 실행법은 `qa/replanning/README.md`다. report·PNG는 ignored `qa/replanning/.runtime/`에 남긴다. 검증 후 로컬 proxy/browser와 BE fixture를 종료했다. 실제 운영 데이터, 정상 인증 발급/갱신, production SSE·MySQL 브라우저 통합, 실제 기기·스크린 리더·운영 배포는 이 검증의 범위가 아니다.

### 최종 기본 브랜치 재확인 — OAuth/QA 정리 반영

- `master@3baa37ec247324497aa4b40e8c068c447f41899e`를 일반 merge commit `2d84dbf93723b33a9197648b406cf902af640318`로 반영하고 `git merge-base --is-ancestor origin/master HEAD` 종료 코드 0을 확인했다.
- 이전 native 검증 HEAD `436bcf8ef08dc73f8cba86e96a227d81f0529f5e`와 비교한 재배치·공간·일정 캐시·HTTP client/config·`qa/replanning/local.mjs`·루트 의존성 및 Playwright lock 차이는 0이다. 따라서 20개 재배치 검사, 275개 전체 검사 및 위 native 10개 시나리오의 구현 근거를 유지하며 DB fixture를 불필요하게 다시 실행하지 않았다.
- 실제 변경된 OAuth 동의와 SW cache 연결 검사는 `node --test --test-concurrency=1 tests/oauth-consent.test.mjs tests/service-worker-cache-version.test.mjs`로 **16개 통과, 실패·건너뜀 0**을 확인했다.
- master의 정리에 따라 운영 쓰기용 `Workspace browser QA`와 이전 safety unit 파일은 제거된 상태를 그대로 받아들였다. 남은 canonical smoke는 master push 전용 읽기 검사다. 로컬 비신뢰 이벤트에서 `TRUSTED_MASTER_REQUIRED`로 네트워크 전에 거부됨을 확인했고, canonical/local harness syntax check와 공유 Playwright `1.65.0` 모듈 해석을 확인했다. 운영 canonical 검사를 실행한 기록은 아니다.
- 최신 merge에서 `npm run lint`, `npm run build`, `git diff --check` 통과. 349개 모듈, JS 734.98 kB(압축 227.00 kB), 기존 청크 크기·baseline 안내 유지. 전체 검사 275개와 native 10개 검증은 위 동일 구현의 실행 기록이며 이번 재확인에서 반복 실행한 것으로 적지 않는다.
