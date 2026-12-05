import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Effort, PermissionMode, ThreadSuggestion } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { sortByRecent } from '../util'
import { Icon } from './icons'
import { RunPickers } from './Pickers'

/** The text of a thread that is being written, kept while you look at something else. */
const DRAFT = 'new-thread'

/**
 * Starting a thread is writing what you want. The ticket named in the text
 * and the project the work belongs to are found for you. Which repositories
 * of the project it takes is not asked: the ones you name are there from the
 * start and the others join when the work reaches them.
 */
export function NewThread(): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const repos = useStore((s) => s.repos)
  const settings = useStore((s) => s.settings)
  const prompt = useStore((s) => s.drafts[DRAFT]) ?? ''
  const setPrompt = (value: string): void => useStore.getState().setDraft(DRAFT, value)
  const lastProjectId = useMemo(
    () => sortByRecent(Object.values(useStore.getState().threads))[0]?.projectId ?? useStore.getState().projects[0]?.id ?? '',
    []
  )
  const [picked, setPicked] = useState<string[]>(lastProjectId ? [lastProjectId] : [])
  /** Once you choose the projects yourself, suggestions no longer change them. */
  const [manual, setManual] = useState(false)
  /** Repositories you added to or took out of the ones found in your text. */
  const [added, setAdded] = useState<string[]>([])
  const [dropped, setDropped] = useState<string[]>([])
  const [isolated, setIsolated] = useState(true)
  const [mode, setMode] = useState<PermissionMode>(settings.defaultPermissionMode)
  const [model, setModel] = useState(settings.defaultModel)
  const [effort, setEffort] = useState<Effort>(settings.defaultEffort)
  const [suggestion, setSuggestion] = useState<ThreadSuggestion | null>(null)
  const [branches, setBranches] = useState<string[]>([])
  const [base, setBase] = useState('')
  const [busy, setBusy] = useState(false)
  const asked = useRef('')
  const box = useRef<HTMLTextAreaElement>(null)

  const chosen = picked.map((id) => projects.find((p) => p.id === id)).filter((p): p is NonNullable<typeof p> => Boolean(p))
  const others = projects.filter((p) => !picked.includes(p.id))
  /** Every repository the chosen projects hold. */
  const available = repos.filter((repo) => picked.includes(repo.projectId))
  const anyGit = available.some((repo) => repo.isGit)

  /** The repositories the thread starts with: found in the text or added by you, and the only one when there is no choice. */
  const startWith = (found: ThreadSuggestion | null, among: typeof available): typeof available => {
    if (among.length === 1) return among
    const ids = [...(found?.repos.map((r) => r.repoId) ?? []), ...added].filter((id) => !dropped.includes(id))
    return [...new Set(ids)].map((id) => among.find((repo) => repo.id === id)).filter((repo): repo is (typeof among)[number] => Boolean(repo))
  }
  const starting = startWith(suggestion, available)
  const later = available.filter((repo) => !starting.includes(repo))
  const primary = starting[0]

  /** Takes over what AIDE worked out from the text, unless you have chosen the projects yourself. */
  const apply = (found: ThreadSuggestion, byHand: boolean): string[] => {
    setSuggestion(found)
    if (byHand) return picked
    const ids = found.projects.map((p) => p.projectId)
    const next = ids.length ? ids : picked.length ? picked : lastProjectId ? [lastProjectId] : []
    if (ids.length) setPicked(next)
    return next
  }

  // A repository cloned since the app started should simply be there.
  useEffect(() => void api.rescanProjects().catch(() => undefined), [])

  // Read the text for its ticket, project and repositories shortly after you stop typing.
  useEffect(() => {
    const text = prompt.trim()
    if (text.length < 3) {
      setSuggestion(null)
      return
    }
    const timer = setTimeout(() => {
      asked.current = text
      void api.suggestThread(text).then(
        (found) => asked.current === text && apply(found, manual),
        () => undefined
      )
    }, 450)
    return () => clearTimeout(timer)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [prompt, manual])

  useEffect(() => {
    setBranches([])
    setBase('')
    if (!primary?.isGit) return
    let live = true
    void api.listBranches(primary.id).then((result) => {
      if (!live) return
      setBranches(result.branches)
      setBase(result.current ?? result.branches[0] ?? '')
    })
    return () => {
      live = false
    }
  }, [primary?.id, primary?.isGit])

  useLayoutEffect(() => {
    const el = box.current
    if (!el) return
    el.style.height = 'auto'
    el.style.height = Math.min(Math.max(el.scrollHeight, 84), 320) + 'px'
  }, [prompt])

  const choose = (ids: string[]): void => {
    setManual(true)
    setPicked(ids)
  }

  const addFolder = async (): Promise<void> => {
    const project = await attempt(api.addProject())
    if (project) choose([...new Set([...picked, project.id])])
  }

  const start = async (): Promise<void> => {
    const text = prompt.trim()
    if (!text || busy) return
    setBusy(true)
    // Sent before the text was read: read it now, so the thread still links itself.
    let found = suggestion
    let ids = picked
    if (asked.current !== text) {
      asked.current = text
      found = (await api.suggestThread(text).catch(() => null)) ?? found
      if (found) ids = apply(found, manual)
    }
    if (!ids.length) {
      setBusy(false)
      useStore.getState().setError('Add a project for this thread to work in.')
      return
    }
    const thread = await attempt(
      api.createThread({
        projectIds: ids,
        repoIds: startWith(
          found,
          useStore.getState().repos.filter((repo) => ids.includes(repo.projectId))
        ).map((repo) => repo.id),
        prompt: text,
        isolated,
        baseBranch: base || undefined,
        permissionMode: mode,
        model,
        effort,
        ticket: found?.ticket?.key ?? ''
      })
    )
    setBusy(false)
    if (!thread) return
    setPrompt('')
    // The event usually lands first, but make sure the thread exists before selecting it.
    useStore.setState((s) => ({ threads: { ...s.threads, [thread.id]: s.threads[thread.id] ?? thread } }))
    useStore.getState().select(thread.id)
  }

  const reasonFor = (id: string): string | undefined => suggestion?.projects.find((p) => p.projectId === id)?.reason
  const auto = !manual && chosen.some((p) => reasonFor(p.id))

  return (
    <div className="new-thread">
      <div className="new-inner">
        <h1>What should this thread get done?</h1>
        <div className="composer large">
          <textarea
            ref={box}
            autoFocus
            rows={3}
            value={prompt}
            placeholder={
              settings.jira.enabled
                ? 'One task, small enough to finish. Name its ticket, e.g. SHOP-482, and the ticket and its repositories link themselves.'
                : 'One task, small enough to finish. e.g. “The product cache goes stale after a price update. Find out why and fix it, with a test.”'
            }
            onChange={(e) => setPrompt(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void start()
              }
            }}
          />
          <div className="composer-bar">
            <RunPickers model={model} effort={effort} mode={mode} onModel={setModel} onEffort={setEffort} onMode={setMode} />
            <span className="grow" />
            <button className="send" disabled={!prompt.trim() || busy || !projects.length} title="Start the thread (Enter)" onClick={() => void start()}>
              {busy ? <span className="spinner" /> : <Icon name="send" />}
            </button>
          </div>
        </div>

        <div className="new-where">
          <span className="new-label">Works in</span>
          {chosen.map((project) => (
            <span key={project.id} className="chip on" title={[...project.folders, reasonFor(project.id)].filter(Boolean).join('\n')}>
              <Icon name="folder" size={13} />
              {project.name}
              <button className="chip-x" title="Leave this project out" onClick={() => choose(picked.filter((id) => id !== project.id))}>
                <Icon name="close" size={11} />
              </button>
            </span>
          ))}
          <select
            className="select quiet add-project"
            value=""
            title="Work in one more project, or add one AIDE does not know yet"
            onChange={(e) => {
              if (e.target.value === '+') void addFolder()
              else if (e.target.value) choose([...picked, e.target.value])
            }}
          >
            <option value="" hidden>
              {chosen.length ? '+ Project' : '+ Add a project'}
            </option>
            {others.map((project) => (
              <option key={project.id} value={project.id}>
                {project.name}
              </option>
            ))}
            <option value="+">Add a project…</option>
          </select>
          {anyGit && (
            <>
              <span className="new-sep" />
              <label
                className="check-chip"
                title="Gives this thread its own checkout and branch of each repository it changes, so parallel threads cannot overwrite each other. Off: it works in the project's folders themselves."
              >
                <input type="checkbox" checked={isolated} onChange={(e) => setIsolated(e.target.checked)} />
                Own worktree
              </label>
              {isolated && primary?.isGit && branches.length > 1 && (
                <label className="from-branch" title={`The branch of ${primary.name} this thread starts from`}>
                  <Icon name="branch" size={13} />
                  <select className="select quiet" value={base} onChange={(e) => setBase(e.target.value)}>
                    {branches.map((branch) => (
                      <option key={branch} value={branch}>
                        {branch}
                      </option>
                    ))}
                  </select>
                </label>
              )}
            </>
          )}
        </div>

        {available.length > 1 && (
          <div className="new-where new-repos">
            <span className="new-label">Starts in</span>
            {starting.map((repo) => (
              <span
                key={repo.id}
                className="chip on"
                title={[repo.path, suggestion?.repos.find((r) => r.repoId === repo.id)?.reason].filter(Boolean).join('\n')}
              >
                {repo.name}
                <button
                  className="chip-x"
                  title="Not from the start"
                  onClick={() => {
                    setAdded((list) => list.filter((id) => id !== repo.id))
                    setDropped((list) => [...list, repo.id])
                  }}
                >
                  <Icon name="close" size={11} />
                </button>
              </span>
            ))}
            {later.length > 0 && (
              <select
                className="select quiet add-project"
                value=""
                title="A repository you already know this work changes"
                onChange={(e) => {
                  const id = e.target.value
                  if (!id) return
                  setDropped((list) => list.filter((other) => other !== id))
                  setAdded((list) => [...list, id])
                }}
              >
                <option value="" hidden>
                  + Repository
                </option>
                {later.map((repo) => (
                  <option key={repo.id} value={repo.id}>
                    {repo.name}
                  </option>
                ))}
              </select>
            )}
            <span className="muted small new-later">
              {starting.length
                ? `${later.length} more join when the work reaches them`
                : `none yet: the ${available.length} repositories join as the work reaches them`}
            </span>
          </div>
        )}

        {suggestion?.ticket && (
          <div className="new-ticket" title="Found in your message. The thread is linked to it and its branch is named after it.">
            <span className="ticket-key">{suggestion.ticket.key}</span>
            <span className="new-ticket-title">{suggestion.ticket.title}</span>
            {suggestion.ticket.status && <span className="pill">{suggestion.ticket.status}</span>}
            <span className="muted small">linked automatically</span>
          </div>
        )}
        {auto && (
          <p className="muted small new-why">
            {chosen
              .filter((p) => reasonFor(p.id))
              .map((p) => `${p.name}: ${reasonFor(p.id)!.toLowerCase()}`)
              .join(' · ')}
          </p>
        )}
        {projects.length === 0 && (
          <p className="new-empty">
            A thread works in a project: a repository, or the folder that holds a project's repositories.{' '}
            <button className="link" onClick={() => void addFolder()}>
              Add a project
            </button>{' '}
            to begin.
          </p>
        )}
      </div>
    </div>
  )
}
