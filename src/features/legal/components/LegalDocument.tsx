import { LEGAL_OPERATOR_NAME } from '@shared/api/config'
import { createLegalItems } from '../legalInfo'
import { parseLegalText, type LegalBlock, type LegalDocumentText } from '../legalText'
import { isLegalPath } from '../documents'
import LegalLink from './LegalLink'
import './legal.css'

const LEGAL_ITEMS = createLegalItems(LEGAL_OPERATOR_NAME)

const Text = ({ children }: { children: string }) =>
  parseLegalText(children, LEGAL_ITEMS).map((segment, index) => {
    if (segment.kind === 'pending')
      return (
        <mark key={index} className="legal-doc__pending">
          {segment.text}
        </mark>
      )
    if (segment.kind === 'text') return segment.text
    if (isLegalPath(segment.href))
      return (
        <LegalLink key={index} to={segment.href}>
          {segment.text}
        </LegalLink>
      )
    return (
      <a key={index} href={segment.href} target="_blank" rel="noopener noreferrer">
        {segment.text}
      </a>
    )
  })

const Block = ({ block }: { block: LegalBlock }) => {
  if (block.kind === 'text')
    return (
      <p>
        <Text>{block.text}</Text>
      </p>
    )
  if (block.kind === 'heading') return <h3>{block.text}</h3>
  if (block.kind === 'list') {
    const items = block.items.map((item) => (
      <li key={item}>
        <Text>{item}</Text>
      </li>
    ))
    return block.ordered ? <ol>{items}</ol> : <ul>{items}</ul>
  }
  // 좁은 화면에서는 표만 옆으로 넘긴다. 키보드로도 넘길 수 있게 초점을 받는다.
  return (
    <div className="legal-doc__table" role="region" aria-label={block.label} tabIndex={0}>
      <table data-columns={block.head.length}>
        <thead>
          <tr>
            {block.head.map((cell) => (
              <th key={cell} scope="col">
                {cell}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row) => (
            <tr key={row[0]}>
              {row.map((cell, index) => (
                <td key={index}>
                  <Text>{cell}</Text>
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

/** 이용약관이나 개인정보 처리방침의 본문. 문서의 제목은 부르는 쪽이 그린다. */
const LegalDocument = ({ document }: { document: LegalDocumentText }) => (
  <div className="legal-doc">
    {document.sections.map((section) => (
      <section key={section.title}>
        <h2>{section.title}</h2>
        {section.blocks.map((block, index) => (
          <Block key={index} block={block} />
        ))}
      </section>
    ))}
  </div>
)

export default LegalDocument
