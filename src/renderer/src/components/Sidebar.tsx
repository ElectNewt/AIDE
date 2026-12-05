import { useEffect, useMemo, useState } from 'react'
import type { Project, Thread, UsageLimit } from '../../../shared/types'
import { weinbergLoss } from '../../../shared/types'
import { describeTool } from '../../../shared/tools'
import { api, isMac, useStore } from '../store'
import { ago, BUCKET_LABEL, bucketOf, loadLevel, overlapsFor, placeLabel, projectLabel, resetsIn, sortByRecent, usageLevel, type Bucket } from '../util'
import { Badges, Icon } from './icons'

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

/** One usage window of the account as a thin bar: how much is used and when it starts again. */
export function UsageBar({ limit, now, short }: { limit: UsageLimit; now: number; short?: boolean }): React.JSX.Element {
  const label = short ? (limit.kind === 'session' ? '5h' : limit.kind === 'weekly' ? 'Week' : limit.label.replace('Weekly, ', '')) : limit.label
  const reset = limit.resetsAt ? resetsIn(limit.resetsAt, now) : ''
  return (
    <div
      className={`usage usage-${usageLevel(limit.percent)}`}
      title={`${limit.label}: ${limit.percent}% used${reset ? `. Starts again ${reset}.` : '.'}`}
    >
      <span className="usage-label">{label}</span>
      <span className="usage-track">
        <span className="usage-fill" style={{ width: `${Math.min(100, limit.percent)}%` }} />
      </span>
      <span className="usage-value">{limit.percent}%</span>
      {reset && <span className="usage-reset">{reset}</span>}
    </div>
  )
}

/** The foot of the sidebar: how much you are carrying, and how much of your Claude plan is used. */
function Foot({ now }: { now: number }): React.JSX.Element {
  const threads = useStore((s) => s.threads)
  const usage = useStore((s) => s.usage)
  const open = Object.values(threads).filter((t) => t.state === 'open').length
  const loss = weinbergLoss(open)
  return (
    <div className="side-foot">
      <div
        className={`load-line load-${loadLevel(open)}`}
        title="Gerald Weinberg's estimate of the time lost to context switching, by number of things in progress."
      >
        <span className="load-dot" />
        <span className="load-count">
          {open} open {open === 1 ? 'thread' : 'threads'}
        </span>
        {open > 1 && <span className="load-note">~{loss}% lost to switching</span>}
      </div>
      {usage && usage.limits.length > 0 && (
        <button className="usage-box" title="Your Claude plan. Click to read it again." onClick={() => void api.refreshUsage().catch(() => undefined)}>
          {usage.limits
            .filter((limit) => limit.kind !== 'model')
            .map((limit) => (
              <UsageBar key={limit.label} limit={limit} now={now} short />
            ))}
        </button>
      )}
    </div>
  )
}

/** What a thread wants from you or is doing, when that is worth a line of its own. */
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
  if (thread.unread) return thread.recap?.next || 'Finished its turn'
  return ''
}

/** The mark in front of a thread: its state by shape and colour. */
export function StatusMark({ thread }: { thread: Thread }): React.JSX.Element {
  const bucket = bucketOf(thread)
  if (thread.run === 'working') return <span className="mark mark-working spinner" />
  if (bucket === 'done') {
    return (
      <span className="mark mark-done">
        <Icon name="check" size={12} />
      </span>
    )
  }
  return <span className={`mark dot dot-${bucket} ${thread.run === 'error' ? 'dot-error' : ''}`} />
}

function ThreadRow({ thread, now, showTicket }: { thread: Thread; now: number; showTicket: boolean }): React.JSX.Element {
  const selected = useStore((s) => s.selectedId === thread.id)
  const all = useStore((s) => s.threads)
  const projects = useStore((s) => s.projects)
  const overlaps = useMemo(() => overlapsFor(thread, Object.values(all)), [thread, all])
  const beside = useStore((s) => s.selectedId !== thread.id && Boolean(s.split?.includes(thread.id)))
  const sub = subline(thread)
  return (
    <button
      className={`row row-${bucketOf(thread)} ${selected ? 'selected' : ''} ${beside ? 'beside' : ''}`}
      title={`${isMac ? '⌘' : 'Ctrl'}+click to open beside the current thread`}
      onClick={(e) => {
        const { select, openBeside } = useStore.getState()
        if (e.ctrlKey || e.metaKey) openBeside(thread.id)
        else select(thread.id)
      }}
    >
      <StatusMark thread={thread} />
      <span className="row-body">
        <span className="row-line">
          <span className="row-title">{thread.title}</span>
          <span className="row-time">{ago(thread.updatedAt, now)}</span>
        </span>
        <span className="row-meta">
          {showTicket && thread.ticket && <span className="ticket-key">{thread.ticket}</span>}
          <Badges badges={thread.badges} />
          <span className="row-repos">{placeLabel(thread, projects)}</span>
          {thread.queue.length > 0 && <span title="Messages waiting to be sent">{thread.queue.length} queued</span>}
          {overlaps.length > 0 && (
            <span
              className="row-overlap"
              title={`Also being changed by: ${[...new Set(overlaps.flatMap((o) => o.others.map((t) => t.title)))].join(', ')}`}
            >
              overlap
            </span>
          )}
        </span>
        {sub && <span className="row-sub">{sub}</span>}
      </span>
    </button>
  )
}

