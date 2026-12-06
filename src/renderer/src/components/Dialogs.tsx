import { useEffect, useMemo, useRef, useState } from 'react'
import type {
  Effort,
  GithubAuth,
  PermissionMode,
  SearchHit,
  SecretName,
  ShipRepo,
  ShipResult,
  Theme,
  Thread
} from '../../../shared/types'
import { api, attempt, isMac, useStore } from '../store'
import { ago, BUCKET_LABEL, bucketOf, effortChoices, fullTitle, shownEffort, shownModel, sortByRecent, statusLabel, type Bucket } from '../util'
import { Badges, ThreadKey } from './icons'
import { ModelOptions } from './Pickers'
import { PluginChecks, PluginSwitches } from './PluginTabs'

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
      [t.title, t.goal, t.recap?.summary, t.note, t.ticket, t.ticketTitle, t.issue && `#${t.issue.number}`, ...t.repos.map((r) => r.name)]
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
                <ThreadKey thread={thread} /> {thread.title}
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
                  {fullTitle(threads[hit.threadId])}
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
      setPicked(usable.map((repo) => repo.repoId))
      // Default to the furthest step that makes sense for these repositories.
      setHow(usable.some((repo) => repo.github) ? 'pr' : usable.some((repo) => repo.hasRemote) ? 'push' : 'commit')
    })
    return () => {
      live = false
    }
  }, [thread.id])

  const chosen = (repos ?? []).filter((repo) => picked.includes(repo.repoId))
  const dirty = chosen.some((repo) => repo.dirty > 0)
  const canPush = chosen.some((repo) => repo.hasRemote)
  const canPr = chosen.some((repo) => repo.github)
  const bases = [...new Set(chosen.map((repo) => repo.github?.base).filter(Boolean))]
  const nothing = !chosen.length || (how === 'commit' && !dirty)

  const run = async (): Promise<void> => {
    setBusy(true)
    const done = await attempt(
      api.ship(thread.id, { repoIds: picked, message, push: how !== 'commit', pr: how === 'pr', draft })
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
            <label className={`check ${repo.blocked ? 'disabled' : ''}`} key={repo.repoId}>
              <input
                type="checkbox"
                disabled={Boolean(repo.blocked)}
                checked={picked.includes(repo.repoId)}
                onChange={(e) =>
                  setPicked((list) =>
                    e.target.checked ? [...list, repo.repoId] : list.filter((id) => id !== repo.repoId)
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

/** What you added to AIDE yourself, and where it is looked for. */
function Plugins(): React.JSX.Element {
  const plugins = useStore((s) => s.plugins)
  const folders = useStore((s) => s.settings.plugins.folders)
  const off = useStore((s) => s.settings.plugins.off)
  const moved = useStore((s) => Object.keys(s.settings.plugins.layout ?? {}).length > 0)
  return (
    <>
      <h3 className="settings-sub">Plugins</h3>
      <p className="muted small">
        Things of your own, each a piece you can have or leave out: a page of a project, a section on a project's page, a page of a thread, a
        section in a thread's side panel. A plugin is a folder with an aide-plugin.json in it, which says what it adds and where; the README says
        what goes in that file. AIDE looks in the folder .aide/plugins in your home folder and in the folders you add here. A plugin's commands run
        on this computer, as you.
      </p>
      <PluginSwitches
        plugins={plugins}
        off={off}
        onChange={(key, on) => void attempt(api.setPluginEnabled(key, on))}
        detail={(plugin) => (
          <>
            <div className="plugin-where mono muted">{plugin.dir}</div>
            {plugin.error && <p className="link-error">{plugin.error}</p>}
            {!off.includes(plugin.id) && <PluginChecks plugin={plugin} />}
          </>
        )}
      />
      {!plugins.length && <p className="muted small">None found yet.</p>}
      {plugins.length > 0 && (
        <p className="muted small">
          Where a piece sits is yours to decide: drag its tab, or the heading of its section, to where you want it.{' '}
          {moved && (
            <button className="link small" onClick={() => void attempt(api.setPluginLayout(null))}>
              Put them back where the plugins put them
            </button>
          )}
        </p>
      )}
      {folders.map((folder) => (
        <div key={folder} className="pp-folder">
          <span className="mono small">{folder}</span>
          <button className="link small" onClick={() => void attempt(api.removePluginFolder(folder))}>
            Leave out
          </button>
        </div>
      ))}
      <div className="plugin-actions">
        <button className="btn small" onClick={() => void attempt(api.addPluginFolder())}>
          Add a folder…
        </button>
        <button className="btn small" title="Read the plugin folders again, after you added or changed a plugin" onClick={() => void attempt(api.rescanPlugins())}>
          Look again
        </button>
      </div>
    </>
  )
}

/** What a newer AIDE brings, and the way to take it. */
export function UpdateDialog(): React.JSX.Element | null {
  const update = useStore((s) => s.update)
  const working = useStore((s) => Object.values(s.threads).filter((thread) => thread.run === 'working').length)
  if (!update?.can) return null
  const updating = update.busy === 'updating'
  const shown = update.changes.slice(0, 12)
  return (
    <Modal title="A newer AIDE">
      {updating && !update.dev ? (
        <p>AIDE closes now, builds itself again and comes back by itself. That takes a moment.</p>
      ) : (
        <>
          {shown.length > 0 ? (
            <ul className="update-changes">
              {shown.map((change, index) => (
                <li key={index}>{change}</li>
              ))}
              {update.changes.length > shown.length && <li className="muted">and {update.changes.length - shown.length} more</li>}
            </ul>
          ) : (
            <p className="muted">This copy has everything {update.follows} has.</p>
          )}
          <p className="muted small">
            {update.dev
              ? 'This copy runs with "npm run dev": AIDE takes the changes, and you start it again yourself.'
              : 'AIDE takes the changes, builds itself again and starts anew. Your threads are kept.'}
            {working > 0 && !update.dev && ` ${working === 1 ? '1 thread is' : `${working} threads are`} working now and will stop where ${working === 1 ? 'it is' : 'they are'}.`}
          </p>
          {update.error && <p className="link-error">{update.error}</p>}
        </>
      )}
      <div className="modal-actions">
        <button className="btn" onClick={() => useStore.getState().setDialog(null)}>
          {shown.length > 0 && !updating ? 'Not now' : 'Close'}
        </button>
        {shown.length > 0 && (
          <button className="btn primary" disabled={Boolean(update.busy)} onClick={() => void attempt(api.applyUpdate())}>
            {updating ? 'Updating…' : update.dev ? 'Take the changes' : 'Update and restart'}
          </button>
        )}
      </div>
    </Modal>
  )
}

/** In Settings: what this copy follows, how it stands, and a look right now. */
function Updates(): React.JSX.Element | null {
  const update = useStore((s) => s.update)
  if (!update?.can) return null
  const count = update.changes.length
  return (
    <>
      <h3 className="settings-sub">Updates</h3>
      <p className="muted small update-line">
        <span>
          This copy of AIDE follows {update.follows}.{' '}
          {count > 0
            ? `${count === 1 ? '1 new change is' : `${count} new changes are`} ready.`
            : update.checkedAt
              ? `It is up to date, looked ${ago(update.checkedAt)}.`
              : ''}
        </span>
        {count > 0 && (
          <button className="link small" onClick={() => useStore.getState().setDialog('update')}>
            See what is new
          </button>
        )}
        <button className="link small" disabled={Boolean(update.busy)} onClick={() => void attempt(api.checkUpdate())}>
          {update.busy === 'checking' ? 'Looking…' : 'Look now'}
        </button>
      </p>
      {update.error && <p className="link-error">{update.error}</p>}
    </>
  )
}

export function SettingsDialog(): React.JSX.Element {
  const settings = useStore((s) => s.settings)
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
          <span>Look</span>
          <select className="select" value={settings.theme} onChange={(e) => void attempt(api.setSettings({ theme: e.target.value as Theme }))}>
            <option value="light">Light</option>
            <option value="dark">Dark</option>
            <option value="system">Same as the system</option>
          </select>
        </label>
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
      <Plugins />
      <Updates />

      <p className="muted small">
        What is set here applies everywhere. A project can set its own model, permissions, branch names, folders and instructions on its page, and
        projects inside it inherit them.
      </p>
      <div className="modal-actions">
        <button className="btn primary" onClick={() => useStore.getState().setDialog(null)}>
          Close
        </button>
      </div>
    </Modal>
  )
}
