import { useEffect, useMemo, useState } from 'react'
import type { Project, Thread, UsageLimit } from '../../../shared/types'
import { projectSubtree, ticketOf } from '../../../shared/types'
import { describeTool } from '../../../shared/tools'
import { api, attempt, isMac, useStore } from '../store'
import { ago, BUCKET_LABEL, bucketOf, loadLevel, loadNote, overlapsFor, placeLabel, repoNames, resetsIn, sortByRecent, usageLevel, type Bucket } from '../util'
import { Badges, Icon, StateIcon, ThreadKey } from './icons'

const MOD = isMac ? '⌘' : 'Ctrl+'
const ORDER: Bucket[] = ['needs', 'working', 'open', 'parked', 'done']

/** There only when a newer AIDE is waiting: opens what is new, and the way to take it. */
function UpdateButton(): React.JSX.Element | null {
  const update = useStore((s) => s.update)
  if (!update?.can || !update.changes.length) return null
  const count = update.changes.length === 1 ? '1 new change' : `${update.changes.length} new changes`
  return (
    <button className="icon-btn update-btn" title={`A newer AIDE is ready: ${count}`} onClick={() => useStore.getState().setDialog('update')}>
      <Icon name="download" />
    </button>
  )
}

/** What the last update did, said once AIDE is back; a click puts it away. */
function UpdateNote(): React.JSX.Element | null {
  const note = useStore((s) => s.update?.note)
  if (!note) return null
  return (
    <div className={`update-note ${note.ok ? '' : 'failed'}`}>
      <span>{note.text}</span>
      <span className="update-note-actions">
        {!note.ok && (
          <button className="link small" onClick={() => void attempt(api.applyUpdate())}>
            Try again
          </button>
        )}
        <button className="link small" onClick={() => void attempt(api.clearUpdateNote())}>
          Got it
        </button>
      </span>
    </div>
  )
}

/** Re-renders once a minute so relative times stay honest. */
export function useNow(every = 60_000): number {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), every)
    return () => clearInterval(timer)
  }, [every])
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
  const note = loadNote(Object.values(threads))
  return (
    <div className="side-foot">
      <div className={`load-line load-${loadLevel(open)}`} title="The threads you have open, and what they are doing right now.">
        <span className="load-dot" />
        <span className="load-count">
          {open} open {open === 1 ? 'thread' : 'threads'}
        </span>
        {note && <span className="load-note">{note}</span>}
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
  if (thread.background?.length) {
    const more = thread.background.length - 1
    return `In the background: ${thread.background[0].description}${more ? ` and ${more} more` : ''}`
  }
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

/** What is being dragged in the sidebar: a thread into a project, or a project into another. */
const DRAG = 'application/x-aide'

function ThreadRow({ thread, now, depth }: { thread: Thread; now: number; depth?: number }): React.JSX.Element {
  const selected = useStore((s) => s.selectedId === thread.id)
  const all = useStore((s) => s.threads)
  const projects = useStore((s) => s.projects)
  const overlaps = useMemo(() => overlapsFor(thread, Object.values(all)), [thread, all])
  const beside = useStore((s) => s.selectedId !== thread.id && Boolean(s.split?.includes(thread.id)))
  const sub = subline(thread)
  return (
    <button
      className={`row row-${bucketOf(thread)} ${selected ? 'selected' : ''} ${beside ? 'beside' : ''}`}
      style={depth === undefined ? undefined : { paddingLeft: 8 + depth * 14 }}
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DRAG, JSON.stringify({ thread: thread.id }))
        e.dataTransfer.effectAllowed = 'move'
      }}
      title={`${isMac ? '⌘' : 'Ctrl'}+click to open beside the current thread. Drag into a project to move it.`}
      onClick={(e) => {
        const { select, openBeside } = useStore.getState()
        if (e.ctrlKey || e.metaKey) openBeside(thread.id)
        else select(thread.id)
      }}
    >
      <StatusMark thread={thread} />
      <span className="row-body">
        <span className="row-line">
          <span className="row-title">
            <ThreadKey thread={thread} /> {thread.title}
          </span>
          <span className="row-time">{ago(thread.updatedAt, now)}</span>
        </span>
        <span className="row-meta">
          <Badges badges={thread.badges} />
          <span className="row-repos">{depth === undefined ? placeLabel(thread, projects) : repoNames(thread)}</span>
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

