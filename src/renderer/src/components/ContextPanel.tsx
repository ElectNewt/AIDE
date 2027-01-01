import { useEffect, useMemo, useRef, useState } from 'react'
import type { FileChange, LinkGroup, LinkItem, PlacedPiece, PrDetails, Skill, Thread, ThreadRepo, TicketPreview } from '../../../shared/types'
import { allowedLabel, CACHE_1H, orderPrs, pluginNeeds, projectChain } from '../../../shared/types'
import { api, attempt, errorText, useStore } from '../store'
import { ago, countdown, filterMcp, fullTitle, modelName, overlapsFor, plainError, shownEffort, tokens, usageLevel } from '../util'
import { Icon, Ring, StateIcon } from './icons'
import { dragHandle, DropSlot, PluginFrame, PluginNeeds, useDrop, usePieces } from './PluginTabs'
import type { Place } from './PluginTabs'
import { UsageBar, useNow } from './Sidebar'
import { TicketText } from './TicketText'

const STATUS_MARK: Record<FileChange['status'], string> = {
  added: 'A',
  untracked: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R'
}

const NO_GROUPS: LinkGroup[] = []

const PROVIDER: Record<string, string> = {
  bedrock: 'Amazon Bedrock',
  mantle: 'Amazon Bedrock',
  anthropicAws: 'Claude Platform on AWS',
  vertex: 'Google Vertex AI',
  anthropicGoogleCloud: 'Claude on Google Cloud',
  foundry: 'Microsoft Foundry',
  gateway: 'Gateway'
}

/** Remembers whether a section of the side panel is unfolded, across threads and restarts. */
function useFold(name: string, initially = false): [boolean, () => void, (open: boolean) => void] {
  const key = `aide.fold.${name}`
  const [open, setOpen] = useState(() => {
    const saved = localStorage.getItem(key)
    return saved === null ? initially : saved === '1'
  })
  const toggle = (): void =>
    setOpen((was) => {
      localStorage.setItem(key, was ? '0' : '1')
      return !was
    })
  const set = (now: boolean): void => {
    localStorage.setItem(key, now ? '1' : '0')
    setOpen(now)
  }
  return [open, toggle, set]
}

/** A section's heading. Click it to fold the section away; what is passed as `after` stays at the right. */
function Head({
  open,
  toggle,
  children,
  after,
  handle
}: {
  open: boolean
  toggle: () => void
  children: React.ReactNode
  after?: React.ReactNode
  /** For a section that can be dragged somewhere else: what makes its heading the handle. */
  handle?: ReturnType<typeof dragHandle>
}): React.JSX.Element {
  return (
    <h4 className={handle ? 'movable' : undefined} title={handle ? 'Drag it to put this section somewhere else' : undefined} {...handle}>
      <span className="clickable" role="button" aria-expanded={open} title={open ? 'Fold away' : 'Show'} onClick={toggle}>
        {children}
        <span className="chev">{open ? '▾' : '▸'}</span>
      </span>
      {after}
      {handle && (
        <span className="grip" aria-hidden>
          ⠿
        </span>
      )}
    </h4>
  )
}

// Not under "aide.fold.", where the sections keep theirs.
const FOLDED_REPOS = 'aide.folded.repos'
const OPEN_PRS = 'aide.open.prs'
const savedIds = (key: string): string[] => {
  try {
    const saved = JSON.parse(localStorage.getItem(key) ?? '[]') as unknown
    return Array.isArray(saved) ? saved.filter((id): id is string => typeof id === 'string') : []
  } catch {
    return []
  }
}

function useSavedId(key: string, id: string): [boolean, () => void] {
  const [, redraw] = useState(0)
  const saved = savedIds(key).includes(id)
  const toggle = (): void => {
    const rest = savedIds(key).filter((other) => other !== id)
    // The newest few hundred are plenty; threads that are long gone drop off the front.
    localStorage.setItem(key, JSON.stringify((saved ? rest : [...rest, id]).slice(-400)))
    redraw((n) => n + 1)
  }
  return [saved, toggle]
}

/** Whether you folded one repository of one thread down to its name; remembered across restarts. */
function useRepoFold(id: string): [boolean, () => void] {
  return useSavedId(FOLDED_REPOS, id)
}

/* ---------- feature: the ticket this thread works on ---------- */

function TicketPeek({ item }: { item: LinkItem }): React.JSX.Element {
  const [read, setRead] = useState<{ found?: TicketPreview; error?: string } | null>(null)
  useEffect(() => {
    let live = true
    setRead(null)
    api.lookupTicket(item.label).then(
      (found) => live && setRead({ found }),
      (err: unknown) => live && setRead({ error: plainError(err) })
    )
    return () => {
      live = false
    }
  }, [item.label])
  const text = read?.found?.description.trim()
  return (
    <div className="ticket-peek">
      {text ? (
        <TicketText text={text} />
      ) : read?.error ? (
        <p className="muted small">Could not read it just now: {read.error}</p>
      ) : read ? (
        <p className="muted small">It has no description.</p>
      ) : (
        <p className="muted small">Reading it…</p>
      )}
      <button className="link small" onClick={() => void attempt(api.openExternal(item.url))}>
        Open in the browser
      </button>
    </div>
  )
}

