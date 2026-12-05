import { useEffect, useMemo, useState } from 'react'
import type { FileChange, LinkGroup, LinkItem, Skill, Thread, ThreadRepo } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { ago, modelName, overlapsFor, shownEffort, tokens, usageLevel } from '../util'
import { Icon, Ring, StateIcon } from './icons'
import { UsageBar, useNow } from './Sidebar'

const STATUS_MARK: Record<FileChange['status'], string> = {
  added: 'A',
  untracked: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R'
}

const NO_GROUPS: LinkGroup[] = []

/** Remembers whether a section of the side panel is unfolded, across threads and restarts. */
function useFold(name: string, initially = false): [boolean, () => void] {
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
  return [open, toggle]
}

/* ---------- feature: the ticket this thread works on ---------- */

function TicketRow({ item, small }: { item: LinkItem; small?: boolean }): React.JSX.Element {
  return (
    <button
      className={`ticket-row ${small ? 'small' : ''} ${item.state ? `state-${item.state}` : ''}`}
      title={`Open ${item.label} in the browser`}
      onClick={() => void attempt(api.openExternal(item.url))}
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
  )
}

/** What this thread is for: its ticket, and the parent that says why the ticket exists. */
function Feature({ thread, groups, loaded }: { thread: Thread; groups: LinkGroup[]; loaded: boolean }): React.JSX.Element | null {
  const tickets = useStore((s) => s.settings.jira.enabled)
  const [editing, setEditing] = useState<string | null>(null)
  if (!tickets && !thread.ticket) return null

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
      <h4>
        Feature
        {tickets && editing === null && (
          <button className="link" onClick={() => setEditing(thread.ticket)}>
            {thread.ticket ? 'Change' : 'Link a ticket'}
          </button>
        )}
      </h4>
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
      {ticket ? (
        <TicketRow item={ticket} />
      ) : thread.ticket ? (
        <div className="ticket-row plain">
          <span className="ticket-line">
            <span className="ticket-key">{thread.ticket}</span>
          </span>
          {thread.ticketTitle && <span className="ticket-title">{thread.ticketTitle}</span>}
          {tickets && !loaded && <span className="link-meta">Reading the ticket…</span>}
        </div>
      ) : (
        editing === null && (
          <p className="muted small">
            No ticket. One links itself when its key is in your first message or in the branch name.
          </p>
        )
      )}
      {others.map((item) => (
        <TicketRow key={item.id} item={item} small />
      ))}
      {group?.error && <p className="link-error">{group.error}</p>}
    </section>
  )
}

/* ---------- projects: each repository with its branch, pull request and changed files ---------- */

function PrRow({ item, onDetach }: { item: LinkItem; onDetach?: () => void }): React.JSX.Element {
  return (
    <div className={`pr-row ${item.state ? `state-${item.state}` : ''}`}>
      <button className="pr-main" title={`Open ${item.label} in the browser`} onClick={() => void attempt(api.openExternal(item.url))}>
        <span className="ticket-line">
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
      {onDetach && (
        <button className="icon-btn tiny" title="Detach from this thread" onClick={onDetach}>
          <Icon name="close" size={12} />
        </button>
      )}
    </div>
  )
}

