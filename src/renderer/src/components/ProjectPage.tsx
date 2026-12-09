import { useEffect, useState } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { Effort, LinkGroup, PermissionMode, Project, ProjectConfig, Thread, TicketPreview } from '../../../shared/types'
import { EFFORTS, projectChain, projectSubtree, resolveConfig, ticketOf } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { ago, bucketOf, modelName, repoNames, shownEffort, sortByRecent, statusLabel } from '../util'
import { Icon, StateIcon, ThreadKey } from './icons'
import { PieceSection } from './ContextPanel'
import { MODES, ModelOptions } from './Pickers'
import { DropSlot, PluginPages, PluginSwitches, TabStrip, usePieces } from './PluginTabs'
import { StatusMark, useNow } from './Sidebar'

/** A text setting that is saved when you leave the field, and inherited again when you empty it. */
function TextSetting({
  value,
  placeholder,
  area,
  onSave
}: {
  value: string | undefined
  placeholder: string
  area?: boolean
  onSave(next: string | null): void
}): React.JSX.Element {
  const [text, setText] = useState(value ?? '')
  useEffect(() => setText(value ?? ''), [value])
  const save = (): void => {
    if (text.trim() !== (value ?? '')) onSave(text.trim() || null)
  }
  return area ? (
    <textarea className="input area" rows={4} value={text} placeholder={placeholder} onChange={(e) => setText(e.target.value)} onBlur={save} />
  ) : (
    <input
      className="input"
      value={text}
      placeholder={placeholder}
      onChange={(e) => setText(e.target.value)}
      onBlur={save}
      onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
    />
  )
}

/**
 * The ticket or GitHub issue a project stands for, in full: its key, state,
 * title and what it says, read fresh when you open the page. Without one,
 * the way to link one.
 */
function TicketCard({ project }: { project: Project }): React.JSX.Element | null {
  const jira = useStore((s) => s.settings.jira.enabled)
  const github = useStore((s) => s.settings.github.enabled)
  const ticket = ticketOf(project)
  const [linking, setLinking] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const [read, setRead] = useState<{ key: string; found?: TicketPreview; error?: string } | null>(null)
  const [all, setAll] = useState(false)
  const key = ticket?.key

  useEffect(() => {
    setAll(false)
    if (!key) return setRead(null)
    let live = true
    setRead((now) => (now?.key === key ? now : null))
    api.readProjectTicket(project.id).then(
      (found) => live && setRead({ key, found: found ?? undefined }),
      (err: unknown) => live && setRead({ key, error: (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '') })
    )
    return () => {
      live = false
    }
  }, [project.id, key])

  const link = async (): Promise<void> => {
    if (!linking?.trim() || busy) return
    setBusy(true)
    const done = await attempt(api.updateProject(project.id, { ticket: linking }).then(() => true))
    setBusy(false)
    if (done) setLinking(null)
  }

  if (ticket) {
    const text = read?.found?.description.trim()
    const long = (text?.length ?? 0) > 500 || (text?.split('\n').length ?? 0) > 8
    return (
      <div className="pp-ticket-card">
        <div className="pp-ticket-top">
          {ticket.state && <StateIcon kind="ticket" state={ticket.state} />}
          <button className="ticket-key link" title="Open it in the browser" disabled={!ticket.url} onClick={() => ticket.url && void attempt(api.openExternal(ticket.url))}>
            {ticket.key}
          </button>
          {ticket.status && <span className="pill">{ticket.status}</span>}
          <span className="grow" />
          <span className="muted small">{project.auto ? 'Made from the ticket hierarchy' : 'Threads on it are filed here by themselves'}</span>
          <button className="link small" title="This project no longer stands for it. Its threads stay where they are" onClick={() => void attempt(api.updateProject(project.id, { ticket: '' }))}>
            Unlink
          </button>
        </div>
        {(ticket.title || read?.found?.title) && <div className="pp-ticket-title">{read?.found?.title || ticket.title}</div>}
        {text ? (
          <>
            <div className={`prose pp-ticket-text ${long && !all ? 'clipped' : ''}`}>
              <Markdown remarkPlugins={[remarkGfm]} disallowedElements={['img']}>
                {text}
              </Markdown>
            </div>
            {long && (
              <button className="link small" onClick={() => setAll((v) => !v)}>
                {all ? 'Show less' : 'Show all of it'}
              </button>
            )}
          </>
        ) : read?.error ? (
          <p className="muted small">Could not read it just now: {read.error}</p>
        ) : read ? (
          <p className="muted small">It has no description.</p>
        ) : (
          <p className="muted small">Reading it…</p>
        )}
      </div>
    )
  }

  if (!jira && !github) return null
  const what = jira && github ? 'a ticket or GitHub issue' : jira ? 'a ticket' : 'a GitHub issue'
  return (
    <div className="pp-ticket">
      {linking !== null ? (
        <>
          <input
            className="input pp-bind"
            autoFocus
            value={linking}
            disabled={busy}
            placeholder={jira && github ? 'Ticket key, e.g. SHOP-100, or the link of a GitHub issue' : jira ? 'Ticket key, e.g. SHOP-100' : 'Link of a GitHub issue'}
            onChange={(e) => setLinking(e.target.value)}
            onBlur={() => !busy && !linking.trim() && setLinking(null)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                e.stopPropagation()
                setLinking(null)
              }
              if (e.key === 'Enter') void link()
            }}
          />
          <button className="btn small" disabled={busy || !linking.trim()} onMouseDown={(e) => e.preventDefault()} onClick={() => void link()}>
            {busy ? 'Reading it…' : 'Link'}
          </button>
        </>
      ) : (
        <button
          className="link small"
          title="Say which ticket this project is. Its state and text then show here, and threads on that ticket are filed under this project by themselves"
          onClick={() => setLinking('')}
        >
          Link {what}
        </button>
      )}
    </div>
  )
}

