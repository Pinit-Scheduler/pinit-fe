# 약관 동의: 공개 문서·가입 문장·기존 회원 대화상자

2026-12-25 기능 변경 기록이다. 구현 시작 기준은 `Pinit-Scheduler/pinit-fe@03e2237`(origin/master)다. 이 브랜치의 코드와 모의 API로 확인한 것을 적으며 운영 배포를 뜻하지 않는다.

체크박스 없이 문장으로 알리고, 동의한 회원·버전·시각은 서버가 남긴다. 만 14세는 문장으로만 알리고 저장하지 않는다.

## 배포 전 확인

이용약관과 개인정보 처리방침의 빈칸은 모두 `src/features/legal/legalInfo.ts`에 있다. `null`이면 화면에 〔 〕로 보인다.

- **운영자 이름**은 저장소가 공개라 적지 않고 빌드 환경의 `VITE_LEGAL_OPERATOR_NAME`에서 받는다. 보호책임자의 성명도 이 값이다. 앞뒤 공백은 지우고, 비어 있으면 빈칸이다. 빌드할 때 정해지므로 바꾸려면 다시 빌드한다.
- `LEGAL_INFO`: 문의용 이메일과 이용약관의 시행일. 모두 채워야 한다. 처리방침의 시행일은 판마다 다르므로 `documents/privacy.ts`에 있다.
- `LEGAL_REVIEW_ITEMS`: 처리방침에서 확인할 것. 확인을 마쳤고 문장에 더할 말이 없으면 `''`로 둔다. 확인한 내용이 문장과 다르면 `documents/privacy.ts`의 문장도 고친다.

