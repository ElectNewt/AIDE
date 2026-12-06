import { useEffect, useMemo, useState } from 'react'
import type { Thread, ThreadFile } from '../../../shared/types'
import { highlightLines, languageOf } from '../highlight'
import { api, attempt, useStore } from '../store'

/** One line of the changes: what it is, and its code, coloured where the language is known. */
interface DiffLine {
  kind: 'hunk' | 'add' | 'del' | 'same' | 'note'
  /** The line as git printed it, sign included. */
  text: string
  /** The code after the sign, as coloured HTML. */
  html?: string
}

/**
 * The lines of a diff, starting at the first hunk: git's file header is
 * dropped. Each hunk is coloured as the two texts it stands for, what is
 * there now and what was there, so a comment or string that runs over several
 * lines keeps its colour on every one of them.
 */
function diffLines(diff: string, language: string | undefined): DiffLine[] {
  const raw = diff.replace(/\r\n/g, '\n').split('\n')
  const first = raw.findIndex((line) => line.startsWith('@@'))
  const lines: DiffLine[] = (first >= 0 ? raw.slice(first) : raw).map((text) => ({
    text,
    kind: text.startsWith('@@') ? 'hunk' : text.startsWith('+') ? 'add' : text.startsWith('-') ? 'del' : text.startsWith('\\') ? 'note' : 'same'
  }))
  // Without a hunk this is a message from git, such as "Binary files differ", not code.
  if (!language || first < 0) return lines

  const colour = (hunk: DiffLine[]): void => {
    // The new text gives the added and the unchanged lines their colours, the old text the removed ones.
    for (const side of ['add', 'del'] as const) {
      if (side === 'del' && !hunk.some((line) => line.kind === 'del')) continue
      const own = hunk.filter((line) => line.kind === side || line.kind === 'same')
      const html = highlightLines(own.map((line) => line.text.slice(1)).join('\n'), language)
      if (html?.length !== own.length) continue
      own.forEach((line, i) => {
        if (side === 'add' || line.kind === 'del') line.html = html[i]
      })
    }
  }
  let hunk: DiffLine[] = []
  for (const line of lines) {
    if (line.kind === 'hunk') {
      colour(hunk)
      hunk = []
    } else if (line.kind !== 'note') hunk.push(line)
  }
  colour(hunk)
  return lines
}

export function DiffView({ thread, target }: { thread: Thread; target: ThreadFile }): React.JSX.Element {
  const [mode, setMode] = useState<'diff' | 'file'>('diff')
  const [diff, setDiff] = useState<string | null>(null)
  const [content, setContent] = useState<string | null>(null)
  const { repoId, path: file } = target
  const repo = thread.repos.find((r) => r.repoId === repoId)
  const language = useMemo(() => languageOf(file), [file])
  const changes = useMemo(() => (diff === null ? null : diffLines(diff, language)), [diff, language])
  const whole = useMemo(() => (content === null ? null : highlightLines(content.replace(/\r\n/g, '\n'), language)), [content, language])

  useEffect(() => {
    let live = true
    setDiff(null)
    setContent(null)
    void api.getDiff(thread.id, repoId, file).then(
      (text) => {
        if (!live) return
        setDiff(text)
        if (!text.trim()) setMode('file') // New or untracked file: nothing to diff against.
      },
      () => live && setDiff('')
    )
    void api.readFile(thread.id, repoId, file).then(
      (text) => live && setContent(text),
      () => live && setContent('(This file no longer exists in the thread.)')
    )
    return () => {
      live = false
    }
  }, [thread.id, repoId, file, thread.updatedAt])

  return (
    <div className="diffview">
      <div className="diff-head">
        <span className="mono diff-path">
          {thread.repos.length > 1 && repo ? `${repo.name}/` : ''}
          {file}
        </span>
        <div className="seg">
          <button className={mode === 'diff' ? 'on' : ''} onClick={() => setMode('diff')} disabled={!diff?.trim()}>
            Changes
          </button>
          <button className={mode === 'file' ? 'on' : ''} onClick={() => setMode('file')}>
            Whole file
          </button>
        </div>
        <button className="btn" onClick={() => void attempt(api.openInEditor(thread.id, repoId, file))}>
          Open in editor
        </button>
        <button className="btn ghost" onClick={() => useStore.getState().setOpenFile(null)}>
          Back to conversation <kbd>Esc</kbd>
        </button>
      </div>
      <div className="diff-body">
        {mode === 'diff' ? (
          changes === null ? (
            <div className="muted pad">Loading…</div>
          ) : (
            <pre className="code diff full">
              {changes.map((line, i) =>
                line.html === undefined ? (
                  <span key={i} className={line.kind}>
                    {line.text + '\n'}
                  </span>
                ) : (
                  // The highlighter escapes the code itself; what it returns is spans and text only.
                  <span key={i} className={line.kind}>
                    <span className="sign">{line.text.slice(0, 1)}</span>
                    <span dangerouslySetInnerHTML={{ __html: line.html }} />
                    {'\n'}
                  </span>
                )
              )}
            </pre>
          )
        ) : content === null ? (
          <div className="muted pad">Loading…</div>
        ) : whole ? (
          <pre className="code full" dangerouslySetInnerHTML={{ __html: whole.join('\n') }} />
        ) : (
          <pre className="code full">{content}</pre>
        )}
      </div>
    </div>
  )
}
