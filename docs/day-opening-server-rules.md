# 하루 열기 규칙을 서버로 옮기기 A2 (FE, switch)

2026-12-02 기능 변경 문서다. 하루 열기 FE에서 업무 규칙(설계 §5.3·§6·부록 A의 함수 전부와 오늘 화면의 카드·자동 열기·완료 대상 판단)을 지우고, A1 서버가 준 값을 그린다. 흐름과 화면의 전체 설명은 [day-opening.md](day-opening.md)이고, 이 문서는 A2에서 바뀐 것, 그 판단, 확인한 것과 하지 않은 것을 적는다.

- 설계: pinit-docs `docs/superpowers/specs/2026-12-02-day-opening-server-rules-design.md`(승인 2026-12-02), `2026-12-02-day-opening-day-fill-design.md`(막대 숫자의 뜻·문구).
- 계약 원본: BE `pinit-monolith` `docs/day-opening/server-rules-contract.md`(A1, ADR-0041). 이 브랜치는 계약을 바꾸지 않는다.
- 브랜치: FE `claude/day-opening-server-rules-a2`(기준 `e161fef` = `origin/master`).

## 바뀐 것

- **두 계획.** 흐름은 `saved`(마지막 저장 응답 또는 `GET /today`의 `plan`)와 `view`(화면이 그리는 계획)를 든다. 다음 요청의 `items`·`first`는 늘 `saved`를 에코한다. 저장 전 변경(카드·칩·시각·미룸·첫 순서·답 확인)은 `POST /today/evaluate`만 부르고 그 응답은 `view`만 바꾼다.
- **"계속" = 저장.** 저장 지점(고르기 계속, 왜·끝·얼마나·언제 띠의 계속, 오늘 가능한가 띠의 계속, 줄이기, 언제의 내일로 미루기, 첫 순서 확인)은 같은 본문을 `PUT /today`로 보내고 **응답을 기다린 뒤** `saved`를 바꾸고 응답의 `reask`를 지금 단계 뒤에 끼우고 다음 단계로 간다. 낙관적 다음 화면은 없다. 기다리는 동안 단추와 뒤로 가기는 막는다.
- **계산 줄.** 디바운스 없이 누를 때마다 부르고, 새 요청이 앞 요청을 취소하며(`AbortController`) 마지막 요청의 응답만 그린다. 저장이 보내는 중이면 끝난 뒤 그 version으로 보낸다. 실패하면 앞 화면 값을 둔다.
- **검색.** 고르기의 `다른 할 일 찾기`는 `GET /v2/day-openings/today/pickable-tasks?query&size`다. FE는 검색 조건(`status=OPEN` 따위)을 정하지 않는다. 결과는 키로 숨긴다(할 일 id가 아니다). 그래서 목록의 일정에 붙은 할 일을 검색하면 그 할 일이 결과에 나올 수 있다.
- **마무리.** `plan.finish.ready`가 거짓이면 보내지 않고 `resume`의 단계로 간다. 409 `ANSWER_MISSING`이면 다시 읽어 세우고 서버 문구를 거절 줄에 보인다. 연속 숫자 연출은 `streakBumped`를 따른다.
- **오늘 화면.** 카드 모양·줄은 `card`, 자동 열기는 `autoOpen.eligible`, 완료 확인 시트의 대상은 `outcomeTargets`, 동의 카드는 `suggestions.consent.ask`다. 완료 확인 뒤에는 `GET /today`를 다시 읽는다.
- **문구 셋.** 시작 숫자 이름 `쓸 수 있는 시간`, 막대 오른쪽 `쓸 수 있는 시간 {fmt}`, 넘침 머리 `쓸 수 있는 시간보다 많아요`. 다른 문구는 그대로다.
- **규칙 사본은 mock에만.** `src/mocks/dayOpeningPlan.ts`가 BE 계약 예시 파일을 그대로 통과하는 규칙 사본이다. `src/mocks/` 밖의 `src/`에 규칙 함수 이름·옛 칸 이름이 없음은 `tests/day-opening-no-rules.test.mjs`가 고정한다(규칙 이름 목록, 옛 R1 칸·FE 검색 조건·mock 규칙 사본 참조, 지운 파일).
- **서비스 워커 캐시** `pinit-cache-v48` → `pinit-cache-v49`(`public/sw.js`, `public/sw/constants.js`).

## 서버 값이 그리는 곳

| 화면 | 서버 값 |
|---|---|
| 시작 화면 숫자 | `pickCatalog.length`, `plan.budget.capacityMinutes`(`쓸 수 있는 시간`), `streak.current` |
| 고르기 목록·미리 고름·진행 어림 | `pickCatalog`(차례·종류·기본 분), `pickInitial`, `pickCatalog[].preselected` 수 |
| 고르기 눌림 정리·한도 | 계산 응답 `plan.picked`, `plan.limits.full` |
| 검색 | `GET /today/pickable-tasks`의 `entries`·`empty` |
| 단계 목록 | `plan.items[].asks`, `plan.reask`, `plan.resume` + 고정 꼬리(동의·오늘 가능한가·첫 순서·마무리) |
| 판 | `plan.panel`(줄·`firstTime`·`untimedFrom`·`deferred`), `plan.budget` |
| 얼마나 | `plan.focus.chips`, `plan.focus.calibration` |
| 언제 | `plan.focus.options`, `selected`, `canDefer` |
| 오늘 가능한가 | `plan.budget`, `plan.items[].{minutes, deferred, deferrable, asks}` |
| 마무리 | `plan.finish.ready`, `plan.resume`, 409 `ANSWER_MISSING`, `streakBumped` |
| 오늘 화면 | `card`, `autoOpen.eligible`, `outcomeTargets`, `suggestions.consent.ask` |

## A1 계약의 빈 곳과 판단

빈 곳(계약은 바꾸지 않고 FE 판단으로 메운다):