function TicketRow({ item, small }: { item: LinkItem; small?: boolean }): React.JSX.Element {
  const readable = item.id.startsWith('jira:')
  const [open, setOpen] = useState(false)
  return (
    <>
      <button
        className={`ticket-row ${small ? 'small' : ''} ${item.state ? `state-${item.state}` : ''} ${open ? 'open' : ''}`}
        title={readable ? (open ? 'Fold the ticket away' : `Show ${item.label} here`) : `Open ${item.label} in the browser`}
        aria-expanded={readable ? open : undefined}
        onClick={() => (readable ? setOpen((was) => !was) : void attempt(api.openExternal(item.url)))}
      >
        <span className="ticket-line">
          {item.kind && item.state && <StateIcon kind={item.kind} state={item.state} />}
          {small && <span className="link-relation">{item.relation}</span>}
          <span className="ticket-key">{item.label}</span>
          {item.status && <span className={`pill ${item.state ? `state-pill state-${item.state}` : ''}`}>{item.status}</span>}
        </span>
        <span className="ticket-title">{item.title}</span>
        {!small && item.meta && <span className="link-meta">{item.meta}</span>}
      </button>
      {open && <TicketPeek item={item} />}
    </>
  )
}

/** What this thread is for: its ticket, and the parent that says why the ticket exists. */
function Feature({ thread, groups, loaded }: { thread: Thread; groups: LinkGroup[]; loaded: boolean }): React.JSX.Element | null {
  const tickets = useStore((s) => s.settings.jira.enabled)
  const [editing, setEditing] = useState<string | null>(null)
  const [open, toggle] = useFold('feature', true)
  if (!tickets && !thread.ticket && !thread.issue) return null
  // The GitHub issue this thread was started from, shown the way a ticket is.
  const issue: LinkItem | undefined = thread.issue && {
    id: thread.issue.url,
    kind: 'ticket',
    relation: 'Issue',
    label: `${thread.issue.repo}#${thread.issue.number}`,
    title: thread.issue.title ?? '',
    url: thread.issue.url,
    state: thread.issue.state === 'closed' ? 'done' : thread.issue.state === 'open' ? 'todo' : undefined,
    status: thread.issue.state === 'closed' ? 'Closed' : thread.issue.state === 'open' ? 'Open' : undefined
  }

  const group = groups.find((g) => g.integration === 'jira')
  const ticket = group?.items.find((item) => item.relation === 'Ticket')
  const others = group?.items.filter((item) => item !== ticket) ?? []

  const save = (): void => {
    const value = (editing ?? '').trim().toUpperCase()
    setEditing(null)
    if (value !== thread.ticket) void attempt(api.updateThread(thread.id, { ticket: value }))
  }

  return (
    <section className="panel-section">
      <Head
        open={open}
        toggle={toggle}
        after={
          open &&
          tickets &&
          editing === null && (
            <button className="link" onClick={() => setEditing(thread.ticket)}>
              {thread.ticket ? 'Change' : 'Link a ticket'}
            </button>
          )
        }
      >
        Feature
        {!open && (thread.ticket || issue) && <span className="ticket-key">{thread.ticket || issue?.label}</span>}
      </Head>
      {open && (
        <>
          {editing !== null && (
            <input
              className="input"
              autoFocus
              value={editing}
              placeholder="Ticket key, e.g. SHOP-482. Empty to unlink"
              spellCheck={false}
              onChange={(e) => setEditing(e.target.value)}
              onBlur={save}
              onKeyDown={(e) => {
                if (e.key === 'Enter') e.currentTarget.blur()
                if (e.key === 'Escape') {
                  e.stopPropagation()
                  setEditing(null)
                }
              }}
            />
          )}
          {issue && <TicketRow item={issue} />}
          {ticket ? (
            <TicketRow key={ticket.id} item={ticket} />
          ) : thread.ticket ? (
            <div className="ticket-row plain">
              <span className="ticket-line">
                <span className="ticket-key">{thread.ticket}</span>
              </span>
              {thread.ticketTitle && <span className="ticket-title">{thread.ticketTitle}</span>}
              {tickets && !loaded && <span className="link-meta">Reading the ticket…</span>}
            </div>
          ) : (
            editing === null &&
            !issue && (
              <p className="muted small">
                No ticket. One links itself when its key is in your first message or in the branch name.
              </p>
            )
          )}
          {others.map((item) => (
            <TicketRow key={item.id} item={item} small />
          ))}
          {group?.error && <p className="link-error">{group.error}</p>}
        </>
      )}
    </section>
  )
}

/* ---------- plugins: sections of your own, each where its plugin puts it ---------- */

/**
 * One section a plugin adds, to a thread's side panel or to a project's page:
 * a small page of the plugin's own, or the rows its command printed.
 */
export function PieceSection({
  at,
  entry,
  all,
  group
}: {
  at: Place
  entry: PlacedPiece
  /** Every section shown here, in order: what this one can be dragged among. */
  all: PlacedPiece[]
  group?: LinkGroup
}): React.JSX.Element {
  const [open, toggle] = useFold(`plugin:${entry.key}`, true)
  const drop = useDrop(all, entry.piece.spot, entry.key)
  // A plugin that lacks something it needs says what, where its section would be.
  const needs = pluginNeeds(entry.plugin).length > 0
  const items = needs ? [] : (group?.items ?? [])
  return (
    <section className={`panel-section ${entry.piece.page ? 'framed' : ''} ${drop.over ? (drop.after ? 'drop-after' : 'drop-before') : ''}`} {...drop.handlers}>
      <Head open={open} toggle={toggle} handle={dragHandle(entry)}>
        {entry.piece.title}
        {items.length > 0 && <span className="count">{items.length}</span>}
      </Head>
      {open && needs && <PluginNeeds plugin={entry.plugin} />}
      {open && !needs && entry.piece.page && <PluginFrame at={at} entry={entry} />}
      {open && !needs && !entry.piece.page && (
        <>
          {items.map((item) => {
            const body = (
              <>
                <span className="ticket-line">
                  {item.label && <span className="ticket-key">{item.label}</span>}
                  {item.status && <span className={`pill tone-${item.tone ?? 'neutral'}`}>{item.status}</span>}
                </span>
                {item.title && <span className="ticket-title">{item.title}</span>}
                {item.meta && <span className="link-meta">{item.meta}</span>}
              </>
            )
            return item.url ? (
              <button key={item.id} className="ticket-row small" title="Open it in the browser" onClick={() => void attempt(api.openExternal(item.url))}>
                {body}
              </button>
            ) : (
              <div key={item.id} className="ticket-row small plain">
                {body}
              </div>
            )
          })}
          {group && !items.length && !group.error && <p className="muted small">Nothing to show here.</p>}
          {group?.error && <p className="link-error">{group.error}</p>}
        </>
      )}
    </section>
  )
}

