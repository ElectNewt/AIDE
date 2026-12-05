import { useEffect, useMemo, useState } from 'react'
import type { Thread } from '../../../shared/types'
import { weinbergLoss } from '../../../shared/types'
import { describeTool } from '../../../shared/tools'
import { isMac, useStore } from '../store'
import { ago, BUCKET_LABEL, bucketOf, loadLevel, overlapsFor, repoLabel, sortByRecent, type Bucket } from '../util'
import { Badges } from './icons'

const MOD = isMac ? '⌘' : 'Ctrl+'
const ORDER: Bucket[] = ['needs', 'working', 'open', 'parked', 'done']

/** Re-renders once a minute so relative times stay honest. */
export function useNow(): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 60_000)
    return () => clearInterval(timer)
  }, [])
  return now
}

/** How much you are carrying in your head right now, in Weinberg's terms. */
export function LoadMeter(): React.JSX.Element {
  const threads = useStore((s) => s.threads)
  const open = Object.values(threads).filter((t) => t.state === 'open').length
  const loss = weinbergLoss(open)
  const level = loadLevel(open)
  // No limit: the colour says how heavy it is. Three cells are always drawn, the comfortable range.
  const cells = Math.max(3, open)
  return (
    <div className={`load load-${level}`} title="Gerald Weinberg's estimate of time lost to context switching, by number of things in progress.">
      <div className="load-row">
        <span className="load-count">
          {open} open {open === 1 ? 'thread' : 'threads'}
        </span>
      </div>
      <div className="load-bar" aria-hidden="true">
        {Array.from({ length: cells }, (_, i) => (
          <span key={i} className={`load-cell ${i < open ? 'on' : ''}`} />
        ))}
      </div>
      <div className="load-note">
        {open <= 1
          ? 'Full attention. No switching cost.'
          : `About ${loss}% of your day goes to switching.`}
      </div>
    </div>
  )
}

function subline(thread: Thread): string {
  if (thread.run === 'blocked' && thread.pending) {
    if (thread.pending.kind === 'question') return 'Has a question for you'
    if (thread.pending.kind === 'plan') return 'Plan ready for review'
    if (thread.pending.kind === 'signin') return `${thread.pending.toolName} asks you to sign in`
    return `Permission: ${thread.pending.title || describeTool(thread.pending.toolName, thread.pending.input)}`
  }
  if (thread.run === 'error') return thread.lastError || 'Stopped on an error'
  if (thread.run === 'working') return thread.activity || 'Working…'
  if (thread.state === 'parked' && thread.note.trim()) return `Note: ${thread.note.trim()}`
  return thread.recap?.next || thread.recap?.summary || thread.lastError || thread.goal
}

function ThreadRow({ thread, now }: { thread: Thread; now: number }): React.JSX.Element {
  const selected = useStore((s) => s.selectedId === thread.id)
  const all = useStore((s) => s.threads)
  const overlaps = useMemo(() => overlapsFor(thread, Object.values(all)), [thread, all])
  const beside = useStore((s) => s.selectedId !== thread.id && Boolean(s.split?.includes(thread.id)))
  const bucket = bucketOf(thread)
  return (
    <button
      className={`row ${selected ? 'selected' : ''} ${beside ? 'beside' : ''}`}
      title={`${navigator.platform.startsWith('Mac') ? '⌘' : 'Ctrl'}+click to open beside the current thread`}
      onClick={(e) => {
        const { select, openBeside } = useStore.getState()
        if (e.ctrlKey || e.metaKey) openBeside(thread.id)
        else select(thread.id)
      }}
    >
      <span className={`dot dot-${bucket} ${thread.run === 'error' ? 'dot-error' : ''}`} />
      <span className="row-body">
        <span className="row-title">{thread.title}</span>
        <span className="row-sub">{subline(thread)}</span>
        <span className="row-meta">
          {thread.ticket && <span className="ticket-key">{thread.ticket}</span>}
          <Badges badges={thread.badges} />
          <span className="row-repos">{repoLabel(thread)}</span>
          <span>·</span>
          <span>{ago(thread.updatedAt, now)}</span>
          {thread.queue.length > 0 && <span title="Messages waiting to be sent">· {thread.queue.length} queued</span>}
          {overlaps.length > 0 && (
            <span className="row-overlap" title={`Also being changed by: ${[...new Set(overlaps.flatMap((o) => o.others.map((t) => t.title)))].join(', ')}`}>
              ⚠ overlap
            </span>
          )}
        </span>
      </span>
    </button>
  )
}

export function Sidebar(): React.JSX.Element {
  const threads = useStore((s) => s.threads)
  const selectedId = useStore((s) => s.selectedId)
  const [showDone, setShowDone] = useState(false)
  const now = useNow()

  const groups = useMemo(() => {
    const map: Record<Bucket, Thread[]> = { needs: [], working: [], open: [], parked: [], done: [] }
    for (const thread of sortByRecent(Object.values(threads))) map[bucketOf(thread)].push(thread)
    return map
  }, [threads])

  const { select, setDialog } = useStore.getState()

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-name">AIDE</span>
        <button className="icon-btn" title={`Settings (${MOD},)`} onClick={() => setDialog('settings')}>
          ⚙
        </button>
      </div>

      <LoadMeter />

      <div className="side-actions">
        <button className="btn primary grow" onClick={() => setDialog('new-thread')}>
          New thread <kbd>{MOD}N</kbd>
        </button>
      </div>
      <div className="side-actions">
        <button className={`btn ghost grow ${selectedId ? '' : 'active'}`} onClick={() => select(null)}>
          Where was I? <kbd>{MOD}O</kbd>
        </button>
        <button className="btn ghost" title="Switch thread" onClick={() => setDialog('switcher')}>
          <kbd>{MOD}K</kbd>
        </button>
      </div>

      <nav className="threads">
        {ORDER.map((bucket) => {
          const list = groups[bucket]
          if (!list.length) return null
          const collapsed = bucket === 'done' && !showDone
          return (
            <section key={bucket} className={`group group-${bucket}`}>
              <h3
                className={bucket === 'done' ? 'clickable' : ''}
                onClick={bucket === 'done' ? () => setShowDone((v) => !v) : undefined}
              >
                {BUCKET_LABEL[bucket]}
                <span className="count">{list.length}</span>
                {bucket === 'done' && <span className="chev">{collapsed ? '▸' : '▾'}</span>}
                {bucket === 'needs' && <kbd className="hint">{MOD}J</kbd>}
              </h3>
              {!collapsed && list.map((thread) => <ThreadRow key={thread.id} thread={thread} now={now} />)}
            </section>
          )
        })}
        {Object.keys(threads).length === 0 && (
          <p className="empty-side">No threads yet. Each task you give an agent becomes a thread that remembers its own context.</p>
        )}
      </nav>
    </aside>
  )
}