- G1. `DayOpeningPlanView`에 세션 중 고르기에 다시 들어설 때의 처음 선택이 없다(`pickInitial`은 `GET /today`에만) → 판단 9.
- G2. 미룬 항목이 있는 초안에서 `picking: []`로 계산하면 남는 것이 미룬 항목뿐이라 400 `ALL_DEFERRED`가 난다 → 판단 8.
- G3. 마무리 `taskVersions`에 어떤 항목의 version을 실을지 계약이 말하지 않는다 → 판단 15.
- G4. 칩은 `BASE ∪ {요청의 지금 분}`이라 칩을 누른 계산 응답의 칩 목록은 들어설 때와 다르다(누르기 전 분의 칩이 사라진다) → 판단 5.
- G5. 계산의 `expectedVersion`은 저장이 보내는 중이면 곧 낡는다(자기 저장과 409) → 판단 2.

판단(왜):

1. 계산은 디바운스 없이 최신만 반영한다. 설계 §10의 기본안이고, 화면이 늦게 따라오는 것보다 호출이 느는 것이 낫다(설계 §4 "20회 안팎").
2. 계산은 저장 줄이 비었을 때만 보내고 그때의 version을 쓴다. 자기 저장 뒤의 `VERSION_CONFLICT`를 막는다(G5).
3. 계산 응답은 `view`만 바꾸고 `saved`·흐름(`reask`)은 저장 응답만 바꾼다. 칩을 눌렀다 되돌리면 계산이 비운 뒤 항목 시작이 살아 있어야 하고, 다시 묻기는 "계속 = 저장" 때 적용되던 지금 동작과 같다.
4. 저장의 `focus`는 지금 단계의 항목(방금 바꾼 항목)이고, 흐름에서 다음 단계가 그 항목의 얼마나·언제면 `step`에 그 단계를, 아니면 `null`을 싣는다. 항목 없는 단계(고르기·오늘 가능한가·첫 순서)는 `focus`를 싣지 않는다. 계약상 `focus`는 겹침 정규화의 기준이자 보기의 대상이라, 둘이 같은 항목일 때만 다음 화면 값을 함께 받는다.
5. 얼마나 칩과 언제 보기는 단계에 들어설 때 받은 `focus`의 것으로 단계 동안 고정한다. 그 단계 안의 계산은 판·막대·보정만 바꾼다(G4).
6. 얼마나·언제에 들어설 때 맞는 `focus`(같은 `key`와 `step`)가 없으면 계산을 부르고 그동안 칩·보기 자리에 `LABELS.options.loading`을 보인다. 실패하면 `LABELS.todayCard.failed`와 `LABELS.common.retry` 단추다. 새 문구를 만들지 않는다. 이어 하기, 돌아가기, 다른 항목의 다시 묻기, `SLOT_TAKEN` 복구가 이 길을 탄다.
7. 얼마나 "확인"은 보내는 계산을 기다린 뒤 `view.focus.calibration`(같은 `key`)의 `offer`로 띠의 보정 칩을 만든다. 계산이 실패했으면 보정 칩 없이 띠를 띄운다. 보정 권함은 서버 판단이다.
8. 고르기에서 고른 것이 하나도 없으면 계산하지 않는다(단추는 이미 꺼져 있다)(G2).
9. 고르기에 들어설 때의 눌림은 `saved.items`에 항목이 있으면 그 가운데 미루지 않은 것의 키(초안 차례), 없으면 `today.pickInitial`이다(G1). 서버 `pickInitial`과 같은 정의를 서버가 준 플래그로 읽는다.
10. 계산 실패: 400은 서버 `reason`을 거절 줄(`rejection`)에 보이고 화면 값은 둔다. 409 `VERSION_CONFLICT`·`DAY_FINISHED`·`DAY_CHANGED`는 저장과 같이 서버 문구 토스트 한 번 + 다시 읽기다. 응답을 잃은 것은 조용히 둔다(설계 §7).
11. 앞으로·뒤로 갈 때 `saved.items`에서 미뤘거나 없는 항목의 단계는 건너뛴다. 옛 `applyDeferrals`가 지우던 단계를 이동이 건너뛴다(규칙이 아니라 서버 `deferred` 읽기).
12. `reask`는 지금 단계 바로 뒤에 차례대로 끼우고, 같은 `(key, step)`이 지금보다 뒤에 이미 있으면 그 하나를 건너뛴다. `BUDGET`은 오늘 가능한가, `FIRST`는 첫 순서 단계다(계약 `ReaskView`).
13. 마무리에 들어설 때 `saved.finish.ready`가 거짓이면 마무리를 보내지 않고 `saved.resume`의 단계로 간다. 409 `ANSWER_MISSING`이 오면 다시 읽어 세우고(`resume`) 서버 문구를 거절 줄에 보인다. 옛 `hasUntimedTask` 대신 서버 판단이다.
14. `SLOT_TAKEN` 복구는 다시 읽은 `plan.items[].itemId`로 키를 찾아 그 항목의 언제로 간다. FE가 시작을 비우지 않는다. 칸이 찼으면 서버가 `selected`를 내지 않는다.
15. 마무리 `taskVersions`는 `saved.items` 가운데 `kind`가 `NEW`·`MOVE`이고 미루지 않았고 `taskVersion`이 있는 것의 `{taskId, expectedVersion: taskVersion}`이다. 지금 마무리 계약의 요청 모양을 서버 값으로 채운다(G3).
16. 완료 확인 시트는 결과를 남긴 뒤 `GET /today`를 다시 읽는다(전에는 기록을 손으로 고쳤다). `card`·`outcomeTargets`를 FE가 다시 셈하지 않는다.
17. 시작 화면의 후보 수는 `pickCatalog.length`, 시간은 `plan.budget.capacityMinutes`다. 처음 여는 날 `pickCatalog`는 두 후보 묶음과 같은 수이고, 막대 설계가 시작 숫자를 쓸 수 있는 시간으로 정했다.
18. 진행 어림의 `preselectedCount`는 `pickCatalog`의 `preselected` 수다. 서버 플래그를 센다.
19. 판에서 밝히는 줄과 "N번째 할 일"은 지금 단계의 키와 같은 `panel.rows`의 줄이다(`focused`를 기다리지 않는다). 왜·끝은 `focus` 없이도 바로 맞는다.
20. 첫 일 시작하기의 대상은 `saved.first`, 없으면 `saved.panel.rows[0]`이고, 할 일 항목의 일정은 다시 읽은 `opening.items`에서 `itemId`로 찾는다. 순서를 FE가 다시 정하지 않는다.
21. 줄이기 단추는 `asks`에 `TIME`이 있고 켜지 않은 줄에만 보인다. 일정 줄을 가리던 판단을 서버 `asks`로 읽는다.
22. 마지막 한 줄 잠금은 `view.items[].deferrable`이 거짓인 켜지 않은 줄이다. 빠른 두 탭으로 모두 켠 계산은 400(판단 10)으로 서버 문구를 보이고, 저장 띠의 계속도 서버가 거절한다.
23. mock은 `GET /today`의 `candidates`·`scheduleCandidates`·`freeIntervals`·`remainingMinutes`를 더는 싣지 않는다(FE의 옛 타입 `CandidateView`·`ScheduleCandidateView`·`FreeInterval`과 옛 저장 줄 `SaveRequest`·`toSaveRequest`도 지웠다). FE와 ui-design 시험이 A3 뒤의 모양으로 돌아 A3의 전제를 보인다.
24. mock의 `setRemainingMinutes(n)`은 계산 맥락의 시간창을 `[지금, 지금 + n분)`로, 막힌 구간을 비운 것으로 바꾼다. QA 장면이 쓰는 "넘치는 날"을 그대로 둔다(아래 "QA 장면에서 바꾼 것"의 넘치는 날 참조).
25. `qa/day-opening-real`의 `GET /today` 키 대조는 옛 네 칸을 "있어도 없어도 되는 키"(`LEGACY_TODAY_KEYS`)로 둔다. A1~A3 사이와 A3 뒤 모두 통과해야 한다.

