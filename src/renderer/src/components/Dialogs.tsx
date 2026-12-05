import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  Effort,
  GithubAuth,
  PermissionMode,
  SearchHit,
  SecretName,
  ShipRepo,
  ShipResult,
  Thread,
  TicketPreview
} from '../../../shared/types'
import { api, attempt, isMac, useStore } from '../store'
import { BUCKET_LABEL, bucketOf, effortChoices, modelChoices, shownEffort, shownModel, sortByRecent, statusLabel, type Bucket } from '../util'
import { Badges } from './icons'

function Modal({
  title,
  children,
  wide
}: {
  title?: string
  children: React.ReactNode
  wide?: boolean
}): React.JSX.Element {
  return (
    <div className="backdrop" onMouseDown={(e) => e.target === e.currentTarget && useStore.getState().setDialog(null)}>
      <div className={`modal ${wide ? 'wide' : ''}`} role="dialog" aria-label={title}>
        {title && <h2>{title}</h2>}
        {children}
      </div>
    </div>
  )
}

function ModeOptions(): React.JSX.Element {
  return (
    <>
      <option value="acceptEdits">Edit files, ask before commands</option>
      <option value="default">Ask before edits and commands</option>
      <option value="plan">Only plan, change nothing</option>
      <option value="bypassPermissions">Allow all, never ask</option>
    </>
  )
}

function EffortOptions({ model, current }: { model: string; current: Effort }): React.JSX.Element {
  const models = useStore((s) => s.models)
  return (
    <>
      {!current && (
        <option value="" hidden>
          Effort
        </option>
      )}
      {effortChoices(models, model, current).map((effort) => (
        <option key={effort.value} value={effort.value}>
          {effort.label}
        </option>
      ))}
    </>
  )
}

function ModelOptions({ current }: { current: string }): React.JSX.Element {
  const models = useStore((s) => s.models)
  return (
    <>
      {!current && (
        <option value="" hidden>
          Model
        </option>
      )}
      {modelChoices(models, current).map((model) => (
        <option key={model.value} value={model.value}>
          {model.label}
        </option>
      ))}
    </>
  )
}

