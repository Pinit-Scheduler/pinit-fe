# 하루 열기 (ADR-0038, ADR-0039)

2026-11-28 기능 변경 문서다. 회원이 아침에 오늘 할 것을 고르고, 각각 "하면 뭐가 달라지거나 좋아지나"와 "다 했다고 말하려면 무엇이 끝나야 하나"를 적고, 할 일이면 분과 시각을 정한 뒤 시작하는 흐름(`/app/day-opening`)과 그 둘레(오늘 카드, 자동 열기, 완료 확인 시트, 통계 다짐 회고)를 설명한다. 화면은 ui-design에서 만들었고 이 저장소로 옮겼다.

2026-11-30부터 흐름은 **일정 기준**이다(pinit-monolith ADR-0039 "하루 열기를 일정 기준으로", 설계 [하루 열기: 일정 기준으로 고르고 배정하기](https://github.com/Pinit-Scheduler/pinit-docs/blob/claude/pinit-schedule-animation-638equ/docs/superpowers/specs/2026-11-29-day-opening-schedule-based-design.md)). 후보는 오늘 내 일정(할 일이 붙은 것과 할 일 없는 회의·약속)과 아직 일정이 없는 내 할 일이다. 할 일은 왜·어디까지·얼마나·**언제**를, 일정은 왜·어디까지만 묻는다. 흐름 중 저장(R2)은 달력을 바꾸지 않고, **마무리(R4)가 한 트랜잭션으로 정한 시각에 일정을 만들거나 옮긴다**. 마무리 뒤 하루 계획으로 넘기는 단추와 `?taskIds=&minutes=` 링크는 없앴다. 2026-12-02 A2 변경으로 하루 계획 화면의 그 파라미터 처리(`planFocus`, `PLAN_PATH`)와 `GET /v2/plans`·`POST /v2/plans/apply` 호출도 FE에서 없어졌다([day-arrangement.md](day-arrangement.md)). 하루 계획(`/app/plan`)은 오늘 일정 자동 배치만 한다. ADR-0039는 ADR-0038의 §2·§4·§5·§7·§9를 대신한다.

**병합 조건(ADR-0039, E3 → E4).** `master`에 병합하면 Vercel이 바로 배포한다. 새 FE는 새 BE만 읽는다(R1의 `kind`·`scheduleCandidates`·`freeIntervals`, R2의 `scheduleId`·`plannedStart`, R4의 `taskVersions`와 일정을 만드는 마무리). 그래서 차례는 다음과 같고, FE 병합은 맨 끝이다.

1. BE PR [#268](https://github.com/Pinit-Scheduler/pinit-monolith/pull/268)(`claude/pinit-schedule-animation-638equ`)의 병합 전 확인: MySQL 시험, 전체 시험, ADR-0039 `Accepted`.
2. 마이그레이션 `V2_0029`(칼럼 추가만).
3. BE 배포. 새 BE는 옛 FE의 요청(할 일만 든 R2, 일정 없는 마무리)도 받는다(ADR-0039 §8).
4. **BE PR #268이 운영에 반영된 것을 확인한 뒤에** 이 FE 브랜치를 병합한다. 옛 BE에 새 FE가 붙으면 R2의 `scheduleId`·`plannedStart`가 거절되고 마무리가 일정을 만들지 않는다.
5. **동의 v2**: FE의 AI 안내 버전은 `"2"`(`DAY_OPENING_DISCLOSURE_VERSION`, `model/labels.ts`)이고 새 BE의 `DayOpeningDisclosure.CURRENT_VERSION`도 `"2"`다. 할 일 없는 일정의 제목·설명·시작·길이도 모델로 가기 때문이다(ADR-0039 §5). `"1"`에 동의한 회원은 다시 동의해야 AI 선택지를 부른다(`CONSENT_OUTDATED`). 옛 BE(`"1"`)와 새 FE(`"2"`)가 겹치면 동의 카드는 보이지 않고(AI 꺼짐), `CONSENT_OUTDATED`면 안내 토스트 한 번을 보인다. 이것도 FE를 BE 뒤에 병합하는 이유다.

되돌리기: E3 뒤에 BE를 되돌리려면 FE를 먼저 되돌린다. 새 FE가 쓴 할 일 없는 일정 항목(`task_id` NULL)과 뺀 항목(`dropped`)을 옛 BE가 읽지 못한다(ADR-0039 §8). E4(운영 반영)는 유지관리자 PC 세션이 D6 절차로 한다. 이 문서의 "확인했다"는 mock과 로컬 BE fixture까지다. 운영 배포 상태가 아니다.

**2026-12-02 A2(서버 규칙, switch)**: 하루 열기의 업무 규칙(고르기 목록·단계·판·막대·칩·"언제" 보기·미룸·마무리 판단·오늘 카드)은 BE A1(ADR-0041)이 계산하고 FE는 그 값을 그린다. 바뀐 것·판단 1~25·병합 조건(A1 운영 뒤)·확인 기록은 [day-opening-server-rules.md](day-opening-server-rules.md)다. 아래 절에서 A2와 어긋나는 옛 설명은 그 문서가 대신한다.

- 화면 기준: [D3 계획](https://github.com/Pinit-Scheduler/pinit-docs/blob/main/docs/superpowers/plans/2026-11-28-day-opening-d3-ui-design.md)의 "이 계획이 정한 것" 표, [E2·E3 계획](https://github.com/Pinit-Scheduler/pinit-docs/blob/claude/pinit-schedule-animation-638equ/docs/superpowers/plans/2026-11-30-day-opening-e2-e3-schedule-ui.md). 시안과 확인 기록은 `pinit-ui-design`.
- API 기준: `pinit-monolith`의 ADR-0038·ADR-0039 §3~§5와 `/v2/day-openings…` 구현(아래 "계약 대조", ADR-0039는 "계약 대조(ADR-0039)").

## 들어가는 길

- **오늘 화면 맨 위 카드**: 처음(시작하기), 중간(이어 하기), 마친 뒤(오늘 고른 일과 연속 일수)의 세 모양.
- **하루 한 번 자동 열기**: 오늘 화면을 처음 열 때 오늘 기록이 없으면 흐름으로 보낸다. 열었다는 기억은 **이 기기에만**, 계정마다 둔다. 설정의 `아침에 자동으로 열기`로 끈다. 둘러보기(투어)가 남았으면 그것이 끝날 때까지 미룬다.
- **`/app/day-opening`**: 앱 셸 `app-shell--focus`(메뉴·탭 없이 한 장). 닫으면 `/app/today`로 가고 저장된 답은 남아 `이어 하기`로 돌아온다.
- **고르기**: R1 `pickCatalog`(서버가 차례를 정한 목록)를 `오늘 일정`(`kind = SCHEDULE`: 할 일이 붙은 오늘 일정과 할 일 없는 일정, 시작 시각과 함께)과 `할 일`(`NEW`·`MOVE`, 서버 차례, `MOVE`는 `어제 일정 이어서` 표시)로 나눠 보인다. 처음 눌림은 저장된 초안이 있으면 그 미루지 않은 항목, 없으면 R1 `pickInitial`이다(판단 9). 누를 때마다 계산(`POST /today/evaluate`, `picking`)을 부르고 눌림 정리·한도는 응답의 `plan.picked`·`plan.limits.full`이다. "N개로 시작"은 `picking`을 실은 저장이다. 검색(`다른 할 일 찾기`)은 `GET /today/pickable-tasks`의 `entries`를 그린다(FE는 검색 조건을 정하지 않는다). 항목 키는 할 일 `t:<taskId>`, 일정 `s:<scheduleId>`이고 할 일이 붙은 오늘 일정은 일정 키를 쓴다.
- **언제**: 할 일마다 얼마나 뒤에 "언제 할까요?"를 묻는다. 보기는 그 단계에 들어서며 받은 서버 `plan.focus.options`이고 골라 둔 것은 `selected`다(판단 5·6). 들어설 때 맞는 `focus`가 없으면(이어 하기, 돌아가기, `SLOT_TAKEN` 복구) 계산을 부르고 그동안 `LABELS.options.loading`을 보인다. 보기가 없으면 `오늘은 들어갈 칸이 없어요`와 얼마나를 줄이기·내일로 미루기(`canDefer`)다. 다시 정하기로 연 날의 내 칸 되돌리기도 서버가 한다.
- **마무리 뒤**: 하루 계획으로 넘기는 단추(`하루 계획에 배치하기`)와 `?taskIds=&minutes=` 링크는 없다(ADR-0039 §6). 오늘 계획 판에 모든 줄의 시각이 찍히고, "첫 일 시작하기"는 첫 항목의 일정을 기존 일정 시작 API로 시작한다. 오늘 카드의 다짐 줄은 시각 순이다.
- **완료 확인 시트**: 어느 화면에서든 할 일을 완료하는 세 경로(일정 완료, 작업 상세의 완료, 작업 카드의 완료)에서, 오늘 하루 열기에서 고른 것이면 결과를 묻는다. 항목에 붙은 일정을 완료해도 묻고, 할 일 없는 일정(회의)은 일정 완료로만 묻는다(ADR-0039 §5). 고르지 않은 것은 묻지 않는다. 오늘 화면의 `오늘 몫 끝냈어요`도 같은 시트로 이어진다. `나중에`는 아무것도 보내지 않는다.
- **통계 주간 보기의 다짐 회고**: 주간 리뷰 `commitments`가 있을 때만 그린다. D5 BE(`808daee`)가 `commitments`를 주고, 실제 BE로 그려지는 것을 봤다(`real-review`).

## 화면이 계산하지 않는 것

A2부터 화면은 하루 열기 규칙을 하나도 계산하지 않는다. 화면에 남은 것은 단계 이동, 화면 상태, 형식, 저장 줄, 계산 줄뿐이다(규칙 함수 이름·옛 칸 이름이 `src/mocks/` 밖에 없음은 A2 Task 10이 더하는 `tests/day-opening-no-rules.test.mjs`가 고정한다). 어느 화면이 어느 서버 값을 그리는지는 [day-opening-server-rules.md](day-opening-server-rules.md)의 "서버 값이 그리는 곳" 표다.

- 고를 수 있는 할 일, 고르기 목록의 차례·미리 고름·한도, 개수, 글 길이, 분 범위와 5분 단위의 판정은 서버다. 화면은 서버 400의 `errors[i].field`·`reason`을 그 단계 아래에 그대로 보인다(문구를 화면에 옮겨 적지 않는다).
- 단계 목록(`plan.items[].asks`·`reask`·`resume`), 판(`plan.panel`), 막대(`plan.budget`: 고른 일 `selectedMinutes`, `쓸 수 있는 시간` `capacityMinutes`, 넘침, 줄 목록 `showList`, 바뀜 `deferChanged`), 얼마나 칩과 보정(`focus.chips`·`calibration`), "언제" 보기(`focus.options`·`selected`), 미룰 수 있음(`deferrable`), 줄이기 단추(`asks`에 `TIME`), 마칠 수 있음(`finish.ready`)은 서버 값이다.
- 오늘 카드의 모양·줄(`card`), 자동 열기(`autoOpen.eligible`), 완료 확인 대상(`outcomeTargets`), 동의 카드(`suggestions.consent.ask`)도 서버 값이다.
- 연속 일수는 서버가 준 값을 그리고, 마무리의 연속 연출은 `streakBumped`를 따른다.
- 몸풀기 문제와 정답 순서(`answerIndex`)는 서버가 만든다. 화면은 고른 보기가 `answerIndex`와 같은지만 채점한다.
- 칸이 정말 비었는지의 최종 판정은 마무리의 서버다(`SLOT_TAKEN`).

## 저장과 충돌

- A2: 저장 지점("계속" 등)은 R2(`PUT /v2/day-openings/today`)를 보내고 **응답을 기다린 뒤** 다음 단계로 간다(낙관적 다음 화면 없음, 기다리는 동안 단추와 뒤로 가기를 막는다). 본문은 `saved.items`의 에코에 회원이 바꾼 한 칸을 넣은 것이고(`picking`·`focus`·`shrink`를 실을 수 있다), 응답은 `{version, plan}`이다. 응답의 `reask`를 지금 단계 뒤에 끼운다. 저장 전 변경(카드·칩·시각·미룸·첫 순서·답 확인)은 계산(`POST /today/evaluate`, 같은 본문)만 부르고 마지막 응답만 그린다. 계산의 409(`VERSION_CONFLICT`·`DAY_FINISHED`·`DAY_CHANGED`)는 저장과 같이 토스트 한 번 + 다시 읽기, 400은 거절 줄이다(판단 10). 그래서 다른 화면이 먼저 바꿨으면 답 확인의 계산이 먼저 409를 받는다.
- R2는 저장 지점에서만 보낸다(단계마다 보내지 않는다). 한 번에 하나만 보내고, 저장 지점은 보내기 전에 보내던 계산을 버린다. 계산은 보내는 저장이 끝난 뒤 그 version으로 간다. 저장 줄은 계정마다 따로다(계정을 바꿔도 다른 계정의 저장이 섞이지 않는다).
- R2 항목은 둘 가운데 하나다(ADR-0039 §4). 할 일은 `{taskId, impact…, plannedMinutes, plannedStart, deferred}`, 일정은 `{scheduleId, impact…, deferred}`이고 둘을 함께 싣지 않는다. 일정 항목에는 분·시각을 싣지 않는다. 시각은 회원 시간대의 `YYYY-MM-DDTHH:mm:ss`다. 첫 일은 `firstTaskId`·`firstScheduleId` 가운데 하나만 준다. **R2는 달력을 바꾸지 않는다**(중간에 그만둬도 일정이 생기지 않는다).
- A2: 마무리에 들어설 때 `saved.finish.ready`가 거짓이면 보내지 않고 `resume`의 단계로 간다. 409 `ANSWER_MISSING`(본문 `{code, message, latestVersion, items:[{itemId, key, steps}]}`)이면 다시 읽어 세우고 서버 문구를 거절 줄에 보인다(판단 13). `SLOT_TAKEN` 복구는 다시 읽은 계획에서 그 항목의 "언제"로 가고 FE는 시각을 비우지 않는다(서버가 `selected`를 내지 않는다, 판단 14). `taskVersions`는 판단 15. 응답의 `streakBumped`가 연속 연출을 정한다.
- 마무리 R4(`POST /today/finish`)는 `taskVersions: [{taskId, expectedVersion}]`에 미루지 않은 할 일 항목의 version을 싣는다(일정 항목은 싣지 않는다. 회의만 고른 날은 `[]`). 서버가 한 트랜잭션으로 `NEW`는 일정을 만들고 `MOVE`는 옮기며, 다시 정하기 뒤에는 하루 열기가 만든 일정을 따라 옮기거나 지운다. 하나라도 실패하면 아무것도 남지 않는다. 지난 시작은 서버가 지금으로 당긴다. 화면은 `CREATED`·`MOVED` 항목의 시각·분을 서버가 준 값 그대로 다시 보낸다(5분 단위로 다시 맞추지 않는다). 저장된 시각이 오늘이 아니면(달력에서 다른 날로 옮긴 경우) 그 시각을 비우고 언제를 다시 묻게 하는 것은 서버다(기록을 초안으로 되살릴 때 비우고 `missing`에 `WHEN`을 낸다, 계약 구현 판단 8). 화면은 시각을 비우지 않고 서버의 단계 목록을 따른다.
- 마무리의 새 409 셋(본문 `{code, message, latestVersion, items:[{itemId, reason, message}]}`, `classifyFinishError`):
  - `SLOT_TAKEN`(칸이 찼다): 다시 읽은 계획에서 첫 해당 항목의 "언제"로 돌아가 보기를 계산으로 받는다. 화면은 시각을 비우지 않는다(칸이 찼으면 서버가 `selected`를 내지 않는다, 판단 14). 서버 문구는 거절 줄에 보인다.
  - `NOT_SCHEDULABLE`(선행 작업, 분할 잠금, 이미 일정 있음 따위): 다시 읽어 오늘 가능한가로 돌아가 그 줄 아래에 항목별 서버 문구를 보인다.
  - `TASK_CHANGED`(협업 할 일 version이 다르다): 토스트 한 번, 최신 후보와 version으로 다시 세운다. 저절로 다시 보내지 않는다.
- 저장·마무리의 409 다섯의 처리:
  - `VERSION_CONFLICT`, `DAY_FINISHED`: 서버 문구를 토스트로 한 번 알리고 최신 기록으로 다시 세운다. 저절로 다시 보내지 않는다. 사람이 다시 누르면 새 version으로 보낸다.
  - `DAY_CHANGED`: 새 날로 다시 시작한다.
  - `MEMBER_WITHDRAWN`: 잃은 저장(서버 문구와 다시 시도)으로 둔다(D3 계획).
  - `CONSENT_OUTDATED`: AI 동의 요청에서만 나온다. 동의 안내가 옛 버전이라는 뜻이다(`isConsentOutdated`). 화면은 서버 문구를 안내 토스트로 한 번 보이고, 동의를 기록하지 않은 채 흐름을 이어 간다. 새 안내를 다시 보이지는 않는다. 그 밖의 동의 실패(`MEMBER_WITHDRAWN` 포함)는 조용히 넘기고 흐름을 이어 간다. ADR-0039로 FE와 BE의 안내 버전은 둘 다 "2"다. "1"에 동의한 회원은 다시 동의한다(위 "병합 조건").
- 400은 그 단계로 돌아가 서버 문구를 아래에 보인다. 500·503 같은 응답을 잃은 저장은 위 막대 아래에 `저장하지 못했어요` 줄과 `다시 시도`를 보이고, 다시 시도가 받은 409는 위 처리를 따른다.
- 다시 정하기(R4b) 뒤에도 같은 저장 처리가 살아 있어야 한다. 실제 BE 확인에서 이 처리가 죽는 버그를 찾아 고쳤다(아래 "검증한 것").

## 계약 대조(ADR-0039)

2026-11-30, BE `pinit-monolith` `claude/pinit-schedule-animation-638equ` head `90cb7597`(PR #268, 읽기 전용) 기준이다. 이 절의 BE 경로는 `modules/task/src/main/java/me/gg/pinit/pinittask/` 아래다. 아래 "계약 대조"(ADR-0038, D4)의 표에서 이 표가 다루는 칸은 이 표가 대신한다. 실제 BE 열은 `qa/day-opening-real/local.mjs`의 `real-contract`(화면이 받은 모든 하루 열기 응답의 키 모음을 TS 타입에서 옮긴 목록과 견준다)와 장면의 단언이다.

| ADR-0039 | BE | TS(`api/dayOpeningApi.ts`) | 실제 BE로 본 것 | 판정 |
|---|---|---|---|---|
| R1 `candidates[]`에 `kind`(`NEW`·`MOVE`·`TODAY_SCHEDULE`)·`scheduleId`·`scheduleStart`(Instant)·`taskVersion` | `application/dayopening/CandidateView.java` | (A2에서 삭제, `PickEntryView`가 그린다) | `seed`: fixture의 할 일 붙은 오늘 일정은 `TODAY_SCHEDULE`(일정 id·시작이 `/replan-fixture/info`와 같다), 만든 할 일은 `NEW`(`scheduleId`·`scheduleStart` null), 오늘 일정은 모두 미리 고른다, 할 일은 셋까지 | 같음 |
| R1 `scheduleCandidates[]` `{scheduleId, title, start, plannedMinutes, state, preselected}` | `application/dayopening/ScheduleCandidateView.java` | (A2에서 삭제, `PickEntryView`가 그린다) | fixture의 `고정 약속`, 일정 API로 만든 9802의 `실제 회의`가 들어온다. 고르기의 `오늘 일정` 묶음에 시작 시각과 함께 시작 순 | 같음 |
| R1 `freeIntervals[]` `{start, end}`(Instant), 지금부터 | `interfaces/dayopening/dto/DayOpeningTodayResponse.java` `FreeIntervalResponse` | (A2에서 삭제, `plan.focus.options`가 그린다) | 모든 "언제"에서 보기마다 R1 빈 칸(다시 정하는 날은 내 시작 전 칸을 더해) 안에 분이 들어가고, 서버의 지금 뒤이고, 5분 단위이고, 앞 할 일의 칸과 겹치지 않는다(`assertOptionsFit`) | 같음 |
| `opening.items[]`·`yesterdayPending[]`에 `scheduleId`·`plannedStart`·`scheduleOrigin`·`scheduleState`, `taskId`·`taskState` null 가능. `opening.firstScheduleId` | `application/dayopening/DayOpeningItemView.java`, `DayOpeningView.java` | `DayOpeningItemView`, `DayOpeningView` | 회의 항목은 `taskId`·`taskState` null, `EXISTING`. 오늘 일정을 고른 항목은 R2 뒤부터 `EXISTING`. 할 일 항목은 마무리 전 `scheduleId`·`scheduleOrigin` null, 마무리 뒤 `CREATED`·`NOT_STARTED`, `plannedStart`·`plannedMinutes`는 그 일정의 지금 값 | 같음 |
| R2 항목 둘(할 일 `taskId`+분·시각, 일정 `scheduleId`+글), `firstTaskId`·`firstScheduleId` 하나만, 시각은 회원 시간대 LocalDateTime | `interfaces/dayopening/dto/DayOpeningSaveRequest.java` | `PlanRequest`(옛 `SaveRequest`·`toSaveRequest`는 A2에서 삭제) | `real-contract`가 R2 응답을 200(일부러 낸 400·409만 따로)으로 받는다. 일정 항목에 `taskId`·`plannedStart`·`plannedMinutes` 키가 없다. 흐름 중 R2 뒤 R1의 할 일 항목은 `plannedStart`가 고른 시각이고 `scheduleId`·`scheduleOrigin`이 null이다(일정을 만들지 않는다) | 같음 |
| R3 본문 `{taskIds, scheduleIds}`, 응답 `items[]`에 `scheduleId` | `dto/DayOpeningSuggestionRequest.java`, `DayOpeningSuggestionResponse.java` | `requestSuggestions`, `SuggestionsResponse` | 본문에 두 배열(`scheduleIds`에 일정 1), 응답 키 `taskId·scheduleId·impacts·doneConditions`(`source: NONE`) | 같음 |
| R4 `taskVersions: [{taskId, expectedVersion}]`(미루지 않은 `NEW`·`MOVE`만), 한 트랜잭션으로 일정을 만들고 옮긴다 | `dto/DayOpeningFinishRequest.java`, `application/dayopening/DayOpeningService.java` | `finishDayOpening` | 본문의 version이 R1 후보의 `taskVersion`과 같다. 회의만 고르면 `[]`이고 일정이 하나도 바뀌지 않는다. 할 일 둘은 고른 시각·분의 일정이 생긴다(`GET /v2/schedules/{id}`의 `taskId`·`date.dateTime`·`plannedDuration`) | 같음 |
| R4 409 `{code, message, latestVersion, items[{itemId, reason, message}]}`, `SLOT_TAKEN`·`TASK_CHANGED`·`NOT_SCHEDULABLE` | `dto/DayOpeningScheduleConflictResponse.java`, `domain/dayopening/exception/DayOpeningErrorMessages.java` | `classifyFinishError`, `FinishFailure` | `real-slot-taken`: 마무리 직전 일정 API로 같은 칸에 약속을 만들면 409 `SLOT_TAKEN`, `items`는 그 항목 하나(`reason: NO_FREE_SLOT`), `latestVersion`은 지금 version, 만든 일정 0(일정 목록은 끼어든 약속만 늘었다). 화면은 그 일의 "언제"로 돌아가 시각을 비우고 서버 문구를 띠로 보이며 빼앗긴 시각을 보기에서 뺐다(2026-11-30 옛 FE에서 본 것이다. A2부터 화면은 시각을 비우지 않고 보기에서 빼지 않는다. 다시 읽은 계획에서 그 일의 "언제"로 가고 보기와 `selected`는 서버 계산이 준다, 판단 14). `TASK_CHANGED`·`NOT_SCHEDULABLE`은 fixture로 만들 길이 없어 mock(`slot-taken` 장면과 시험)과 BE 시험으로만 본다 | `SLOT_TAKEN` 같음 |
| R4b 뒤 마무리: 만든 일정을 따라 옮긴다, 보인 값 그대로면 건드리지 않는다 | `DayOpeningService.java` | `draftFromOpening`, `freeOf` | `real-reopen-move`: A의 시각만 바꾸면 같은 일정 id가 새 시각으로 옮겨지고 `CREATED` 그대로, 일정 수 그대로, 바꾸지 않은 채움 할 일의 일정은 `updatedAt`까지 그대로. 다시 정하는 "언제"에 내가 잡았던 칸이 다시 있고 골라져 있다 | 같음 |
| R6·주간 리뷰 `misses[]`에 `scheduleId`·`plannedStart` | `application/dayopening/DayOpeningItemView.java`, 주간 리뷰 `CommitmentMiss` | `CommitmentMiss` | `real-review`: 키 모음과 R6으로 따로 센 값이 같다(회의·일정 항목 포함). R6 항목에 `scheduleId`·`plannedStart`가 있고 9802의 회의 항목은 `taskId` null | 같음 |
| 안내 버전 `"2"` | `domain/dayopening/model/DayOpeningDisclosure.java` `CURRENT_VERSION` | `DAY_OPENING_DISCLOSURE_VERSION` | R1 `consent.currentVersion` `"2"`, `PUT /consent {disclosureVersion: "1"}`는 409 `CONSENT_OUTDATED`(`currentVersion: "2"`) | 같음 |
| 문구 | `DayOpeningErrorMessages.java` 상수 30개, `scheduleRejection` 사유 11개 | mock `src/mocks/dayOpening.ts` | 상수 30개 모두 mock에 같은 글로 있다(문자열 포함 검사). 실제 BE의 `SLOT_TAKEN` 문구와 `NO_FREE_SLOT` 사유 문구가 mock과 바이트가 같다 | 같음(아래 남긴 차이 8) |

400 규칙(`ITEM_REF_INVALID`, `DUPLICATE_SCHEDULE`, `SCHEDULE_NOT_PICKABLE`, `START_NOT_ALLOWED`, `START_NOT_TODAY`, `START_NOT_STEP`, `FIRST_REF_INVALID`, `MINUTES_REQUIRED_WITH_START`)은 화면이 내지 않게 보낸다(일정 항목에 시각 없음, 시각은 서버가 준 보기의 값이나 저장된 계획의 값을 그대로 보냄. 오늘이 아닌 시각을 비우고 다시 묻는 것은 서버다). 실제 BE에서 일부러 내 보지는 않았다. 하네스가 실제로 낸 400은 글 길이(`TEXT_TOO_LONG`)뿐이다.

## 계약 대조(ADR-0038, D4)

TS 타입(`src/features/day-opening/api/dayOpeningApi.ts`), mock(`src/mocks/dayOpening.ts`)을 실제 백엔드(`pinit-monolith` head `782920d`, 읽기 전용)와 견줬다. 이 절의 BE 경로는 `modules/task/src/main/java/me/gg/pinit/pinittask/` 아래다.

- 기준: BE는 D3 리뷰(`7df8964`) 이후 하루 열기·하루 계획 소스가 바뀌지 않았다(`git log 7df8964..HEAD -- interfaces/dayopening application/dayopening domain/dayopening interfaces/planning application/planning`가 비어 있다. `782920d`는 ADR 글만 고쳤다).
- 결과: D3 리뷰의 C1~C20이 모두 반영돼 있고, 새로 찾은 계약 차이는 없다. 그래서 ui-design도 FE의 `src`도 고치지 않았고 다시 옮길 것이 없다.
- C21(주간 리뷰 `commitments`)은 D5 BE로 확정됐다. 열두 이름과 `misses` 다섯 이름이 FE 타입과 같다(BE 근거: `pinit-monolith`의 `docs/day-opening/evidence/d5-review-mcp.md`, head `808daee`). FE 타입·화면은 바꾸지 않았다.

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
| `DayOpeningTodayResponse` (`dto/DayOpeningTodayResponse.java:15`) | `date`, `zoneId`, `opening`(null), `candidates`, `remainingMinutes`, `streak`, `warmup`(null), `yesterdayPending`, `suggestions` | `DayOpeningToday`(옛 `candidates`·`remainingMinutes`는 A2에서 뺌) | `readToday`(mock은 그 칸을 싣지 않는다) | 같음 |
| `DayOpeningView` (`application/dayopening/DayOpeningView.java:8`) | `id`, `date`, `startedAt`, `finishedAt`(null), `firstTaskId`(null), `version`, `items` | `DayOpeningView` 34 | `openingView` | 같음 |
| `DayOpeningItemView` (`DayOpeningItemView.java:12`) | `id`, `taskId`, `position`, `taskTitle`, `taskState`, `impact`·`impactSource`·`doneCondition`·`doneConditionSource`·`plannedMinutes`(모두 null), `deferred`, `outcome`, `outcomeVia`(null), `actualMinutes`(null) | `DayOpeningItemView` 17 | `itemView` | 같음. `taskState`는 `ACTIVE`·`TRASHED`·`NOT_ASSIGNED`·`GONE`(`domain/dayopening/model/TaskState.java`)와 TS 13이 같다 |
| `CandidateView` (`CandidateView.java:9`) | `taskId`, `title`, `deadlineDate`(null), `importance`, `defaultMinutes`, `preselected`, `calibrationFactor`(null) | (A2에서 삭제) | `readToday` | 같음 |
| `Streak` (`domain/dayopening/model/Streak.java:14`) | `current`, `todayDone` | `Streak` 15 | `streakOf` | 같음 |
| `WarmupQuestion` (`domain/dayopening/model/WarmupQuestion.java:6`) | `kind`, `prompt`, `choices`, `answerIndex`, `explanation` | `WarmupQuestion` 54 | `warmupFor` | 같음. `kind`는 `NEAREST_DEADLINE_DDAY`·`SCHEDULED_TODAY`·`DUE_THIS_WEEK_COUNT` |
| `suggestions` = `SuggestionStatus` (`application/dayopening/suggestion/SuggestionStatus.java:10`) | `available`, `consent{currentVersion, consented, provider}`, `dailyLimit`, `usedToday` | `SuggestionAvailability` 62 | `readToday` | 같음. `currentVersion` `"1"`, `provider` `"Anthropic"`(`domain/dayopening/model/DayOpeningDisclosure.java:9-10`)가 mock 상수와 같다 |
| R2 응답 `DayOpeningVersionResponse` | `{version}` | 135 | `saveToday` | 같음 |
| R3 `DayOpeningSuggestionResponse` (`dto/DayOpeningSuggestionResponse.java:9`) | `{source, items[{taskId, impacts, doneConditions}]}` | `SuggestionsResponse` 95 | `suggest` | 같음. `NONE`이어도 고를 수 있는 할 일마다 빈 배열 항목이 온다(`DayOpeningSuggestionService.fallback`). 할 일이 하나도 안 남았을 때만 `items: []`다. mock도 같다 |
| R4 `DayOpeningFinishResponse` (`dto/DayOpeningFinishResponse.java:6`) | `{version, streak}` | 141 | `finishOrReopen` | 같음 |
| R6 `DayOpeningRangeResponse` (`dto/DayOpeningRangeResponse.java:8`) | `{from, to, openings}` | 151 | `readRange` | 같음. 주석도 "같음을 확인했다(D4)"로 고쳤다 |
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

### 하루 계획(고른 일) — 없어짐

2026-12-02 A2 변경으로 FE에서 고른 일을 하루 계획으로 넘기는 길(`GET /v2/plans`의 `taskIds`·`minutes`, `POST /v2/plans/apply`)과 이를 흉내 내던 mock `src/mocks/planner.ts`의 `/v2/plans` 처리기가 모두 없어졌다. 아래 표는 그 시점(BE `782920d`)의 대조 기록이며 현재 코드의 근거로 쓰지 않는다. `mock 하루 계획 응답`에 관한 "남긴 차이" 5번도 같은 이유로 더는 해당하지 않는다.

| 항목 | BE | mock `planner.ts` | 판정 |
|---|---|---|---|
| `GET /v2/plans`의 `taskIds`·`minutes`(쉼표 목록) | `interfaces/planning/PlanControllerV2.java:74-77` | 286-305 | 같음 |
| 개수·같은 분량·겹침 400 | `PlanRequestPolicy.requireFocus`(58) → `FOCUS_SELECTION`(`domain/planning/exception/PlanningErrorMessages.java:29`) | 303 | 문구가 같음 |
| 분 범위·5분 단위 400 | `requirePlannedMinutes`(73) → `PLANNED_MINUTES`(같은 파일 33) | 304 | 문구가 같음 |
| 후보 | 미완료·내게 배정·보임, 순서는 `taskIds`가 아니라 플래너 우선순위 | `focusCandidates` 325 | 같음(C18·C19) |
| 하루 목표 | 그날 기존 작업 일정 + 고른 분의 합(`application/planning/PlanFocus.java`) | 510 | 같음(C17) |
| 적용 블록 `plannedMinutes` | `dto/PlanApplyRequest.java` `Block.plannedMinutes`, 범위 밖이면 `PLANNED_MINUTES` | 551 | 같음(C20) |

### 주간 리뷰 `commitments`

D5 BE가 `commitments`를 준다(`WeeklyReviewResponse.Commitments`·`CommitmentMiss`). 이름·차례·`null` 여부가 `WeeklyCommitments`·`CommitmentMiss`(TS)와 같다. 실제 BE 확인 `real-review`가 키 모음을 견주고, 같은 주의 R6 응답에서 하네스가 ADR §7대로 따로 센 값과 `deepEqual`로 맞춘다. `commitments?`의 `?`는 FE가 D5 BE보다 먼저 나갈 수 있어 남기고, 없으면 구역을 그리지 않는다(`CommitmentReviewSection.tsx`).

### 남긴 차이

1. `MEMBER_WITHDRAWN`은 D3 계획대로 `lost`(잃은 저장)로 분류한다. mock은 `setWithdrawn`을 켜야만 낸다.
2. mock은 BE의 Jackson 형 변환을 모두 흉내 내지 않는다. 날짜·정수·불리언·`AnswerSource`처럼 화면이 보내는 종류만 가린다.
3. mock R6 `actualMinutes`는 "그날 완료 + 내 일정의 경과 분"으로 BE와 같게 계산한다. 주간 리뷰 `commitments`의 실제 시간은 BE가 R6의 `actualMinutes` 규칙으로 센다(그날 완료하고 연결 일정이 있는 항목만 예상 분과 함께 더하고 나머지는 `actualUnknown`). mock의 `weeklyActualMinutes`는 시드 값이라 이 규칙과 별개다.
4. `dayOpeningApi.ts`의 R6 주석("응답 모양은 D1이 확정할 가정")은 모양을 확인한 뒤 D4에서 고쳤다(ui-design 2ea54d2, FE a5d2f15).
5. mock 하루 계획 응답은 `calibrationApplied`와 블록의 `baseDuration`·`calibrationFactor`·`factorSource`를 싣지 않는다(BE `DayPlanResponse`에는 있다). TS는 `calibrationApplied?`가 선택이라 화면은 보정 안내를 띄우지 않을 뿐 깨지지 않는다. 하루 열기 이전부터 있던 mock이고 고른 일 길과 무관하다.
6. mock R1의 `defaultMinutes`는 오늘 행의 항목도 "가장 최근 기록"에 센다. BE는 `findLatestPlannedMinutes`가 그 할 일의 가장 최근 날짜 항목을 쓰며 오늘 행도 같은 표라 같게 동작한다.
7. mock `warmup.choices`는 섞지 않고 BE는 회원·날짜로 섞는다(`WarmupQuestions`). `answerIndex`로 채점하므로 화면은 같다.
8. (ADR-0039) mock의 마무리 409 `items[].message`는 사유 넷(`NO_FREE_SLOT`, `VERSION_CONFLICT`, `TASK_NOT_FOUND`, `TASK_ALREADY_SCHEDULED`)만 BE와 같은 글로 내고 나머지 사유는 BE의 `default` 글을 낸다. BE에는 사유 문구가 더 있다(`OVERLAPS_SCHEDULE`, `OVERLAPS_BLOCK`, `STARTS_IN_PAST`, `TASK_COMPLETED`, `TASK_LOCKED_BY_SPLIT`, `PREDECESSOR_ENDS_AFTER_START`, `DUPLICATE_TASK`). 화면은 서버 문구를 그대로 보이므로 화면 동작은 같고, mock이 그 사유를 내지 않을 뿐이다.

## mock 사용법

개발 서버(`VITE_USE_MOCK_API=true`)에서 `demo / demo1234`로 로그인한다. 개발자 도구의 `__pinitMock.dayOpening`으로 서버의 경우를 흉내 낸다.

- `setNow(ms | null)`: mock과 남은 시간 계산의 지금(다음 날 00:05로 옮겨 날짜 바뀜을 본다). `null`이면 실제 시각.
- `setSuggestionSource('AI' | 'HISTORY' | 'NONE' | null)`: R3의 출처. `null`이면 규칙대로(동의·한도·지난 답).
- `setSuggestionDelay(ms)`: R3를 늦게 답한다(기본 900). 9000이면 화면이 8초에 끊고 제안 없음으로 본다.
- `setAvailable(on)`: AI 스위치(기본 켜짐).
- `setConsented(on)`: 회원 1의 AI 동의(기본 없음).
- `setRemainingMinutes(n | null)`: 계산 맥락의 시간창을 `[지금, 지금 + n분)`로, 막힌 구간을 비운 것으로(판단 24). "언제" 보기도 이 창 안에서만 나온다. `null`이면 시간창·생활 시간·일정으로 계산.
- `slotTakenOnce()`: 다음 마무리 한 번을 409 `SLOT_TAKEN`으로 답한다(칸은 채우지 않는다).
- `failNextSave('lost' | 'server' | null)`: 다음 R2 한 번을 실패시킨다. `server`는 반영하지 않고 500, `lost`는 반영한 뒤 503.
- `remoteSave()`: 다른 화면이 저장한 것처럼 오늘 기록의 version을 올린다(다음 계산·저장이 409).
- `setWithdrawn(on)`: 회원 1의 탈퇴 표시. 켜면 처음 저장과 AI 동의가 409 `MEMBER_WITHDRAWN`.
- `resetToday()`: 오늘 기록을 지운다(다음 날 흉내).

demo 회원에게는 어제부터 12일 전까지 날마다 마친 기록이 있다(연속 12, 어제의 `UI 리서치 정리`는 결과 없음).

A2부터 계산·검색·`plan`·`card` 따위는 `src/mocks/dayOpeningPlan.ts`의 규칙 사본이 서버처럼 답한다. 그 사본이 실제 서버와 다른 것은 [day-opening-server-rules.md](day-opening-server-rules.md)의 "mock이 흉내 내지 않는 것"이다. 마무리 기록의 답이 비면 mock도 409 `ANSWER_MISSING`이다.

```sh
node qa/day-opening/local.mjs
```

개발 서버를 5199번에 스스로 띄우고 PC 1280x860, 태블릿 768x1024, 폰 390x800에서 장면마다 새 탭으로 로그인해 메뉴와 단추로만 옮겨 다닌다. 단계마다 가로 넘침과 기대하지 않은 console error를 보고 화면을 `qa/day-opening/screenshots/`에 밝은·어두운 테마로 찍는다(`deviceScaleFactor: 1`, 커밋하지 않는다). 환경 변수: `QA_ORIGIN`(이미 띄운 앱 사용), `QA_VIEWPORT=desktop|tablet|mobile`, `QA_SCENE=<장면>`(예: `flow`, `midnight`, `reopen-conflict`), `QA_SCREENSHOT_DIR`, `QA_FAILED_DIR`. 같은 내용이 ui-design README "하루 열기 화면 확인"에 있다. 하네스는 첫 실패에서 멈춘다. 하루 계획 화면의 옛 `?taskIds=&minutes=` 처리를 보던 `plan` 장면은 2026-12-03에 지웠다(그 처리는 하루 배치 A2에서 없어져 `e161fef`부터 늘 실패했고, 뒤의 장면까지 가지 못하게 막았다). 그래서 `QA_SCENE` 없이 한 번에 모든 장면을 돈다.

## 실제 BE 확인

[`qa/day-opening-real/README.md`](../qa/day-opening-real/README.md)가 하네스(실행 방법, 장면, 실제로 보내는 요청과 하네스가 답하는 것)를 설명한다. `pinit-monolith`의 시험용 launcher `:modules:task:replanBrowserFixture`(로컬 전용 H2, 고정 시계)에 붙여 돌린다. FE에만 있는 파일이다.

- BE: `6da05d9`(읽기 전용, 소스를 바꾸지 않았다). 뷰포트마다 fixture를 새로 띄웠다. FE는 ui-design `afddafa`(반응형 작업 `9859f7e..afddafa`)를 옮긴 `f9ec03b`에 로컬 서버 주소를 박아 빌드했다.
- 장면: 첫 열기 자동 열기, 고르기(검색의 `status=OPEN`)·왜(R3 `NONE`)·400 `rejected`·`close-resume`·409 `conflict`·503 `save-lost`·마무리(R4, 이어서 오늘 계획 판의 줄 수·첫 줄·합계 글과 꽂힌 핀, 폰은 펼친 판)·첫 순서 시작·다시 연 날(핀이 꽂힌 채, 색종이·마무리 연출 없음)·하루 계획 적용·`TODAY_SHARE`·`COMPLETION` 결과(R5)·다시 정하기(R4b)·다른 화면이 마친 뒤의 409 `DAY_FINISHED`·주간 리뷰에 다짐 회고가 없음·응답 키 모음 대조(R1~R6, 동의의 `CONSENT_OUTDATED`).
- 결과: desktop(1280x860)·tablet(768x1024)·mobile(390x800) 세 폭 모두 `day-opening real QA: 모든 단계 통과`(폭마다 25줄 `ok`, 폭마다 새 fixture), `fallbacks`·`escaped` 비어 있음. 마무리·다시 연 날 캡처를 세 폭에서 mock 캡처와 견주면 다른 것은 할 일 이름과 숫자뿐이다.
- 판 단언(`real-first`): R4 뒤 R1을 다시 읽은 `opening.items` 가운데 미루지 않은 수와 판의 줄 수가 같고, 첫 줄이 첫 순서(`첫 번째 할 일`)이며, 머리의 합계 글이 저장된 `plannedMinutes` 합과 같고, `.is-final` 판에 핀이 있다. 다시 연 날(`real-plan`)은 핀이 `is-placed`, 색종이 0, `data-finale` 없음.

**이전 단계(`real-back`, 2026-11-30)**: BE `ec4e9da1`(fixture 전용 worktree, 읽기 전용, 소스를 바꾸지 않았다), FE `d145486`(ui-design `73a9d33`을 옮긴 커밋)에 로컬 서버 주소를 박아 빌드했다. 뷰포트마다 fixture를 새로 띄웠다.

- `real-budget`: 시간 안이고 미룬 일이 없는 날은 "오늘 시간 안에 들어와요"만 있고 줄 목록(`li.day-opening__budget-row`)이 0이다.
- `real-back`(그 바로 뒤, "계속"을 누르기 전): 위 막대의 ←(`aria-label` `이전 단계`)가 마지막 일(`position`이 가장 큰 미루지 않은 항목)의 `오늘 이 일에 몇 분 쓸까요?`로 돌아가고, R1에 저장된 분의 칩이 골라져 있으며, R2(`PUT /v2/day-openings/today`) 수가 그대로다. 시간 안에 남는 다른 칩을 골라 확인·계속하면 R1을 다시 읽은 그 항목의 `plannedMinutes`가 새 값이고 오늘 가능한가의 "고른 일" 합계도 바뀐다. 이어서 막아 주는 기록(`history.state.usr.dayOpeningBackGuard`)이 쌓인 뒤 `page.goBack()` 한 번이 주소 `/app/day-opening`을 그대로 둔 채 같은 일의 얼마나로 한 단계 돌아가고(방금 저장한 분이 골라짐, `PUT` 없음), 다시 계속해 오늘 가능한가에서 `real-first`로 이어 간다.
- `real-back`이 마지막 일(검색으로 더한 개인 할 일 A, 45분)의 분을 바꾸므로 `real-plan`·`real-plan-apply`의 블록 길이 단언은 45 대신 R1에서 읽은 A의 `plannedMinutes`와 견준다.
- 결과: desktop·tablet·mobile 세 폭 모두 `day-opening real QA: 모든 단계 통과`(폭마다 26줄 `ok` = 지난 25줄 + `real-back`, 폭마다 새 fixture). `escaped`·하루 열기와 하루 계획의 fallback이 비어 있다는 하네스 끝 단언이 세 번 모두 통과했다.

**일정 기준(ADR-0039, E3, 2026-11-30)**: BE `pinit-monolith` `claude/pinit-schedule-animation-638equ` head `90cb7597`(PR #268, 읽기 전용, 소스를 바꾸지 않았다)의 `:modules:task:replanBrowserFixture`. FE는 ui-design `451c957`을 옮긴 작업 트리에 로컬 서버 주소를 박아 빌드했다. 뷰포트마다 fixture를 새로 띄웠다. 하네스는 fixture가 심은 것(시계 09:00, 9801의 할 일 붙은 오늘 일정 넷과 할 일 없는 `고정 약속`)에 더해 장면 준비에서 공개 API로 할 일(`POST /v2/tasks`)과 할 일 없는 일정(`POST /v2/schedules`, 9802의 `실제 회의` 14:00, 마무리 직전의 `끼어든 약속`)을 만든다.

- `real-meeting-pick`·`real-meeting-only`(9802): 미리 고른 것을 끄고 회의 하나만 고르면 왜 → 어디까지 → 오늘 가능한가(`고른 일 0분`)뿐이고 얼마나·언제가 없다. R2 항목은 `{scheduleId}`와 글뿐, R4 `taskVersions: []`, R1 항목은 `taskId`·`taskState` null·`EXISTING`·시작 14:00·30분, `firstScheduleId`는 회의. 마무리 전후 9802의 그날 일정 목록(`GET /v2/schedules?time&zoneId`)이 같다(만든 것도 옮긴 것도 없다). 판은 `14:00 · 실제 회의` 한 줄.
- `real-pick`: 미리 고른 것 = R1 `preselected`(오늘 일정 다섯과 할 일 셋), `오늘 일정` 묶음은 시작 순이고 시각이 보인다. 오늘 일정 둘(`첫 번째 할 일`·`두 번째 할 일`)과 할 일 둘(`채움 할 일 1`, 검색으로 더한 A)을 고른다.
- `real-done-typed`·`real-answers`: 일정 항목은 왜·어디까지 뒤 바로 다음 항목으로 가고, 할 일은 왜·어디까지·얼마나·언제를 묻는다. "언제"마다 보기가 실제 R1 빈 칸에 맞다. R2 뒤 R1의 `plannedStart`가 고른 시각이고 일정은 아직 없다.
- `real-back`: ←가 마지막 일(A)의 "언제"로 돌아가 저장된 시각을 고른 채 들어가고 저장하지 않는다. 다른 보기로 바꿔 계속하면 R1 `plannedStart`가 바뀐다. 뒤로 키도 같은 "언제".
- `real-slot-taken`·`real-slot-retry`: 마무리 직전 일정 API로 채움 할 일의 칸에 약속을 만들면 R4가 409 `SLOT_TAKEN`(`items: [{itemId: 채움 할 일 항목, reason: NO_FREE_SLOT, message}]`), 마치지 않았고 만든 일정이 없다. 화면은 그 일의 "언제"로 돌아가 서버 문구를 보이고 시각을 비우며 빼앗긴 시각을 보기에서 뺐다(옛 FE. A2부터는 서버 계산의 보기와 `selected`를 그린다, 판단 14). 다시 골라 마치면 200.
- `real-first`: R4 본문의 `taskVersions`가 두 할 일의 R1 `taskVersion`. R1에서 두 할 일 항목은 `CREATED`·`NOT_STARTED`이고 `plannedStart`·`plannedMinutes`가 고른 값, 일정 API(`GET /v2/schedules/{id}`)의 `taskId`·`date.dateTime`·`plannedDuration`이 같다. 오늘 일정 둘은 `EXISTING`(일정 1·2), `firstScheduleId` 1. 판은 네 줄 모두 시각이 있고 시각 순, 합계는 할 일 둘의 분, `하루 계획에 배치하기`가 없다.
- `real-start-first`: "첫 일 시작하기"가 첫 항목의 일정 1을 `IN_PROGRESS`로.
- `real-reopen-move`: 다시 정하기(R4b)에서 A의 "언제"에 내가 잡았던 시각이 골라져 있고, 다른 시각으로 바꿔 다시 마치면 같은 일정 id가 그 시각으로 옮겨진다(`CREATED` 그대로, 그날 일정 id 목록 그대로, 바꾸지 않은 채움 할 일의 일정은 `updatedAt`까지 그대로). 시작한 일정 1은 시각을 묻지 않는다.
- `real-complete`·`real-complete-created`: 미니 플레이어로 일정 1 완료 → 시트 → `MET`/`COMPLETION`, 고른 할 일의 체크 → `나중에`(R5 없음), 고르지 않은 할 일은 시트 없음. 하루 열기가 만든 A의 일정을 오늘 화면의 일정 카드 `즉시 완료`로 완료하면 시트가 A와 아침의 조건을 묻고, `못 했어요` → R5 `{NOT_MET, COMPLETION}` 204, 일정은 `COMPLETED`, 오늘 카드의 그 줄에 결과.
- `real-today-share`·`real-redecide-kept`·`real-day-finished`·`real-review`·`real-contract`: 지난 장면과 같다. `real-contract`는 ADR-0039 키(위 "계약 대조(ADR-0039)")와 마무리 409 본문, 9802의 R6 회의 항목, 안내 버전 `"2"`(`"1"` 동의는 409 `CONSENT_OUTDATED`)를 본다. 지난 `real-plan`·`real-plan-apply`·`real-plan-all`(하루 계획 넘기기)은 단추가 없어져 뺐다.
- 결과: desktop(1280x860)·tablet(768x1024)·mobile(390x800) 세 폭 모두 `day-opening real QA: 모든 단계 통과`(폭마다 29줄 `ok` = 28단계 + `seed`, 폭마다 새 fixture, 한 폭 약 110초), `fallbacks`·`escaped` 비어 있음. BE와 화면이 다른 곳은 찾지 못했다(BE 쪽 고칠 것 없음, ui-design 쪽 고칠 것 없음).

실제 BE로 보지 않은 것(fixture가 보여 줄 수 없다): 자정(`DAY_CHANGED` 화면), AI 동의·AI 선택지(스위치가 꺼져 `available:false`), `MEMBER_WITHDRAWN`, 마무리 409 `TASK_CHANGED`(하네스는 마무리 사이에 할 일 version을 바꾸지 않았다)·`NOT_SCHEDULABLE`, 어제 일정을 옮기는 `MOVE`(fixture는 오늘 하루뿐이라 그 전 날 일정이 없다), 넘치는 날의 "언제" 칸 없음(줄이기·미루기). 이들은 mock 장면과 "계약 대조"로만 본다.

## 화면이 정한 것

D3 계획의 "이 계획이 정한 것" 표를 따르고, D3 실행에서 바뀐 것은 다음과 같다.

- 투어 중에는 자동 열기를 미룬다.
- R3(제안)는 8초 뒤 끊기만 하고, 흐름을 닫을 때 끊지 않는다.
- (2026-12-02 이후 해당 없음: 하루 계획으로 고른 일을 보내지 않는다.) 하루 계획에는 첫 순서를 앞에 두어 보내지 않는다(서버가 `taskIds`의 순서를 보지 않는다). 화면도 "먼저 배치된다"고 말하지 않는다.
- 400 뒤에는 그 위반이 가리키는 단계로 돌아간다.
- 자동 열기의 기기 기억은 계정마다다.

**반응형 배치·오늘 계획 판·핀 꽂기 마무리**(설계: [day-opening 반응형 설계](https://github.com/Pinit-Scheduler/pinit-docs/blob/main/docs/superpowers/specs/2026-11-29-day-opening-responsive-design.md), ui-design `afddafa`, 서비스 워커 캐시 `v46`):

- 폭 판정은 창이 아니라 `.day-opening { container: day-opening / inline-size }`다. 규칙은 `@container day-opening (min-width: 640px)`·`(min-width: 1024px)` 둘뿐이고 폰 배치가 기본(container query가 없으면 한 칸)이다. 640px 미만은 한 칸, 640–1023px은 스크롤 상자를 좁히지 않고 안의 칸만 `grid-template-columns: minmax(0, 672px)`·`justify-content: center`로 가운데 둔 한 칸(질문 → 단추 띠 → 판 순, 672px = 720 − 여백 24 × 2. 스크롤 상자가 창 너비라 양옆 빈 곳에서도 휠이 먹는다), 1024px 이상은 질문 칸과 360px 판의 두 칸(판은 `sticky`)이다. 640px 위에서는 확인 단추 띠가 질문 바로 아래에 있다.
- 오늘 계획 판(`PlanPanel`)은 서버에 묻지 않고 흐름의 현재 답에서 계산한다(`model/planPanel.ts`). 줄은 번호·제목·왜·끝·분이고 지금 묻는 줄이 표시되며, 합계는 분이 정해진 줄만 더하고, 남은 시간 막대는 넘치면 주황이다. 확인해 띠가 떠 있는 답과 시간 칩의 지금 값도 보이지만 초안·저장은 지금처럼 "계속"에서만 한다(저장 시점 D3 그대로). 폰은 질문 위의 접이식 줄이고 기본 접힘이다. 마무리의 고른 일·미룬 일 목록은 판으로 옮겼다.
- 부품: 선택 행(1px 테두리·체크 원·출처 `AI 제안`/`지난 답`), 칩, 안내 줄(`NoteLine`, 흔들림 없음), 연속 알약(`StreakPill`, 달력 체크 아이콘, 오늘 카드와 같은 부품), 확인 단추(`workspace-button workspace-button--primary`, 꺼진 단추도 보인다). 색은 핀잇 토큰만 쓰고 어두운 테마를 지킨다.
- 마무리는 `finaleTimeline`(`model/finale.ts`)이 정한 `data-finale` 단계(`pin` → `burst` → `done`)로 진행한다. 판 오른쪽 위에 핀이 700ms에 떨어져 튕기고(그림자·파란 고리·판 눌림), 번호가 줄마다 120ms씩 늦춰 채워지고, 핀이 떨어지기 시작하고 420ms 뒤 핀 자리에서 색종이 2400ms(110조각)가 터진다. 폰은 접힌 판을 먼저 펼친 뒤 핀을 꽂는다. 움직임 줄이기와 다시 연 날(`celebrate: false`)은 핀이 꽂힌 채이고 색종이·튕김·고리·눌림이 없다.

**최종 리뷰 수정**(ui-design `37658bc`·`d2a062a`, FE `f6339fc`로 옮김):

- 질문의 "N번째 할 일"은 판의 지금 줄 번호(`panel.currentIndex + 1`)를 따른다. 전에는 목록 차례(`activeItems`)를 써서, 다시 연 날 첫 순서가 목록 맨 앞이 아니면(예: [A, B, C]에 첫 순서 C) 질문은 "1번째"인데 판은 2번 줄을 밝혔다. 화면 전체를 그리는 시험(`tests/day-opening-page.test.mjs`)이 다시 연 날의 세 단계에서 둘이 같은지 본다.
- 마무리 글은 처음 마친 날 올라갈 연속 일수(`finish.to`)를 바로 보인다(위 막대의 숫자만 700ms 뒤 오른다).
- 판은 확인하기 전 직접 쓰기의 글자마다 새로 만들지 않는다(메모가 `confirmed ? answerText : ''`에 기댄다).
- 판의 지금 줄에 `aria-current="step"`.
- `useFinale`은 `active`가 거짓이 되면 `idle`로 돌린다. 같은 화면에서 다시 마치면 처음부터 다시 꽂는다.
- 색종이 캔버스는 `devicePixelRatio`를 1.5까지만 쓴다(큰 화면에서 캔버스 한도를 넘지 않게).
- `plan-panel.css`의 움직임 줄이기 규칙은 움직임 규칙과 같은 선택자로 뒤에 두어 실제로 이긴다(시험이 선택자마다 본다). 배치 시험의 `z-index: 5`는 `.day-opening__confetti` 블록 안에서만 본다.
- 다시 확인: 두 저장소 시험 1158개 통과·lint·build, mock QA 세 폭(desktop 44·tablet 44·mobile 45줄 `ok`), 실제 BE 하네스 desktop·mobile(폭마다 새 fixture, 25줄 `ok`씩). 남긴 것: 리뷰 Minor 2(프레임마다의 중력), 5(판의 `max-height`), 7(빈 칸 대비), 8(연속 알약 스타일 위치), 9(폰 펼친 줄의 초점), 11(하네스 합계의 부분 문자열 비교).

**이전 단계와 미룰 일 고르기**(설계: [이전 단계와 미룰 일 고르기 설계](https://github.com/Pinit-Scheduler/pinit-docs/blob/main/docs/superpowers/specs/2026-11-29-day-opening-back-and-defer-design.md), ui-design `73a9d33`(`90a64e7..73a9d33`), FE `d145486`로 옮김, 서비스 워커 캐시 `v47`):

- **← 자리**: 위 막대 `.day-opening__top-row`의 맨 왼쪽, 그만하기(`.day-opening__close`) 앞의 `button.day-opening__back`(`aria-label` `이전 단계`, 아이콘 `WorkspaceIcon name="back"`, 크기·포커스는 그만하기와 같다). 돌아갈 단계는 지금 차례보다 앞에서 가장 가까운, 동의(`consent`)가 아니고 미룬 일의 단계가 아닌 단계다. 돌아갈 단계가 없거나 마무리이거나 마치는 중이거나 저장 중(`busy`)이면 그리지 않는다(자리를 비워 두지 않는다). 돌아가면 막대·"N / M"이 그 자리의 값으로 줄어든다.
- **돌아갈 때는 저장하지 않는다**: R2(`PUT /v2/day-openings/today`)를 보내지 않고, 띠·거절 문구·선택을 비운 뒤 그 단계에 저장된 답을 고른 채 들어간다. 다시 저장하는 것은 "계속"을 누를 때뿐이다. 이미 받은 AI 선택지를 다시 부르지 않는다. 어제 다짐은 이번 흐름에서 확인한 결과를 고른 채이고 다시 확인하면 바뀐 항목만 보낸다(보내기가 실패한 항목은 확인한 것에서 뺀다). 답하지 않은 동의에서 고르기로 돌아와 다시 골라도 동의를 다시 묻는다. 미루기 띠에서 돌아가면 그 미루기를 버린다.
- **뒤로 키의 기록 하나**: 돌아갈 단계가 생기면 흐름 화면이 `navigate(지금 주소, { state: { ...location.state, dayOpeningBackGuard: true } })`로 같은 주소의 기록을 하나만 더 쌓는다(`history.pushState`를 직접 부르지 않는다). 브라우저·안드로이드의 뒤로 키로 그 기록이 빠지면(`POP`) 돌아갈 단계가 있으면 한 단계 돌아가고(아직 있으면 다시 쌓는다), 앞 단계는 있지만 저장 중이라 지금 돌아갈 수 없으면 기록만 다시 쌓고 그대로 있고(`hold`), 앞 단계가 없으면 그만하기처럼 떠난다. 판단은 순수 함수 `model/backGuard.ts`, 실행은 `hooks/useStepBackGuard.ts`. Esc는 지금처럼 그만하기다.
- **떠나는 길**: 그만하기(×·Esc·빈 화면의 단추), 첫 일 시작하기, 하루 계획에 배치하기는 모두 막아 주는 기록을 먼저 `navigate(-1)`로 걷어 낸 뒤 그 `POP` 다음에 이동한다. 그래서 떠난 뒤의 뒤로 키가 흐름 화면을 다시 열지 않는다.
- **넘칠 때 줄 고르기**: 오늘 가능한가는 넘치거나 오늘 미룬 일이 하나라도 있을 때만 미루지 않은 일과 오늘 미룬 일을 초안 차례로 줄(`li.day-opening__budget-row`)로 보인다. 둘 다 아니면 "오늘 시간 안에 들어와요"와 본문만 보이고 줄이 없다. 처음에는 이미 미룬 일만 켜져 있고, 줄을 눌러 여럿 켜고 끈다. 막대·넘친 시간·판은 켠 줄을 뺀 값으로 바로 바뀐다. 켜지지 않은 줄이 하나뿐이면 그 줄은 눌리지 않는다(`aria-disabled`). 켠 줄에는 `내일로` 표시, 켜지지 않은 줄에는 `줄이기` 단추(줄 단추 밖의 형제)가 있다. 아래 단추는 바뀐 것이 없으면 넘칠 때 `그대로 해 보기`·시간 안이면 `계속`, 켠 줄이 N개면 `N개 내일로 미루기`, 다시 넣기만 했으면 `확인`이다. 미루기는 띠의 "계속"에서 초안에 넣고 R2를 한 번 보내며, 다시 넘쳐도 `budget` 단계를 끼우지 않는다. 첫 순서가 미룬 일이면 `firstTaskId`를 비운다. 줄이기는 켜 둔 미루기를 먼저 넣고 R2 한 번 뒤 그 일의 어디까지·얼마나·오늘 가능한가를 끼워 바로 어디까지로 간다. 다시 넣은 일의 빈 답은 그 단계를 끼워 묻는다.

D4에서 ui-design을 먼저 고쳐 옮긴 것: 다짐 회고는 `commitments`가 없거나 읽는 중이거나 실패하면 아무것도 그리지 않는다(D5 전에 통계 화면이 흔들리지 않게). 고르기의 검색은 `status=OPEN`을 보낸다(담당 필터는 BE 검색에 없다). AI 제안은 `source === 'AI'`일 때만 기억한다(동의 전의 `NONE`·`HISTORY`가 같은 날 동의 뒤의 AI를 막지 않게). `/app/day-opening`은 앱 셸의 "웹이 그린다" 목록에 있다. 다시 정하기·시작 뒤에 저장 처리를 다시 붙인다(`saverEpoch`). 검색으로 더한 할 일은 충돌 뒤·이어 하기에도 예상 시간을 기본 분으로 쓴다. 검색 결과가 이미 더해졌으면 `찾는 할 일이 없어요.`를 보이지 않는다.

## 앱 안에서

하루 열기(`/app/day-opening`)는 웹 화면이지만 앱 안에는 들어가는 길이 없다. 오늘 탭이 앱 화면이라 웹의 오늘 카드와 자동 열기가 그려지지 않는다(`shouldAutoOpen`은 `nativeShell`이면 `false`). 설정의 `아침에 자동으로 열기` 줄도 앱 안에서는 뜻이 없다. `CompletionCheckHost`는 `AppShell`에 있으므로 앱의 웹뷰 화면(작업·일정)에서 완료하면 완료 확인 시트가 뜬다. 앱 오늘 탭에서 완료한 것은 다음 날 하루 열기의 "어제 다짐"에서 묻는다. 흐름의 닫기는 `/app/today`로 가고, 앱 안에서는 그 이동이 `route` 메시지로 앱의 오늘 탭이 된다([native-app](native-app.md)). 앱 쪽 카드는 `pinit-ios`·`pinit-android`의 일로 남는다.

## D5에서 한 것

BE head `808daee`, FE head 기준으로 실제 BE(`replanBrowserFixture`, 뷰포트마다 새 fixture)에 `qa/day-opening-real/local.mjs`를 돌렸다. desktop 25단계, mobile 25단계가 모두 통과했고 마지막 줄은 `day-opening real QA: 모든 단계 통과`다.

최종 리뷰 반영 뒤(BE head `6da05d9`) 하네스의 `expectedCommitments`도 같은 1분 규칙(실제 분이 1 이상이고 예상 분이 있을 때만 두 합에 더한다)으로 고치고, `real-review`가 R6 항목에 `actualMinutes: 0`이 없음을 본다. 뷰포트마다 새 fixture로 다시 돌려 desktop 25단계·mobile 25단계가 모두 통과했다(`fallbacks`·`escaped` 비어 있음). 화면의 다짐 회고는 `하루를 연 날 1/7일`, `가장 긴 연속 1일`, `다짐한 일 4개`, 다 됐어요 1·일부만 1·못 했어요 0·확인 안 함 2, `미룬 일 0개`, `실제 시간 모름 4개`, 지키지 못한 다짐 1개다.

| 무엇 | 결과 |
|---|---|
| 완료 확인 시트(세 경로)·`오늘 몫 끝냈어요` | D3가 만들고 D4가 옮겼다. D1의 R1·R5만 쓴다. 실제 BE로 확인했다(`real-today-share`·`real-complete`). 새로 만든 것 없음 |
| 통계 "다짐 회고" | 실제 BE의 주간 리뷰가 `commitments`를 준다. `real-review`가 열두 이름·`misses` 다섯 이름을 견주고, R6으로 따로 센 값과 같음을 확인했다. 화면은 제목 `다짐 회고`, 첫 줄 `하루를 연 날 N/7일`, 결과별 띠의 수가 맞다. 390px에서 놓친 일 목록의 글이 넘치지 않는다. mock 화면과 다른 것은 숫자·제목뿐이다. FE 타입·화면·mock 변경 없음 |
| `commitments`의 실제 시간 | BE가 R6 규칙(그날 완료 + 연결 일정을 1분 이상 실행, ADR §7·D5-R2)으로 센다. FE는 받은 값을 그린다. 처음 실행에서는 실제 시간을 아는 항목 2개(예상 1시간, 실제 0분), 모름 2개였다. 고정 시계 탓이 아니라 BE가 한 번도 돌리지 않은 연결 일정(체크박스로 완료)을 "실제 0분"으로 센 것이었다(D5 최종 리뷰 I1). BE가 1분 미만을 모름(`null`)으로 고친 뒤(`14b2b59`) 본 값: 실제 시간을 아는 항목 0개, 모름 4개(`실제 시간 모름 4개`). fixture의 시계가 고정이라 이 흐름에서 일정이 1분 이상 도는 일은 없다 |
| MCP `weekly_review` 확장, `list_day_openings`, `PinitMcpEndToEndTest` | BE만 했다(BE 기록 `docs/day-opening/evidence/d5-review-mcp.md`) |
| R6(`GET /v2/day-openings`) | 화면은 쓰지 않는다. `real-review`가 하네스에서 직접 불러 `commitments`를 따로 세는 데 쓴다 |
| AI 동의 카드·AI 선택지 | mock으로만 확인. 실제 BE는 스위치가 꺼져 `available:false`라 카드가 나오지 않는다. D6(스위치 켜기)에서 실제 서버로 확인 |

실제 BE로 보지 않은 것: 여러 날에 걸친 기록(fixture는 오늘 하루뿐이라 `하루를 연 날`은 1/7, 가장 긴 연속은 1), 실제 시간을 아는 항목(1분 이상 돈 일정. 시계가 고정이다), 미룬 항목이 있는 주(`deferred` 0). 이 값들은 BE의 단위 시험과 mock 장면이 본다.

배포 차례는 ADR §9(D4 FE 뒤 D5 BE)다. 차례와 상관없이 `list_day_openings`에 스위치는 필요 없다(D5-R3): D5 BE가 먼저 나가도 기록이 없으니 도구는 빈 목록을 주고 `commitments`는 모두 0이며, FE는 `commitments?`를 선택으로 다룬다. ADR의 D5 칸은 유지관리자가 체크한다.

## 두 저장소를 같게 두는 방법

`src/`·`public/`·`tests/`와 `qa/day-opening/`(스크린샷 제외)는 ui-design과 바이트가 같다. FE에서 직접 고치지 않고 ui-design에 먼저 커밋(그 저장소에서 `node --test --test-concurrency=1`·lint·build·`node qa/day-opening/local.mjs` 통과)한 뒤 다시 옮긴다. FE에만 있는 것은 `qa/day-opening-real/`, `docs/`, `README.md`의 줄이다.

```sh
UI=/path/to/pinit-ui-design; FE=/path/to/pinit-fe
for d in src public tests qa; do
  diff -rq -x screenshots -x day-opening-real -x .runtime "$UI/$d" "$FE/$d"
done
```

출력이 없어야 한다. 서비스 워커 캐시 이름(`pinit-cache-v49`, `public/sw.js`와 `constants.js`. A2 서버 규칙에서 v48 → v49, 일정 기준(E3)에서 v47 → v48)은 두 저장소가 같고, 이미 설치된 셸이 옛 번들을 주지 않도록 FE `master`의 값보다 크다. FE `master`(`e161fef`)는 `v48`이고 A2 브랜치는 `v49`다(`tests/service-worker-cache-version.test.mjs`는 두 파일이 서로 같은지만 본다. master의 v48보다 큰지는 `git show e161fef:public/sw.js`와 직접 견줘 확인했다).

이전 단계와 미룰 일 고르기(2026-11-30): ui-design `73a9d33`의 `src`·`public`·`tests`·`qa/day-opening`을 `rsync -a --delete`로 옮긴 뒤 넷 모두 `diff -rq` 출력이 없고, `qa` 전체(`screenshots`·`node_modules`·`.runtime`·`day-opening-real` 제외)도 출력이 없다. 옮긴 커밋은 FE `d145486`이고 바뀐 것은 하루 열기 파일과 캐시 두 파일뿐이다.

일정 기준(ADR-0039, E3, 2026-11-30): ui-design `61979e9..451c957`(E2 Task 1~8)에서 `src`·`public`·`tests`·`qa/day-opening` 아래 바뀐 52개 파일(더한 것 `WhenStep.tsx`·`model/when.ts`·`tests/day-opening-when.test.mjs`, 지운 것 없음)을 그대로 옮겼다. 넷 모두 `diff -rq -x screenshots` 출력이 없다(`qa/day-opening/screenshots/`는 두 저장소 모두 `.gitignore`라 뺐다). ui-design의 `README.md` 변경(mock 장면 안내)은 이 저장소의 이 문서와 `qa/day-opening-real/README.md`에 맞게 따로 적었다.

## 검증한 것과 하지 않은 것

**일정 기준(ADR-0039, E3, 2026-11-30)**

- 시험: FE `npm test` 1258개 중 1255개 통과. 실패 3개는 기존 `tests/day-replanning-mocks.test.mjs`(`:58`·`:99`·`:141`, 실제 시각에 기대는 재배치 mock 보호 사유)이고 이번 변경 전에도 같다. `npm run lint` 깨끗, `npm run build` 통과.
- mock QA(`node qa/day-opening/local.mjs`, FE에서 한 번): 세 폭 모두 `day-opening QA: 모든 단계 통과`, `ok` 187줄(desktop 62·tablet 62·mobile 63, ui-design Task 8과 같은 수).
- 실제 BE 세 폭: 위 "실제 BE 확인"의 "일정 기준". 폭마다 29줄 `ok`.
- 계약: 위 "계약 대조(ADR-0039)". 다른 곳 없음.
- 확인하지 않은 것: 실제 BE의 `TASK_CHANGED`·`NOT_SCHEDULABLE`·`MOVE`·넘치는 날의 "언제"(mock과 BE 시험으로만), 운영 MySQL에서의 `V2_0029`와 마무리, 운영 배포(E4).


**검증한 것**

- 시험: ui-design과 FE 모두 `node --test --test-concurrency=1` 1153개 통과(최종 리뷰 수정 뒤 `npm test` 1158개), lint 깨끗, `npm run build` 통과. ui-design `afddafa`와 FE의 `src`·`public`·`tests`·`qa`(screenshots·`day-opening-real`·`.runtime` 제외)는 `diff -rq` 출력이 없다.
- mock 화면 확인(`node qa/day-opening/local.mjs`): FE에서 desktop·tablet·mobile 세 폭 모두 `day-opening QA: 모든 단계 통과`(ui-design Task 7과 같은 파일이다). 폭마다 배치(한 칸·질문 아래 판·두 칸), 마무리 단계 순서와 간격(`pin` → `burst` 420ms ± → `done` 2400ms ±), 폰의 판 펼침, 움직임 줄이기, 다시 연 날을 본다.
- 실제 BE 확인: 위 "실제 BE 확인". BE `6da05d9`, 폭 셋, 25단계씩 통과. 화면이 받은 모든 하루 열기 응답의 키 모음이 타입과 같다.
- **이전 단계와 미룰 일 고르기**(2026-11-30, ui-design `73a9d33` → FE `d145486`):
  - 시험: FE `node --test --test-concurrency=1` 1196개 중 1193개 통과. 실패 3개는 `tests/day-replanning-mocks.test.mjs`(`:58`·`:99`·`:141`)의 실제 시각에 기대는 기존 실패이고 이번 변경 전 FE `6fea37e`에서도 같다(이번에 옮긴 파일은 하루 열기 파일과 캐시 두 파일뿐이다). lint 깨끗, `npm run build` 통과. 두 저장소 같음과 캐시 `v47`은 위 "두 저장소를 같게 두는 방법".
  - mock QA 세 폭: ui-design에서 장면마다(`QA_SCENE`) desktop·tablet·mobile을 모두 돌려 `back`·`back-key`·`defer-many`·`budget`·`shrink-twice`를 포함한 장면이 통과했다. `review` 장면만 월요일 0시에 주가 바뀌어 비는 기존 요일 의존 실패로 돌리지 못했다. FE에서도 같은 파일로 `back`(6줄 `ok`)·`back-key`(12)·`defer-many`(6)·`budget`(3)·`shrink-twice`(3)·`keyboard`(3)를 세 폭으로 다시 돌려 모두 `day-opening QA: 모든 단계 통과`였다.
  - 실제 BE 세 폭의 `real-back`: 위 "실제 BE 확인". BE `ec4e9da1`, 폭마다 새 fixture, 26단계씩 통과.
- **실제 BE가 찾은 버그**: 다시 정하기(R4b) 뒤에는 새 저장 줄이 만들어지지만 오류 처리(토스트·되돌아가기·다시 시도)를 다는 effect가 다시 돌지 않았다(`reopen`이 같은 `today` 객체를 유지해 의존성이 안 바뀐다). 그래서 다시 정한 뒤 다른 화면이 마치면 409 `DAY_FINISHED`가 나도 토스트도 이동도 없이 화면이 멈추고, 이후 저장이 조용히 버려졌다. 방금 연 직후의 같은 409는 정상이라 mock 확인에서는 보이지 않았다. ui-design에서 `saverEpoch`(저장 줄을 만들 때마다 올려 effect 의존성에 넣는다)로 고치고, 409·400·503 시험 셋과 mock 장면 `reopen-conflict`를 더했다. 옛 코드에서는 이 시험과 장면이 실패한다. 고친 뒤 실제 BE의 `real-day-finished`가 통과한다.

**기록만 하고 고치지 않은 것(D3 Minor)**

- Minor 1: 쌓인 저장이 있을 때 서버가 거절(400)하면 되돌아가는 단계가 정확하지 않을 수 있다(D3 최종 리뷰의 기록, 동작은 막히지 않는다).
- Minor 7: 완료 확인 시트가 완료마다 R1(`/today`)을 새로 읽는다.
- Minor 8: 날짜가 바뀐 뒤 받은 새 날 R1을 옛 키에 둔다.

**리뷰가 남긴 작은 것**

- 검색으로 더한 할 일의 예상 시간 기억은 메모리에만 있다(모듈 안의 지도, 정리하지 않는다). 충돌 뒤 다시 읽기와 같은 화면 안의 이어 하기는 덮지만, 페이지를 완전히 새로 고치거나 새 탭에서 이어 하면 그 할 일은 다시 60분이 기본이다(후보에 든 할 일은 서버 값을 쓴다).
- 하네스의 환경 허용(서비스 워커 등록 실패, 취소된 요청의 `Network Error`)은 모든 단계에 적용돼 그 오류가 조용한 단계에서도 가려진다. 하네스는 fixture가 만든 id(할 일 1·2, 일정 1)를 적어 둔다. fixture 데이터가 바뀌면 조용히 어긋난다.
- 45분 단언은 검색한 할 일의 분 단계를 지났을 때만 도는데, 이제 그 단계를 지났는지 단계 끝에서 확인한다.

**확인하지 않았다**(통과로 쓰지 않는다. 유지관리자에게 BE 운영 반영 뒤 확인을 요청한다)

- 실제 한글 입력기(조합 중 Enter는 `isComposing` 이벤트로만 시험했다).
- 실제 폰의 손가락 누름과 시트(뷰포트 390x800의 Chromium만 봤다).
- 핀잇 앱 안: 웹뷰에서의 완료 확인 시트, 닫기의 `route`.
- Firefox·Safari.
- 운영 MySQL·실제 인증·SSE를 붙인 전체 앱, 운영 배포.
- 자정을 넘긴 실제 서버(`DAY_CHANGED`는 mock으로만).
- AI를 켠 실제 서버(D6).
- 축하 연출의 느낌(정지 화면으로만).
- 마무리의 시간 간격(핀 → 색종이 420ms, 색종이 2400ms)과 움직임 줄이기: mock QA에서만 쟀다. 실제 BE 하네스는 시간을 재지 않고 단계가 끝난 뒤의 판·핀 상태만 본다.
- D3 Minor 1·7·8(위, 기록만).
- 이전 단계의 뒤로 키를 실제 안드로이드 기기·설치한 PWA의 뒤로 키, iOS Safari의 스와이프 뒤로, 핀잇 앱 셸(`pinit-ios`·`pinit-android`의 웹뷰)에서 누르는 것. Chromium의 `page.goBack()`으로만 봤다.
- 실제 BE에서 넘치는 날의 여러 개 미루기·다시 넣기·줄이기: fixture의 날은 시간 안에 들어와 줄 목록이 없다. mock QA(`budget`·`defer-many`·`shrink-twice`)로만 확인했다.

**알고 남긴 것(고치지 않았다)**

- 막아 주는 기록을 쌓은 직후 약 30ms 동안(React가 기록을 쌓은 새 위치를 아직 그리지 않은 사이) 누른 브라우저 뒤로 키·Esc는 뜻한 대로 처리되지 않고 삼켜질 수 있다. 되돌릴 수 있는 일이다(흐름을 벗어나도 오늘 카드의 '이어 하기'로 저장된 답에서 이어 간다). mock QA의 `back-key`는 기록이 쌓이고 화면이 그 위치를 받은 뒤에 누른다. 나중에 고친다면 기록을 `queueMicrotask`로 미룬 `navigate(..., { flushSync: true })`로 쌓는 길이 있다(시험하지 않은 제안).

## 구현 위치

`src/features/day-opening/` 아래:

- `model/`: 단계 이동 `steps`(서버 `asks`·`reask`·`resume`으로 세우기, 건너뛰기, `focus` 고르기), 에코할 계획에 바꾼 한 칸 넣기 `plan`, 서버 판 → 판 보기 `planPanel`, 표시만 남은 `answers`·`when`·`consent`·`today`, `format`, `labels`, `keys`, `warmup`, `saveQueue`, 마무리 시간표·핀 자리 `finale`, 뒤로 키의 막아 주는 기록 판단 `backGuard`. A2에서 `flow`·`streak`는 지웠다.
- `api/`: `dayOpeningApi.ts`(R1~R6·동의, 저장 오류 분류 `classifySaveError`), `dayOpeningQuery.ts`.
- `hooks/`: `useDayOpeningFlow`(흐름·`saved`/`view`·계산·저장 지점·다시 정하기·복구), `dayOpeningSaver`, `dayOpeningEvaluator`(최신만 반영하는 계산 줄), `useDayOpeningToday`, `useSuggestions`, `useFinale`(마무리 단계 `pin` → `burst` → `done`), `usePlanOpen`(폰의 판 펼침), `useStepBackGuard`(막아 주는 기록을 쌓고 `POP`을 이전 단계·떠나기로 바꾸며 떠나는 길 `exit`를 준다).
- `components/`: 흐름 단계(`steps/`), 오늘 카드, 설정 카드, 완료 확인(`CompletionCheckHost`), `CommitmentReviewSection`, `Celebration`, `FlowTopBar`, `FeedbackFooter`, 오늘 계획 판 `PlanPanel`, 안내 줄 `NoteLine`, 연속 알약 `StreakPill`.
- `pages/DayOpeningPage.tsx`, `completionCheckStore.ts`, `paths.ts`, 스타일.
- mock: `src/mocks/dayOpening.ts`(경로, 와 `dayOpeningRecords.ts`), `src/mocks/dayOpeningPlan.ts`(A2 규칙 사본, BE 계약 예시 `tests/fixtures/day-opening/plan-examples.json`을 통과한다), 하루 계획의 `/v2/plans` 처리기는 A2에서 없어졌고 `src/mocks/planner.ts`는 생활 시간(`/v2/routines`)만 처리한다.
- 시험: `tests/day-opening-*.test.mjs`(answers, api, back-guard, evaluator, flow-hook, format, layout, mocks, page, panel, parts, plan-examples, plan-mocks, review-section, save, saver, small, steps, store, suggestions, today)와 `tests/native-shell.test.mjs`.
- 브라우저 확인: `qa/day-opening/`(mock), `qa/day-opening-real/`(실제 BE, FE에만).