## 계획과 다르게 정한 것

계획 글과 다르게 컨트롤러가 정한 것이다. 문서는 코드에 맞춘다.

- **R2(예시 수).** BE 계약 예시 파일은 예시가 여덟이다(`schedules-only-day`, `overflow`, `defer`, `reopened-day`, `when-options`, `calibration-chips`, `shrink-reask`, `all-deferred`). 계획은 일곱이라 했다. fixture는 바이트 사본이라 손으로 고치지 않으므로, mock 시험이 여덟 이름을 본다(`…여덟_예시다`).
- **R10(다시 정하기 뒤).** `POST /today/reopen` 뒤 훅은 `GET /today`를 다시 읽어 그 계획에서 이어 간다(계획은 가지고 있던 계획에서 이어 간다고 했다). 서버가 다시 연 항목을 달력 값에 맞추고 응답은 `{version}`뿐이라, 옛 계획을 에코하면 서버가 맞춘 값을 덮는다.
- **R11(오늘 가능한가 저장).** 오늘 가능한가의 저장은 마지막 계산이 무엇을 답했든 회원이 켠 줄을 늘 싣는다. 단추 모양과 띠 글은 마지막으로 성공한 서버 막대(`view.budget`)를 따른다. 알려진 결과: 마지막 계산이 실패했으면 띠가 `그대로 해 보기`인데 그 계속이 켠 줄을 저장할 수 있다.
- **잃은 저장 뒤의 계산.** 응답을 잃고 다시 시도하지 않은 저장 뒤의 계산은 409를 받을 수 있고, 그러면 보통의 충돌 길(토스트 한 번 + 다시 읽기)을 탄다. 다시 시도를 기다리면 화면이 언제 올지 모르는 재시도까지 멈추기 때문이다.
- **R3(Task 10의 검사 범위).** "FE 검색 조건 없음" 검사의 `['status','OPEN']`은 `src/features/day-opening/` 안만 본다. 작업·작업 맵 기능은 그 조건을 정당하게 쓴다.
- **R12(오늘 가능한가에 들어설 때 다시 계산).** 오늘 가능한가에 들어설 때마다(앞으로 가기, 다시 묻기로 끼운 단계, ← 돌아가기, 이어 하기, 다시 정하기, 진행 막대) 훅이 저장된 계획을 편집 없이 계산(`POST /today/evaluate`, `toPlanRequest(saved, date, {})`)하고 그 응답을 `view`에만 그린다(`useDayOpeningFlow.ts`의 `enter()`, 판단 5·6·8과 같은 자리). 왜: `PUT /today` 응답의 `budget.deferChanged`·`showList`는 서버가 그 저장 **전** 초안과 견준 값이라(BE `DayOpeningPlanner.evaluate(…, savedDraft, …)`), 저장 응답을 그대로 그리면 둘을 미뤄 저장한 뒤 ←로 돌아온 오늘 가능한가의 단추가 `계속` 대신 `2개 내일로 미루기`였고, 미룸을 풀어 저장한 뒤 서버가 다시 묻는(`reask: [BUDGET]`) 넘친 막대의 단추가 `그대로 해 보기` 대신 `확인`이었다(같은 내용을 한 번 더 저장). FE는 `deferChanged`·`showList`를 다시 셈하지 않는다. 비용: 오늘 가능한가에 들어설 때마다 계산 한 번, 응답 전 잠깐은 저장 응답의 단추 글이 보일 수 있다(단추의 `run`은 `afterEvaluate`로 응답을 기다린다). 들어설 때의 계산이 실패하면 단계는 지금처럼 저장된 막대로 쓸 수 있다. mock의 계산도 저장된 초안과 견준다(`dayOpeningPlan.ts`의 `deferChanged`).

