import { useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { isLongText } from '../util'

export function TicketText({ text }: { text: string }): React.JSX.Element {
  const [all, setAll] = useState(false)
  const long = isLongText(text)
  return (
    <>
      <div className={`prose pp-ticket-text ${long && !all ? 'clipped' : ''}`}>
        <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>
          {text}
        </Markdown>
      </div>
      {long && (
        <button className="link small" onClick={() => setAll((v) => !v)}>
          {all ? 'Show less' : 'Show all of it'}
        </button>
      )}
    </>
  )
}
