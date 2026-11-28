# 하루 열기 (ADR-0038)

이 문서의 다른 절은 Task 7이 채운다. 아래는 Task 4의 결과다.

## 계약 대조

TS 타입(`src/features/day-opening/api/dayOpeningApi.ts`), mock(`src/mocks/dayOpening.ts`, 하루 계획은 `src/mocks/planner.ts`)을 실제 백엔드(`pinit-monolith` head `782920d`, 읽기 전용)와 견줬다. 이 절의 BE 경로는 `modules/task/src/main/java/me/gg/pinit/pinittask/` 아래다.

- 기준: BE는 D3 리뷰(`7df8964`) 이후 하루 열기·하루 계획 소스가 바뀌지 않았다(`git log 7df8964..HEAD -- interfaces/dayopening application/dayopening domain/dayopening interfaces/planning application/planning`가 비어 있다. `782920d`는 ADR 글만 고쳤다).
- 결과: D3 리뷰의 C1~C20이 모두 반영돼 있고, 새로 찾은 계약 차이는 없다. 그래서 ui-design도 FE의 `src`도 고치지 않았고 다시 옮길 것이 없다.
- 남은 가정은 C21 하나(주간 리뷰 `commitments`)다. BE에는 아직 없다(D5).

### 경로와 본문

| 항목 | BE (파일:줄) | TS (줄) | mock (줄) | 판정 |
|---|---|---|---|---|
| R1 `GET /v2/day-openings/today` | `interfaces/dayopening/DayOpeningControllerV2.java:60` | `fetchDayOpeningToday` 133 | `readToday` 331 | 같음 |
| R2 `PUT /today` | `DayOpeningControllerV2.java:103` | `saveDayOpening` 135 | `saveToday` 496 | 같음 |
| R3 `POST /today/suggestions` | `DayOpeningControllerV2.java:71` | `requestSuggestions` 138 | `suggest` 640 | 같음 |
| R4 `POST /today/finish` | `DayOpeningControllerV2.java:128` | `finishDayOpening` 141 | `finishOrReopen` 568 | 같음 |
| R4b `POST /today/reopen`, 본문 `{date, expectedVersion}` | `DayOpeningControllerV2.java:142`, `dto/DayOpeningFinishRequest.java:11` | `reopenDayOpening` 144 | `finishOrReopen` 568 | 같음 |
| R5 `PUT /items/{itemId}/outcome`, 204 | `DayOpeningControllerV2.java:155` | `saveOutcome` 147 | `saveOutcome` 598 | 같음 |
| R6 `GET /v2/day-openings?from&to` | `DayOpeningControllerV2.java:170` | `fetchDayOpenings` 151 | `readRange` 616 | 같음 |
| 동의 `PUT /consent`, 본문 `{disclosureVersion}` | `DayOpeningControllerV2.java:87` | `saveDayOpeningConsent` 157 | `saveConsent` 668 | 같음 |

### 응답 레코드(필드 이름과 null 여부)

