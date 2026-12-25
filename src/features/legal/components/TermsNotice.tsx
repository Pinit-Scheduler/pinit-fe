import LegalLink from './LegalLink'

/**
 * 가입하면 이용약관에 동의하게 된다고 알리는 문장. 서버는 이 문장을 본 가입만 동의로 기록한다.
 * `firstLogin`은 소셜 로그인처럼 로그인이 곧 가입일 수 있는 화면이다.
 */
const TermsNotice = ({ firstLogin = false }: { firstLogin?: boolean }) => (
  <p className="login__terms">
    {firstLogin && '처음 로그인하면 가입돼요. '}
    가입하면 <LegalLink to="/terms">이용약관</LegalLink>에 동의하게 돼요. 만&nbsp;14세부터 가입할 수 있어요.
    <br />
    <LegalLink to="/privacy">개인정보처리방침</LegalLink> 보기
  </p>
)

export default TermsNotice
