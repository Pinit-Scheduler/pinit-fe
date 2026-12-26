import type { LegalBlock, LegalDocumentText } from '../legalText'

/** 판마다 다른 곳. 나머지 문장은 모든 판이 같다. 문장을 바꾸려면 새 판을 더하고 여기로 뺀다. */
type PrivacyEdition = {
  effectiveDate: string
  /** 제7조: Anthropic으로 이전하는 항목 */
  aiItems: string
  /** 제7조: 인공지능 기능의 이전을 거부하는 방법 */
  aiRefusal: string
}

const AI_REFUSAL =
  '인공지능 기능: 기능을 쓰지 않거나 동의하지 않으면 이전되지 않습니다. 다른 기능은 그대로 쓸 수 있습니다.'

const EDITIONS = {
  '2026-12-25': {
    effectiveDate: '2026년 12월 25일',
    aiItems: '작업과 일정의 내용, 이전 답변, 공간의 목적',
    aiRefusal: AI_REFUSAL,
  },
  '2026-12-26': {
    effectiveDate: '2026년 12월 26일',
    aiItems: '작업과 일정의 내용, 이전 답변, 프로젝트의 이름·성과·계획, 공간의 목적',
    aiRefusal: `${AI_REFUSAL} 다만 함께 쓰는 공간의 목적과 프로젝트에 쓴 글은 다른 회원이 이 기능을 쓸 때 이전될 수 있습니다.`,
  },
} satisfies Record<string, PrivacyEdition>

export type PrivacyEditionId = keyof typeof EDITIONS

/** 새 판을 시행하는 순간. 회원의 기기 시간대와 관계없이 한국 시각 0시다. */
export const PRIVACY_CHANGES_AT = Date.parse('2026-12-26T00:00:00+09:00')

export const currentPrivacyEdition = (now: number): PrivacyEditionId =>
  now < PRIVACY_CHANGES_AT ? '2026-12-25' : '2026-12-26'

/** 이 판이 지금 방침이 아니거나 곧 바뀐다는 안내. 머리말 맨 앞에 둔다. */
const editionNote = (id: PrivacyEditionId, now: number): LegalBlock[] => {
  const isCurrent = id === currentPrivacyEdition(now)
  if (id === '2026-12-25')
    return [
      {
        kind: 'text',
        text: isCurrent
          ? '2026년 12월 26일부터 제7조가 바뀝니다. [바뀌는 방침 보기](/privacy/2026-12-26)'
          : '2026년 12월 25일까지 시행한 이전 방침입니다. [지금 방침 보기](/privacy)',
      },
    ]
  return isCurrent
    ? []
    : [{ kind: 'text', text: '2026년 12월 26일부터 시행할 방침입니다. [지금 방침 보기](/privacy)' }]
}