- **R15(고른 것이 없을 때 고르기의 "가득").** 고르기는 고른 것이 하나라도 있을 때만 서버의 `view.limits.full`로 "가득"을 그린다(`DayOpeningPage.tsx`의 `full={selection.pick.length > 0 && session.view.limits.full}`). 왜: 고른 것을 모두 빼면 계산하지 않고(판단 8) 판은 저장된 초안이라, 여덟 개(또는 일곱 + 미룬 하나)를 저장한 초안을 이어 하거나 다시 연 흐름에서 모두 빼면 모든 카드·찾은 할 일이 막히고 계속도 막혀 나갈 길이 없었다(최종 리뷰 I1). 빈 선택을 계산하기 시작하지 않는다(판단 8 그대로). 비용: 모두 뺀 화면은 한도 알림 없이 모든 카드를 열어 두고, 한 번 누르면 그 계산 응답(`picked`·`limits`)이 다시 정한다.
- **충돌 뒤 다시 읽기의 실패(최종 리뷰 M1(b)).** 저장·계산의 409(`VERSION_CONFLICT`·`DAY_FINISHED`·`DAY_CHANGED`) 뒤 다시 읽기(`GET /today`)가 실패하면(그릴 수 없는 계획 포함) 오류 토스트 대신 불러오기 실패 화면으로 간다(다시 정하기 뒤와 같다). 그 화면의 다시 시도가 새로 읽어 흐름을 세운다. 전에는 저장 줄이 멈춘 채 "계속"이 눌려도 아무것도 하지 않았다.
- **얼마나 확인과 그사이 누른 칩(최종 리뷰 M3).** "확인"은 계산을 기다린 뒤 그때 눌려 있는 칩의 분으로 띠를 만든다(누른 때의 분이 아니다). 그래서 띠·저장이 눌린 칩·판과 같다.
- **저장 거절 줄(최종 리뷰 M4).** 저장 400(예: `ALL_DEFERRED`)이 그 단계에 남긴 서버 문구도, 회원이 고쳐 다음 계산이 성공하면 계산의 거절 줄처럼 걷는다(같은 단계에 머문 거절만. 다른 단계로 돌려보낸 거절은 들어설 때의 계산이 곧바로 걷지 않게 그대로 둔다).

## mock이 흉내 내지 않는 것

`src/mocks/dayOpeningPlan.ts`(규칙 사본)와 `src/mocks/dayOpening.ts`(경로)는 BE 계약 예시 여덟을 그대로 통과한다. 그 밖에서 실제 서버와 다른 것:

- `picking`이 있는 검사는 요청 항목과 고른 것을 하나씩 따로 본다. 서버는 고르기를 적용한 뒤의 목록을 검사한다. 그래서 할 일과 그 할 일의 일정을 함께 고른 것을 mock은 잡지 못한다.
- `otherScheduleOf`는 전체 목록에서 찾는다. 서버는 고르기 목록의 바탕에서 찾는다. 앞 8개 밖에서만 다르다.
- 시간창의 시작은 5분 올림이고 일정 길이는 `plannedDuration ?? 30`이다. 막대 숫자가 실제 서버와 몇 분 다를 수 있다.
- `calibrationFactor`는 늘 `mockCalibrationFactor(difficulty)`다.
- 검색에 `query`가 없으면 `errors []`인 일반 400이다.
- 마무리 기록의 답이 비어 있으면 409 `ANSWER_MISSING`으로 답한다(의도한 것). 빈 답으로 마치던 QA 흐름은 답을 채우거나 서버의 거절을 기대해야 한다.
- `slotTakenOnce()`는 다음 마무리 한 번에 409 `SLOT_TAKEN`만 답하고 칸을 실제로 채우지 않는다. 그래서 다시 읽은 "언제"에서 mock은 저장된 시각을 `selected`로 다시 낸다(실제 서버는 칸이 찼으니 내지 않는다). 실제로 칸이 찬 경우는 실제 BE 하네스의 `real-slot-taken`이 본다.
- `setRemainingMinutes(n)`은 시간창 자체를 줄이므로 "언제" 보기도 그 안에서만 나온다(판단 24). 실제 서버도 같다.

## QA 장면에서 바꾼 것

`qa/day-opening/local.mjs`(mock):

- 문구: 넘침 머리 `오늘 남은 시간보다 많아요` → `쓸 수 있는 시간보다 많아요`(다섯 줄). `flow`의 그대로 해 보기 띠 글은 `오늘 남은 일정 다시 짜기`에서 지금 문구 `하루 계획의 "오늘 일정 자동 배치"로 조정할 수 있어요`로(이 장면은 기준 `e161fef`에서도 이 글로 실패했다).
- 기다림: "계속"·"N개로 시작"은 저장 응답 뒤에 다음 단계가 오므로 `pressContinue`가 단계 표지(제목·질문 줄의 일·진행 값)가 바뀔 때까지 기다린다. 이어 하기의 칩, `SLOT_TAKEN` 뒤의 보기, 잠긴 마지막 줄은 계산 응답을 기다린다.
- 응답 칸: `reopen-own-slot`은 `GET /today`의 `freeIntervals` 대신 화면 보기가 서버 `plan.focus.options`와 같은지 본다. `slot-taken`은 고른 보기·보기 목록·판의 시각이 서버가 낸 `focus.selected`·`options`와 다시 읽은 `plan.panel`과 같은지 본다. `done-typed`는 답 전 판의 분이 `–`(계약: 판 줄 `minutes`는 답 전이면 `null`)이고 칩마다 판이 그 분이 되는지 본다. `defer-many`는 미룸을 푼 저장 응답의 `reask`가 `[BUDGET]`인지 보고 다시 물은 오늘 가능한가를 지난다.
- 서버 판단으로 옮긴 것: `conflict`·`midnight`는 답 확인의 계산이 먼저 409(`VERSION_CONFLICT`·`DAY_CHANGED`)를 받는 것을 본다(저장은 보내지 않는다). `save-lost`는 실패한 저장 뒤 그 단계에 머물고 다시 시도가 저장된 뒤 다음 단계로 가는 것을 본다.
- 넘치는 날(`flow`·`budget`·`shrink-twice`·`defer-many`): 서버는 "언제" 보기를 쓸 수 있는 시간창 안에서만 낸다. 그래서 시간창을 처음부터 좁히면 큰 할 일의 "언제"에 보기가 없어(`오늘은 들어갈 칸이 없어요`) 오늘 가능한가까지 가지 못한다. 장면은 "언제"를 고른 뒤 하루가 짧아진 날을 본다: `tightDay(page, n)`을 건 장면은 "언제"의 "계속" 직전에만 `setRemainingMinutes(n)`을 걸고 다른 문제에 들어서면 푼다.
- 환경 허용: 계산·검색의 취소(AbortError)를 앱의 `httpClient`가 `Network Error`로 남기는 것은 모든 장면에서 기대한 것으로 센다(실제 BE 하네스의 `ENVIRONMENT`와 같은 이유).
- 지운 장면: `plan`(2026-12-03). 하루 계획 화면의 옛 `?taskIds=&minutes=` 처리(고른 일만 보이기, `모든 작업 보기`)를 보던 장면이다. 그 처리는 하루 배치 A2(`e161fef`에 병합)에서 없어져(`src/features/planner/pages/PlanPage.tsx`는 URL 파라미터를 읽지 않는다) 이 장면은 기준 `e161fef`부터 늘 실패했고, 하네스가 첫 실패에서 멈추므로 뒤의 장면까지 가지 못하게 막았다. 지운 뒤에는 `QA_SCENE` 없이 한 번에 모든 장면(33개)을 돈다.

