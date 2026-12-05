import { useCallback, useEffect, useMemo, useState } from 'react'
import type { FileChange, LinkGroup, LinkItem, Skill, Thread } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { ago, overlapsFor } from '../util'
import { StateIcon } from './icons'
import { useNow } from './Sidebar'

const STATUS_MARK: Record<FileChange['status'], string> = {
  added: 'A',
  untracked: 'A',
  modified: 'M',
  deleted: 'D',
  renamed: 'R'
}

function Recap({ thread }: { thread: Thread }): React.JSX.Element {
  const now = useNow()
  const [showGoal, setShowGoal] = useState(false)
  return (
    <section className="panel-section">
      <h4>
        Where was I?
        <button
          className="link"
          disabled={thread.recapPending}
          onClick={() => void attempt(api.refreshRecap(thread.id))}
        >
          {thread.recapPending ? 'Writing…' : 'Refresh'}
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
        <p className="muted">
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

function LinkRow({ item, onDetach }: { item: LinkItem; onDetach?: () => void }): React.JSX.Element {
  return (
    <li className={item.state ? `link-row state-${item.state}` : 'link-row'}>
      <button className="link-item" title={item.url} onClick={() => void attempt(api.openExternal(item.url))}>
        <span className="link-top">
          {item.kind && item.state && <StateIcon kind={item.kind} state={item.state} />}
          <span className="link-relation">{item.relation}</span>
          {item.status && (
            <span className={`pill ${item.state ? `state-pill state-${item.state}` : `tone-${item.tone ?? 'neutral'}`}`}>
              {item.status}
            </span>
          )}
        </span>
        <span className="link-main">
          <span className="ticket-key">{item.label}</span> {item.title}
        </span>
        {item.facts && item.facts.length > 0 && (
          <span className="link-facts">
            {item.facts.map((fact) => (
              <span key={fact.label} className={`fact tone-${fact.tone}`}>
                {fact.label}
              </span>
            ))}
          </span>
        )}
        {item.meta && <span className="link-meta">{item.meta}</span>}
      </button>
      {onDetach && (
        <button className="link detach" title="Detach from this thread" onClick={onDetach}>
          ✕
        </button>
      )}
    </li>
  )
}

/** What the outside world knows about this thread: its ticket, the ticket's parent, its pull requests. */
function Links({ thread }: { thread: Thread }): React.JSX.Element | null {
  const jira = useStore((s) => s.settings.jira)
  const github = useStore((s) => s.settings.github)
  const [groups, setGroups] = useState<LinkGroup[] | null>(null)
  const [ticket, setTicket] = useState(thread.ticket)
  const [loading, setLoading] = useState(false)
  const [attaching, setAttaching] = useState<string | null>(null)
  const enabled = jira.enabled || github.enabled
  const working = thread.run === 'working'
  const prs = thread.prs.join('|')

  useEffect(() => setTicket(thread.ticket), [thread.ticket])

  const load = useCallback(() => {
    if (!enabled) return undefined
    let live = true
    setLoading(true)
    void api.getLinks(thread.id).then(
      (result) => {
        if (!live) return
        setGroups(result)
        setLoading(false)
      },
      () => live && setLoading(false)
    )
    return () => {
      live = false
    }
    // Reload when the ticket or the attached pull requests change, when a turn ends (a PR may now exist), or when settings change.
  }, [thread.id, thread.ticket, prs, working, enabled, jira.enabled, jira.baseUrl, jira.hasToken, github.enabled, github.hasToken])

  useEffect(() => load(), [load])

  if (!enabled) return null

  const saveTicket = (): void => {
    const value = ticket.trim().toUpperCase()
    if (value !== thread.ticket) void attempt(api.updateThread(thread.id, { ticket: value }))
  }

  const attach = async (): Promise<void> => {
    if (!attaching?.trim()) return setAttaching(null)
    await attempt(api.linkPr(thread.id, attaching, true).then(() => setAttaching(null)))
  }

  return (
    <section className="panel-section">
      <h4>
        Links
        <button className="link" disabled={loading} onClick={() => load()}>
          {loading ? 'Loading…' : 'Refresh'}
        </button>
      </h4>
      {jira.enabled && (
        <label className="ticket-field">
          <span className="muted small">Ticket</span>
          <input
            className="input"
            value={ticket}
            placeholder="e.g. SHOP-482"
            spellCheck={false}
            onChange={(e) => setTicket(e.target.value)}
            onBlur={saveTicket}
            onKeyDown={(e) => {
              if (e.key === 'Enter') e.currentTarget.blur()
            }}
          />
        </label>
      )}
      {(groups ?? []).map((group) => (
        <div className="link-group" key={group.integration}>
          <div className="link-group-title">{group.title}</div>
          {group.error && <p className="link-error">{group.error}</p>}
          {group.items.length > 0 ? (
            <ul className="links">
              {group.items.map((item) => (
                <LinkRow
                  key={item.id}
                  item={item}
                  onDetach={item.removable ? () => void attempt(api.linkPr(thread.id, item.url, false)) : undefined}
                />
              ))}
            </ul>
          ) : (
            !group.error && (
              <p className="muted small">
                {group.integration === 'github' ? 'No pull request from this thread yet.' : 'Nothing yet.'}
              </p>
            )
          )}
        </div>
      ))}
      {groups && groups.length === 0 && (
        <p className="muted small">
          {jira.enabled && !thread.ticket ? 'Enter a ticket key to see it here.' : 'Nothing linked to this thread yet.'}
        </p>
      )}
      {github.enabled &&
        (attaching === null ? (
          <button className="link" title="For a pull request that was not opened from this thread's branch" onClick={() => setAttaching('')}>
            Attach a pull request…
          </button>
        ) : (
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
        ))}
    </section>
  )
}

function Overlaps({ thread }: { thread: Thread }): React.JSX.Element | null {
  const all = useStore((s) => s.threads)
  const overlaps = useMemo(() => overlapsFor(thread, Object.values(all)), [thread, all])
  if (!overlaps.length) return null
  return (
    <section className="panel-section overlap-box">
      <h4>⚠ Overlapping work</h4>
      <p className="small">Another thread is changing the same files. Check they are not solving the same problem twice.</p>
      <ul className="overlap-list">
        {overlaps.slice(0, 8).map((overlap) => (
          <li key={overlap.file.projectId + overlap.file.path}>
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

function FileList({ changes }: { changes: FileChange[] }): React.JSX.Element {
  const openFile = useStore((s) => s.openFile)
  return (
    <ul className="files">
      {changes.map((change) => (
        <li key={change.projectId + change.path}>
          <button
            className={`file ${openFile?.projectId === change.projectId && openFile.path === change.path ? 'on' : ''}`}
            title={change.path}
            onClick={() => useStore.getState().setOpenFile({ projectId: change.projectId, path: change.path })}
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

function Changes({ thread }: { thread: Thread }): React.JSX.Element {
  const [changes, setChanges] = useState<FileChange[] | null>(null)
  const filesKey = thread.files.map((f) => f.projectId + f.path).join('|')
  const multi = thread.repos.length > 1
  // With a terminal open you change files yourself, so look again every few seconds.
  const terminal = useStore((st) => Boolean(st.terminals[thread.id]))
  const [tick, setTick] = useState(0)
  useEffect(() => {
    if (!terminal) return
    const timer = setInterval(() => document.hasFocus() && setTick((n) => n + 1), 4000)
    return () => clearInterval(timer)
  }, [terminal])

  useEffect(() => {
    let live = true
    void api.getChanges(thread.id).then(
      (list) => live && setChanges(list),
      () => live && setChanges([])
    )
    return () => {
      live = false
    }
  }, [thread.id, thread.updatedAt, filesKey, tick])

  return (
    <section className="panel-section">
      <h4>
        Files changed
        {changes && changes.length > 0 && <span className="count">{changes.length}</span>}
      </h4>
      {!multi && changes && changes.length === 0 && <p className="muted">Nothing changed yet.</p>}
      {!multi && <FileList changes={changes ?? []} />}
      {multi &&
        thread.repos.map((repo) => {
          const mine = (changes ?? []).filter((c) => c.projectId === repo.projectId)
          return (
            <div className="repo-block" key={repo.projectId}>
              <div className="repo-head">
                <span className="repo-name">{repo.name}</span>
                <span className="mono muted repo-branch" title={repo.cwd}>
                  {repo.isolated ? repo.branch : 'shared folder'}
                </span>
                <button className="link" onClick={() => void attempt(api.openInEditor(thread.id, repo.projectId))}>
                  Open
                </button>
              </div>
              {mine.length ? <FileList changes={mine} /> : <p className="muted small">No changes.</p>}
            </div>
          )
        })}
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
        {!multi && (
          <>
            <button className="btn small ghost" onClick={() => void attempt(api.openInEditor(thread.id))}>
              Open in editor
            </button>
            <button className="btn small ghost" onClick={() => void attempt(api.revealThread(thread.id))}>
              Show folder
            </button>
          </>
        )}
      </div>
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
 * your own configuration. Servers that need attention are always shown; the
 * healthy ones fold away.
 */
/** Remembers whether a section of the side panel is unfolded, across threads and restarts. */
function useFold(name: string): [boolean, () => void] {
  const key = `aide.fold.${name}`
  const [open, setOpen] = useState(() => localStorage.getItem(key) === '1')
  const toggle = (): void =>
    setOpen((was) => {
      localStorage.setItem(key, was ? '0' : '1')
      return !was
    })
  return [open, toggle]
}

function Mcp({ thread }: { thread: Thread }): React.JSX.Element | null {
  const [open, toggle] = useFold('mcp')
  const [signingIn, setSigningIn] = useState<string | null>(null)
  const [refreshing, setRefreshing] = useState(false)
  if (!thread.mcp.length) return null
  const connected = thread.mcp.filter((s) => s.status === 'connected').length
  const needsCare = (status: string): boolean => status === 'failed' || status === 'needs-auth'
  const troubled = thread.mcp.filter((server) => needsCare(server.status)).length
  // Folded away until you want it; a server the agent needs asks for its sign-in in the conversation.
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
            {refreshing ? 'Checking…' : 'Refresh'}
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
              <span className={`pill tone-${MCP_TONE[server.status] ?? 'neutral'}`}>
                {MCP_LABEL[server.status] ?? server.status}
              </span>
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

/** The part of the thread you used to keep in your head. */
export function ContextPanel({ thread }: { thread: Thread }): React.JSX.Element {
  return (
    <aside className="context">
      <Recap thread={thread} />
      <Links thread={thread} />
      <Overlaps thread={thread} />
      <Plan thread={thread} />
      <Changes thread={thread} />
      <Note thread={thread} />
      <Skills thread={thread} />
      <Mcp thread={thread} />
    </aside>
  )
}
