import { useMemo } from 'react'
import type { Thread } from '../../../shared/types'
import { weinbergLoss } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { ago, BUCKET_LABEL, bucketOf, fullTitle, loadLevel, overlapsFor, placeLabel, sortByRecent, statusLabel, type Bucket } from '../util'
import { Badges } from './icons'
import { useNow } from './Sidebar'

const ORDER: Bucket[] = ['needs', 'working', 'open', 'parked']

function Card({ thread, now }: { thread: Thread; now: number }): React.JSX.Element {
  const bucket = bucketOf(thread)
  const done = thread.plan.filter((p) => p.status === 'completed').length
  return (
    <button className={`card card-${bucket}`} onClick={() => useStore.getState().select(thread.id)}>
      <div className="card-top">
        <span className={`pill pill-${bucket} ${thread.run === 'error' ? 'pill-error' : ''}`}>{statusLabel(thread)}</span>
        <span className="muted small">
          {placeLabel(thread, useStore.getState().projects)} · {ago(thread.updatedAt, now)}
        </span>
      </div>
      <div className="card-title">
        {thread.ticket && <span className="ticket-key">{thread.ticket}</span>} {thread.title}
      </div>
      <div className="card-summary">
        {thread.run === 'working'
          ? thread.activity || 'Working…'
          : thread.recap?.summary || thread.lastError || thread.goal}
      </div>
      {thread.run !== 'working' && thread.recap?.next && (
        <div className="card-next">
          <b>Next</b> {thread.recap.next}
        </div>
      )}
      {thread.note.trim() && (
        <div className="card-next">
          <b>Note</b> {thread.note.trim()}
        </div>
      )}
      <div className="card-foot">
        <Badges badges={thread.badges} />
        {thread.plan.length > 0 && (
          <span>
            Plan {done}/{thread.plan.length}
          </span>
        )}
        {thread.files.length > 0 && (
          <span>
            {thread.files.length} file{thread.files.length === 1 ? '' : 's'}
          </span>
        )}
      </div>
    </button>
  )
}

/** Every pair of live threads changing the same file, listed once. */
function useOverlapPairs(threads: Thread[]): { file: string; a: Thread; b: Thread }[] {
  return useMemo(() => {
    const seen = new Set<string>()
    const out: { file: string; a: Thread; b: Thread }[] = []
    for (const thread of threads) {
      for (const overlap of overlapsFor(thread, threads)) {
        for (const other of overlap.others) {
          const key = [thread.id, other.id].sort().join('|')
          if (seen.has(key)) continue
          seen.add(key)
          out.push({ file: overlap.file.path, a: thread, b: other })
        }
      }
    }
    return out
  }, [threads])
}

function Welcome(): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const { compose } = useStore.getState()
  return (
    <div className="welcome">
      <h1>One thread per task. The tool remembers; you don't have to.</h1>
      <p>
        Every task you hand to an agent becomes a thread with its own plan, history, changed files and a running
        summary of where it stands. Switch threads and the context switches with you.
      </p>
      <ol>
        <li>
          <b>Add a project folder.</b> If it is a git repository, each thread gets its own worktree and branch, so
          parallel agents never collide.
        </li>
        <li>
          <b>Start a thread</b> by describing a task. Go do something else while it works.
        </li>
        <li>
          <b>Come back here</b> to see what needs you, what is still running, and where you left everything.
        </li>
      </ol>
      <div className="welcome-actions">
        {projects.length === 0 ? (
          <button className="btn primary" onClick={() => void attempt(api.addProject())}>
            Add a project folder
          </button>
        ) : (
          <button className="btn primary" onClick={() => compose()}>
            Start your first thread
          </button>
        )}
      </div>
    </div>
  )
}

/** The answer to "what was I working on?", without asking anyone. */
export function Overview(): React.JSX.Element {
  const threadMap = useStore((s) => s.threads)
  const now = useNow()
  const threads = useMemo(() => sortByRecent(Object.values(threadMap)), [threadMap])
  const live = threads.filter((t) => t.state !== 'done')
  const pairs = useOverlapPairs(live)
  const open = threads.filter((t) => t.state === 'open').length
  const doneToday = threads.filter(
    (t) => t.state === 'done' && new Date(t.updatedAt).toDateString() === new Date(now).toDateString()
  ).length

  if (!threads.length) {
    return (
      <div className="overview">
        <Welcome />
      </div>
    )
  }

  return (
    <div className="overview">
      <header className="overview-head">
        <h1>Where was I?</h1>
        <p className="muted">
          <span className={`load-text load-text-${loadLevel(open)}`}>
            {open} open {open === 1 ? 'thread' : 'threads'}
          </span>
          {open > 1 && ` · about ${weinbergLoss(open)}% of your day goes to switching`}
          {doneToday > 0 && ` · ${doneToday} finished today`}
        </p>
      </header>

      {pairs.length > 0 && (
        <section className="overlap-banner">
          <h3>⚠ Threads changing the same files</h3>
          <ul>
            {pairs.slice(0, 6).map((pair) => (
              <li key={pair.a.id + pair.b.id}>
                <button className="link" onClick={() => useStore.getState().select(pair.a.id)}>
                  {fullTitle(pair.a)}
                </button>{' '}
                and{' '}
                <button className="link" onClick={() => useStore.getState().select(pair.b.id)}>
                  {fullTitle(pair.b)}
                </button>{' '}
                both changed <span className="mono">{pair.file}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {ORDER.map((bucket) => {
        const list = live.filter((t) => bucketOf(t) === bucket)
        if (!list.length) return null
        return (
          <section key={bucket} className="overview-group">
            <h3>
              {BUCKET_LABEL[bucket]} <span className="count">{list.length}</span>
            </h3>
            <div className="cards">
              {list.map((thread) => (
                <Card key={thread.id} thread={thread} now={now} />
              ))}
            </div>
          </section>
        )
      })}
      {live.length === 0 && <p className="muted">Nothing in progress. Everything is done.</p>}
    </div>
  )
}