| BE 레코드 | BE 필드(null 가능) | TS | mock | 판정 |
|---|---|---|---|---|
| `DayOpeningTodayResponse` (`dto/DayOpeningTodayResponse.java:15`) | `date`, `zoneId`, `opening`(null), `candidates`, `remainingMinutes`, `streak`, `warmup`(null), `yesterdayPending`, `suggestions` | `DayOpeningToday` 70 | `readToday` 331 | 같음 |
| `DayOpeningView` (`application/dayopening/DayOpeningView.java:8`) | `id`, `date`, `startedAt`, `finishedAt`(null), `firstTaskId`(null), `version`, `items` | `DayOpeningView` 34 | `openingView` | 같음 |
| `DayOpeningItemView` (`DayOpeningItemView.java:12`) | `id`, `taskId`, `position`, `taskTitle`, `taskState`, `impact`·`impactSource`·`doneCondition`·`doneConditionSource`·`plannedMinutes`(모두 null), `deferred`, `outcome`, `outcomeVia`(null), `actualMinutes`(null) | `DayOpeningItemView` 17 | `itemView` | 같음. `taskState`는 `ACTIVE`·`TRASHED`·`NOT_ASSIGNED`·`GONE`(`domain/dayopening/model/TaskState.java`)와 TS 13이 같다 |
| `CandidateView` (`CandidateView.java:9`) | `taskId`, `title`, `deadlineDate`(null), `importance`, `defaultMinutes`, `preselected`, `calibrationFactor`(null) | `CandidateView` 44 | `readToday` | 같음 |
| `Streak` (`domain/dayopening/model/Streak.java:14`) | `current`, `todayDone` | `Streak` 15 | `streakOf` | 같음 |
| `WarmupQuestion` (`domain/dayopening/model/WarmupQuestion.java:6`) | `kind`, `prompt`, `choices`, `answerIndex`, `explanation` | `WarmupQuestion` 54 | `warmupFor` | 같음. `kind`는 `NEAREST_DEADLINE_DDAY`·`SCHEDULED_TODAY`·`DUE_THIS_WEEK_COUNT` |
| `suggestions` = `SuggestionStatus` (`application/dayopening/suggestion/SuggestionStatus.java:10`) | `available`, `consent{currentVersion, consented, provider}`, `dailyLimit`, `usedToday` | `SuggestionAvailability` 62 | `readToday` | 같음. `currentVersion` `"1"`, `provider` `"Anthropic"`(`domain/dayopening/model/DayOpeningDisclosure.java:9-10`)가 mock 상수와 같다 |
| R2 응답 `DayOpeningVersionResponse` | `{version}` | 135 | `saveToday` | 같음 |
| R3 `DayOpeningSuggestionResponse` (`dto/DayOpeningSuggestionResponse.java:9`) | `{source, items[{taskId, impacts, doneConditions}]}` | `SuggestionsResponse` 95 | `suggest` | 같음. `NONE`이어도 고를 수 있는 할 일마다 빈 배열 항목이 온다(`DayOpeningSuggestionService.fallback`). 할 일이 하나도 안 남았을 때만 `items: []`다. mock도 같다 |
| R4 `DayOpeningFinishResponse` (`dto/DayOpeningFinishResponse.java:6`) | `{version, streak}` | 141 | `finishOrReopen` | 같음 |
| R6 `DayOpeningRangeResponse` (`dto/DayOpeningRangeResponse.java:8`) | `{from, to, openings}` | 151 | `readRange` | 같음. TS 151 위의 주석 "D1이 확정할 가정"은 이제 확정된 사실이라 낡았다(동작과 무관, 남긴 차이 4) |
| 동의 응답 `DayOpeningConsentResponse` | `{disclosureVersion, consentedAt}` | 157 | `saveConsent` | 같음 |

Jackson 설정에 null 생략이 없다(`NON_NULL`은 `LoginResponse`·`SplitContextJson`에만 있다). null 필드는 키가 그대로 온다.

### 409 본문과 화면의 분류

| `code` | BE 근거 | 본문 | 문구 | TS `classifySaveError` (211) | mock |
|---|---|---|---|---|---|
| `VERSION_CONFLICT` | `domain/dayopening/exception/DayOpeningConflictException.java` | `{code, message, latestVersion}` | `CONCURRENT_CHANGE` | `conflict` | R2·R4·R4b |
| `DAY_FINISHED` | 같음. `DayOpeningService.save`가 version보다 먼저 검사 | 같음, `latestVersion`은 지금 version | `DAY_FINISHED` | `conflict` | R2 |
| `DAY_CHANGED` | 같음. `requireToday` | 같음, `latestVersion`은 행 version(없으면 0) | `DAY_CHANGED` | `day-changed`(새 날) | R2·R4·R4b |
| `MEMBER_WITHDRAWN` | `DayOpeningControllerAdvice.java` `handleWithdrawn` | `{code, message, latestVersion: null}` | `WITHDRAWN` | `lost`(D3 계획) | `setWithdrawn`으로만 |
| `CONSENT_OUTDATED` | `handleConsentOutdated`, `dto/DayOpeningConsentOutdatedResponse.java:6` | `{code, message, currentVersion}` | `CONSENT_OUTDATED` | `isConsentOutdated`(231) | 동의 |

