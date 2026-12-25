import type { AuthProvider } from '../utils/providers'
import ProviderMark from './ProviderMark'

/** 각 회사의 버튼 규정에 있는 문구. 카카오와 Google은 다른 말로 바꾸지 않는다. */
const LABELS: Record<AuthProvider, string> = {
  naver: '네이버로 계속하기',
  google: 'Google 계정으로 계속하기',
  apple: 'Apple로 계속하기',
  kakao: '카카오 로그인',
}

type ProviderButtonProps = {
  provider: AuthProvider
  /** 안 주면 규정의 문구를 쓴다. */
  label?: string
  /** 이 버튼을 눌러 제공자로 가는 중이다. 다시 누를 수 없다. */
  busy?: boolean
  disabled?: boolean
  onClick: () => void
}

/** 제공자의 색과 로고를 쓴 로그인 버튼. 네 버튼의 크기와 글자 크기는 같다(LoginPage.css). */
const ProviderButton = ({
  provider,
  label = LABELS[provider],
  busy = false,
  disabled = false,
  onClick,
}: ProviderButtonProps) => (
  <button
    type="button"
    className={`login__btn login__btn--provider login__btn--${provider}`}
    onClick={onClick}
    disabled={disabled || busy}
    aria-busy={busy || undefined}
  >
    <ProviderMark provider={provider} />
    <span>{label}</span>
  </button>
)

export default ProviderButton