/* ---------- projects: each repository with its branch, pull request and changed files ---------- */

function PrRow({ thread, item, onDetach }: { thread: Thread; item: LinkItem; onDetach?: () => void }): React.JSX.Element {
  const [open, toggle] = useSavedId(OPEN_PRS, `${thread.id}:${item.url}`)
  const [details, setDetails] = useState<PrDetails | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    if (!open) {
      return
    }
    let current = true
    setError(null)
    api.getPrDetails(thread.id, item.url).then(
      (found) => current && setDetails(found),
      (err: unknown) => current && setError(errorText(err))
    )
    return () => {
      current = false
    }
  }, [open, thread.id, item.url, item.headSha])

  const openInBrowser = (url: string): void => void attempt(api.openExternal(url))
  const hidden = details ? details.changedFiles - details.files.length : 0
  return (
    <div className={`pr-row ${open ? 'open' : ''} ${item.state ? `state-${item.state}` : ''}`}>
      <div className="pr-line">
        <button
          className="pr-main"
          aria-expanded={open}
          title={open ? `Fold ${item.label}` : `Show the branch and files of ${item.label}`}
          onClick={toggle}
        >
          <span className="ticket-line">
            <span className="chev">{open ? '▾' : '▸'}</span>
            {item.kind && item.state && <StateIcon kind={item.kind} state={item.state} />}
            <span className="ticket-key">{item.label}</span>
            {item.status && <span className={`pill ${item.state ? `state-pill state-${item.state}` : ''}`}>{item.status}</span>}
            {item.facts?.map((fact) => (
              <span key={fact.label} className={`fact tone-${fact.tone}`}>
                {fact.label}
              </span>
            ))}
          </span>
          <span className="pr-title">{item.title}</span>
        </button>
        <button className="icon-btn tiny" title={`Open ${item.label} in the browser`} onClick={() => openInBrowser(item.url)}>
          <Icon name="external" size={12} />
        </button>
        {onDetach && (
          <button className="icon-btn tiny" title="Detach from this thread" onClick={onDetach}>
            <Icon name="close" size={12} />
          </button>
        )}
      </div>
      {open && (
        <div className="pr-body">
          {error && <p className="link-error">{error}</p>}
          {!error && !details && (
            <p className="muted small pr-loading">
              <span className="spinner" /> Reading the pull request
            </p>
          )}
          {details && (
            <>
              <div className="repo-branch" title={`${details.head} into ${details.base}`}>
                <Icon name="branch" size={13} />
                <span className="mono">{details.head}</span>
                <span className="muted">→</span>
                <span className="mono">{details.base}</span>
                {details.author && <span className="muted pr-author">{details.author}</span>}
              </div>
              <FileRows
                rows={details.files.map((file) => ({
                  key: file.path,
                  path: file.path,
                  status: file.status,
                  added: file.added,
                  removed: file.removed,
                  title: `${file.path}. Opens its diff on GitHub`,
                  onClick: () => openInBrowser(file.url)
                }))}
              />
              {details.files.length === 0 && <p className="muted small repo-empty">No files changed.</p>}
              {hidden > 0 && (
                <button className="link small files-more" onClick={() => openInBrowser(`${item.url}/files`)}>
                  {hidden} more on GitHub
                </button>
              )}
            </>
          )}
        </div>
      )}
    </div>
  )
}

/** A list longer than this shows its first files and a line to show the rest. */
const MANY_FILES = 12

interface FileRow {
  key: string
  path: string
  status: FileChange['status']
  added?: number
  removed?: number
  title: string
  on?: boolean
  onClick: () => void
}

function FileRows({ rows }: { rows: FileRow[] }): React.JSX.Element {
  const [all, setAll] = useState(false)
  // Not worth hiding two files behind a click.
  const long = rows.length > MANY_FILES + 2
  const shown = long && !all ? rows.slice(0, MANY_FILES) : rows
  return (
    <ul className="files">
      {shown.map((row) => (
        <li key={row.key}>
          <button className={`file ${row.on ? 'on' : ''}`} title={row.title} onClick={row.onClick}>
            <span className={`file-mark mark-${row.status}`}>{STATUS_MARK[row.status]}</span>
            <span className="file-path">{row.path}</span>
            {row.added !== undefined && <span className="add">+{row.added}</span>}
            {row.removed !== undefined && <span className="del">−{row.removed}</span>}
          </button>
        </li>
      ))}
      {long && (
        <li>
          <button className="link small files-more" onClick={() => setAll((v) => !v)}>
            {all ? 'Show fewer' : `Show ${rows.length - shown.length} more`}
          </button>
        </li>
      )}
    </ul>
  )
}