빈칸이 남아 있으면 **Vercel의 운영 빌드가 실패한다**(`VERCEL_ENV=production`일 때만, `vite.config.ts`). 로컬, 미리보기, GitHub 검사는 막지 않는다. Vercel 프로젝트의 "Enable access to System Environment Variables"가 꺼져 있으면 `VERCEL_ENV`가 없어 [막지 못한다](https://vercel.com/docs/environment-variables/system-environment-variables). 이 변경을 병합하면 빈칸을 다 채울 때까지 다른 변경의 운영 배포도 막힌다.

직접 확인하려면 아래를 실행한다. 평소의 `npm test`는 이 검사를 건너뛴다. `.env` 파일은 읽지 않으므로 이름을 함께 준다.

```bash
PINIT_REQUIRE_LEGAL_TEXT=1 VITE_LEGAL_OPERATOR_NAME='…' node --test tests/terms-agreement.test.mjs
```

배포 순서는 DB, BE, FE다. FE가 먼저 나가도 계정 응답에 `agreedTermsVersion`이 없으면 묻지 않는다.

## 문서

`/terms`와 `/privacy`는 로그인과 관계없이 열린다. 글은 `src/features/legal/documents/`에 있고 `{{키}}`가 빈칸, `[글자](주소)`가 링크다. 서비스 워커(`v54`)와 `vercel.json`은 두 주소를 다른 화면과 같은 방식으로 처리하므로 고치지 않았다.

### 처리방침을 바꿀 때

처리방침 제13조는 시행 전에 핀잇에서 알리고 이전 방침도 볼 수 있게 한다고 약속한다. 그래서 이미 시행한 판은 고치지 않는다.

- 판마다 다른 문장은 `documents/privacy.ts`의 `EDITIONS`에 있다. 새 판을 더하고 주소(`/privacy/<시행일>`)를 `documents/index.ts`와 `App.tsx`에 더한다.
- `/privacy`는 지금 시행하는 판이다. `PRIVACY_CHANGES_AT`(한국 시각 0시)이 지나면 다시 배포하지 않아도 새 판으로 바뀐다.
- `PrivacyChangeHost`가 로그인한 회원에게 브라우저마다 한 번 알린다. 시행 전부터 시행 뒤 30일까지이고, 둘러보기, 하루 열기, 약관 동의 창이 끝난 뒤에 뜬다. 문구에는 바뀌는 내용이 적혀 있으므로 판을 더할 때 함께 고친다.
- 2026-12-26 판: Anthropic으로 이전하는 항목에 프로젝트의 이름·성과·계획을 더하고, 함께 쓰는 공간에 쓴 글이 다른 회원의 사용으로 이전될 수 있음을 적었다. 쪼개기 보고서(`PINIT_TASK_SPLIT_REPORT_ENABLED`)는 이 판을 시행하기 전에 켜지 않는다.

두 문서에는 기능 이름을 하나씩 늘어놓지 않는다. 처리 항목, 보유 기간, 위탁과 국외 이전처럼 법이 적으라고 한 것만 적고, 이용 안내나 이유 설명은 넣지 않는다. 인공지능에 보내는 정보의 자세한 범위는 앱의 동의 안내가 보여 준다.

문서 안에서는 "개인정보 처리방침", 화면의 문구에서는 "개인정보처리방침"으로 쓴다.

문서 링크(`LegalLink`)는 입력하던 내용을 잃지 않게 새 탭으로 연다. 핀잇 앱의 WebView에는 탭이 없어 같은 링크가 화면을 바꾸므로, 앱 안에서는 지금 화면 위에 문서를 띄운다.

## 버전을 보내는 곳

화면이 보여 준 버전은 `termsVersion.ts`의 `TERMS_VERSION`이다.

| 언제 | 어떻게 |
| --- | --- |
| 아이디로 가입 | `POST /v0/signup` 본문의 `termsVersion` |
| 로그인 화면의 소셜 버튼 | `GET /v0/login/oauth2/authorize/{provider}`의 `termsVersion`. 서버는 새 회원을 만들 때만 기록한다 |
| 네이버 콜백 | `GET /v0/login/oauth2/code/naver`의 `termsVersion`. 로그인 화면에서 시작했을 때만 보낸다 |
| 기존 회원의 동의 | `PUT /v0/me/terms-agreement` 본문의 `version` |

설정의 본인 확인과 로그인 수단 연결에는 싣지 않는다. 네이버는 로그인 화면이 `sessionStorage`의 `pinit.loginTerms`에 버전을 10분 동안 기억하고, 콜백이 한 번 쓰고 지운다. 어디서 시작했는지 모르면(표시 없음, 새로고침) 보내지 않는다. 그렇게 가입한 회원에게는 앱에서 묻는다.

약관을 바꿀 때는 새 버전을 아는 BE를 먼저 배포한 뒤 `TERMS_VERSION`과 문서를 함께 바꾼다. 대화상자의 제목("이용약관이 생겼어요")은 첫 약관의 문구이므로 함께 고친다.

## 기존 회원의 대화상자

앱 셸의 `TermsAgreementHost`가 계정 응답의 `agreedTermsVersion`이 화면의 버전과 다를 때 연다. 값이 없거나(예전 서버) 조회에 실패하면 열지 않는다.

- 저절로 뜨는 다른 것이 먼저다: 이메일 등록, 둘러보기, 하루 열기 순서로 끝난 뒤에 묻는다. 오늘 화면에서는 하루 열기가 열릴지 정해질 때까지 기다린다.
- "나중에"와 Esc는 이 탭에서만 닫는다(`sessionStorage`의 `pinit.termsPromptClosed`, 회원과 버전별). 바깥을 눌러서는 닫히지 않는다.
- 저장에 실패하면 서버 문구를 보이고 그대로 둔다.
- 핀잇 앱은 WebView마다 `sessionStorage`가 달라, "나중에"를 눌러도 다른 WebView에서 다시 물을 수 있다.

설정의 도움말 카드에도 두 문서의 링크가 있다.

## 모의 API

`demo`는 동의한 회원, `pinit`은 동의하지 않은 회원이다. 상태는 `localStorage`에 남는다. 바꾼 뒤 새로고침한다.

| `__pinitMock.terms` | 하는 일 |
| --- | --- |
| `setAgreed(null)`, `setAgreed('1')` | `demo`가 동의한 버전을 바꾼다 |
| `setOmitted(true)` | 계정 응답에서 `agreedTermsVersion`을 뺀다(예전 서버) |
| `failNext()` | 다음 동의를 서버 문구와 함께 한 번 실패시킨다 |

테스트는 `tests/terms-agreement.test.mjs`(문서·링크·대화상자·모의 서버), `tests/social-login.test.mjs`와 `tests/social-login-screens.test.mjs`(보내는 버전)다.