const FOLDED = 'aide.folded'
const readFolded = (): string[] => {
  try {
    return JSON.parse(localStorage.getItem(FOLDED) ?? '[]') as string[]
  } catch {
    return []
  }
}

/** Drops a dragged thread or project into a project, or with no target, a project to the top level. */
function drop(e: React.DragEvent, target: string | null): void {
  const raw = e.dataTransfer.getData(DRAG)
  if (!raw) return
  e.preventDefault()
  e.stopPropagation()
  const what = JSON.parse(raw) as { thread?: string; project?: string }
  if (what.thread && target) void attempt(api.moveThread(what.thread, target))
  else if (what.project && what.project !== target) void attempt(api.updateProject(what.project, { parentId: target }))
}

/**
 * One project in the tree: its name, what is going on inside it at a glance,
 * and under it the projects and threads it holds.
 */
function ProjectNode({
  project,
  depth,
  now,
  folded,
  toggle
}: {
  project: Project
  depth: number
  now: number
  folded: string[]
  toggle(id: string): void
}): React.JSX.Element | null {
  const projects = useStore((s) => s.projects)
  const threads = useStore((s) => s.threads)
  const onPage = useStore((s) => s.projectPage === project.id || (s.composing && s.composeIn === project.id))
  const [over, setOver] = useState(false)
  const inside = useMemo(() => projectSubtree(projects, project.id), [projects, project.id])
  const live = Object.values(threads).filter((t) => t.state !== 'done' && inside.has(t.projectId))
  // A level made from a ticket has nothing to show once its work is finished.
  if (project.auto && !live.length) return null
  const own = live
    .filter((t) => t.projectId === project.id)
    .sort((a, b) => ORDER.indexOf(bucketOf(a)) - ORDER.indexOf(bucketOf(b)) || b.updatedAt - a.updatedAt)
  const children = projects.filter((p) => p.parentId === project.id).sort((a, b) => a.createdAt - b.createdAt)
  const isFolded = folded.includes(project.id)
  const needs = live.filter((t) => bucketOf(t) === 'needs').length
  const working = live.filter((t) => bucketOf(t) === 'working').length
  const { openProject, compose } = useStore.getState()
  const ticket = ticketOf(project)
  return (
    <div className="tree-node">
      <div
        className={`tree-item ${onPage ? 'on' : ''} ${over ? 'over' : ''} ${live.length ? '' : 'idle'}`}
        style={{ paddingLeft: 2 + depth * 14 }}
        draggable
        onDragStart={(e) => {
          e.dataTransfer.setData(DRAG, JSON.stringify({ project: project.id }))
          e.dataTransfer.effectAllowed = 'move'
          e.stopPropagation()
        }}
        onDragOver={(e) => {
          if (!e.dataTransfer.types.includes(DRAG)) return
          e.preventDefault()
          setOver(true)
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          setOver(false)
          drop(e, project.id)
        }}
      >
        <button className="tree-chev" title={isFolded ? 'Unfold' : 'Fold'} onClick={() => toggle(project.id)}>
          {isFolded ? '▸' : '▾'}
        </button>
        <button
          className="tree-name"
          title={`${ticket ? `${ticket.key}${ticket.status ? ` (${ticket.status})` : ''}: ` : ''}${project.name}\nOpen this project: its threads and what it configures`}
          onClick={() => openProject(project.id)}
        >
          {ticket?.state && <StateIcon kind="ticket" state={ticket.state} />}
          {ticket && <span className="ticket-key">{ticket.key}</span>}
          <span className="tree-title">{project.name}</span>
        </button>
        {isFolded && working > 0 && <span className="mark mark-working spinner" title={`${working} working`} />}
        {isFolded && needs > 0 && (
          <span className="roll roll-needs" title={`${needs} waiting for you`}>
            {needs}
          </span>
        )}
        {isFolded && live.length > 0 && needs === 0 && <span className="roll">{live.length}</span>}
        <button className="icon-btn tiny tree-add" title={`New thread in ${project.name}`} onClick={() => compose(project.id)}>
          <Icon name="plus" size={13} />
        </button>
      </div>
      {!isFolded && (
        <>
          {children.map((child) => (
            <ProjectNode key={child.id} project={child} depth={depth + 1} now={now} folded={folded} toggle={toggle} />
          ))}
          {own.map((thread) => (
            <ThreadRow key={thread.id} thread={thread} now={now} depth={depth + 1} />
          ))}
        </>
      )}
    </div>
  )
}

