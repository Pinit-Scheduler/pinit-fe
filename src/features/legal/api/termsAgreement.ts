import { buildAuthUrl } from '@shared/api/config'
import { httpClient } from '@shared/api/httpClient'

/** 이미 가입한 회원의 동의를 남긴다. 같은 버전을 다시 보내도 처음 동의한 시각이 남는다. 모르는 버전이면 400이다. */
export const agreeToTerms = (version: string) =>
  httpClient<void>(buildAuthUrl('/me/terms-agreement'), {
    method: 'PUT',
    json: { version },
    credentials: 'include',
  })