/** The threads of one level of a project, under its name when it is a sub-project. */
interface Level {
  project: Project
  /** The sub-projects from the page's project down to this one; empty for the page's own. */
  path: Project[]
  threads: Thread[]
  /** Open threads here and in everything inside it. */
  total: number
}

/**
 * A project's own page: what is going on inside it, and what it configures
 * for the work under it. Whatever it leaves open comes from the project it is
 * inside, and at the top from Settings.
 */
/**
 * What the commands of this project's sections printed, kept current while
 * the project's page is open.
 */
function useProjectGroups(project: Project, wanted: boolean): LinkGroup[] {
  const plugins = useStore((s) => s.plugins)
  const [groups, setGroups] = useState<LinkGroup[]>([])
  useEffect(() => {
    if (!wanted) return setGroups([])
    let current = true
    const ask = (): void =>
      void api.projectSections(project.id).then(
        (found) => current && setGroups(found),
        () => undefined
      )
    ask()
    const timer = setInterval(ask, 30_000)
    return () => {
      current = false
      clearInterval(timer)
    }
  }, [project.id, project.ticket, wanted, plugins])
  return groups
}

export function ProjectPage({ project }: { project: Project }): React.JSX.Element {
  // What your plugins add to this project: pages of their own beside its overview.
  const tabs = usePieces({ project }, 'page')
  // And the sections they add to the overview, each at the spot its plugin gives it.
  const sections = usePieces({ project }, 'section')
  const groups = useProjectGroups(
    project,
    sections.some((entry) => entry.piece.command)
  )
  // What your plugins add at one spot, and after it the place to drop a section that is being dragged there.
  const added = (spot: string): React.JSX.Element => {
    const here = sections.filter((entry) => entry.piece.spot === spot)
    return (
      <>
        {here.length > 0 && (
          <div className="pp-sections">
            {here.map((entry) => (
              <PieceSection
                key={entry.key}
                at={{ project }}
                entry={entry}
                all={sections}
                group={groups.find((group) => group.integration === `plugin:${entry.plugin.id}:${entry.piece.id}`)}
              />
            ))}
          </div>
        )}
        <DropSlot all={sections} spot={spot} />
      </>
    )
  }
  const [slot, setSlot] = useState<HTMLElement | null>(null)
  const picked = useStore((s) => s.pluginTab[project.id] ?? null)
  const tab = tabs.some((entry) => entry.key === picked) ? picked : null
  const projects = useStore((s) => s.projects)
  const repos = useStore((s) => s.repos)
  const threads = useStore((s) => s.threads)
  const settings = useStore((s) => s.settings)
  const models = useStore((s) => s.models)
  const plugins = useStore((s) => s.plugins).filter((plugin) => plugin.enabled && !plugin.error)
  const now = useNow()
  const [name, setName] = useState(project.name)
  useEffect(() => setName(project.name), [project.name])

  const chain = projectChain(projects, project.id)
  const parent = chain[chain.length - 2]
  const above = resolveConfig(projects, settings, parent?.id)
  const source = (key: keyof ProjectConfig): string => above.from[key] ?? 'Settings'
  const inside = projectSubtree(projects, project.id)
  const live = sortByRecent(Object.values(threads).filter((t) => inside.has(t.projectId) && t.state !== 'done'))
  const done = Object.values(threads).filter((t) => inside.has(t.projectId) && t.state === 'done').length
  // The threads by where they are: this project's own first, then each sub-project under its name, as deep as they go.
  const levels = (() => {
    const out: Level[] = []
    const walk = (at: Project, path: Project[]): number => {
      const level: Level = { project: at, path, threads: live.filter((t) => t.projectId === at.id), total: 0 }
      out.push(level)
      level.total = level.threads.length
      for (const child of projects.filter((p) => p.parentId === at.id).sort((a, b) => a.createdAt - b.createdAt)) level.total += walk(child, [...path, child])
      return level.total
    }
    walk(project, [])
    // A sub-project is named when it has threads, and one directly inside this project always, unless
    // it is a level made from a ticket whose work is finished.
    return out.filter((level) => !level.path.length || level.threads.length > 0 || (level.path.length === 1 && (level.total > 0 || !level.project.auto)))
  })()
  const inherited = chain.slice(0, -1).flatMap((p) => p.folders.map((folder) => ({ folder, from: p.name })))
  const [pointedAt, setPointedAt] = useState<{ folder: string; at: number } | null>(null)
  const folderKey = (folder: string): string => (pointedAt?.folder === folder ? `${folder}:${pointedAt.at}` : folder)
  const folderClass = (folder: string, extra = ''): string =>
    ['pp-folder', extra, pointedAt?.folder === folder ? 'flash' : ''].filter(Boolean).join(' ')
  const pickFolder = async (): Promise<void> => {
    const existing = await attempt(api.addProjectFolder(project.id))
    if (existing) {
      setPointedAt({ folder: existing, at: Date.now() })
    }
  }
  const repoCount = repos.filter((repo) => chain.some((p) => p.id === repo.projectId) && repo.isGit).length
  const config = project.config ?? {}
  const { openProject, compose, select } = useStore.getState()

  const set = (patch: { [K in keyof ProjectConfig]?: ProjectConfig[K] | null }): void => void attempt(api.updateProject(project.id, { config: patch }))
  const rename = (): void => {
    if (name.trim() && name.trim() !== project.name) void attempt(api.updateProject(project.id, { name }))
    else setName(project.name)
  }
  const addSub = async (): Promise<void> => {
    const sub = await attempt(api.createProject({ parentId: project.id }))
    if (sub) openProject(sub.id)
  }
  const remove = async (): Promise<void> => {
    await attempt(
      api.removeProject(project.id).then(() => {
        if (parent) openProject(parent.id)
        else select(null)
      })
    )
  }
  const flag = (key: 'jira' | 'github', label: string): React.JSX.Element => (
    <label className="field">
      <span>{label}</span>
      <select
        className="select"
        value={config[key] === undefined ? '' : config[key] ? 'on' : 'off'}
        onChange={(e) => set({ [key]: e.target.value === '' ? null : e.target.value === 'on' })}
      >
        <option value="">
          {above[key] ? 'On' : 'Off'} (from {source(key)})
        </option>
        <option value="on">On</option>
        <option value="off">Off</option>
      </select>
    </label>
  )

  return (
    <div className="project-page">
      {tabs.length > 0 && <TabStrip first={project.name} tabs={tabs} active={tab} onPick={(key) => useStore.getState().setPluginTab(project.id, key)} actions={setSlot} />}
      <PluginPages key={project.id} at={{ project }} tabs={tabs} active={tab} slot={slot} />
      {!tab && <div className="pp-scroll">
      <div className="pp-inner">
        {chain.length > 1 && (
          <div className="pp-crumbs">
            {chain.slice(0, -1).map((p) => (
              <span key={p.id}>
                <button className="link" onClick={() => openProject(p.id)}>
                  {p.name}
                </button>
                <span className="muted"> › </span>
              </span>
            ))}
          </div>
        )}
        <div className="pp-head">
          <input
            className="pp-name"
            value={name}
            title="Rename this project"
            onChange={(e) => setName(e.target.value)}
            onBlur={rename}
            onKeyDown={(e) => e.key === 'Enter' && e.currentTarget.blur()}
          />
          <button className="btn primary" onClick={() => compose(project.id)}>
            New thread here
          </button>
          <button className="btn" title="Something you work on inside this project, with settings and threads of its own" onClick={() => void addSub()}>
            New sub-project
          </button>
        </div>

        <TicketCard project={project} />
        {added('top')}

        <h3 className="settings-sub">
          Threads {live.length > 0 && <span className="count">{live.length}</span>}
        </h3>
        <div className="pp-threads">
          {levels.map((level) => {
            const ticket = ticketOf(level.project)
            const depth = Math.max(0, level.path.length - 1)
            return (
              <div key={level.project.id} className={level.path.length ? 'pp-level' : undefined} style={level.path.length ? { marginLeft: depth * 18 } : undefined}>
                {level.path.length > 0 && (
                  <button
                    className="pp-level-head"
                    title={`Open ${level.project.name}: its threads and what it configures`}
                    onClick={() => openProject(level.project.id)}
                  >
                    <Icon name="folder" size={13} />
                    <span className="pp-level-name">{level.path.map((p) => p.name).join(' › ')}</span>
                    {ticket?.state && <StateIcon kind="ticket" state={ticket.state} />}
                    {ticket && <span className="ticket-key">{ticket.key}</span>}
                    {ticket?.status && <span className="muted small">{ticket.status}</span>}
                    <span className="grow" />
                    <span className="muted small">
                      {level.total === 0 ? 'no open threads' : level.threads.length === level.total ? '' : `${level.total} inside`}
                    </span>
                  </button>
                )}
                {level.threads.map((thread) => (
                  <button key={thread.id} className="pp-thread" onClick={() => select(thread.id)}>
                    <StatusMark thread={thread} />
                    <span className="pp-thread-title">
                      <ThreadKey thread={thread} /> {thread.title}
                    </span>
                    <span className={`status-text status-${bucketOf(thread)}`}>{statusLabel(thread)}</span>
                    <span className="muted small pp-thread-where">{repoNames(thread)}</span>
                    <span className="muted small">{ago(thread.updatedAt, now)}</span>
                  </button>
                ))}
              </div>
            )
          })}
          {!live.length && <p className="muted small">Nothing in progress here.{done > 0 && ` ${done} finished.`}</p>}
        </div>
        {added('after-threads')}

        <h3 className="settings-sub">Configuration</h3>
        <p className="muted small">
          Applies to every thread and sub-project in {project.name}. What you leave open comes from {parent ? parent.name : 'Settings'}.
        </p>

        <div className="field">
          <span>
            Folders{' '}
            <span className="muted small">
              {repoCount === 1 ? '1 repository' : `${repoCount} repositories`} within reach
            </span>
          </span>
          <div className="pp-folders">
            {inherited.map((entry) => (
              <div key={folderKey(entry.folder)} className={folderClass(entry.folder, 'inherited')}>
                <span className="mono small">{entry.folder}</span>
                <span className="muted small">from {entry.from}</span>
              </div>
            ))}
            {project.folders.map((folder) => (
              <div key={folderKey(folder)} className={folderClass(folder)}>
                <span className="mono small">{folder}</span>
                <button
                  className="link small"
                  onClick={() => void attempt(api.removeProjectFolder(project.id, folder))}
                >
                  Leave out
                </button>
              </div>
            ))}
            {!inherited.length && !project.folders.length && (
              <p className="muted small">None yet. Threads here need a folder: a repository, or the folder that holds this project's repositories.</p>
            )}
            <button className="btn small" onClick={() => void pickFolder()}>
              Add a folder…
            </button>
          </div>
        </div>

        <div className="field-grid three">
          <label className="field">
            <span>New threads use</span>
            <select className="select" value={config.model ?? ''} onChange={(e) => set({ model: e.target.value || null })}>
              <option value="">
                {above.model ? modelName(models, above.model) : 'Claude Code’s choice'} (from {source('model')})
              </option>
              <ModelOptions current={config.model ?? ''} placeholder={false} />
            </select>
          </label>
          <label className="field">
            <span>Think with</span>
            <select className="select" value={config.effort ?? ''} onChange={(e) => set({ effort: (e.target.value as Effort) || null })}>
              <option value="">
                {EFFORTS.find((effort) => effort.value && effort.value === shownEffort(models, above.effort))?.label ?? 'The model’s own effort'} (from {source('effort')})
              </option>
              {EFFORTS.filter((effort) => effort.value).map((effort) => (
                <option key={effort.value} value={effort.value}>
                  {effort.label}
                </option>
              ))}
            </select>
          </label>
          <label className="field">
            <span>May</span>
            <select
              className="select"
              value={config.permissionMode ?? ''}
              onChange={(e) => set({ permissionMode: (e.target.value as PermissionMode) || null })}
            >
              <option value="">
                {MODES.find((mode) => mode.value === above.permissionMode)?.label} (from {source('permissionMode')})
              </option>
              {MODES.map((mode) => (
                <option key={mode.value} value={mode.value} title={mode.hint}>
                  {mode.label}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="field-grid">
          <label className="field">
            <span>Branch prefix</span>
            <TextSetting value={config.branchPrefix} placeholder={`${above.branchPrefix || 'none'} (from ${source('branchPrefix')})`} onSave={(next) => set({ branchPrefix: next })} />
          </label>
          <label className="field">
            <span>Start branches from</span>
            <TextSetting
              value={config.baseBranch}
              placeholder={above.baseBranch ? `${above.baseBranch} (from ${source('baseBranch')})` : 'each repository’s main branch on origin'}
              onSave={(next) => set({ baseBranch: next })}
            />
          </label>
        </div>

        <div className="field-grid">
          <label className="field">
            <span>
              Copy into new worktrees <span className="muted small">local files git ignores</span>
            </span>
            <TextSetting
              area
              value={config.copyFiles}
              placeholder={above.copyFiles ? `${above.copyFiles}\n(from ${source('copyFiles')})` : '.env\nappsettings.Development.json\nsrc/Web/.env.local'}
              onSave={(next) => set({ copyFiles: next })}
            />
          </label>
          <label className="field">
            <span>
              Then run there <span className="muted small">once per new worktree</span>
            </span>
            <TextSetting
              area
              value={config.setup}
              placeholder={above.setup ? `${above.setup}\n(from ${source('setup')})` : 'package.json => npm ci\n*.sln => dotnet restore'}
              onSave={(next) => set({ setup: next })}
            />
          </label>
        </div>
        <p className="muted small pp-hint">
          A thread's worktree has only what git tracks. The files listed here come from your own checkout of the same repository, one per line: a name
          without a folder is found at any depth, and * stands for anything. A command written as "file =&gt; command" runs only in repositories that have
          that file, so one list serves all of them. The thread's first message waits until the commands are done.
        </p>

        {(settings.jira.enabled || settings.github.enabled) && (
          <div className="field-grid">
            {settings.jira.enabled && flag('jira', 'Jira')}
            {settings.github.enabled && flag('github', 'GitHub pull requests')}
          </div>
        )}

        {settings.github.enabled && (
          <div className="field-grid">
            <label className="field">
              <span>Once a thread's pull requests are merged</span>
              {/* Where no project above decides, removing is simply what happens: two choices, not the same one twice. */}
              <select
                className="select"
                value={config.tidy === false ? 'off' : config.tidy && above.from.tidy ? 'on' : ''}
                onChange={(e) => set({ tidy: e.target.value === '' ? null : e.target.value === 'on' })}
              >
                {above.from.tidy && (
                  <option value="">
                    {above.tidy ? 'Remove its worktrees and branches' : 'Keep its worktrees'} (from {above.from.tidy})
                  </option>
                )}
                <option value={above.from.tidy ? 'on' : ''}>Remove its worktrees and branches</option>
                <option value="off">Keep its worktrees</option>
              </select>
            </label>
          </div>
        )}

        {plugins.length > 0 && (
          <div className="field">
            <span>
              Plugins used here{' '}
              {config.pluginsOff ? (
                <button className="link small" title="Use what the project above uses" onClick={() => set({ pluginsOff: null })}>
                  as in {parent ? parent.name : 'Settings'}
                </button>
              ) : (
                above.from.pluginsOff && <span className="muted small">from {above.from.pluginsOff}</span>
              )}
            </span>
            <div className="pp-plugins">
              <PluginSwitches
                plugins={plugins}
                off={config.pluginsOff ?? above.pluginsOff}
                hidden={settings.plugins.off}
                onChange={(key, on) => {
                  const off = config.pluginsOff ?? above.pluginsOff
                  set({ pluginsOff: on ? off.filter((known) => known !== key) : [...off.filter((known) => known !== key), key] })
                }}
              />
            </div>
          </div>
        )}

        <div className="field">
          <span>Standing instructions for the agent</span>
          {above.instructions.map((level) => (
            <div key={level.from} className="pp-inherited-text">
              <span className="muted small">From {level.from}</span>
              <p>{level.text}</p>
            </div>
          ))}
          <TextSetting
            area
            value={config.instructions}
            placeholder="What every thread in this project should know or keep to, e.g. how to run the tests, what not to touch."
            onSave={(next) => set({ instructions: next })}
          />
        </div>

        {added('bottom')}

        <div className="pp-foot">
          <button className="btn danger small" title="Removes this project. Sub-projects move up one level; threads must be moved or deleted first." onClick={() => void remove()}>
            Remove this project
          </button>
        </div>
      </div>
      </div>}
    </div>
  )
}