/** Threads inside the projects they belong to, to any depth. Finished work goes last. */
function Tree({ now, showDone, setShowDone }: { now: number; showDone: boolean; setShowDone(next: boolean): void }): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const threads = useStore((s) => s.threads)
  const [folded, setFolded] = useState(readFolded)
  const toggle = (id: string): void =>
    setFolded((list) => {
      const next = list.includes(id) ? list.filter((other) => other !== id) : [...list, id]
      localStorage.setItem(FOLDED, JSON.stringify(next))
      return next
    })
  const tops = projects.filter((p) => !p.parentId || !projects.some((other) => other.id === p.parentId)).sort((a, b) => a.createdAt - b.createdAt)
  const all = sortByRecent(Object.values(threads))
  const stray = all.filter((t) => t.state !== 'done' && !projects.some((p) => p.id === t.projectId))
  const done = all.filter((t) => t.state === 'done')
  return (
    <>
      {tops.map((project) => (
        <ProjectNode key={project.id} project={project} depth={0} now={now} folded={folded} toggle={toggle} />
      ))}
      {stray.map((thread) => (
        <ThreadRow key={thread.id} thread={thread} now={now} depth={0} />
      ))}
      {done.length > 0 && (
        <section className="group group-done">
          <h3 className="clickable" onClick={() => setShowDone(!showDone)}>
            <span className="group-label">{BUCKET_LABEL.done}</span>
            <span className="group-count">{done.length}</span>
            <span className="chev">{showDone ? '▾' : '▸'}</span>
          </h3>
          {showDone && done.map((thread) => <ThreadRow key={thread.id} thread={thread} now={now} />)}
        </section>
      )}
    </>
  )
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
    return grouping === 'tree' ? [] : byStatus(sorted)
  }, [threads, grouping])

  const { select, setDialog, compose, setGrouping } = useStore.getState()
  const any = Object.keys(threads).length > 0 || projects.length > 0
  const newProject = async (): Promise<void> => {
    const project = await attempt(api.createProject({}))
    if (project) useStore.getState().openProject(project.id)
  }

  return (
    <aside className="sidebar">
      <div className="brand">
        <span className="brand-name">AIDE</span>
        <UpdateButton />
        <button className="icon-btn" title={`Find a thread or text (${MOD}K)`} onClick={() => setDialog('switcher')}>
          <Icon name="search" />
        </button>
        <button className="icon-btn" title={`Settings (${MOD},)`} onClick={() => setDialog('settings')}>
          <Icon name="gear" />
        </button>
      </div>

      <UpdateNote />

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
          <span>{grouping === 'tree' ? 'Projects' : 'Threads'}</span>
          <span className="grow" />
          {grouping === 'tree' && (
            <button className="icon-btn tiny" title="New project: something you are working on, with its own settings and threads" onClick={() => void newProject()}>
              <Icon name="plus" size={13} />
            </button>
          )}
          <span className="segmented" role="group" aria-label="Group threads by">
            <button className={grouping === 'status' ? 'on' : ''} title="Group by who has to act next" onClick={() => setGrouping('status')}>
              Status
            </button>
            <button className={grouping === 'tree' ? 'on' : ''} title="Threads inside the projects they belong to" onClick={() => setGrouping('tree')}>
              Projects
            </button>
          </span>
        </div>
      )}

      <nav
        className="threads"
        onDragOver={(e) => grouping === 'tree' && e.dataTransfer.types.includes(DRAG) && e.preventDefault()}
        onDrop={(e) => grouping === 'tree' && drop(e, null)}
      >
        {grouping === 'tree' && <Tree now={now} showDone={showDone} setShowDone={setShowDone} />}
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
                  <ThreadRow key={thread.id} thread={thread} now={now} />
                ))}
            </section>
          )
        })}
        {!any && <p className="empty-side">Nothing yet. A project is something you are working on; each task you give an agent in it becomes a thread.</p>}
      </nav>

      <Foot now={now} />
    </aside>
  )
}