function FileList({ changes }: { changes: FileChange[] }): React.JSX.Element {
  const openFile = useStore((s) => s.openFile)
  return (
    <ul className="files">
      {changes.map((change) => (
        <li key={change.repoId + change.path}>
          <button
            className={`file ${openFile?.repoId === change.repoId && openFile.path === change.path ? 'on' : ''}`}
            title={change.path}
            onClick={() => useStore.getState().setOpenFile({ repoId: change.repoId, path: change.path })}
          >
            <span className={`file-mark mark-${change.status}`}>{STATUS_MARK[change.status]}</span>
            <span className="file-path">{change.path}</span>
            {change.added !== undefined && <span className="add">+{change.added}</span>}
            {change.removed !== undefined && <span className="del">−{change.removed}</span>}
          </button>
        </li>
      ))}
    </ul>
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
  return (
    <div className="repo-block">
      <div className="repo-head">
        <Icon name="folder" />
        <span className="repo-name" title={repo.cwd}>
          {repo.name}
        </span>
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
      <div className="repo-branch" title={repo.isolated ? `Own worktree: ${repo.cwd}` : `Works in the project folder itself: ${repo.cwd}`}>
        <Icon name="branch" size={13} />
        <span className="mono">{repo.branch ?? 'no git'}</span>
        {!repo.isolated && repo.branch && <span className="muted">shared folder</span>}
      </div>
      {prs.map((item) => (
        <PrRow
          key={item.id}
          item={item}
          onDetach={item.removable ? () => void attempt(api.linkPr(thread.id, item.url, false)) : undefined}
        />
      ))}
      {changes && changes.length > 0 ? <FileList changes={changes} /> : <p className="muted small repo-empty">{changes ? 'No changes yet.' : ''}</p>}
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
  const filesKey = thread.files.map((f) => f.repoId + f.path).join('|')
  // While the agent works, or with a terminal open where you change files yourself, look again every few seconds.
  const live = useStore((st) => Boolean(st.terminals[thread.id])) || thread.run === 'working'
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!live) return
    const timer = setInterval(() => document.hasFocus() && setTick((n) => n + 1), 4000)
    return () => clearInterval(timer)
  }, [live])

  useEffect(() => {
    let current = true
    void api.getChanges(thread.id).then(
      (list) => current && setChanges(list),
      () => current && setChanges([])
    )
    return () => {
      current = false
    }
  }, [thread.id, thread.updatedAt, filesKey, thread.repos.length, tick])

  const pulls = groups.find((g) => g.integration === 'github')
  const mine = (repo: ThreadRepo): LinkItem[] => (pulls?.items ?? []).filter((item) => item.repoId === repo.repoId)
  const elsewhere = (pulls?.items ?? []).filter((item) => !thread.repos.some((repo) => repo.repoId === item.repoId))

  const attach = async (): Promise<void> => {
    if (!attaching?.trim()) return setAttaching(null)
    await attempt(api.linkPr(thread.id, attaching, true).then(() => setAttaching(null)))
  }

  const projectIds = [...new Set([...thread.projectIds, ...thread.repos.map((repo) => repo.projectId)])]

  return (
    <section className="panel-section">
      <h4>
        {projectIds.length === 1 ? 'Project' : 'Projects'}
        {projectIds.length > 1 && <span className="count">{projectIds.length}</span>}
      </h4>
      {projectIds.map((projectId) => {
        const project = projects.find((p) => p.id === projectId)
        const used = thread.repos.filter((repo) => repo.projectId === projectId)
        const rest = repos.filter((repo) => repo.projectId === projectId && !used.some((u) => u.repoId === repo.id))
        // A project that is one repository of the same name needs no heading of its own.
        const plain = !rest.length && used.length === 1 && (!project || project.name === used[0].name) && projectIds.length === 1
        return (
          <div className="project-group" key={projectId}>
            {!plain && (
              <div className="project-head">
                <span className="project-title">{project?.name ?? 'Unknown project'}</span>
                <span className="muted small">
                  {used.length} of {used.length + rest.length} {used.length + rest.length === 1 ? 'repository' : 'repositories'}
                </span>
                <span className="grow" />
                {rest.length > 0 && (
                  <select
                    className="select quiet"
                    value=""
                    title="Give this thread another repository of the project now. The agent also takes them as it needs them."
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
            {used.map((repo) => (
              <RepoBlock
                key={repo.repoId}
                thread={thread}
                repo={repo}
                changes={changes ? changes.filter((c) => c.repoId === repo.repoId) : null}
                prs={mine(repo)}
              />
            ))}
            {!used.length && <p className="muted small repo-none">No repository yet. One joins as soon as the work reaches it.</p>}
          </div>
        )
      })}
      {elsewhere.length > 0 && (
        <div className="repo-block">
          <div className="repo-head">
            <span className="repo-name">Other pull requests</span>
          </div>
          {elsewhere.map((item) => (
            <PrRow
              key={item.id}
              item={item}
              onDetach={item.removable ? () => void attempt(api.linkPr(thread.id, item.url, false)) : undefined}
            />
          ))}
        </div>
      )}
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
  const now = useNow()
  const [copied, setCopied] = useState(false)
  const model = modelName(models, thread.activeModel || thread.model || models.find((m) => m.value === 'default')?.resolved || '')
  const effort = shownEffort(models, thread.effort, thread.activeEffort)
  const context = thread.context
  const resume = thread.sessionId ? `claude --resume ${thread.sessionId}` : ''

  const copy = (): void => {
    void navigator.clipboard.writeText(resume).then(() => {
      setCopied(true)
      setTimeout(() => setCopied(false), 1600)
    })
  }

  return (
    <section className="panel-section">
      <h4>
        Session
        <span className="h4-note">
          Claude Code{usage?.plan ? ` · ${usage.plan.replace(/^claude\s+/i, '').replace(/^./, (c) => c.toUpperCase())}` : ''}
        </span>
      </h4>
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
        {thread.costUsd > 0 && (
          <>
            <dt>Cost</dt>
            <dd title="What this session's tokens would cost at API prices">${thread.costUsd.toFixed(2)}</dd>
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
    </section>
  )
}

/* ---------- the rest of what you used to keep in your head ---------- */

function Recap({ thread }: { thread: Thread }): React.JSX.Element {
  const now = useNow()
  const [showGoal, setShowGoal] = useState(false)
  return (
    <section className="panel-section">
      <h4>
        Where was I?
        <button className="link" disabled={thread.recapPending} onClick={() => void attempt(api.refreshRecap(thread.id))}>
          {thread.recapPending ? 'Writing…' : 'Rewrite'}
        </button>
      </h4>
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
    </section>
  )
}

function Overlaps({ thread }: { thread: Thread }): React.JSX.Element | null {
  const all = useStore((s) => s.threads)
  const overlaps = useMemo(() => overlapsFor(thread, Object.values(all)), [thread, all])
  if (!overlaps.length) return null
  return (
    <section className="panel-section overlap-box">
      <h4>Overlapping work</h4>
      <p className="small">Another thread is changing the same files. Check they are not solving the same problem twice.</p>
      <ul className="overlap-list">
        {overlaps.slice(0, 8).map((overlap) => (
          <li key={overlap.file.repoId + overlap.file.path}>
            <span className="mono">{overlap.file.path}</span>
            {overlap.others.map((other) => (
              <button key={other.id} className="link" onClick={() => useStore.getState().select(other.id)}>
                {other.title}
              </button>
            ))}
          </li>
        ))}
      </ul>
    </section>
  )
}

function Plan({ thread }: { thread: Thread }): React.JSX.Element | null {
  if (!thread.plan.length) return null
  const done = thread.plan.filter((p) => p.status === 'completed').length
  return (
    <section className="panel-section">
      <h4>
        Plan
        <span className="count">
          {done}/{thread.plan.length}
        </span>
      </h4>
      <ul className="plan">
        {thread.plan.map((item) => (
          <li key={item.id} className={`plan-${item.status}`}>
            <span className="plan-mark">{item.status === 'completed' ? '✓' : item.status === 'in_progress' ? '▸' : ''}</span>
            <span>{item.content}</span>
          </li>
        ))}
      </ul>
    </section>
  )
}

const MCP_TONE: Record<string, string> = {
  connected: 'done',
  'needs-auth': 'warn',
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

/**
 * The MCP servers this thread's agent has, as Claude Code loaded them from
 * your own configuration. Folded away until you want them; a server the agent
 * needs asks for its sign-in in the conversation.
 */
function Mcp({ thread }: { thread: Thread }): React.JSX.Element | null {
  const [open, toggle] = useFold('mcp')
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  if (!thread.mcp.length) return null
  const connected = thread.mcp.filter((s) => s.status === 'connected').length
  const needsCare = (status: string): boolean => status === 'failed' || status === 'needs-auth'
  const troubled = thread.mcp.filter((server) => needsCare(server.status)).length
  const shown = open ? [...thread.mcp].sort((a, b) => Number(a.status === 'connected') - Number(b.status === 'connected')) : []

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
    <section className="panel-section">
      <h4>
        <span className="clickable" onClick={toggle}>
          MCP servers
          <span className="count">
            {connected}/{thread.mcp.length}
          </span>
          {!open && troubled > 0 && (
            <span className="attention-dot" title={`${troubled} ${troubled === 1 ? 'server needs' : 'servers need'} a sign-in or failed to connect`} />
          )}
          <span className="chev">{open ? '▾' : '▸'}</span>
        </span>
        {open && (
          <button className="link" disabled={refreshing} onClick={() => void refresh()}>
            {refreshing ? 'Checking…' : 'Check again'}
          </button>
        )}
      </h4>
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
              <span className={`pill tone-${MCP_TONE[server.status] ?? 'neutral'}`}>{MCP_LABEL[server.status] ?? server.status}</span>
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
      <h4 className="clickable" onClick={toggle}>
        Skills
        <span className="count">{mine.length}</span>
        <span className="chev end">{open ? '▾' : '▸'}</span>
      </h4>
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
    <section className="panel-section">
      <h4>Note to self</h4>
      <textarea
        className="note"
        value={note}
        placeholder="What would you tell yourself when you come back to this?"
        onChange={(e) => setNote(e.target.value)}
        onBlur={() => {
          if (note !== thread.note) void attempt(api.updateThread(thread.id, { note }))
        }}
      />
    </section>
  )
}

/**
 * Everything that belongs to this one thread and to nothing else: the feature
 * it works on, each of its projects with branch, pull request and changed
 * files, and the Claude Code session behind it.
 */
export function ContextPanel({ thread }: { thread: Thread }): React.JSX.Element {
  const integrations = useStore((s) => s.settings.jira.enabled || s.settings.github.enabled)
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

  return (
    <aside className="context">
      <Feature thread={thread} groups={groups} loaded={Boolean(known)} />
      <Projects thread={thread} groups={groups} />
      <Session thread={thread} />
      <Recap thread={thread} />
      <Overlaps thread={thread} />
      <Plan thread={thread} />
      <Note thread={thread} />
      <Skills thread={thread} />
      <Mcp thread={thread} />
    </aside>
  )
}