interface Section {
  key: string
  label: string
  detail?: string
  tone?: Bucket
  threads: Thread[]
}

/** By who has to act next. */
function byStatus(threads: Thread[]): Section[] {
  const map: Record<Bucket, Thread[]> = { needs: [], working: [], open: [], parked: [], done: [] }
  for (const thread of threads) map[bucketOf(thread)].push(thread)
  return ORDER.filter((bucket) => map[bucket].length).map((bucket) => ({
    key: bucket,
    label: BUCKET_LABEL[bucket],
    tone: bucket,
    threads: map[bucket]
  }))
}

/** By what the work belongs to: its ticket, or without one its project. Finished work goes last. */
function byFeature(threads: Thread[], projects: Project[]): Section[] {
  const sections = new Map<string, Section>()
  const done: Thread[] = []
  for (const thread of threads) {
    if (thread.state === 'done') {
      done.push(thread)
      continue
    }
    const project = projectLabel(thread, projects)
    const key = thread.ticket || `project:${project}`
    let section = sections.get(key)
    if (!section) {
      section = { key, label: thread.ticket || project, threads: [] }
      sections.set(key, section)
    }
    section.detail ??= thread.ticket ? thread.ticketTitle : undefined
    section.threads.push(thread)
  }
  const out = [...sections.values()]
  // Within a feature, what needs you comes first.
  for (const section of out) {
    section.threads.sort((a, b) => ORDER.indexOf(bucketOf(a)) - ORDER.indexOf(bucketOf(b)) || b.updatedAt - a.updatedAt)
  }
  if (done.length) out.push({ key: 'done', label: BUCKET_LABEL.done, tone: 'done', threads: done })
  return out
}

export function Sidebar(): React.JSX.Element {
  const threads = useStore((s) => s.threads)
  const selectedId = useStore((s) => s.selectedId)
  const composing = useStore((s) => s.composing)
  const grouping = useStore((s) => s.grouping)
  const projects = useStore((s) => s.projects)
  const [showDone, setShowDone] = useState(false)
  const now = useNow()

  const sections = useMemo(() => {
    const sorted = sortByRecent(Object.values(threads))
    return grouping === 'feature' ? byFeature(sorted, projects) : byStatus(sorted)
  }, [threads, grouping, projects])

  const { select, setDialog, compose, setGrouping } = useStore.getState()
  const any = Object.keys(threads).length > 0

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-name">AIDE</span>
        <button className="icon-btn" title={`Find a thread or text (${MOD}K)`} onClick={() => setDialog('switcher')}>
          <Icon name="search" />
        </button>
        <button className="icon-btn" title={`Settings (${MOD},)`} onClick={() => setDialog('settings')}>
          <Icon name="gear" />
        </button>
      </div>

      <div className="side-nav">
        <button className={`nav-btn ${composing ? 'on' : ''}`} onClick={() => compose()}>
          <Icon name="plus" />
          <span>New thread</span>
          <kbd>{MOD}N</kbd>
        </button>
        <button className={`nav-btn ${!selectedId && !composing ? 'on' : ''}`} onClick={() => select(null)}>
          <Icon name="home" />
          <span>Where was I?</span>
          <kbd>{MOD}O</kbd>
        </button>
      </div>

      {any && (
        <div className="side-head">
          <span>Threads</span>
          <span className="segmented" role="group" aria-label="Group threads by">
            <button className={grouping === 'status' ? 'on' : ''} title="Group by who has to act next" onClick={() => setGrouping('status')}>
              Status
            </button>
            <button
              className={grouping === 'feature' ? 'on' : ''}
              title="Group by ticket, or by project for work without one"
              onClick={() => setGrouping('feature')}
            >
              Feature
            </button>
          </span>
        </div>
      )}

      <nav className="threads">
        {sections.map((section) => {
          const isDone = section.key === 'done'
          const collapsed = isDone && !showDone
          return (
            <section key={section.key} className={`group ${section.tone ? `group-${section.tone}` : 'group-feature'}`}>
              <h3 className={isDone ? 'clickable' : ''} onClick={isDone ? () => setShowDone((v) => !v) : undefined} title={section.detail}>
                <span className="group-label">{section.label}</span>
                {section.detail && <span className="group-detail">{section.detail}</span>}
                <span className="group-count">{section.threads.length}</span>
                {isDone && <span className="chev">{collapsed ? '▸' : '▾'}</span>}
                {section.key === 'needs' && <kbd className="hint">{MOD}J</kbd>}
              </h3>
              {!collapsed &&
                section.threads.map((thread) => (
                  <ThreadRow key={thread.id} thread={thread} now={now} showTicket={grouping === 'status' || isDone} />
                ))}
            </section>
          )
        })}
        {!any && <p className="empty-side">No threads yet. Each task you give an agent becomes a thread that remembers its own context.</p>}
      </nav>

      <Foot now={now} />
    </aside>
  )
}