export const privacyDocument = (id: PrivacyEditionId, now: number): LegalDocumentText => ({
  title: '핀잇 개인정보 처리방침',
  sections: [
    {
      title: '머리말',
      blocks: [
        ...editionNote(id, now),
        {
          kind: 'text',
          text: "{{operatorName}}(이하 '운영자')는 「개인정보 보호법」에 따라 핀잇 이용자의 개인정보를 보호하고, 관련한 고충을 빠르게 처리하기 위해 이 개인정보 처리방침을 정하여 공개합니다.",
        },
      ],
    },
    {
      title: '제1조 (개인정보의 처리 목적)',
      blocks: [
        {
          kind: 'text',
          text: '운영자는 다음 목적으로만 개인정보를 처리합니다. 목적이 바뀌면 법에 따라 별도의 동의를 받는 등 필요한 조치를 합니다.',
        },
        {
          kind: 'list',
          ordered: true,
          items: [
            '회원 관리: 가입 의사 확인, 본인 식별과 로그인, 비밀번호 찾기, 부정 이용 방지, 탈퇴 처리',
            '서비스 제공: 작업과 일정의 저장과 관리, 다른 회원과의 공유',
            '알림 발송: 이용자가 켠 일정 알림과 서비스 안내 이메일',
            '인공지능 기능 제공: 이용자가 동의하고 요청한 제안 생성',
            '서비스 안정과 보안: 장애 대응, 접속 제한, 침해 시도 확인',
          ],
        },
        { kind: 'text', text: '처리하는 근거는 다음과 같습니다.' },
        {
          kind: 'table',
          label: '개인정보를 처리하는 근거',
          head: ['처리하는 정보', '근거'],
          rows: [
            [
              '회원 정보, 입력한 내용, 알림에 필요한 정보',
              '이용계약의 체결과 이행 (「개인정보 보호법」 제15조 제1항 제4호)',
            ],
            ['인공지능 기능에 보내는 정보', '이용자의 동의 (같은 항 제1호)'],
            [
              '접속 기록과 오류 기록',
              '서비스 보안을 위한 정당한 이익 (같은 항 제6호) {{accessLogLegalBasis}}',
            ],
          ],
        },
      ],
    },
    {
      title: '제2조 (처리하는 개인정보의 항목)',
      blocks: [
        { kind: 'heading', text: '가입하거나 로그인할 때' },
        {
          kind: 'table',
          label: '가입하거나 로그인할 때 처리하는 항목',
          head: ['방법', '처리하는 항목'],
          rows: [
            ['아이디로 가입', '아이디, 비밀번호, 닉네임, 이메일'],
            ['네이버 로그인', '네이버 회원 식별값, 닉네임'],
            ['Google 로그인', 'Google 회원 식별값, 이메일, 이름'],
            ['카카오 로그인', '카카오 회원 식별값, 이메일'],
            ['Apple 로그인', 'Apple 회원 식별값, 이메일(가린 이메일일 수 있음), 이름, 연결 해제용 토큰'],
          ],
        },
        { kind: 'heading', text: '서비스를 이용할 때' },
        {
          kind: 'table',
          label: '서비스를 이용할 때 처리하는 항목',
          head: ['구분', '처리하는 항목'],
          rows: [
            ['이용자가 입력하는 정보', '작업, 일정, 메모, 생활 시간 등 이용자가 입력한 내용'],
            ['이용약관 동의 기록', '회원 번호, 약관 버전, 동의 시각'],
            ['다른 회원과 공유할 때', '구성원, 역할, 변경 이력'],
            ['알림', '기기 식별값, 푸시 토큰, 알림 설정과 내용'],
            ['인공지능 기능', '동의 기록, 이용 횟수, 보낸 내용, 제안 결과'],
            ['외부 앱 연결', '연결한 앱, 허용한 범위, 최근 이용 기록'],
            ['자동으로 생기는 정보', 'IP 주소, 접속 시각, 요청 기록, 오류 기록, 쿠키'],
          ],
        },
      ],
    },
    {
      title: '제3조 (개인정보의 처리 및 보유 기간)',
      blocks: [
        {
          kind: 'text',
          text: '회원 정보와 이용자가 입력한 정보는 회원 탈퇴 시까지 보유합니다. 아래 정보는 정해진 기간이 지나면 먼저 지웁니다.',
        },
        {
          kind: 'table',
          label: '먼저 지우는 정보의 보유 기간',
          head: ['정보', '보유 기간'],
          rows: [
            ['이용자가 삭제한 작업과 일정', '30일'],
            ['이메일 인증번호', '10분'],
            ['로그인 유지 정보', '14일'],
            ['작업 나누기에 쓴 내용', '처리가 끝난 뒤 30일'],
            ['외부 앱의 호출 기록', '90일'],
            ['서버 기록', '30일 {{accessLogRetention}}'],
            ['자동 백업', '1일 {{backupRetention}}'],
          ],
        },
        {
          kind: 'text',
          text: '관계 법령에 따라 보존해야 하는 정보가 있으면 그 법령에서 정한 기간 동안 보관합니다. {{statutoryRetention}}',
        },
      ],
    },
    {
      title: '제4조 (개인정보의 파기 절차 및 방법)',
      blocks: [
        {
          kind: 'text',
          text: '보유 기간이 지나거나 처리 목적을 이루면 지체 없이 파기합니다. 전자 파일은 복구할 수 없는 방법으로 지웁니다.',
        },
        {
          kind: 'text',
          text: '회원이 탈퇴하면 계정 정보를 바로 지우고, 일정과 알림 정보를 이어서 지웁니다. 다음 정보는 탈퇴한 뒤에도 남습니다.',
        },
        {
          kind: 'list',
          ordered: false,
          items: [
            '다른 회원과 공유한 내용, 만든 사람과 변경한 사람의 내부 번호',
            '탈퇴 처리 기록(내부 회원 번호와 시각), 일정 상태 변경 기록. {{withdrawalRecordRetention}}',
            '서버 기록과 자동 백업 (제3조의 기간까지)',
          ],
        },
      ],
    },
    {
      title: '제5조 (개인정보의 제3자 제공)',
      blocks: [
        {
          kind: 'text',
          text: '운영자는 이용자의 개인정보를 제3자에게 제공하지 않습니다. 법률에 특별한 규정이 있으면 예외로 합니다.',
        },
        { kind: 'text', text: '다음은 이용자가 직접 선택했을 때 정보가 전달되는 경우입니다.' },
        {
          kind: 'list',
          ordered: false,
          items: [
            '다른 회원과 공유하면 함께 쓰는 회원이 닉네임과 공유한 내용을 볼 수 있습니다.',
            "외부 앱을 핀잇에 연결하면, 이용자가 허용한 범위의 정보가 그 앱에 전달됩니다. 연결은 설정에서 끊을 수 있습니다.",
          ],
        },
      ],
    },
    {
      title: '제6조 (개인정보 처리의 위탁)',
      blocks: [
        { kind: 'text', text: '운영자는 서비스 제공에 필요한 업무를 아래 업체에 맡깁니다.' },
        {
          kind: 'table',
          label: '처리를 맡기는 업체와 업무',
          head: ['수탁자', '맡기는 업무'],
          rows: [
            [
              'Amazon Web Services Korea LLC {{awsContractParty}}',
              '서버와 데이터베이스 운영, 기록 보관 (서울 리전)',
            ],
            ['Vercel Inc.', '웹 화면 제공'],
            ['Google LLC {{googleContractParty}}', '푸시 알림 전송 (Firebase Cloud Messaging)'],
            ['Plus Five Five, Inc. (Resend)', '인증번호와 안내 이메일 발송'],
            ['Anthropic, PBC', '인공지능 제안 생성'],
          ],
        },
      ],
    },
    {
      title: '제7조 (개인정보의 국외 이전)',
      blocks: [
        {
          kind: 'text',
          text: '운영자는 서비스 제공 계약을 이행하는 데 필요한 처리위탁과 보관을 위해 아래와 같이 개인정보를 국외로 이전합니다. 근거는 「개인정보 보호법」 제28조의8 제1항 제3호 가목입니다. {{overseasTransferBasis}}',
        },
        {
          kind: 'table',
          label: '국외로 이전하는 개인정보',
          head: ['이전받는 자와 연락처', '국가', '이전하는 항목', '이용 목적', '보유·이용 기간'],
          rows: [
            [
              'Vercel Inc. (privacy@vercel.com)',
              '미국 등',
              'IP 주소, 브라우저 정보, 요청 기록',
              '웹 화면 제공',
              '{{vercelRetention}}',
            ],
            [
              'Google LLC ([개인정보 안내](https://firebase.google.com/support/privacy))',
              '미국 등 Google 시설이 있는 국가',
              '푸시 토큰, 일정 제목과 시각, 알림 문구',
              '푸시 알림 전송',
              '{{googleRetention}}',
            ],
            [
              'Plus Five Five, Inc. (privacy@resend.com)',
              '미국, 발송 지역은 일본',
              '이메일 주소, 메일 내용',
              '이메일 발송',
              '위탁 계약 종료 후 90일 이내 삭제',
            ],
            [
              'Anthropic, PBC (privacy@anthropic.com)',
              '미국 등',
              EDITIONS[id].aiItems,
              '인공지능 제안 생성',
              '원칙적으로 30일 이내 삭제, 이용 정책 위반으로 분류되면 최대 2년',
            ],
          ],
        },
        { kind: 'text', text: '이전 시기와 방법: 해당 기능을 이용할 때마다 암호화된 통신으로 전송합니다.' },
        { kind: 'text', text: '이전을 거부하는 방법과 효과는 다음과 같습니다.' },
        {
          kind: 'list',
          ordered: false,
          items: [
            '푸시 알림: 알림을 끄면 이전되지 않습니다. 이때 알림을 받을 수 없습니다.',
            EDITIONS[id].aiRefusal,
            '웹 화면과 이메일 인증: 서비스 제공에 꼭 필요하여, 거부하면 웹 이용이나 이메일 인증을 할 수 없습니다. 거부하려면 제11조의 연락처로 요청하거나 탈퇴할 수 있습니다.',
          ],
        },
      ],
    },
    {
      title: '제8조 (개인정보의 안전성 확보 조치)',
      blocks: [
        { kind: 'text', text: '운영자는 다음과 같은 조치를 하고 있습니다.' },
        {
          kind: 'list',
          ordered: false,
          items: [
            '비밀번호는 원래 값을 알 수 없는 형태로 저장합니다.',
            '이용자와 서버, 서버와 데이터베이스 사이의 통신을 암호화합니다.',
            '소셜 로그인 연결 해제에 쓰는 인증 정보는 암호화하여 저장합니다.',
            '접근 권한을 필요한 범위로 제한하고, 비밀값은 별도의 보관소에서 관리합니다.',
            '로그인과 인증 시도 횟수를 제한하고, 계정의 주요 변경을 기록합니다.',
          ],
        },
      ],
    },
    {
      title: '제9조 (쿠키 등 자동 수집 장치와 거부 방법)',
      blocks: [
        {
          kind: 'text',
          text: '핀잇은 로그인을 유지하고 화면 설정을 기억하기 위해 쿠키와 브라우저 저장소를 씁니다. 광고나 행태 분석에는 쓰지 않습니다.',
        },
        {
          kind: 'table',
          label: '쿠키와 브라우저 저장소',
          head: ['종류', '용도', '기간'],
          rows: [
            ['로그인 쿠키', '로그인 유지', '14일'],
            ['소셜 로그인 확인 쿠키', '로그인 요청의 위조 방지', '5분'],
            [
              '브라우저 저장소',
              '로그인 상태, 기기 식별값, 화면 설정',
              '이용자가 지울 때까지',
            ],
          ],
        },
        {
          kind: 'text',
          text: "브라우저 설정에서 쿠키를 막거나 저장된 데이터를 지울 수 있습니다. 쿠키를 막으면 로그인이 유지되지 않을 수 있습니다.",
        },
      ],
    },
    {
      title: '제10조 (이용자와 법정대리인의 권리·의무 및 행사 방법)',
      blocks: [
        {
          kind: 'text',
          text: '이용자는 언제든지 자신의 개인정보에 대해 열람, 정정, 삭제, 처리정지를 요구하고 동의를 철회할 수 있습니다.',
        },
        {
          kind: 'list',
          ordered: false,
          items: [
            "직접 하기: '설정 > 계정'에서 계정 정보를 확인하거나 탈퇴할 수 있습니다. 입력한 내용은 화면에서 바로 고치고 지울 수 있습니다.",
            '요청하기: 화면에서 할 수 없는 요구는 제11조의 연락처로 보내 주세요. 본인인지 확인한 뒤 지체 없이 처리합니다.',
          ],
        },
        {
          kind: 'text',
          text: '법정대리인이나 위임을 받은 사람도 대신 요구할 수 있으며, 이때 위임 사실을 확인할 수 있는 자료를 요청할 수 있습니다. 다른 법령에서 보존하도록 정한 정보는 삭제를 요구할 수 없습니다.',
        },
      ],
    },
    {
      title: '제11조 (개인정보 보호책임자)',
      blocks: [
        { kind: 'text', text: '개인정보에 관한 문의, 불만, 피해 구제 요청은 아래로 연락해 주세요.' },
        {
          kind: 'list',
          ordered: false,
          items: [
            '성명: {{operatorName}}',
            '이메일: {{contactEmail}}',
          ],
        },
      ],
    },
    {
      title: '제12조 (권익침해 구제 방법)',
      blocks: [
        {
          kind: 'text',
          text: '개인정보 침해에 대한 상담이나 분쟁 해결이 필요하면 아래 기관에 문의할 수 있습니다.',
        },
        {
          kind: 'table',
          label: '상담과 분쟁 해결 기관',
          head: ['기관', '전화', '누리집'],
          rows: [
            ['개인정보분쟁조정위원회', '1833-6972', '[kopico.go.kr](https://www.kopico.go.kr)'],
            ['개인정보침해신고센터', '118', '[privacy.kisa.or.kr](https://privacy.kisa.or.kr)'],
            ['공소청', '1301 {{prosecutorPhone}}', '[spo.go.kr](https://www.spo.go.kr)'],
            ['경찰청', '182', '[ecrm.police.go.kr](https://ecrm.police.go.kr)'],
          ],
        },
      ],
    },
    {
      title: '제13조 (개인정보 처리방침의 변경)',
      blocks: [
        {
          kind: 'text',
          text: `이 방침은 ${EDITIONS[id].effectiveDate}부터 시행합니다. 내용을 바꾸면 시행 전에 핀잇에서 알리고, 이전 방침도 볼 수 있게 합니다.`,
        },
        ...(id === '2026-12-26'
          ? [{ kind: 'text' as const, text: '2026년 12월 25일부터 시행한 방침: [이전 방침 보기](/privacy/2026-12-25)' }]
          : []),
      ],
    },
  ],
})
