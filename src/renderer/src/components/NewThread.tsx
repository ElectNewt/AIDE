import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import type { Effort, PermissionMode, ThreadSuggestion } from '../../../shared/types'
import { projectChain, resolveConfig, ticketOf } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { sortByRecent } from '../util'
import { AttachButton, Shots, addImages, forget, imagesIn, useDrop, useImages } from './Attachments'
import { Icon } from './icons'
import { RunPickers } from './Pickers'

/** The text of a thread that is being written, kept while you look at something else. */
const DRAFT = 'new-thread'

/**
 * Starting a thread is writing what you want, in the project you are in. The
 * project's own settings are the starting point, the ticket named in the text
 * is found for you, and which repositories it takes is not asked: the ones
 * you name are there from the start and the others join when the work
 * reaches them.
 */
export function NewThread(): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const repos = useStore((s) => s.repos)
  const settings = useStore((s) => s.settings)
  const composeIn = useStore((s) => s.composeIn)
  const prompt = useStore((s) => s.drafts[DRAFT]) ?? ''
  const setPrompt = (value: string): void => useStore.getState().setDraft(DRAFT, value)
  const { images, adding, remove, clear } = useImages('new')
  const drop = useDrop('new')
  const lastProjectId = useMemo(
    () => sortByRecent(Object.values(useStore.getState().threads))[0]?.projectId ?? useStore.getState().projects[0]?.id ?? '',
    []
  )
  const [chosenId, setChosenId] = useState(composeIn ?? lastProjectId)
  /** Once you choose the project yourself, what is found in the text no longer changes it. */
  const [manual, setManual] = useState(Boolean(composeIn))
  // Asked for again from another project while this page is open.
  useEffect(() => {
    if (!composeIn) return
    setChosenId(composeIn)
    setManual(true)
  }, [composeIn])
  const project = projects.find((p) => p.id === chosenId) ?? projects[0]
  const picked = project ? [project.id] : []
  const chain = projectChain(projects, project?.id)
  const config = resolveConfig(projects, settings, project?.id)
  /** Repositories you added to or took out of the ones found in your text. */
  const [added, setAdded] = useState<string[]>([])
  const [dropped, setDropped] = useState<string[]>([])
  const [isolated, setIsolated] = useState(true)
  /** How the thread runs; the project's own settings until you choose otherwise. */
  const [own, setOwn] = useState<{ mode?: PermissionMode; model?: string; effort?: Effort }>({})
  const mode = own.mode ?? config.permissionMode
  const model = own.model ?? config.model
  const effort = own.effort ?? config.effort
  const setMode = (value: PermissionMode): void => setOwn((was) => ({ ...was, mode: value }))
  const setModel = (value: string): void => setOwn((was) => ({ ...was, model: value }))
  const setEffort = (value: Effort): void => setOwn((was) => ({ ...was, effort: value }))
  const [suggestion, setSuggestion] = useState<ThreadSuggestion | null>(null)
  const [branches, setBranches] = useState<string[]>([])
  const [base, setBase] = useState('')
  const [busy, setBusy] = useState(false)
  const asked = useRef('')
  const box = useRef<HTMLTextAreaElement>(null)

  /** Every repository within the project's reach: its own and those of the projects it is inside. */
  const available = repos.filter((repo) => chain.some((p) => p.id === repo.projectId))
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

  /** Takes over what AIDE worked out from the text, unless you have chosen the project yourself. */
  const apply = (found: ThreadSuggestion, byHand: boolean): string[] => {
    setSuggestion(found)
    const now = project ? [project.id] : []
    if (byHand) return now
    const id = found.projects[0]?.projectId
    // A repository named in the text belongs to a project above this one as much as to this one.
    if (!id || chain.some((p) => p.id === id)) return now
    setChosenId(id)
    return [id]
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
      // The project's branch where this repository has it, else origin's main branch, else the one checked out.
      setBase(config.baseBranch && result.branches.includes(config.baseBranch) ? config.baseBranch : (result.main ?? result.current ?? result.branches[0] ?? ''))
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

  const choose = (id: string): void => {
    setManual(true)
    setChosenId(id)
  }

  const addFolder = async (): Promise<void> => {
    const project = await attempt(api.addProject())
    if (project) choose(project.id)
  }

  const start = async (): Promise<void> => {
    const text = prompt.trim()
    if (!text || busy || adding) return
    setBusy(true)
    // Sent before the text was read: read it now, so the thread still links itself.
    let found = suggestion
    let ids: string[] = picked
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
          useStore.getState().repos.filter((repo) => projectChain(projects, ids[0]).some((p) => p.id === repo.projectId))
        ).map((repo) => repo.id),
        prompt: text,
        images,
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
    // The images are the new thread's now.
    forget(images)
    clear()
    // The event usually lands first, but make sure the thread exists before selecting it.
    useStore.setState((s) => ({ threads: { ...s.threads, [thread.id]: s.threads[thread.id] ?? thread } }))
    useStore.getState().select(thread.id)
  }

  const reasonFor = (id: string): string | undefined => suggestion?.projects.find((p) => p.projectId === id)?.reason
  const auto = !manual && project && reasonFor(project.id)
  /** Every project, each under what it is inside, for the picker. */
  const ordered = useMemo(() => {
    const out: { id: string; label: string }[] = []
    const walk = (parentId: string | undefined, depth: number): void => {
      for (const p of projects.filter((x) => (x.parentId && projects.some((y) => y.id === x.parentId) ? x.parentId : undefined) === parentId)) {
        out.push({ id: p.id, label: `${'\u00a0\u00a0\u00a0'.repeat(depth)}${ticketOf(p) ? `${ticketOf(p)!.key} ` : ''}${p.name}` })
        walk(p.id, depth + 1)
      }
    }
    walk(undefined, 0)
    return out
  }, [projects])

  return (
    <div className={`new-thread ${drop.over ? 'dropping' : ''}`} {...drop.handlers}>
      <div className="new-inner">
        <h1>What should this thread get done?</h1>
        <div className="composer large">
          <Shots owner="new" images={images} adding={adding} onRemove={remove} />
          <textarea
            ref={box}
            autoFocus
            rows={3}
            value={prompt}
            onPaste={(e) => {
              const pasted = imagesIn(e.clipboardData)
              if (!pasted.length) return
              e.preventDefault()
              addImages('new', pasted)
            }}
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
            <AttachButton onPick={(files) => addImages('new', files)} />
            <button
              className="send"
              disabled={!prompt.trim() || busy || adding > 0 || !projects.length}
              title={adding ? 'Reading the image…' : 'Start the thread (Enter)'}
              onClick={() => void start()}
            >
              {busy ? <span className="spinner" /> : <Icon name="send" />}
            </button>
          </div>
        </div>

        <div className="new-where">
          <span className="new-label">In</span>
          <label className="new-project" title={chain.flatMap((p) => p.folders).join('\n') || undefined}>
            <Icon name="folder" size={13} />
            <select
              className="select quiet"
              value={project?.id ?? ''}
              onChange={(e) => {
                if (e.target.value === '+') void addFolder()
                else if (e.target.value) choose(e.target.value)
              }}
            >
              {!project && (
                <option value="" hidden>
                  Choose a project
                </option>
              )}
              {ordered.map((entry) => (
                <option key={entry.id} value={entry.id}>
                  {entry.label}
                </option>
              ))}
              <option value="+">New project from a folder…</option>
            </select>
          </label>
          {chain.length > 1 && <span className="muted small">in {chain.slice(0, -1).map((p) => p.name).join(' › ')}</span>}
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
        {auto && project && (
          <p className="muted small new-why">
            {project.name}: {reasonFor(project.id)!.toLowerCase()}
          </p>
        )}
        {project && available.length === 0 && (
          <p className="new-empty">
            {project.name} has no folder to work in yet.{' '}
            <button className="link" onClick={() => useStore.getState().openProject(project.id)}>
              Give it one
            </button>
            .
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