function FileList({ changes }: { changes: FileChange[] }): React.JSX.Element {
  const openFile = useStore((s) => s.openFile)
  return (
    <FileRows
      rows={changes.map((change) => ({
        key: change.repoId + change.path,
        path: change.path,
        status: change.status,
        added: change.added,
        removed: change.removed,
        title: change.path,
        on: openFile?.repoId === change.repoId && openFile.path === change.path,
        onClick: () => useStore.getState().setOpenFile({ repoId: change.repoId, path: change.path })
      }))}
    />
  )
}

function RepoBlock({
  thread,
  repo,
  changes,
  prs
}: {
  thread: Thread
  repo: ThreadRepo
  changes: FileChange[] | null
  prs: LinkItem[]
}): React.JSX.Element {
  const added = (changes ?? []).reduce((sum, change) => sum + (change.added ?? 0), 0)
  const removed = (changes ?? []).reduce((sum, change) => sum + (change.removed ?? 0), 0)
  const [folded, toggle] = useRepoFold(`${thread.id}:${repo.repoId}`)
  return (
    <div className={`repo-block ${folded ? 'folded' : ''}`}>
      <div className="repo-head">
        <button
          className="repo-fold"
          aria-expanded={!folded}
          title={folded ? `Show the branch, pull request and files of ${repo.name}` : `Fold ${repo.name} away`}
          onClick={toggle}
        >
          <span className="chev">{folded ? '▸' : '▾'}</span>
          <span className="repo-name">{repo.name}</span>
        </button>
        {repo.preparing && (
          <span className="repo-prep" title={`Setting up this worktree: ${repo.preparing}`}>
            <span className="spinner" /> preparing
          </span>
        )}
        {repo.setupFailed && !repo.preparing && (
          <span className="repo-prep failed" title={repo.setupFailed}>
            setup failed
          </span>
        )}
        {folded &&
          prs.map(
            (item) =>
              item.kind &&
              item.state && (
                <button
                  key={item.id}
                  className="icon-btn tiny pr-open"
                  title={`${item.label} · ${item.status ?? item.state}. Click to open it in the browser`}
                  onClick={() => void attempt(api.openExternal(item.url))}
                >
                  <StateIcon kind={item.kind} state={item.state} />
                </button>
              )
          )}
        {changes && changes.length > 0 && (
          <span className="repo-stat">
            {changes.length} {changes.length === 1 ? 'file' : 'files'}
            {added > 0 && <span className="add"> +{added}</span>}
            {removed > 0 && <span className="del"> −{removed}</span>}
          </span>
        )}
        <span className="repo-tools">
          <button className="icon-btn tiny" title="Open in your editor" onClick={() => void attempt(api.openInEditor(thread.id, repo.repoId))}>
            <Icon name="external" size={13} />
          </button>
          <button className="icon-btn tiny" title="Show the folder" onClick={() => void attempt(api.revealThread(thread.id, repo.repoId))}>
            <Icon name="folder" size={13} />
          </button>
        </span>
      </div>
      {!folded && (
        <>
          <div className="repo-branch" title={repo.isolated ? `Own worktree: ${repo.cwd}` : `Works in the project folder itself: ${repo.cwd}`}>
            <Icon name="branch" size={13} />
            <span className="mono">{repo.branch ?? 'no git'}</span>
            {!repo.isolated && repo.branch && <span className="muted">shared folder</span>}
          </div>
          {prs.map((item) => (
            <PrRow
              key={item.id}
              thread={thread}
              item={item}
              onDetach={item.removable ? () => void attempt(api.linkPr(thread.id, item.url, false)) : undefined}
            />
          ))}
          {prs.length > 0 && changes && changes.length > 0 && <p className="muted small files-head">In this worktree</p>}
          {changes && changes.length > 0 ? <FileList changes={changes} /> : <p className="muted small repo-empty">{changes ? 'No changes yet.' : ''}</p>}
        </>
      )}
    </div>
  )
}