검사 차례(`DayOpeningService.save`): 요청 날짜 → (처음 저장이면) 탈퇴 → 마친 날 → version → 항목 규칙. mock `saveToday` 496-505가 같다. R4는 마친 날에 `expectedVersion ∈ {version, version-1}`이면 같은 값 200, 행이 없으면 `VERSION_CONFLICT` 0. R4b는 version 대조가 먼저이고 마치지 않은 날이면 그대로 돌려준다. mock이 같다(C6·C7).

### 400 본문

BE는 모두 `ErrorResponse{timestamp, status, error, message, path("uri=…"), errors[{field, rejectedValue, reason}]}`다.

| 경우 | BE | mock | 판정 |
|---|---|---|---|
| 규칙 위반(R2) | `errors[i].field`는 `items[i].taskId`·`.plannedMinutes`·`.impact`·`.doneCondition`·`.impactSource`·`.doneConditionSource`, `firstTaskId`, `items`(개수). `rejectedValue`는 규칙 이름, `reason`은 규칙 문구(`dto/DayOpeningSaveRequest.java` `locate`) | `validate` 382 | 같음 |
| 모양(빠진 값) | `date`·`expectedVersion`(음수면 값 포함)·`items`·`items[i]`·`items[i].taskId`를 모두 모은다. `message`와 `reason`은 `INVALID_REQUEST`, `rejectedValue: null` | `readSaveBody` 426 | 같음 |
| 모양(틀린 종류) | Jackson 경로 하나(`items[2].impactSource`, `date`), `rejectedValue: null` | `readSaveBody` 426 | 같음 |
| 깨진 JSON·본문 없음 | `UNREADABLE_BODY`, `errors: []` | `unreadable` | 같음 |
| R3 `taskIds` 없음 | `field: taskIds` | `suggest` 640 | 같음 |
| R5 | 모양(`outcome`·`via` 모음) → `OUTCOME_NONE`(`field: outcome`, `rejectedValue: OUTCOME_NONE`) → 404(`ITEM_NOT_FOUND`, 전체 `ErrorResponse`) | `saveOutcome` 598 | 같음 |
| R6 | `RANGE_INVALID`는 `field: from`, `RANGE_TOO_LONG`는 `field: to`, 날짜를 못 읽으면 일반 400 | `readRange` 616 | 같음 |

TS `classifySaveError`는 400의 `errors[i].field`·`rejectedValue`·`reason`을 `violations[{field, rule, reason}]`로 읽는다(`violationsOf` 188). BE 모양과 이름이 같다.

### 규칙 문구

`domain/dayopening/exception/DayOpeningErrorMessages.java:6-28`의 19개 상수를 한 개씩 `src/mocks/dayOpening.ts`에서 찾았다(문자열 포함 검사, 각각 정확히 1회): `NO_ITEMS`, `TOO_MANY_ITEMS`, `DUPLICATE_TASK`, `TEXT_EMPTY`, `TEXT_TOO_LONG`, `SOURCE_WITHOUT_TEXT`, `MINUTES_OUT_OF_RANGE`, `MINUTES_NOT_STEP`, `FIRST_TASK_NOT_PICKED`, `TASK_NOT_PICKABLE`, `CONCURRENT_CHANGE`, `DAY_CHANGED`, `DAY_FINISHED`, `WITHDRAWN`, `ITEM_NOT_FOUND`, `RANGE_TOO_LONG`, `OUTCOME_NONE`, `RANGE_INVALID`, `CONSENT_OUTDATED`. 모두 바이트가 같다. 공통 `RequestErrorMessages`의 `INVALID_REQUEST`(`입력한 내용을 다시 확인해 주세요.`), `UNREADABLE_BODY`, `UNEXPECTED`도 mock에 같은 글로 있다. FE `src`(mock과 시험 제외)에는 서버 문구를 옮겨 적은 곳이 없다.