export function NewThreadDialog(): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const threads = useStore((s) => s.threads)
  const settings = useStore((s) => s.settings)
  const lastProjectId = useMemo(
    () => sortByRecent(Object.values(threads))[0]?.projectId ?? projects[0]?.id ?? '',
    // Only the initial pick matters.
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  )
  const [projectId, setProjectId] = useState(lastProjectId)
  const [extra, setExtra] = useState<string[]>([])
  const [prompt, setPrompt] = useState('')
  const [isolated, setIsolated] = useState(true)
  const [mode, setMode] = useState<PermissionMode>(settings.defaultPermissionMode)
  const [model, setModel] = useState(settings.defaultModel)
  const [effort, setEffort] = useState<Effort>(settings.defaultEffort)
  const models = useStore((s) => s.models)
  // Shown by name; while nothing is chosen the thread follows what Claude Code itself uses.
  const modelShown = shownModel(models, model)
  const effortShown = shownEffort(models, effort)
  const [ticket, setTicket] = useState('')
  const [preview, setPreview] = useState<TicketPreview | null>(null)
  const [fetching, setFetching] = useState(false)
  const [branches, setBranches] = useState<string[]>([])
  const [base, setBase] = useState('')
  const [busy, setBusy] = useState(false)
  const project = projects.find((p) => p.id === projectId)
  const others = projects.filter((p) => p.id !== projectId)
  const picked = [projectId, ...extra.filter((id) => id !== projectId)].filter(Boolean)
  const anyGit = projects.some((p) => picked.includes(p.id) && p.isGit)


  useEffect(() => {
    setBranches([])
    setBase('')
    if (!projectId) return
    let live = true
    void api.listBranches(projectId).then((result) => {
      if (!live) return
      setBranches(result.branches)
      setBase(result.current ?? result.branches[0] ?? '')
    })
    return () => {
      live = false
    }
  }, [projectId])

  const addProject = async (): Promise<void> => {
    const added = await attempt(api.addProject())
    if (!added) return
    if (projectId) setExtra((list) => [...new Set([...list, added.id])])
    else setProjectId(added.id)
  }

  const fetchTicket = async (): Promise<void> => {
    if (!ticket.trim() || fetching) return
    setFetching(true)
    const found = await attempt(api.lookupTicket(ticket))
    setFetching(false)
    if (!found) return
    setPreview(found)
    setTicket(found.key)
    // Start the brief from the ticket, but never overwrite what you already typed.
    if (!prompt.trim()) setPrompt(`${found.key}: ${found.title}${found.description ? `\n\n${found.description}` : ''}`)
  }

  const start = async (): Promise<void> => {
    if (!project || !prompt.trim() || busy) return
    setBusy(true)
    const thread = await attempt(
      api.createThread({
        projectIds: picked,
        prompt,
        isolated,
        baseBranch: base || undefined,
        permissionMode: mode,
        model,
        effort,
        ticket
      })
    )
    setBusy(false)
    if (thread) {
      // The event usually lands first, but make sure the thread exists before selecting it.
      useStore.setState((s) => ({ threads: { ...s.threads, [thread.id]: s.threads[thread.id] ?? thread } }))
      useStore.getState().select(thread.id)
    }
  }

  return (
    <Modal title="New thread" wide>
      <label className="field">
        <span>Project</span>
        <div className="field-row">
          <select className="select grow" value={projectId} onChange={(e) => setProjectId(e.target.value)}>
            {projects.length === 0 && <option value="">No projects yet</option>}
            {projects.map((p) => (
              <option key={p.id} value={p.id}>
                {p.name} ({p.path})
              </option>
            ))}
          </select>
          <button className="btn" onClick={() => void addProject()}>
            Add folder…
          </button>
        </div>
      </label>

      {others.length > 0 && (
        <div className="field">
          <span>Also work in</span>
          <div className="chips">
            {others.map((p) => {
              const on = extra.includes(p.id)
              return (
                <button
                  key={p.id}
                  className={`chip ${on ? 'on' : ''}`}
                  title={p.path}
                  aria-pressed={on}
                  onClick={() => setExtra((list) => (on ? list.filter((id) => id !== p.id) : [...list, p.id]))}
                >
                  {on ? '✓ ' : '+ '}
                  {p.name}
                </button>
              )
            })}
          </div>
        </div>
      )}

      {settings.jira.enabled && (
        <div className="field">
          <span>Ticket</span>
          <div className="field-row">
            <input
              className="input"
              value={ticket}
              placeholder="e.g. SHOP-482"
              spellCheck={false}
              onChange={(e) => {
                setTicket(e.target.value)
                setPreview(null)
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void fetchTicket()
              }}
            />
            <button className="btn" disabled={!ticket.trim() || fetching} onClick={() => void fetchTicket()}>
              {fetching ? 'Fetching…' : 'Fetch from Jira'}
            </button>
          </div>
          {preview && (
            <span className="muted small">
              {preview.title}
              {preview.status ? ` · ${preview.status}` : ''}
            </span>
          )}
        </div>
      )}

      <label className="field">
        <span>What should this thread get done?</span>
        <textarea
          className="input area"
          autoFocus
          rows={5}
          value={prompt}
          placeholder="One task, small enough to finish. e.g. “The product cache goes stale after a price update. Find out why and fix it, with a test.”"
          onChange={(e) => setPrompt(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void start()
          }}
        />
      </label>

      <div className="field-grid four">
        <label className="field">
          <span>Agent may</span>
          <select className="select" value={mode} onChange={(e) => setMode(e.target.value as PermissionMode)}>
            <ModeOptions />
          </select>
        </label>
        <label className="field">
          <span>Model</span>
          <select className="select" value={modelShown} onChange={(e) => setModel(e.target.value)}>
            <ModelOptions current={modelShown} />
          </select>
        </label>
        <label className="field">
          <span>Effort</span>
          <select className="select" value={effortShown} onChange={(e) => setEffort(e.target.value as Effort)}>
            <EffortOptions model={modelShown} current={effortShown} />
          </select>
        </label>
        <label className="field">
          <span>Start from branch</span>
          <select
            className="select"
            value={base}
            disabled={!isolated || !project?.isGit}
            onChange={(e) => setBase(e.target.value)}
          >
            {branches.length === 0 && <option value="">{project?.isGit ? 'current HEAD' : 'not a git repo'}</option>}
            {branches.map((b) => (
              <option key={b} value={b}>
                {b}
              </option>
            ))}
          </select>
        </label>
      </div>

      {anyGit && (
        <label className="check">
          <input type="checkbox" checked={isolated} onChange={(e) => setIsolated(e.target.checked)} />
          <span>
            Give this thread its own worktree and branch{picked.length > 1 ? ' in each repository' : ''}
            <span className="muted small">
              {' '}
              — parallel threads cannot overwrite each other
              {picked.length > 1 ? '; the other repositories start from their current branch' : ''}
            </span>
          </span>
        </label>
      )}

      <div className="modal-actions">
        <button className="btn ghost" onClick={() => useStore.getState().setDialog(null)}>
          Cancel
        </button>
        <button className="btn primary" disabled={!project || !prompt.trim() || busy} onClick={() => void start()}>
          {busy ? 'Starting…' : 'Start thread'}
        </button>
      </div>
    </Modal>
  )
}