/** Only what this thread changed, repository by repository, with the branch and pull request of each. */
function Projects({ thread, groups }: { thread: Thread; groups: LinkGroup[] }): React.JSX.Element {
  const github = useStore((s) => s.settings.github.enabled)
  const projects = useStore((s) => s.projects)
  const repos = useStore((s) => s.repos)
  const [changes, setChanges] = useState<FileChange[] | null>(null)
  const [attaching, setAttaching] = useState<string | null>(null)
  const [open, toggle] = useFold('repos', true)
  const filesKey = thread.files.map((f) => f.repoId + f.path).join('|')
  // While the agent works, or with a terminal open where you change files yourself, look again every now and then.
  const live = useStore((st) => Boolean(st.terminals[thread.id])) || thread.run === 'working'
  const [tick, setTick] = useState(0)
  const asking = useRef(0)
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => document.hasFocus() && !asking.current && setTick((n) => n + 1), 10_000)
    return () => clearInterval(timer)
  }, [live])

  useEffect(() => {
    let current = true
    asking.current++
    void api
      .getChanges(thread.id)
      .then(
        (list) => current && setChanges(list),
        () => current && setChanges([])
      )
      .finally(() => asking.current--)
    return () => {
      current = false
    }
  }, [thread.id, thread.updatedAt, filesKey, thread.repos.length, tick])

  const pulls = groups.find((g) => g.integration === 'github')
  const allPulls = orderPrs(pulls?.items ?? [])
  const mine = (repo: ThreadRepo): LinkItem[] => allPulls.filter((item) => item.repoId === repo.repoId)
  const elsewhere = allPulls.filter((item) => !thread.repos.some((repo) => repo.repoId === item.repoId))

  const attach = async (): Promise<void> => {
    if (!attaching?.trim()) return setAttaching(null)
    await attempt(api.linkPr(thread.id, attaching, true).then(() => setAttaching(null)))
  }

  // What the thread could still pick up: the repositories of its project and of the projects that one is inside.
  const reach = new Set([...projectChain(projects, thread.projectId).map((p) => p.id), ...thread.projectIds, ...thread.repos.map((repo) => repo.projectId)])
  const rest = repos.filter((repo) => reach.has(repo.projectId) && !thread.repos.some((used) => used.repoId === repo.id))

  // What the thread produced comes first: a pull request, then changes. A checkout with neither goes last.
  const changedIn = (repo: ThreadRepo): boolean => Boolean(changes?.some((change) => change.repoId === repo.repoId))
  const rank = (repo: ThreadRepo): number => (mine(repo).length ? 0 : changedIn(repo) ? 1 : 2)
  const ordered = thread.repos.map((repo, index) => ({ repo, index })).sort((a, b) => rank(a.repo) - rank(b.repo) || a.index - b.index)
  const active = ordered.filter(({ repo }) => rank(repo) < 2).map(({ repo }) => repo)
  const idle = ordered.filter(({ repo }) => rank(repo) === 2).map(({ repo }) => repo)
  const block = (repo: ThreadRepo): React.JSX.Element => (
    <RepoBlock key={repo.repoId} thread={thread} repo={repo} changes={changes ? changes.filter((c) => c.repoId === repo.repoId) : null} prs={mine(repo)} />
  )

  // Folded, the heading still says how much this thread changed.
  const mineOnly = (changes ?? []).filter((change) => thread.repos.some((repo) => repo.repoId === change.repoId))
  const added = mineOnly.reduce((sum, change) => sum + (change.added ?? 0), 0)
  const removed = mineOnly.reduce((sum, change) => sum + (change.removed ?? 0), 0)
  const heading = (
    <Head
      open={open}
      toggle={toggle}
      after={
        !open &&
        mineOnly.length > 0 && (
          <span className="h4-note">
            {mineOnly.length} {mineOnly.length === 1 ? 'file' : 'files'}
            {added > 0 && <span className="add"> +{added}</span>}
            {removed > 0 && <span className="del"> −{removed}</span>}
          </span>
        )
      }
    >
      Repositories
      {thread.repos.length > 1 && <span className="count">{thread.repos.length}</span>}
    </Head>
  )
  if (!open) return <section className="panel-section">{heading}</section>

  return (
    <section className="panel-section">
      {heading}
      {(rest.length > 0 || thread.repos.length !== 1) && (
        <div className="project-head">
          <span className="muted small">
            {thread.repos.length} of {thread.repos.length + rest.length} in use
          </span>
          <span className="grow" />
          {rest.length > 0 && (
            <select
              className="select quiet"
              value=""
              title="Give this thread another repository of its project now. The agent also takes them as it needs them."
              onChange={(e) => e.target.value && void attempt(api.addRepo(thread.id, e.target.value))}
            >
              <option value="" hidden>
                + Repository
              </option>
              {rest.map((repo) => (
                <option key={repo.id} value={repo.id}>
                  {repo.name}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {active.map(block)}
      {!thread.repos.length && <p className="muted small repo-none">No repository yet. One joins as soon as the work reaches it.</p>}
      {elsewhere.length > 0 && (
        <div className="repo-block">
          <div className="repo-head">
            <span className="repo-name">Other pull requests</span>
          </div>
          {elsewhere.map((item) => (
            <PrRow
              key={item.id}
              thread={thread}
              item={item}
              onDetach={item.removable ? () => void attempt(api.linkPr(thread.id, item.url, false)) : undefined}
            />
          ))}
        </div>
      )}
      {idle.map(block)}
      {pulls?.error && <p className="link-error">{pulls.error}</p>}
      <div className="panel-actions">
        {thread.repos.some((repo) => repo.isolated) && (
          <button
            className="btn small"
            title="Commit this thread's changes, push the branch and open a pull request"
            onClick={() => useStore.getState().setDialog('ship')}
          >
            Commit and push…
          </button>
        )}
        {github && attaching === null && (
          <button className="link" title="For a pull request that was not opened from this thread's branch" onClick={() => setAttaching('')}>
            Attach a pull request…
          </button>
        )}
      </div>
      {attaching !== null && (
        <input
          className="input"
          autoFocus
          value={attaching}
          placeholder="https://github.com/owner/repo/pull/123"
          spellCheck={false}
          onChange={(e) => setAttaching(e.target.value)}
          onBlur={() => void attach()}
          onKeyDown={(e) => {
            if (e.key === 'Enter') e.currentTarget.blur()
            if (e.key === 'Escape') {
              e.stopPropagation()
              setAttaching(null)
            }
          }}
        />
      )}
    </section>
  )
}

/* ---------- session: the Claude Code session behind this thread ---------- */

/** The Claude Code session this thread is: what it runs on, how full its context is, and what the plan has left. */
function Session({ thread }: { thread: Thread }): React.JSX.Element {
  const models = useStore((s) => s.models)
  const usage = useStore((s) => s.usage)
  const cache = thread.promptCache
  const cacheEnds = cache ? cache.at + cache.ttl : 0
  const now = useNow(cacheEnds > Date.now() ? 1000 : 30_000)
  const cacheLeft = cacheEnds - now
  const [copied, setCopied] = useState(false)
  const [open, toggle] = useFold('session', true)
  const model = modelName(models, thread.activeModel || thread.model || models.find((m) => m.value === 'default')?.resolved || '')
  const effort = shownEffort(models, thread.effort, thread.activeEffort)
  const context = thread.context
  const resume = thread.sessionId ? `claude --resume ${thread.sessionId}` : ''
  // What pays for this thread's turns: the plan Claude Code is signed in with, unless a key or a provider takes over.
  const plan = usage?.plan?.replace(/^claude\s+/i, '').replace(/^./, (c) => c.toUpperCase())
  const metered = Boolean(usage?.apiKey || usage?.provider)
  const paidBy = usage?.apiKey ? 'API key' : usage?.provider ? (PROVIDER[usage.provider] ?? usage.provider) : plan
  const paidHow = usage?.apiKey
    ? `Turns are billed by the token to an API key (${usage.apiKey}), not to a Claude plan.`
    : usage?.provider
      ? `Turns go through ${PROVIDER[usage.provider] ?? usage.provider} and are billed there, not to a Claude plan.`
      : plan
        ? `Turns run on your Claude ${plan} plan, through Claude Code's own sign-in. No API key is used.`
        : undefined

  const copy = (): void => {
    void navigator.clipboard.writeText(resume).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <section className="panel-section">
      <Head
        open={open}
        toggle={toggle}
        after={
          <span className={`h4-note ${metered ? 'metered' : ''}`} title={paidHow}>
            Claude Code{paidBy ? ` · ${paidBy}` : ''}
          </span>
        }
      >
        Session
      </Head>
      {open && (
        <>
          <dl className="facts">
            {model && (
              <>
                <dt>Model</dt>
                <dd>
                  {model}
                  {effort && <span className="muted"> · {effort} effort</span>}
                </dd>
              </>
            )}
            <dt>Context</dt>
            <dd>
              {context ? (
                <span
                  className={`context-line usage-${usageLevel(context.percent)}`}
                  title="How full this session's context window is. Type /compact in the message box to make room."
                >
                  <Ring percent={context.percent} />
                  <b>{context.percent}%</b>
                  <span className="muted">
                    {tokens(context.tokens)} of {tokens(context.max)} tokens
                  </span>
                </span>
              ) : (
                <span className="muted">{thread.sessionId ? 'Measured on the next turn' : 'Starts with the first message'}</span>
              )}
            </dd>
            {cache && (
              <>
                <dt>Cache</dt>
                <dd>
                  {cacheLeft > 0 ? (
                    <span
                      className={`context-line cache-${cacheLeft < cache.ttl * 0.2 ? 'ending' : 'live'}`}
                      title={`Claude keeps this session's prompt for ${cache.ttl >= CACHE_1H ? 'an hour' : '5 minutes'} after each step. A turn sent before it ends reads the context from the cache, which is faster and counts less towards the plan.`}
                    >
                      <Ring percent={(cacheLeft / cache.ttl) * 100} />
                      <b>{countdown(cacheLeft)}</b>
                      <span className="muted">left of {cache.ttl >= CACHE_1H ? '1h' : '5m'}</span>
                    </span>
                  ) : (
                    <span
                      className="cache-cold"
                      title="The next turn sends the whole context again and writes a new cache."
                    >
                      Cold
                    </span>
                  )}
                </dd>
              </>
            )}
            {thread.costUsd > 0 && (
              <>
                <dt>Cost</dt>
                <dd
                  title={
                    metered
                      ? "What this session's tokens cost so far"
                      : "What this session's tokens would cost at API prices. On a plan nothing is charged per token; they count towards the plan's limits."
                  }
                >
                  ${thread.costUsd.toFixed(2)}
                </dd>
              </>
            )}
          </dl>
          {usage && usage.limits.length > 0 && (
            <div className="usage-list">
              {usage.limits.map((limit) => (
                <UsageBar key={limit.label} limit={limit} now={now} />
              ))}
              {usage.status === 'rejected' && <p className="link-error">A plan limit is reached. Turns will fail until it starts again.</p>}
            </div>
          )}
          {thread.permissionMode !== 'bypassPermissions' && Boolean(thread.allowed?.length) && (
            <p className="muted small allowed-line">
              Does not ask about {thread.allowed!.map(allowedLabel).join(', ')}.{' '}
              <button className="link small" onClick={() => void attempt(api.updateThread(thread.id, { allowed: [] }))}>
                Ask again
              </button>
            </p>
          )}
          {resume && (
            <button
              className="resume"
              title="Copies the command that continues this same session in Claude Code's own terminal. Run it in this thread's folder."
              onClick={copy}
            >
              <Icon name="copy" size={13} />
              <span className="mono">{copied ? 'Copied' : resume}</span>
            </button>
          )}
        </>
      )}
    </section>
  )
}

/* ---------- the rest of what you used to keep in your head ---------- */

/** What you need when you come back to a thread: where it stands, and what you told yourself. */
function Recap({ thread }: { thread: Thread }): React.JSX.Element {
  const now = useNow()
  const [showGoal, setShowGoal] = useState(false)
  const [open, toggle] = useFold('recap', true)
  return (
    <section className="panel-section">
      <Head
        open={open}
        toggle={toggle}
        after={
          open && (
            <button className="link" disabled={thread.recapPending} onClick={() => void attempt(api.refreshRecap(thread.id))}>
              {thread.recapPending ? 'Writing…' : 'Rewrite'}
            </button>
          )
        }
      >
        Where was I?
      </Head>
      {open && (
        <>
          {thread.recap ? (
            <>
              <p className="recap-summary">{thread.recap.summary}</p>
              {thread.recap.next && (
                <p className="recap-next">
                  <b>Next</b> {thread.recap.next}
                </p>
              )}
              <p className="muted small">
                Updated {ago(thread.recap.updatedAt, now) === 'now' ? 'just now' : `${ago(thread.recap.updatedAt, now)} ago`}
              </p>
            </>
          ) : (
            <p className="muted small">
              {thread.recapPending
                ? 'Writing a summary of where this thread stands…'
                : 'A summary of where this thread stands appears here after the agent finishes a turn.'}
            </p>
          )}
          <button className="link" onClick={() => setShowGoal((v) => !v)}>
            {showGoal ? 'Hide' : 'Show'} what you originally asked
          </button>
          {showGoal && <p className="goal">{thread.goal}</p>}
          <Note thread={thread} />
        </>
      )}
    </section>
  )
}

function Overlaps({ thread }: { thread: Thread }): React.JSX.Element | null {
  const all = useStore((s) => s.threads)
  const overlaps = useMemo(() => overlapsFor(thread, Object.values(all)), [thread, all])
  const [open, toggle] = useFold('overlaps', true)
  if (!overlaps.length) return null
  return (
    <section className="panel-section overlap-box">
      <Head open={open} toggle={toggle}>
        Overlapping work
        <span className="count">{overlaps.length}</span>
      </Head>
      {open && (
        <>
          <p className="small">Another thread is changing the same files. Check they are not solving the same problem twice.</p>
          <ul className="overlap-list">
            {overlaps.slice(0, 8).map((overlap) => (
              <li key={overlap.file.repoId + overlap.file.path}>
                <span className="mono">{overlap.file.path}</span>
                {overlap.others.map((other) => (
                  <button key={other.id} className="link" onClick={() => useStore.getState().select(other.id)}>
                    {fullTitle(other)}
                  </button>
                ))}
              </li>
            ))}
          </ul>
        </>
      )}
    </section>
  )
}

function Plan({ thread }: { thread: Thread }): React.JSX.Element | null {
  const [open, toggle] = useFold('plan', true)
  if (!thread.plan.length) return null
  const done = thread.plan.filter((p) => p.status === 'completed').length
  return (
    <section className="panel-section">
      <Head open={open} toggle={toggle}>
        Plan
        <span className="count">
          {done}/{thread.plan.length}
        </span>
      </Head>
      {open && (
        <ul className="plan">
          {thread.plan.map((item) => (
            <li key={item.id} className={`plan-${item.status}`}>
              <span className="plan-mark">{item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '▸' : ''}</span>
              <span>{item.content}</span>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

const MCP_TONE: Record<string, string> = {
  connected: 'done',
  'needs-auth': 'neutral',
  failed: 'danger',
  pending: 'neutral',
  disabled: 'neutral'
}

const MCP_LABEL: Record<string, string> = {
  connected: 'Connected',
  'needs-auth': 'Needs sign-in',
  failed: 'Failed',
  pending: 'Connecting',
  disabled: 'Disabled'
}

/** From this many servers on, the section has a box to find one by its name. */
const MCP_FILTER_FROM = 8

const mcpLabel = (status: string): string => MCP_LABEL[status] ?? status

/**
 * The MCP servers this thread's agent has, as Claude Code loaded them from
 * your own configuration. Folded away until you want them; a server the agent
 * needs asks for its sign-in in the conversation. `/mcp` in the message box
 * unfolds them here, filtered by what you typed after it.
 */
function Mcp({ thread }: { thread: Thread }): React.JSX.Element | null {
  const [open, toggle, setOpen] = useFold('mcp')
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  const [filter, setFilter] = useState('')
  // You asked for the list with /mcp: it is shown even while Claude Code reports no servers.
  const [asked, setAsked] = useState(false)
  const request = useStore((s) => s.mcpRequest)
  const section = useRef<HTMLElement>(null)
  const box = useRef<HTMLInputElement>(null)

  useEffect(() => {
    if (!request || request.threadId !== thread.id) {
      return
    }
    useStore.getState().clearMcpRequest()
    setOpen(true)
    setAsked(true)
    setFilter(request.filter)
    // After the section has unfolded: bring it into view, and put the cursor in its box to narrow the list.
    requestAnimationFrame(() => {
      section.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      box.current?.focus()
    })
    // setOpen is new at each render; the request is what this answers.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [request, thread.id])

  if (!thread.mcp.length && !asked) {
    return null
  }
  const connected = thread.mcp.filter((s) => s.status === 'connected').length
  // A server you have not signed in to is not a problem: many are never used. Only one that broke is marked.
  const failed = thread.mcp.filter((server) => server.status === 'failed').length
  const filtering = open && (thread.mcp.length >= MCP_FILTER_FROM || filter !== '')
  const shown = open
    ? [...filterMcp(thread.mcp, filtering ? filter : '', mcpLabel)].sort((a, b) => Number(a.status === 'connected') - Number(b.status === 'connected'))
    : []

  const signIn = async (server: string): Promise<void> => {
    setSigningIn(server)
    await attempt(api.mcpLogin(thread.id, server))
    setSigningIn(null)
  }
  const refresh = async (): Promise<void> => {
    setRefreshing(true)
    await attempt(api.refreshSession(thread.id))
    setRefreshing(false)
  }

  return (
    <section className="panel-section" ref={section}>
      <Head
        open={open}
        toggle={toggle}
        after={
          open && (
            <button className="link" disabled={refreshing} onClick={() => void refresh()}>
              {refreshing ? 'Checking…' : 'Check again'}
            </button>
          )
        }
      >
        MCP servers
        <span className="count">
          {connected}/{thread.mcp.length}
        </span>
        {!open && failed > 0 && <span className="attention-dot failed" title={`${failed} ${failed === 1 ? 'server' : 'servers'} failed to connect`} />}
      </Head>
      {open && !thread.mcp.length && <p className="small">Claude Code reports no MCP servers for this thread.</p>}
      {filtering && (
        <input
          ref={box}
          className="input mcp-filter"
          type="search"
          value={filter}
          placeholder="Find a server by its name"
          spellCheck={false}
          onChange={(e) => setFilter(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Escape' && filter) {
              e.stopPropagation()
              setFilter('')
            }
          }}
        />
      )}
      {filtering && filter.trim() && !shown.length && <p className="small">No server matches “{filter.trim()}”.</p>}
      <ul className="mcp">
        {shown.map((server) => (
          <li key={server.name}>
            <span className="mcp-line">
              <span
                className="mcp-name"
                title={[server.source && `From ${server.source} configuration`, server.error].filter(Boolean).join('\n') || undefined}
              >
                {server.name}
              </span>
              <span className={`pill tone-${MCP_TONE[server.status] ?? 'neutral'}`}>{mcpLabel(server.status)}</span>
            </span>
            {server.status === 'needs-auth' &&
              (signingIn === server.name ? (
                <span className="mcp-action">
                  <span className="spinner" /> Finish the sign-in in your browser…
                  <button className="link" onClick={() => void attempt(api.cancelMcpLogin(thread.id))}>
                    Cancel
                  </button>
                </span>
              ) : (
                <button className="btn small" disabled={signingIn !== null} onClick={() => void signIn(server.name)}>
                  Sign in
                </button>
              ))}
            {server.status === 'failed' && server.error && <span className="link-error">{server.error}</span>}
          </li>
        ))}
      </ul>
    </section>
  )
}

const NO_SKILLS: Skill[] = []

/** Your own skills, the project's and your plugins': click one to start a message with it. */
function Skills({ thread }: { thread: Thread }): React.JSX.Element | null {
  const all = useStore((s) => s.skills[thread.id]) ?? NO_SKILLS
  const [open, toggle] = useFold('skills')
  const mine = useMemo(() => all.filter((skill) => !skill.builtin), [all])
  if (!mine.length) return null
  const use = (skill: Skill): void => {
    useStore.getState().setDraft(thread.id, `/${skill.name} `)
    useStore.getState().setOpenFile(null)
    setTimeout(() => document.querySelector<HTMLTextAreaElement>(`[data-thread="${thread.id}"] .composer textarea`)?.focus(), 0)
  }
  return (
    <section className="panel-section">
      <Head open={open} toggle={toggle}>
        Skills
        <span className="count">{mine.length}</span>
      </Head>
      {open && (
        <ul className="skills">
          {mine.map((skill) => (
            <li key={skill.name}>
              <button className="skill" title={skill.description} onClick={() => use(skill)}>
                <span className="skill-name">/{skill.name}</span>
                <span className="skill-desc">{skill.description}</span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

function Note({ thread }: { thread: Thread }): React.JSX.Element {
  const [note, setNote] = useState(thread.note)
  useEffect(() => setNote(thread.note), [thread.note])
  return (
    <label className="note-part">
      <span className="sub-head">Note to self</span>
      <textarea
        className="note"
        value={note}
        placeholder="What would you tell yourself when you come back to this?"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => {
          if (note !== thread.note) void attempt(api.updateThread(thread.id, { note }))
        }}
      />
    </label>
  )
}

/**
 * Everything that belongs to this one thread and to nothing else. First what
 * you need when you come back to it: where it stands and your own note. Then
 * the feature it works on, each of its repositories with branch, pull request
 * and changed files, and the Claude Code session behind it.
 */
export function ContextPanel({ thread }: { thread: Thread }): React.JSX.Element {
  const integrations = useStore(
    (s) =>
      s.settings.jira.enabled ||
      s.settings.github.enabled ||
      s.plugins.some((plugin) => plugin.enabled && !plugin.error && plugin.pieces.some((piece) => piece.place === 'thread' && piece.command))
  )
  // What your plugins add to this panel, each at the spot its plugin gives it.
  const sections = usePieces({ thread }, 'section')
  const known = useStore((s) => s.links[thread.id])
  const groups = integrations ? (known ?? NO_GROUPS) : NO_GROUPS

  // The main process keeps links current and sends every change; this only fetches what is known when the panel opens.
  useEffect(() => {
    if (!integrations) return
    let current = true
    void api.getLinks(thread.id).then(
      (result) => current && useStore.setState((s) => ({ links: { ...s.links, [thread.id]: result } })),
      () => undefined
    )
    return () => {
      current = false
    }
  }, [thread.id, integrations])

  // What your plugins add at one spot, and after it the place to drop a section that is being dragged there.
  const added = (spot: string): React.JSX.Element[] => [
    ...sections
      .filter((entry) => entry.piece.spot === spot)
      .map((entry) => (
        <PieceSection
          key={entry.key}
          at={{ thread }}
          entry={entry}
          all={sections}
          group={groups.find((group) => group.integration === `plugin:${entry.plugin.id}:${entry.piece.id}`)}
        />
      )),
    <DropSlot key={`drop:${spot}`} all={sections} spot={spot} />
  ]

  return (
    <aside className="context">
      {added('top')}
      <Recap thread={thread} />
      <Overlaps thread={thread} />
      <Plan thread={thread} />
      {added('after-summary')}
      <Feature thread={thread} groups={groups} loaded={Boolean(known)} />
      {added('after-feature')}
      <Projects thread={thread} groups={groups} />
      {added('after-repositories')}
      <Session thread={thread} />
      {added('after-session')}
      <Skills thread={thread} />
      {added('after-skills')}
      <Mcp thread={thread} />
      {added('bottom')}
    </aside>
  )
}
