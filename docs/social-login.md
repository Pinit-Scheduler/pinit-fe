# 소셜 로그인과 로그인 수단: 켜기·콜백·연결·Apple 로고

- 작성일: 2026-12-25. 기준 소스는 `e8189a7`(브랜치 `claude/social-login-web`)다.
- 상태: **구현.** 모의 API와 Chromium에서만 확인했다. 실제 제공자로 확인하지 않았고 운영 배포를 뜻하지 않는다. 아래 [확인한 것과 확인하지 못한 것](#확인한-것과-확인하지-못한-것)을 구분해 읽는다.
- 설계와 결정: [소셜 로그인 설계](https://github.com/Pinit-Scheduler/pinit-docs/blob/main/docs/projects/social-login-google-apple/README.md). 서버의 동작은 `pinit-monolith`의 코드와 ADR-0043, ADR-0044, ADR-0047이 기준이다. 이 문서에서 서버에 관한 내용은 FE가 기대하는 계약이다.

## 제공자 켜기

`VITE_SOCIAL_PROVIDERS`에 네이버 말고 더 켤 제공자를 쉼표로 적는다(예: `google,kakao`).

- 비어 있으면 네이버만 켜진다. 네이버는 적지 않아도 언제나 있다. 모르는 이름은 무시한다.
- 순서는 적은 순서와 관계없이 네이버, Google, Apple, 카카오다.
- `apple`은 `VITE_APPLE_LOGO_PATH`도 있어야 켜진다. [Apple 로고](#apple-로고)를 본다.
- **빌드할 때 정해진다.** 배포한 곳의 환경 변수만 바꾸면 그대로이고, 다시 빌드해 배포해야 바뀐다. 값은 번들에 들어가므로 비밀 값을 적지 않는다.

어떤 제공자가 켜졌는지 알려 주는 API가 없다. BE에서 꺼진 제공자의 버튼을 누르면 오류로 끝나므로 순서를 지킨다.

| 할 일 | 순서 |
| --- | --- |
| 켜기 | BE에서 먼저 켠다 → FE의 값을 바꿔 다시 배포한다 |
| 끄기 | FE의 값을 바꿔 다시 배포한다 → BE에서 끈다 |

이 값은 로그인 버튼, 설정의 "연결" 버튼, 다시 로그인하는 버튼에 함께 쓰인다. 꺼진 제공자도 이미 연결돼 있으면 설정 목록에 보이고 해제할 수 있다. 비밀번호 없이 그 제공자만 연결한 회원은 끈 동안 웹에서 로그인도 본인 확인도 할 수 없다.

BE의 계정 응답에 `loginMethods`가 없으면(예전 서버) "로그인 수단" 영역을 그리지 않고, 소셜 회원은 네이버만 연결한 것으로 본다.

## 콜백 두 방식

로그인은 `/v0/login/oauth2/authorize/{provider}`로 화면 전체를 보내 시작하고 `/login/callback/{provider}`로 돌아온다. 할 일은 `socialCallback.ts`의 `planCallback`이 처음에 한 번 정한다.

| 제공자 | 누가 끝내나 | 콜백 화면이 하는 일 |
| --- | --- | --- |
| Google, Apple, 카카오 | BE가 로그인을 끝내고 refresh 쿠키를 심은 뒤 보낸다 | 세션 갱신(`refreshSession`)만 한다. `error`가 있으면 요청하지 않고 문구를 보인다 |
| 네이버 | FE가 주소의 `code`와 `state`를 `GET /v0/login/oauth2/code/naver`로 보낸다 | 응답의 access token을 저장한다. 네이버가 준 `error`도 그대로 BE에 보낸다 |

- 로그인 화면에서 시작한 로그인은 그 화면이 보여 준 약관 버전도 보낸다. 본인 확인과 연결은 보내지 않는다([약관 동의](terms-agreement.md#버전을-보내는-곳)).
- 갱신하기 전에 이 기기의 로그아웃 표시를 지운다. 표시가 있으면 `refreshSession`이 서버에 묻지 않는다. 서버가 세션이 없다고 답하면 되돌린다.
- 갱신이 일시적으로 실패하면(응답 없음, 5xx 등) "다시 시도"를 보인다. 로그인은 끝났으므로 제공자부터 다시 하지 않는다.
- 주소의 `error`는 정해 둔 코드의 문구로만 바꾼다. 모르는 코드는 `login_not_completed`로 본다. 받은 값과 `error_description`은 화면에 쓰지 않는다(`socialResult.ts`).
- 연결이나 본인 확인의 `state`가 만료되면 BE는 무엇이었는지 알 수 없어 로그인 콜백으로 보낸다. 그래서 로그인한 회원에게 온 `login_not_completed`와 모르는 코드는 "계정 연결이나 본인 확인을 마치지 못했어요"라고 말하고 "설정으로 돌아가기"를 보인다. `cancelled`, `account_exists`, `provider_unavailable`은 언제나 로그인의 실패로 말한다. 다만 로그인한 채로 `cancelled`나 `provider_unavailable`로 끝난 회원은 버튼은 "설정으로 돌아가기"다. `account_exists`는 아이디로 로그인하라는 문구라 "로그인 화면으로"를 보인다.
- 서비스 워커는 화면 이동을 쿼리 없는 주소로 캐시한다. 콜백 주소의 `code`와 `state`는 Cache Storage에 남지 않는다(`public/sw/cache.js`).

## 네이버의 연결·본인 확인·로그인 구분

네이버는 셋이 모두 같은 콜백 주소로 돌아온다. `naverLink.ts`가 `state`로 구분한다. 아래는 연결로 적었고 본인 확인도 같다. 다른 것은 함께 저장하는 용도(`link`, `reauth`), 완료 요청(`POST /v0/me/reauthentication/naver/complete`), 돌아가는 주소(`?reauthenticated=naver`, `?reauth_error=`)뿐이다.

1. 연결을 시작하면 BE가 준 `authorizationUrl`에서 `state`만 꺼내 용도, 시각과 함께 `sessionStorage`의 `pinit.naverLink`에 둔다. 10분이 지나면 쓰지 않는다.
2. 돌아온 `state`가 저장한 값과 **같을 때만** 연결이다. 다르거나 없으면 로그인으로 처리한다. 버려진 연결이 다음 로그인에 끼어들지 않는다.
3. 연결이면 `POST /v0/me/login-methods/naver/link/complete`를 보내고 `/app/settings?linked=naver`로 간다. 취소하고 돌아왔으면 요청 없이 `/app/settings?error=cancelled`로 간다.

완료 요청에는 연결을 시작한 회원의 유효한 `refresh_token` 쿠키도 있어야 한다. 쿠키가 없거나 만료됐거나 다른 회원의 것이면 서버가 400으로 거절한다.

저장한 `state`는 완료 요청을 보내기 직전에 지운다. 답을 기다리다 새로고침해도 완료 요청은 다시 나가지 않는다. 그때는 네이버 로그인으로 처리되고, 서버는 연결의 `state`를 거절한다. 서버 문구는 로그인 화면을 말하는데 버튼은 "설정으로 돌아가기"일 수 있다. 서버 문구를 그대로 보인다는 원칙 때문에 받아들인 것이다.

## 설정 화면의 결과

연결을 끝내면 `/app/settings`에 결과가 붙는다. `useSettingsResult`가 한 번 토스트로 알리고 주소에서 지운다.

| 주소 | 알림 |
| --- | --- |
| `?linked={provider}` | "Google 계정을 연결했어요." |
| `?error=cancelled` | "연결을 취소했어요." 오류가 아니라 안내로 보인다 |
| `?error=already_linked`, `provider_already_linked` | 다른 핀잇 계정에 연결됨, 같은 서비스의 계정이 이미 연결됨 |
| `?error=provider_unavailable` | "지금은 연결할 수 없어요. 잠시 후 다시 시도해 주세요." |
| `?error=login_not_completed`, 모르는 코드 | "계정을 연결하지 못했어요. 설정에서 다시 시도해 주세요." |
| `?reauthenticated={provider}` | "본인을 확인했어요. 하려던 일을 10분 안에 마쳐 주세요." |
| `?reauth_error=different_account` | "핀잇에 연결된 계정이 아니에요. 원래 쓰던 계정으로 다시 로그인해 주세요." |
| `?reauth_error=`의 `cancelled`, `provider_unavailable`, `login_not_completed` | 본인 확인을 취소함(안내), 지금은 확인할 수 없음, 마치지 못함 |

`error`와 `linked`가 함께 있으면 실패로 읽는다. 모르는 제공자의 `linked`는 알리지 않고 지운다.

## 본인 확인과 횟수 제한

연결 시작과 해제는 본인 확인을 거친다. 판단은 서버가 한다.

- **비밀번호가 있는 회원:** 시트(넓은 화면에서는 작은 창)에서 현재 비밀번호를 입력한다. 소셜 계정을 연결했어도 같다. 해제할 때 다른 기기가 로그아웃된다는 안내도 이 시트에 있어 확인 창을 따로 띄우지 않는다.
- **비밀번호가 없는 회원:** 바로 요청한다. 최근 10분 안에 로그인하지 않았으면 서버가 403으로 거절하고, 화면은 서버 문구와 "○○로 다시 로그인" 버튼을 보인다. 버튼은 연결했고 켜져 있는 제공자마다 하나다. 버튼은 보통 로그인이 아니라 `POST /v0/me/reauthentication/{provider}`로 시작한다(`useReauthentication`). 끝나면 설정으로 돌아온다. 탈퇴도 같은 버튼을 쓴다. 켜져 있는 것이 하나도 없으면 버튼 대신 지금은 로그인할 수 없다고 알린다.
- 다시 로그인하다 다른 계정을 고르면 **서버가 거절한다.** 새 회원으로 가입하지 않고, 지금 로그인도 그대로다. 화면은 그렇게 알리기만 한다. 전에는 계정이 바뀐 뒤 "다른 계정으로 로그인했어요" 화면(`/login/switched`)으로 알렸는데, 이제 바뀌지 않으므로 없앴다. 이 API가 없는 서버에서는 버튼이 실패하므로 **BE를 먼저 배포한다.**
- 비밀번호가 없는 회원의 마지막 수단에는 해제 버튼이 없다.
- 해제하면 다른 기기는 모두 로그아웃된다. 이 기기는 응답의 새 refresh 쿠키로 유지된다.

연결 시작, 해제, 비밀번호 변경, 탈퇴는 **합쳐서 15분에 5번**이고 성공도 센다. 세는 것은 서버이고 넘으면 429다. 본인 확인의 시작은 세지 않는다. 그래서 화면은 빈 비밀번호를 보내지 않고(거절되거나 실패하면 연결·해제·탈퇴의 비밀번호 칸을 비운다), 요청하는 동안 목록의 버튼을 모두 잠그고, 실패해도 저절로 다시 보내지 않는다. 예외는 공통 `httpClient`가 401 뒤 세션을 갱신하고 한 번 다시 보내는 것뿐이다. 서버는 횟수를 세기 전에 401로 답하므로 이 재전송은 시도를 하나 더 쓰지 않는다. 이 화면에 자동 재시도를 더하지 않는다.

카카오톡, 네이버, 인스타그램, 페이스북, 라인 앱이 연 브라우저에서는 Google로 이동하지 않고 안내만 보인다. Google이 이런 웹뷰의 로그인을 막기 때문이다. User-Agent로 알아본다(`isInAppBrowser`).

[핀잇 앱](native-app.md) 안에서는 로그인 수단 목록만 보이고 연결·해제 버튼은 없다. refresh token을 앱이 쥐고 있어 연결은 실패하고 해제는 앱의 세션을 끝낸다.

## Apple 로고

Apple의 공식 로고는 **저장소에 넣지 않는다.** 사용권 계약(Apple Developer Artwork License Agreement)이 재배포를 막는데 이 저장소는 공개다. 로고를 직접 그리는 것도 [규정](https://developer.apple.com/design/human-interface-guidelines/sign-in-with-apple)이 금한다. 그래서 빌드 환경의 `VITE_APPLE_LOGO_PATH`로 받는다.

- 값은 공식 파일 `Logo - SIWA - Logo-only - White.svg`에 있는 `<path>`의 `d`다. 검은 로고 파일의 `d`와 같다. 바꾸거나 줄이지 않는다.
- 파일은 Apple Design Resources의 [`Logo-Sign-in-with-Apple.dmg`](https://devimages-cdn.apple.com/design/resources/download/Logo-Sign-in-with-Apple.dmg)에 있다. 프로젝트 소유자가 2026-12-25에 받았고, 계약에 동의했으며 같은 이름의 iOS 앱을 낼 계획이라고 확인했다.
- 계약은 웹에서 쓰는 것을 Apple 기기에서 도는 같은 이름의 앱의 웹 버전으로 한정한다. iOS 앱을 내지 않기로 하면 Apple 버튼을 끈다.
- 값이 없거나 path가 아니면 `VITE_SOCIAL_PROVIDERS`에 `apple`이 있어도 버튼이 나오지 않는다(`src/shared/api/socialProviders.ts`). 이미 연결된 Apple은 로고 없이 목록에 보이고 해제할 수 있다.

켜는 순서는 BE → `VITE_APPLE_LOGO_PATH`와 `VITE_SOCIAL_PROVIDERS`의 `apple` → 다시 빌드해 배포다. **BE만 켜 둔 채로 두지 않는다.** Apple만 연결한 비밀번호 없는 회원은 다시 로그인할 버튼이 없어 웹에서 본인 확인을 할 수 없다.

## 로고 출처

2026-12-25에 공식 사이트에서 받았다. 바깥 주소에서 불러오지 않는다.

| 제공자 | 출처 | 저장소에서 쓰는 것 |
| --- | --- | --- |
| Google | [`signin-assets.zip`](https://developers.google.com/static/identity/images/signin-assets.zip) (855,303바이트, sha256 `ba884069e12093b06bcfd776915081254a7c95094b80d50be2c5dc6bac1c1da1`) | Android + Web, PNG @4x, 글자 없는 사각 버튼. 이름만 바꿔 `src/features/auth/assets/google-{light,dark}-square@4x.png`로 두고 CSS로 가운데의 "G"만 보인다 |
| 카카오 | [`login-simple-ko.svg`](https://developers.kakao.com/tool/images/resource/preview/login-simple-ko.svg) (1,239바이트) | 말풍선의 path를 `ProviderMark.tsx`에 옮겼다. 색은 [디자인 가이드](https://developers.kakao.com/docs/ko/kakaologin/design-guide)의 `#000000`이다 |
| Apple | [위](#apple-로고)를 본다 | 없음. 빌드 환경에서 받는다 |
| 네이버 | 없음 | 전부터 쓰던 글자 "N"이다 |

Google의 SVG는 `foreignObject`로 색을 그려 브라우저마다 다르게 보일 수 있다고 보고 쓰지 않았다. 버튼 문구 "Google 계정으로 계속하기"와 "카카오 로그인"은 각 규정의 문구이므로 바꾸지 않는다([Google 규정](https://developers.google.com/identity/branding-guidelines)).

## 모의 API

`.env.local`에 아래처럼 적고 `npm run dev`를 실행한다.

```
VITE_USE_MOCK_API=true
VITE_SOCIAL_PROVIDERS=google,kakao
```

제공자로 나가지 않고 같은 앱의 `/__mock/authorize/{provider}`를 거쳐 돌아온다(`src/mocks/loginMethods.ts`). 소셜 로그인은 언제나 `demo` 회원으로 끝난다. 상태는 `localStorage`에 있어 새로고침해도 남는다.

| `__pinitMock.social` | 하는 일 |
| --- | --- |
| `setMember('local')`, `setMember('social')` | `demo`를 비밀번호 회원 또는 네이버로 가입한 회원으로 처음부터 만든다. 시도 횟수도 지운다 |
| `setRecentLogin(true)`, `setRecentLogin(false)` | 소셜 회원의 마지막 로그인을 지금 또는 오래전으로 바꾼다. `false`면 연결·해제가 403이다 |
| `failNext('cancelled')` 등 | 다음에 제공자에서 돌아올 때 한 번 그 오류 코드로 끝낸다. 본인 확인은 `different_account`도 된다. `null`이면 지운다 |

- 바꾼 회원은 설정을 새로고침해야 보인다.
- 비밀번호 변경과 탈퇴 API는 모의 서버에 없다. 15분에 5번은 연결 시작과 해제만 센다.
- 온보딩 투어를 봤다는 기록은 메모리에만 있다. 제공자에서 돌아오거나 새로고침할 때마다 투어가 다시 떠 `/app/today`로 옮겨 간다. 투어를 건너뛰고 앱 안에서 설정을 다시 연다.

테스트는 `tests/social-login.test.mjs`(규칙)와 `tests/social-login-screens.test.mjs`(화면)다.

## 확인한 것과 확인하지 못한 것

**확인함** (2026-12-25, 모의 API, Chromium)

- 로그인, 연결, 해제, 취소, 403 뒤 다시 로그인, 429, 응답 없음. 연결과 해제는 키보드만으로도 했다.
- 탈퇴의 본인 확인. 모의 API에 탈퇴가 없어 스크립트가 서버처럼 답하게 했다.
- 앱 안 브라우저의 Google 안내. User-Agent만 바꿔서 봤다.

**확인하지 못함**

- 실제 Google·Apple·카카오·네이버 계정으로 한 로그인과 연결, 실제 BE와의 통신.
- 핀잇 앱 안. 버튼을 숨기는 것은 테스트로만 확인했다. 탈퇴 양식의 "다시 로그인" 버튼은 앱 안에서도 보이는데, 앱의 WebView에서 되는지 모른다.
- 제공자 화면에서 뒤로 왔을 때 브라우저가 되살린 화면(back-forward cache). 잠긴 버튼을 푸는 코드는 테스트로만 확인했다.
- Chromium이 아닌 브라우저(Safari, Firefox), 카카오톡 같은 실제 앱 안 브라우저, 화면 낭독기.
- 네이버의 공식 초록색. 개발자 센터를 열지 못해 전부터 쓰던 `#16a34a`를 쓴다. 흰 글자의 대비는 약 3.3:1로 4.5:1보다 낮다. 공식 색을 확인하면 `LoginPage.css`와 `LoginMethodsSection.css`를 함께 고친다.
- Apple 버튼의 공식 한국어 문구. "Apple로 계속하기"는 Continue with Apple을 옮긴 것이다.

서비스 워커 캐시는 `pinit-cache-v57`으로 올렸다.