const SWITCH_ORDER: Bucket[] = ['needs', 'working', 'open', 'parked', 'done']

export function Switcher(): React.JSX.Element {
  const threads = useStore((s) => s.threads)
  const [query, setQuery] = useState('')
  const [index, setIndex] = useState(0)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [searching, setSearching] = useState(false)
  const listRef = useRef<HTMLDivElement>(null)

  // Beyond titles and summaries: look inside every conversation, a moment after you stop typing.
  useEffect(() => {
    const q = query.trim()
    if (q.length < 2) {
      setSearching(false)
      return setHits([])
    }
    let live = true
    setSearching(true)
    const done = (found: SearchHit[]): void => {
      if (!live) return
      setHits(found)
      setSearching(false)
    }
    const timer = setTimeout(() => void api.search(q).then(done, () => done([])), 180)
    return () => {
      live = false
      clearTimeout(timer)
    }
  }, [query])

  const matches = useMemo(() => {
    const q = query.trim().toLowerCase()
    const sorted = sortByRecent(Object.values(threads)).sort(
      (a, b) => SWITCH_ORDER.indexOf(bucketOf(a)) - SWITCH_ORDER.indexOf(bucketOf(b))
    )
    if (!q) return sorted
    return sorted.filter((t) =>
      [t.title, t.goal, t.recap?.summary, t.note, t.ticket, t.ticketTitle, ...t.repos.map((r) => r.name)]
        .join(' ')
        .toLowerCase()
        .includes(q)
    )
  }, [threads, query])

  const found = hits.filter((hit) => threads[hit.threadId])
  const total = matches.length + found.length
  const go = (i: number, beside = false): void => {
    const { select, openBeside, setDialog } = useStore.getState()
    const hit = found[i - matches.length]
    const id = i < matches.length ? matches[i].id : hit?.threadId
    if (!id) return
    if (beside) {
      openBeside(id)
      setDialog(null)
    }
    if (hit && i >= matches.length) select(id, hit.itemId)
    else if (!beside) select(id)
  }

  useEffect(() => setIndex(0), [query])
  useEffect(() => {
    listRef.current?.querySelector('.switch-row.on')?.scrollIntoView({ block: 'nearest' })
  }, [index])

  return (
    <Modal>
      <input
        className="input switch-input"
        autoFocus
        placeholder="Switch to a thread, or search every conversation…  (Ctrl+Enter opens it beside)"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown') {
            e.preventDefault()
            setIndex((i) => Math.min(total - 1, i + 1))
          } else if (e.key === 'ArrowUp') {
            e.preventDefault()
            setIndex((i) => Math.max(0, i - 1))
          } else if (e.key === 'Enter') {
            go(index, e.ctrlKey || e.metaKey)
          }
        }}
      />
      <div className="switch-list" ref={listRef}>
        {matches.map((thread, i) => {
          const bucket = bucketOf(thread)
          return (
            <button
              key={thread.id}
              className={`switch-row ${i === index ? 'on' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => useStore.getState().select(thread.id)}
            >
              <span className={`dot dot-${bucket} ${thread.run === 'error' ? 'dot-error' : ''}`} />
              <span className="switch-title">
                {thread.ticket && <span className="ticket-key">{thread.ticket}</span>} {thread.title}
              </span>
              <Badges badges={thread.badges} />
              <span className="muted small">{bucket === 'needs' ? statusLabel(thread) : BUCKET_LABEL[bucket]}</span>
            </button>
          )
        })}
        {found.length > 0 && <div className="switch-heading">In conversations</div>}
        {found.map((hit, n) => {
          const i = matches.length + n
          return (
            <button
              key={hit.threadId + hit.itemId}
              className={`switch-row hit ${i === index ? 'on' : ''}`}
              onMouseEnter={() => setIndex(i)}
              onClick={() => go(i)}
            >
              <span className="hit-body">
                <span className="hit-where">
                  {threads[hit.threadId].title}
                  <span className="muted">
                    {' '}
                    · {hit.kind === 'user' ? 'you' : hit.kind === 'assistant' ? 'agent' : hit.kind === 'tool' ? 'tool' : 'note'}
                  </span>
                </span>
                <span className="hit-snippet">{hit.snippet}</span>
              </span>
            </button>
          )
        })}
        {total === 0 && (
          <p className="muted pad">
            {searching ? 'Searching the conversations…' : query.trim() ? 'Nothing found.' : 'No threads yet.'}
          </p>
        )}
      </div>
    </Modal>
  )
}

export function ParkDialog({ thread }: { thread: Thread }): React.JSX.Element {
  const [note, setNote] = useState(thread.note)
  const park = async (): Promise<void> => {
    await attempt(api.updateThread(thread.id, { note, state: 'parked' }))
    useStore.getState().select(null)
  }
  return (
    <Modal title="Park this thread">
      <p className="muted">
        Parking takes it off your mental load. Leave a note so your future self can pick it up without rereading
        everything.
      </p>
      <textarea
        className="input area"
        autoFocus
        rows={4}
        value={note}
        placeholder="e.g. Waiting on the API team to confirm the new field name. Then rerun the migration test."
        onChange={(e) => setNote(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) void park()
        }}
      />
      <div className="modal-actions">
        <button className="btn ghost" onClick={() => useStore.getState().setDialog(null)}>
          Cancel
        </button>
        <button className="btn primary" onClick={() => void park()}>
          Park thread
        </button>
      </div>
    </Modal>
  )
}

export function DeleteDialog({ thread }: { thread: Thread }): React.JSX.Element {
  const [removeWorktree, setRemoveWorktree] = useState(true)
  const worktrees = thread.repos.filter((repo) => repo.isolated)
  return (
    <Modal title="Delete this thread?">
      <p>
        <b>{thread.title}</b> and its conversation will be removed from AIDE. This cannot be undone.
      </p>
      {worktrees.length > 0 && (
        <label className="check">
          <input type="checkbox" checked={removeWorktree} onChange={(e) => setRemoveWorktree(e.target.checked)} />
          <span>
            Also remove its {worktrees.length === 1 ? 'worktree folder' : `${worktrees.length} worktree folders`},
            including uncommitted changes
            <span className="muted small">
              {' '}
              — the branch <span className="mono">{worktrees[0].branch}</span> and its commits are kept
            </span>
          </span>
        </label>
      )}
      <div className="modal-actions">
        <button className="btn ghost" onClick={() => useStore.getState().setDialog(null)}>
          Cancel
        </button>
        <button
          className="btn danger"
          onClick={() => {
            useStore.getState().setDialog(null)
            void attempt(api.deleteThread(thread.id, removeWorktree))
          }}
        >
          Delete thread
        </button>
      </div>
    </Modal>
  )
}

const describeRepo = (repo: ShipRepo): string => {
  if (repo.blocked) return repo.blocked
  const parts = [
    repo.dirty ? `${repo.dirty} file${repo.dirty === 1 ? '' : 's'} to commit` : 'nothing to commit',
    `${repo.commits} commit${repo.commits === 1 ? '' : 's'} on the branch`
  ]
  if (repo.commits) parts.push(repo.unpushed === undefined ? 'never pushed' : repo.unpushed ? `${repo.unpushed} not pushed` : 'pushed')
  return parts.join(' · ')
}

/** Commit the thread's work, push its branch and open the pull request, without leaving the thread. */
export function ShipDialog({ thread }: { thread: Thread }): React.JSX.Element {
  const [repos, setRepos] = useState<ShipRepo[] | null>(null)
  const [picked, setPicked] = useState<string[]>([])
  const [message, setMessage] = useState(`${thread.ticket ? `${thread.ticket}: ` : ''}${thread.title}`)
  const [how, setHow] = useState<'commit' | 'push' | 'pr'>('commit')
  const [draft, setDraft] = useState(false)
  const [busy, setBusy] = useState(false)
  const [results, setResults] = useState<ShipResult[] | null>(null)
  const working = thread.run === 'working' || thread.run === 'blocked'

  useEffect(() => {
    let live = true
    void attempt(api.shipStatus(thread.id)).then((list) => {
      if (!live || !list) return
      setRepos(list)
      const usable = list.filter((repo) => !repo.blocked && (repo.dirty > 0 || repo.commits > 0))
      setPicked(usable.map((repo) => repo.projectId))
      // Default to the furthest step that makes sense for these repositories.
      setHow(usable.some((repo) => repo.github) ? 'pr' : usable.some((repo) => repo.hasRemote) ? 'push' : 'commit')
    })
    return () => {
      live = false
    }
  }, [thread.id])

  const chosen = (repos ?? []).filter((repo) => picked.includes(repo.projectId))
  const dirty = chosen.some((repo) => repo.dirty > 0)
  const canPush = chosen.some((repo) => repo.hasRemote)
  const canPr = chosen.some((repo) => repo.github)
  const bases = [...new Set(chosen.map((repo) => repo.github?.base).filter(Boolean))]
  const nothing = !chosen.length || (how === 'commit' && !dirty)

  const run = async (): Promise<void> => {
    setBusy(true)
    const done = await attempt(
      api.ship(thread.id, { projectIds: picked, message, push: how !== 'commit', pr: how === 'pr', draft })
    )
    setBusy(false)
    if (done) setResults(done)
  }

  if (results) {
    return (
      <Modal title="Done">
        <ul className="ship-results">
          {results.map((result) => (
            <li key={result.repo}>
              <b>{result.repo}</b>
              <span>
                {[result.committed && 'Committed', result.pushed && 'Pushed', result.prUrl && 'Pull request opened']
                  .filter(Boolean)
                  .join(' · ') || 'Nothing done'}
              </span>
              {result.note && <span className="muted small">{result.note}</span>}
              {result.prUrl && (
                <button className="link" onClick={() => void attempt(api.openExternal(result.prUrl!))}>
                  {result.prUrl}
                </button>
              )}
              {result.compareUrl && (
                <button className="btn small" onClick={() => void attempt(api.openExternal(result.compareUrl!))}>
                  Open the pull request on GitHub
                </button>
              )}
            </li>
          ))}
          {results.length === 0 && <li className="muted">No repository was selected.</li>}
        </ul>
        <div className="modal-actions">
          <button className="btn primary" onClick={() => useStore.getState().setDialog(null)}>
            Close
          </button>
        </div>
      </Modal>
    )
  }

  return (
    <Modal title="Commit and push">
      {working && <div className="wip-warning">The agent is still working. Wait for its turn to end before committing.</div>}
      {!repos && <p className="muted">Checking the repositories…</p>}
      {repos && (
        <div className="ship-repos">
          {repos.map((repo) => (
            <label className={`check ${repo.blocked ? 'disabled' : ''}`} key={repo.projectId}>
              <input
                type="checkbox"
                disabled={Boolean(repo.blocked)}
                checked={picked.includes(repo.projectId)}
                onChange={(e) =>
                  setPicked((list) =>
                    e.target.checked ? [...list, repo.projectId] : list.filter((id) => id !== repo.projectId)
                  )
                }
              />
              <span>
                <b>{repo.name}</b> {repo.branch && <span className="mono muted small">{repo.branch}</span>}
                <span className="muted small ship-state">{describeRepo(repo)}</span>
              </span>
            </label>
          ))}
        </div>
      )}
      {dirty && (
        <label className="field">
          <span>Commit message</span>
          <textarea className="input area" rows={3} value={message} onChange={(e) => setMessage(e.target.value)} />
        </label>
      )}
      <div className="chips ship-how">
        <button className={`chip ${how === 'commit' ? 'on' : ''}`} onClick={() => setHow('commit')}>
          Commit only
        </button>
        <button className={`chip ${how === 'push' ? 'on' : ''}`} disabled={!canPush} onClick={() => setHow('push')}>
          Commit and push
        </button>
        <button
          className={`chip ${how === 'pr' ? 'on' : ''}`}
          disabled={!canPr}
          title={canPr ? undefined : 'None of the selected repositories has its origin on GitHub'}
          onClick={() => setHow('pr')}
        >
          Commit, push and open a pull request
        </button>
      </div>
      {how === 'pr' && (
        <label className="check">
          <input type="checkbox" checked={draft} onChange={(e) => setDraft(e.target.checked)} />
          <span>
            Open it as a draft
            <span className="muted small">
              {' '}
              — into {bases.join(', ') || 'the default branch'}, titled “{thread.ticket ? `${thread.ticket}: ` : ''}
              {thread.title}”
            </span>
          </span>
        </label>
      )}
      <div className="modal-actions">
        <button className="btn ghost" onClick={() => useStore.getState().setDialog(null)}>
          Cancel
        </button>
        <button
          className="btn primary"
          disabled={busy || working || nothing || (dirty && !message.trim())}
          onClick={() => void run()}
        >
          {busy ? 'Working…' : how === 'commit' ? 'Commit' : how === 'push' ? 'Commit and push' : 'Commit, push, open PR'}
        </button>
      </div>
    </Modal>
  )
}

const KEYSTORE = isMac ? 'the macOS Keychain' : 'Windows Credential Manager'

/** Who AIDE is on GitHub, and a way to sign in without copying a token around. */
function GithubSignIn(): React.JSX.Element {
  const hasToken = useStore((s) => s.settings.github.hasToken)
  const [auth, setAuth] = useState<GithubAuth | null>(null)
  const [busy, setBusy] = useState(false)
  const [manual, setManual] = useState(hasToken)

  useEffect(() => {
    let live = true
    void api.githubAuth().then(
      (found) => live && setAuth(found),
      () => live && setAuth({ source: null, canSignIn: false })
    )
    return () => {
      live = false
    }
  }, [hasToken])

  const signIn = async (): Promise<void> => {
    setBusy(true)
    const signedIn = await attempt(api.githubSignIn())
    setBusy(false)
    if (signedIn) setAuth(signedIn)
  }

  const via =
    auth?.source === 'git'
      ? `your git sign-in, kept in ${KEYSTORE}`
      : auth?.source === 'gh'
        ? 'the GitHub CLI'
        : auth?.source === 'env'
          ? 'a token in the environment'
          : 'the token saved here'

  return (
    <div className="field">
      <span>Sign-in</span>
      {!auth && <span className="muted small">Checking…</span>}
      {auth?.source && (
        <span className="signin-state">
          <span className="pill tone-done">Signed in</span>
          {auth.login && <b>{auth.login}</b>}
          <span className="muted small">through {via}</span>
        </span>
      )}
      {auth && !auth.source && (
        <span className="signin-state">
          <span className="pill tone-neutral">Not signed in</span>
          <span className="muted small">Public repositories work without it; private ones and opening pull requests need it.</span>
        </span>
      )}
      {auth && !auth.source && (
        <div className="field-row">
          {auth.canSignIn && (
            <button className="btn" disabled={busy} onClick={() => void signIn()}>
              {busy ? 'Finish in your browser…' : 'Sign in with GitHub'}
            </button>
          )}
          {!manual && (
            <button className="btn ghost" onClick={() => setManual(true)}>
              Use a token instead
            </button>
          )}
        </div>
      )}
      {auth && !auth.source && !auth.canSignIn && (
        <span className="muted small">
          Browser sign-in needs Git Credential Manager (it comes with Git for Windows; on macOS install
          git-credential-manager). If you are already signed in to git or the GitHub CLI, AIDE uses that by itself.
        </span>
      )}
      {(manual || hasToken) && (
        <>
          <TokenField name="github" saved={hasToken} placeholder="Personal access token" />
          <span className="muted small">
            Encrypted with {isMac ? 'the macOS Keychain' : 'Windows data protection'} for your user account, and sent only to github.com.
          </span>
        </>
      )}
    </div>
  )
}

/** A token field that only ever sends the value one way: you type it, AIDE encrypts and stores it. */
function TokenField({
  name,
  saved,
  placeholder
}: {
  name: SecretName
  saved: boolean
  placeholder: string
}): React.JSX.Element {
  const [value, setValue] = useState('')
  const save = async (): Promise<void> => {
    await attempt(api.setSecret(name, value))
    setValue('')
  }
  return (
    <div className="field-row">
      <input
        className="input"
        type="password"
        autoComplete="off"
        value={value}
        placeholder={saved ? 'A token is saved. Type a new one to replace it' : placeholder}
        onChange={(e) => setValue(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && value.trim()) void save()
        }}
      />
      <button className="btn" disabled={!value.trim()} onClick={() => void save()}>
        Save
      </button>
      {saved && (
        <button className="btn ghost" onClick={() => void attempt(api.setSecret(name, ''))}>
          Forget
        </button>
      )}
    </div>
  )
}

function Integrations(): React.JSX.Element {
  const jira = useStore((s) => s.settings.jira)
  const github = useStore((s) => s.settings.github)
  const [site, setSite] = useState(jira.baseUrl)
  const [email, setEmail] = useState(jira.email)
  return (
    <>
      <h3 className="settings-sub">Integrations</h3>
      <p className="muted small">
        Optional. Each one adds to a thread's Links panel; leave them off where you do not use the service.
      </p>

      <div className={`integration ${jira.enabled ? 'on' : ''}`}>
        <label className="check">
          <input
            type="checkbox"
            checked={jira.enabled}
            onChange={(e) => void attempt(api.setSettings({ jira: { enabled: e.target.checked } }))}
          />
          <span>
            <b>Jira</b>
            <span className="muted small"> — link a thread to its ticket; shows the ticket and its parent, with their status</span>
          </span>
        </label>
        {jira.enabled && (
          <div className="integration-body">
            <div className="field-grid">
              <label className="field">
                <span>Site address</span>
                <input
                  className="input"
                  value={site}
                  placeholder="https://yourcompany.atlassian.net"
                  spellCheck={false}
                  onChange={(e) => setSite(e.target.value)}
                  onBlur={() => void attempt(api.setSettings({ jira: { baseUrl: site } }))}
                />
              </label>
              <label className="field">
                <span>Sign-in type</span>
                <select
                  className="select"
                  value={jira.auth}
                  onChange={(e) => void attempt(api.setSettings({ jira: { auth: e.target.value as 'cloud' | 'server' } }))}
                >
                  <option value="cloud">Jira Cloud (email + API token)</option>
                  <option value="server">Data Center (personal access token)</option>
                </select>
              </label>
            </div>
            {jira.auth === 'cloud' && (
              <label className="field">
                <span>Atlassian account email</span>
                <input
                  className="input"
                  value={email}
                  spellCheck={false}
                  onChange={(e) => setEmail(e.target.value)}
                  onBlur={() => void attempt(api.setSettings({ jira: { email } }))}
                />
              </label>
            )}
            <div className="field">
              <span>{jira.auth === 'cloud' ? 'API token' : 'Personal access token'}</span>
              <TokenField name="jira" saved={jira.hasToken} placeholder="Paste your token" />
              <span className="muted small">
                Encrypted with {isMac ? 'the macOS Keychain' : 'Windows data protection'} for your user account, never shown
                again, and sent only to your Jira site.
              </span>
            </div>
          </div>
        )}
      </div>

      <div className={`integration ${github.enabled ? 'on' : ''}`}>
        <label className="check">
          <input
            type="checkbox"
            checked={github.enabled}
            onChange={(e) => void attempt(api.setSettings({ github: { enabled: e.target.checked } }))}
          />
          <span>
            <b>GitHub pull requests</b>
            <span className="muted small">
              {' '}
              — shows the pull requests of the thread's own branch, with their checks and review, and opens new ones
            </span>
          </span>
        </label>
        {github.enabled && (
          <div className="integration-body">
            <GithubSignIn />
          </div>
        )}
      </div>
    </>
  )
}

export function SettingsDialog(): React.JSX.Element {
  const settings = useStore((s) => s.settings)
  const projects = useStore((s) => s.projects)
  const [editor, setEditor] = useState(settings.editorCommand)
  const [prefix, setPrefix] = useState(settings.branchPrefix)
  useEffect(() => setPrefix(settings.branchPrefix), [settings.branchPrefix])
  const [shell, setShell] = useState(settings.terminalShell)
  const models = useStore((s) => s.models)
  const modelShown = shownModel(models, settings.defaultModel)
  const effortShown = shownEffort(models, settings.defaultEffort)
  useEffect(() => setShell(settings.terminalShell), [settings.terminalShell])
  return (
    <Modal title="Settings" wide>
      <div className="field-grid">
        <label className="field">
          <span>Editor command</span>
          <input
            className="input"
            value={editor}
            placeholder="code"
            onChange={(e) => setEditor(e.target.value)}
            onBlur={() => void attempt(api.setSettings({ editorCommand: editor }))}
          />
          <span className="muted small">Used by “Open in editor”, e.g. code, cursor, rider.</span>
        </label>
        <label className="field">
          <span>New threads may</span>
          <select
            className="select"
            value={settings.defaultPermissionMode}
            onChange={(e) => void attempt(api.setSettings({ defaultPermissionMode: e.target.value as PermissionMode }))}
          >
            <ModeOptions />
          </select>
        </label>
        <label className="field">
          <span>New threads use</span>
          <select
            className="select"
            value={modelShown}
            onChange={(e) => void attempt(api.setSettings({ defaultModel: e.target.value }))}
          >
            <ModelOptions current={modelShown} />
          </select>
        </label>
        <label className="field">
          <span>New threads think with</span>
          <select
            className="select"
            value={effortShown}
            onChange={(e) => void attempt(api.setSettings({ defaultEffort: e.target.value as Effort }))}
          >
            <EffortOptions model={modelShown} current={effortShown} />
          </select>
        </label>
        <label className="field">
          <span>Branch prefix</span>
          <input
            className="input"
            value={prefix}
            spellCheck={false}
            placeholder="aide/"
            onChange={(e) => setPrefix(e.target.value)}
            onBlur={() => void attempt(api.setSettings({ branchPrefix: prefix }))}
          />
          <span className="muted small">
            Thread branches are named {settings.branchPrefix || ''}TICKET-task-id.
          </span>
        </label>
        <label className="field">
          <span>Terminal shell</span>
          <input
            className="input"
            value={shell}
            spellCheck={false}
            placeholder={navigator.platform.startsWith('Win') ? 'PowerShell' : 'Your login shell'}
            onChange={(e) => setShell(e.target.value)}
            onBlur={() => void attempt(api.setSettings({ terminalShell: shell }))}
          />
          <span className="muted small">A program and its arguments, e.g. "C:\Program Files\Git\bin\bash.exe" -l. Applies to new terminals.</span>
        </label>
      </div>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.autoRecap}
          onChange={(e) => void attempt(api.setSettings({ autoRecap: e.target.checked }))}
        />
        <span>
          Write a “Where was I?” summary after every turn
          <span className="muted small"> — one small extra model call per turn</span>
        </span>
      </label>
      <label className="check">
        <input
          type="checkbox"
          checked={settings.notifications}
          onChange={(e) => void attempt(api.setSettings({ notifications: e.target.checked }))}
        />
        <span>Notify me when a thread I am not looking at needs me</span>
      </label>

      <Integrations />

      <h3 className="settings-sub">Projects</h3>
      <ul className="project-list">
        {projects.map((project) => (
          <li key={project.id}>
            <span>
              <b>{project.name}</b> <span className="muted small mono">{project.path}</span>
            </span>
            <button className="link" onClick={() => void attempt(api.removeProject(project.id))}>
              Remove
            </button>
          </li>
        ))}
        {projects.length === 0 && <li className="muted">No projects yet.</li>}
      </ul>
      <div className="modal-actions">
        <button className="btn" onClick={() => void attempt(api.addProject())}>
          Add project folder…
        </button>
        <button className="btn primary" onClick={() => useStore.getState().setDialog(null)}>
          Close
        </button>
      </div>
    </Modal>
  )
}