`qa/day-opening-real/local.mjs`(실제 BE): `KEYS.today`에 새 칸, `KEYS.plan`·`planItem`·`panel`·`panelRow`·`budget`·`focus`·`planResponse`·`pickEntry`·`pickable`·`card`·`cardRow`·`outcomeTarget`·`answerMissing`·`answerMissingItem`, `finish`에 `streakBumped`, 동의에 `ask`. 옛 네 칸은 `LEGACY_TODAY_KEYS`(판단 25). `seed`의 후보 단언은 `pickCatalog`로, 검색은 `pickable-tasks`로, "언제" 보기 대조는 계산·저장 응답의 `options`로, 막대 숫자는 `budget`으로 바꿨다. 첫 저장 뒤 하네스가 직접 부른 마무리로 409 `ANSWER_MISSING`을 본다. `failNext = 'lost'`는 저장(`PUT /today`)에만 건다. 자세한 장면은 [qa/day-opening-real/README.md](../qa/day-opening-real/README.md).

## BE A1 의존과 병합 조건

- **A1이 운영에 나간 뒤에 병합한다.** FE에 A1 없는 서버를 위한 분기를 두지 않는다. A1 전 서버에 이 FE가 붙으면 `plan`·`card`가 없어 흐름과 오늘 카드가 깨진다. 병합 조건은 ADR-0041의 A1·운영(A4 전 단계) 체크와 A1 evidence의 운영 확인 기록이다. FE `master` 병합은 Vercel 배포로 이어진다.
- A1(`pinit-monolith` PR #275, `main` `5436224d`)은 2026-12-02 11:15Z에 운영에 나갔다(컨트롤러 기록). 브랜치에서 작업할 때는 그 기록을 옮겼을 뿐이었고, 2026-12-03 병합 직전에 운영 API 문서로 직접 확인했다(아래 "운영 반영").
- 계약 예시 fixture `tests/fixtures/day-opening/plan-examples.json`은 BE `5436224d`(`pinit-monolith` `origin/main`, A1 병합)의 `docs/day-opening/contract/plan-examples.json`을 바이트 그대로 옮겼다(형식 `pinit.day-opening.plan-examples/1`).
- 실제 BE 하네스도 같은 BE `5436224d`의 `:modules:task:replanBrowserFixture`에 붙여 돌렸다(소스를 바꾸지 않았다).
- **되돌리는 차례.** 이 FE가 운영에 있는 동안 BE는 A1 아래로 내려갈 수 없다. 오늘 카드가 `data.autoOpen`·`data.card`를 그대로 읽고 흐름이 `plan`을 읽기 때문이다(A1 없는 서버를 위한 분기가 없다). 둘 다 되돌려야 하면 FE를 먼저 되돌리고(`e161fef` 모양) 그 배포가 나간 뒤 BE를 되돌린다.

## 운영 반영 (2026-12-03)

유지관리자 지시("배포까지") 뒤에 병합했다. 시각은 UTC다(KST는 9시간을 더한다).

| 확인 | 결과 |
|---|---|
| A1 운영 확인 | 04:48Z 운영 `https://mono.pinit.go-gradually.me/v3/api-docs`를 읽었다. `/v2/day-openings` 경로 9개에 `today/evaluate`·`today/pickable-tasks`가 있다. `GET /today`에 `plan`·`pickCatalog`·`pickInitial`·`autoOpen`·`card`·`outcomeTargets`가 있고 옛 칸 넷도 그대로다. `PUT /today`·`evaluate`는 `version`·`plan`, 마무리는 `version`·`streak`·`streakBumped`. readiness `UP` |
| 병합 전 | pinit-fe#76 head `037b0761`, `master`(`e161fef`)보다 뒤처진 커밋 0. PR의 `Frontend validation` 통과(04:53:28Z), Vercel 미리보기 READY |
| 병합 | head를 `037b0761`로 지정해 병합했다. 병합 커밋 `e2498db747a25f8af03cdc3046b63366990edcbb`(04:53:55Z). 병합 커밋의 트리는 `037b0761`과 같다 |
| Vercel | Production `dpl_4GCS8Sp7KcGmYRNcoRWqARvXx4to` READY(04:54:22Z), GitHub deployment(Production) `success`(04:54:23Z) |
| SW | `https://pinit.go-gradually.me/sw.js`·`/sw/constants.js`의 SHA-256이 `e2498db7`의 `public/`과 같다(`e8a61b41…`, `d76efe50…`), `pinit-cache-v49`(04:54:40Z). 배포 전에는 `pinit-cache-v48`(`c07e832a…`, `21a0ba96…`)이었다 |
| 번들 | `/assets/index-Brnq4AJ8.js`(`40bcfb31…`)에 `today/evaluate`·`pickable-tasks`·`streakBumped`·`쓸 수 있는 시간`이 있고 `freeIntervals`·`remainingMinutes`·`scheduleCandidates`·`127.0.0.1:5187`은 없다 |
| postdeploy | GitHub Actions `Canonical postdeploy smoke`(push `e2498db7`) 통과: `{"ok":true,"count":2,"cache":"pinit-cache-v49"}`. 같은 단언을 따로 돌려 같은 결과를 봤다(04:54:47Z: 자산 해시 둘, 390px 로그인 화면, 가로 넘침 없음, 서비스 워커 활성과 `pinit-cache-v49` 캐시) |
| `master` CI | push `e2498db7`의 `Frontend validation` 통과(04:56:52Z) |
| 사본 | pinit-ui-design#14 병합(`main` `62d445ff`). README의 기준 FE는 `master` `e2498db7` |

확인하지 않은 것(유지관리자 확인 전):

- 로그인한 운영 화면의 흐름: 고르기, 답, 얼마나, 언제, 오늘 가능한가, 마무리, 오늘 카드·자동 열기·완료 확인, 배포 전에 옛 FE로 저장한 초안을 이어 하기, PC·태블릿·폰.
- 서버 쪽 기록(배포 뒤 `/v2/day-openings` 요청 수와 4xx·5xx, 앱 로그). 운영 자격이 있는 곳에서만 볼 수 있다.

되돌리기: Vercel에서 `dpl_SKdTqhuxsDdvJQ11A3qAUdtJZEat`(`e161fef`)으로 되돌린다. 다음 release는 명시적으로 promote한다. BE까지 되돌려야 하면 FE를 먼저 되돌린다.

남은 것: ADR-0041의 A1·A2 칸은 유지관리자가 기록을 보고 체크한다. A3(BE의 옛 `GET /today` 칸 넷과 `FIRST_TASK_NOT_PICKED` 제거)는 2026-12-04 이후에, 운영 FE가 `pinit-cache-v49`를 쓰는 것을 유지관리자가 확인한 뒤에 한다(A3 계획 Task 1).

## 확인한 것

모두 이 브랜치에서 2026-12-02에 돌렸다(Task 10 뒤).

| 확인 | 명령 | 결과 |
|---|---|---|
| 전체 시험 | `set -o pipefail; node --test --test-concurrency=1 2>&1 \| tail -n 8` | `# tests 1313`, `# pass 1313`, `# fail 0`(R12 시험 넷과 `day-opening-no-rules` 셋 포함, 지운 `toSaveRequest` 시험 셋 뺌) |
| lint | `npm run lint` | 오류 0 |
| build | `npm run build`(기본 설정, 마지막 빌드) | 통과 |
| mock QA desktop(Task 10 뒤) | `QA_SCENE=flow`·`budget`·`commitments`, `QA_VIEWPORT=desktop`, `node qa/day-opening/local.mjs` | 셋 모두 `day-opening QA: 모든 단계 통과`(`GET /today`가 옛 네 칸을 싣지 않는 mock) |
| 캐시 이름 | `node --test tests/service-worker-cache-version.test.mjs` | `# pass 1`, `# fail 0`(`v49`, 두 파일 같음). FE `master` `e161fef`는 `v48`(`git show e161fef:public/sw.js`) |
| mock QA desktop(1280x860) | `QA_ORIGIN=… QA_VIEWPORT=desktop QA_SCENE=<장면> node qa/day-opening/local.mjs`를 장면 34개마다(R12 뒤) | 33개 통과(통과 장면의 `ok` 60줄), 실패 1: 지금은 지운 `plan`(아래) |
| mock QA tablet(768x1024) | 같은 명령, `QA_VIEWPORT=tablet`(R12 뒤) | 33개 통과(`ok` 60줄), 실패 1: 지금은 지운 `plan` |
| mock QA mobile(390x800) | 같은 명령, `QA_VIEWPORT=mobile`(R12 뒤) | 33개 통과(`ok` 61줄), 실패 1: 지금은 지운 `plan` |
| 실제 BE desktop | `REAL_VIEWPORT=desktop node qa/day-opening-real/local.mjs`(새 fixture) | `day-opening real QA: 모든 단계 통과`, `ok` 29줄, `fallbacks`·`escaped` 빈 목록 |
| 실제 BE tablet | `REAL_VIEWPORT=tablet …`(새 fixture) | 같다, `ok` 29줄 |
| 실제 BE mobile | `REAL_VIEWPORT=mobile …`(새 fixture) | 같다, `ok` 29줄 |

- mock QA는 하네스가 첫 실패에서 멈추므로 장면마다 따로 돌렸다(`QA_SCENE`). 개발 서버는 `VITE_USE_MOCK_API=true npx vite --port 5199`로 한 번 띄웠다. desktop의 `flow`는 첫 돌림에서 판 줄 수를 고르기 계산 응답 전에 세어 실패했고, 그 기다림을 고친 뒤 `flow`만 다시 돌려 통과했다(`ok` 14줄).
- 그때의 `plan` 실패는 이 브랜치와 상관없는 기존 실패였다. 하루 계획 화면의 `?taskIds=&minutes=` 처리는 하루 배치 A2(`e161fef`에 병합)에서 없어졌는데 장면이 남아 있었다. 이 장면은 2026-12-03에 지웠다(위 "QA 장면에서 바꾼 것", 아래 "QA 장면 정리 뒤"). 기준 `e161fef`를 따로 띄워 같은 장면이 같은 곳(`하루 열기에서 고른 3개만 …` 글 기다림)에서 실패하는 것을 봤다. 기준에서 desktop 34장면을 돌리면 실패는 `flow`(바뀐 띠 글)와 `plan` 둘이다.
- `defer-many`는 처음 돌림(세 폭 32개 통과)에서 R12가 고친 화면 결함으로 실패했다. 고친 뒤 장면은 줄을 끈 계산·들어설 때의 계산 응답을 기다려 단추 글을 본다(`waitCta`, 단언은 그대로). 위 표는 R12 뒤 34장면을 세 폭에서 다시 돌린 결과다.
- 실제 BE: `pinit-monolith` `5436224d`의 `LC_ALL=C.UTF-8 LANG=C.UTF-8 ./gradlew --no-daemon :modules:task:replanBrowserFixture --max-workers=2 --console=plain`(이 환경에는 Gradle 캐시가 없어 `--offline` 없이, 첫 받기는 Maven Central 429로 한 번 실패한 뒤 다시 돌려 받았다). FE는 README대로 로컬 서버 주소를 박아 빌드했고, 끝난 뒤 기본 설정으로 다시 빌드했다. `pinit-monolith`의 추적 파일은 바꾸지 않았다.
- 실제 BE 세 폭은 R12 뒤에(오늘 일정 묶음을 서버 차례 그대로 견주는 하네스로) 폭마다 새 fixture로 다시 돌렸다. 세 폭 모두 `day-opening real QA: 모든 단계 통과`, `ok` 29줄, `fallbacks`·`escaped` 빈 목록.
- 계약 예시: `tests/day-opening-plan-examples.test.mjs`(전체 시험 안)가 mock 규칙 사본이 BE 예시 여덟을 그대로 내는 것을 본다.

**최종 리뷰 반영 뒤**(R15, M1(b), M3, M4, 문서, `sceneBudget`의 기다림). 위 표는 그 전의 기록이고, 이 고침 뒤에 다시 돌린 것은 아래뿐이다(2026-12-02).

| 확인 | 명령 | 결과 |
|---|---|---|
| 전체 시험 | `set -o pipefail; node --test --test-concurrency=1 2>&1 \| tail -n 8` | `# tests 1317`, `# pass 1317`, `# fail 0`(새 시험 넷: 고르기 화면 하나, 흐름 훅 셋) |
| lint | `npm run lint` | 오류 0 |
| build | `npm run build`(기본 설정, 마지막 빌드) | 통과, `dist`에 `127.0.0.1:5187` 없음 |
| mock QA desktop·mobile | `QA_SCENE=flow`·`budget`·`defer-many`·`conflict`·`midnight`·`rejected`·`save-lost`(장면마다 따로) | 두 폭 모두 일곱 장면 `day-opening QA: 모든 단계 통과`(`done-typed`는 `flow` 안의 단계다) |
| 실제 BE desktop | `REAL_VIEWPORT=desktop node qa/day-opening-real/local.mjs`(BE `5436224d`, 새 fixture) | `day-opening real QA: 모든 단계 통과`, `ok` 29줄, `fallbacks`·`escaped` 빈 목록 |

이 고침 뒤에 tablet 폭, 위 일곱 밖의 mock 장면, 실제 BE tablet·mobile은 다시 돌리지 않았다.

**QA 장면 정리 뒤**(2026-12-03, mock `plan` 장면을 지운 커밋). 아래는 이 커밋에서 다시 돌린 것이다. 위 두 표의 숫자는 그 전의 기록이고, 이 커밋은 `src/`·`tests/`를 바꾸지 않는다.

| 확인 | 명령 | 결과 |
|---|---|---|
| 전체 시험 | `set -o pipefail; node --test --test-concurrency=1 2>&1 \| tail -n 8` | `# tests 1317`, `# pass 1317`, `# fail 0` |
| lint | `npm run lint` | 오류 0 |
| build | `npm run build`(기본 설정, 마지막 빌드) | 통과, `grep -rl '127.0.0.1:5187' dist \| wc -l` = 0 |
| mock QA desktop(1280x860) | `VITE_USE_MOCK_API=true npx vite --port 5199 --host 127.0.0.1`을 띄우고 `QA_ORIGIN=http://127.0.0.1:5199 QA_VIEWPORT=desktop node qa/day-opening/local.mjs`(`QA_SCENE` 없이, 33장면 한 번에) | 종료 코드 0, `ok` 60줄, 마지막 줄 `day-opening QA: 모든 단계 통과` |
| mock QA tablet(768x1024) | 같은 명령, `QA_VIEWPORT=tablet` | 종료 코드 0, `ok` 60줄, `day-opening QA: 모든 단계 통과` |
| mock QA mobile(390x800) | 같은 명령, `QA_VIEWPORT=mobile` | 종료 코드 0, `ok` 61줄, `day-opening QA: 모든 단계 통과` |
| 실제 BE desktop | `REAL_VIEWPORT=desktop node qa/day-opening-real/local.mjs`(BE `5436224d`(+ 문서 커밋 `f5933bf7`, 코드 같음), 새 fixture) | 종료 코드 0, `ok` 29줄, `day-opening real QA: 모든 단계 통과`, `fallbacks`·`escaped` 빈 목록 |
| 실제 BE tablet | `REAL_VIEWPORT=tablet …`(새 fixture) | 같다, `ok` 29줄 |
| 실제 BE mobile | `REAL_VIEWPORT=mobile …`(새 fixture) | 같다, `ok` 29줄 |

- 한 번에 돈 mock 세 폭의 `ok` 수(60·60·61)는 R12 뒤 장면마다 따로 돌린 통과 장면의 수와 같다. 장면 사이에 상태가 새어 실패한 장면은 없었다.
- 실제 BE는 `--offline` 없이 띄웠고, 폭마다 fixture를 새로 띄웠다. FE는 README의 로컬 서버 주소로 빌드했고 끝난 뒤 기본 설정으로 다시 빌드했다. `pinit-monolith`의 추적 파일은 바꾸지 않았다.

## 확인하지 않은 것 / 미실행

- 로그인한 운영 화면, 운영 MySQL과 서버 쪽 기록. 운영 배포와 공개 주소로 볼 수 있는 것은 2026-12-03에 확인했다(위 "운영 반영 (2026-12-03)").
- 실제 BE의 넘치는 날(여러 줄 미루기·다시 넣기·줄이기의 다시 묻기, 마지막 줄 잠금), `TASK_CHANGED`·`NOT_SCHEDULABLE`, `MOVE`, 자정(`DAY_CHANGED` 화면), AI 동의·AI 선택지, `MEMBER_WITHDRAWN`: fixture가 보여 줄 수 없어 mock 장면으로만 봤다.
- 실제 BE에서 화면이 마무리 409 `ANSWER_MISSING`을 받는 길: 하네스는 서버가 그 409와 본문을 내는 것만 직접 불러 봤다. 화면이 그 응답으로 다시 읽어 이어 하는 것은 단위 시험과 mock으로만 봤다.
- 계산과 저장이 겹치는 빠르기(판단 2, 응답 잃은 뒤의 계산 409): 단위 시험으로만 봤다.
- `pinit-ui-design`과의 바이트 같음: Task 11이 한다(이 문서를 쓸 때 맞추지 않았다).
- `day-opening.md`의 옛 "확인하지 않았다" 목록(실제 한글 입력기, 실제 폰, 앱 안, Firefox·Safari 등)은 A2에서도 그대로다.

## 알려진 것 / 뒤로 미룬 것

최종 리뷰가 찾고 이번에 고치지 않은 것이다(컨트롤러 판단 R16 등). 회원이 보는 것을 한 줄씩 적는다.

- M1(a) 다른 화면이 하루를 마친 뒤 답 확인을 누르면, 계산의 409 `DAY_FINISHED` 뒤 다시 읽기가 마친 화면을 그려 "계속" 자리의 단추가 손가락 밑에서 `첫 일 시작하기`로 바뀐다. 그 탭이 첫 일정을 시작하고 오늘 화면으로 갈 수 있다.
- M1(c) 계산을 기다리는 동안 누른 단추가 그 계산이 409로 돌아와도 옛 화면으로 한 번 더 저장해, 토스트가 두 번 보이고 다시 읽기가 한 번 더 간다.
- M2 얼마나에서 칩을 누르지 않고 "확인"하면 판의 분이 "계속" 전까지 `–`이고, 보정 띠가 권한 분(예: 55분)을 골라 둔 동안 판·막대는 보정 전 값이다. "계속"은 띠의 분을 저장한다.
- M5 이어 한 흐름에서 미뤘던 일을 오늘 가능한가에서 다시 넣고 "언제"를 다시 물었는데 칸이 없으면 `줄이기`가 아무것도 하지 않는다(그 일의 얼마나 단계가 흐름에 없다). `내일로 미루기`와 ←는 된다.
- M6 A1 전에 모두 미뤄 저장한 옛 기록은 `resume`대로 오늘 가능한가로 이어 가고, 들어설 때의 계산이 400 문구를 보이며 회원이 줄을 하나 풀어 계속할 수 있다(계약은 고르기로 돌아가라 한다). 쓸 수 있고, 그런 기록은 A1 전 것뿐이다.
- M7 고르기의 검색이 실패하면(50자를 넘는 검색어의 서버 400 포함) "결과 없음"처럼 보인다.
- M8 흐름 중 계정을 바꾸면 버린 저장이 `saved`로 남아 "계속" 한 번이 옛 계획으로 다음 단계에 간다. 다른 계정에는 아무것도 가지 않고, 그 뒤 누름은 아무것도 하지 않는다.
- M10 `tests/day-opening-plan-examples.test.mjs`는 BE 예시 이름 여덟을 고정한다. BE가 예시를 더하면 목록을 고칠 때까지 이 시험이 실패한다(일부러 둔 걸림줄).
- M11 얼마나 "확인"과 오늘 가능한가의 단추는 계산 응답을 조용히 기다린다. 공용 `httpClient`에 시간 제한이 없어 연결이 멈추면 다른 탭이 그 계산을 취소할 때까지 단추가 죽은 듯 보인다.

## pinit-docs 갱신 필요

이 브랜치는 pinit-docs와 BE를 바꾸지 않는다. 병합할 때 다음 네 가지가 필요하다.

2026-12-03: 아래 네 가지는 PR 둘로 올렸다. pinit-docs#48(하루 열기 프로젝트 문서의 상태와 API 절, `docs/start-here.md`의 하루 열기 행, 설계 지도 `docs/design/README.md`·`frontend.md`·`task.md`의 "하루 열기와 규칙의 소유"), pinit-monolith#277(계약 문서: 저장 응답의 `deferChanged`·`showList` 기준과 mock 규칙 사본의 위치). 병합됐는지는 각 PR을 본다.

- pinit-docs 하루 열기 프로젝트 문서: A2 상태(FE가 서버 규칙을 그린다, 캐시 `v49`, 병합 = 배포, A1 운영 뒤 병합)와 이 문서의 링크.
- pinit-docs 설계 지도: 하루 열기 규칙의 소유가 FE에서 BE로 옮겨졌다(FE에는 단계 이동·화면 상태·형식·저장 줄·계산 줄만 남고 규칙 사본은 FE mock에만 있다).
- BE 계약 문서(`pinit-monolith` `docs/day-opening/server-rules-contract.md`)의 예시 파일 절은 mock을 `src/mocks/dayOpening.ts`라 적는다. 규칙 사본은 이제 `src/mocks/dayOpeningPlan.ts`다.
- BE 계약 문서는 `PUT /today` 응답의 `budget.deferChanged`·`showList`가 그 저장 **전** 초안과 견준 값이라는 것(BE `DayOpeningPlanner`)을 말하지 않는다. `GET /today`와 계산(`evaluate`)의 값은 저장된 초안과 견준다. 이 차이를 계약에 적어야 한다(FE는 R12로 맞췄다).