### 하루 계획(고른 일)

| 항목 | BE | mock `planner.ts` | 판정 |
|---|---|---|---|
| `GET /v2/plans`의 `taskIds`·`minutes`(쉼표 목록) | `interfaces/planning/PlanControllerV2.java:74-77` | 286-305 | 같음 |
| 개수·같은 분량·겹침 400 | `PlanRequestPolicy.requireFocus`(58) → `FOCUS_SELECTION`(`domain/planning/exception/PlanningErrorMessages.java:29`) | 303 | 문구가 같음 |
| 분 범위·5분 단위 400 | `requirePlannedMinutes`(73) → `PLANNED_MINUTES`(같은 파일 33) | 304 | 문구가 같음 |
| 후보 | 미완료·내게 배정·보임, 순서는 `taskIds`가 아니라 플래너 우선순위 | `focusCandidates` 325 | 같음(C18·C19) |
| 하루 목표 | 그날 기존 작업 일정 + 고른 분의 합(`application/planning/PlanFocus.java`) | 510 | 같음(C17) |
| 적용 블록 `plannedMinutes` | `dto/PlanApplyRequest.java` `Block.plannedMinutes`, 범위 밖이면 `PLANNED_MINUTES` | 551 | 같음(C20) |

### 주간 리뷰 `commitments`

BE에 `commitments`가 없다(`modules` 전체에서 검색해 0건). `WeeklyCommitments`(TS 109-122)와 mock의 값은 가정이다. D5가 BE에 넣을 때 그 모양과 견주고, 그때까지 화면은 `commitments`가 없으면 다짐 회고를 그리지 않는다(`CommitmentReviewSection.tsx`).

### 남긴 차이

1. `MEMBER_WITHDRAWN`은 D3 계획대로 `lost`(잃은 저장)로 분류한다. mock은 `setWithdrawn`을 켜야만 낸다.
2. mock은 BE의 Jackson 형 변환을 모두 흉내 내지 않는다. 날짜·정수·불리언·`AnswerSource`처럼 화면이 보내는 종류만 가린다.
3. mock R6 `actualMinutes`는 "그날 완료 + 내 일정의 경과 분"으로 BE와 같게 계산하지만, 주간 리뷰 `commitments`의 실제 시간(`weeklyActualMinutes`)은 D5 규칙과 별개다.
4. `dayOpeningApi.ts`의 R6 주석("응답 모양은 D1이 확정할 가정")이 낡았다. 모양이 맞다고 확인됐다. 주석만이라 D4에서 ui-design에 되돌리지 않고, 다음에 그 파일을 고칠 때 함께 바꾼다.
5. mock 하루 계획 응답은 `calibrationApplied`와 블록의 `baseDuration`·`calibrationFactor`·`factorSource`를 싣지 않는다(BE `DayPlanResponse`에는 있다). TS는 `calibrationApplied?`가 선택이라 화면은 보정 안내를 띄우지 않을 뿐 깨지지 않는다. 하루 열기 이전부터 있던 mock이고 고른 일 길과 무관하다.
6. mock R1의 `defaultMinutes`는 오늘 행의 항목도 "가장 최근 기록"에 센다. BE는 `findLatestPlannedMinutes`가 그 할 일의 가장 최근 날짜 항목을 쓰며 오늘 행도 같은 표라 같게 동작한다.
7. mock `warmup.choices`는 섞지 않고 BE는 회원·날짜로 섞는다(`WarmupQuestions`). `answerIndex`로 채점하므로 화면은 같다.
