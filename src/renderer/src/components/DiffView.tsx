import { useEffect, useState } from 'react'
import type { Thread, ThreadFile } from '../../../shared/types'
import { api, attempt, useStore } from '../store'

function lineClass(line: string): string {
  if (line.startsWith('@@')) return 'hunk'
  if (line.startsWith('+')) return 'add'
  if (line.startsWith('-')) return 'del'
  return ''
}

/** Drops git's file header so the diff starts at the first hunk. */
function body(diff: string): string[] {
  const lines = diff.replace(/\r\n/g, '\n').split('\n')
  const first = lines.findIndex((line) => line.startsWith('@@'))
  return first >= 0 ? lines.slice(first) : lines
}

export function DiffView({ thread, target }: { thread: Thread; target: ThreadFile }): React.JSX.Element {
  const [mode, setMode] = useState<'diff' | 'file'>('diff')
  const [diff, setDiff] = useState<string | null>(null)
  const [content, setContent] = useState<string | null>(null)
  const { projectId, path: file } = target
  const repo = thread.repos.find((r) => r.projectId === projectId)

  useEffect(() => {
    let live = true
    setDiff(null)
    setContent(null)
    void api.getDiff(thread.id, projectId, file).then(
      (text) => {
        if (!live) return
        setDiff(text)
        if (!text.trim()) setMode('file') // New or untracked file: nothing to diff against.
      },
      () => live && setDiff('')
    )
    void api.readFile(thread.id, projectId, file).then(
      (text) => live && setContent(text),
      () => live && setContent('(This file no longer exists in the thread.)')
    )
    return () => {
      live = false
    }
  }, [thread.id, projectId, file, thread.updatedAt])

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
        <button className="btn" onClick={() => void attempt(api.openInEditor(thread.id, projectId, file))}>
          Open in editor
        </button>
        <button className="btn ghost" onClick={() => useStore.getState().setOpenFile(null)}>
          Back to conversation <kbd>Esc</kbd>
        </button>
      </div>
      <div className="diff-body">
        {mode === 'diff' ? (
          diff === null ? (
            <div className="muted pad">Loading…</div>
          ) : (
            <pre className="code diff full">
              {body(diff).map((line, i) => (
                <span key={i} className={lineClass(line)}>
                  {line + '\n'}
                </span>
              ))}
            </pre>
          )
        ) : content === null ? (
          <div className="muted pad">Loading…</div>
        ) : (
          <pre className="code full">{content}</pre>
        )}
      </div>
    </div>
  )
}
