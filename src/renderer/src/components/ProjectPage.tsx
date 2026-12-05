import { useEffect, useState } from 'react'
import type { Effort, PermissionMode, Project, ProjectConfig } from '../../../shared/types'
import { EFFORTS, projectChain, projectSubtree, resolveConfig } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { ago, bucketOf, modelChoices, modelName, repoNames, shownEffort, sortByRecent, statusLabel } from '../util'
import { Icon, StateIcon } from './icons'
import { MODES } from './Pickers'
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
 * A project's own page: what is going on inside it, and what it configures
 * for the work under it. Whatever it leaves open comes from the project it is
 * inside, and at the top from Settings.
 */
export function ProjectPage({ project }: { project: Project }): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const repos = useStore((s) => s.repos)
  const threads = useStore((s) => s.threads)
  const settings = useStore((s) => s.settings)
  const models = useStore((s) => s.models)
  const now = useNow()
  const [name, setName] = useState(project.name)
  const [binding, setBinding] = useState<string | null>(null)
  useEffect(() => setName(project.name), [project.name])

  const chain = projectChain(projects, project.id)
  const parent = chain[chain.length - 2]
  const above = resolveConfig(projects, settings, parent?.id)
  const source = (key: keyof ProjectConfig): string => above.from[key] ?? 'Settings'
  const inside = projectSubtree(projects, project.id)
  const live = sortByRecent(Object.values(threads).filter((t) => inside.has(t.projectId) && t.state !== 'done'))
  const done = Object.values(threads).filter((t) => inside.has(t.projectId) && t.state === 'done').length
  const children = projects.filter((p) => p.parentId === project.id)
  const inherited = chain.slice(0, -1).flatMap((p) => p.folders.map((folder) => ({ folder, from: p.name })))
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

        <div className="pp-ticket">
          {project.ticket ? (
            <>
              {project.ticketState && <StateIcon kind="ticket" state={project.ticketState} />}
              <button
                className="ticket-key link"
                title="Open the ticket in the browser"
                onClick={() => project.ticketUrl && void attempt(api.openExternal(project.ticketUrl))}
              >
                {project.ticket}
              </button>
              {project.ticketStatus && <span className="pill">{project.ticketStatus}</span>}
              <span className="muted small">{project.auto ? 'made from the ticket hierarchy' : 'this project stands for this ticket'}</span>
              <button className="link small" onClick={() => void attempt(api.updateProject(project.id, { ticket: '' }))}>
                Unbind
              </button>
            </>
          ) : binding !== null ? (
            <input
              className="input pp-bind"
              autoFocus
              value={binding}
              placeholder="Ticket key, e.g. SHOP-100"
              onChange={(e) => setBinding(e.target.value)}
              onBlur={() => setBinding(null)}
              onKeyDown={(e) => {
                if (e.key === 'Escape') setBinding(null)
                if (e.key === 'Enter' && binding.trim()) void attempt(api.updateProject(project.id, { ticket: binding }).then(() => setBinding(null)))
              }}
            />
          ) : (
            settings.jira.enabled && (
              <button
                className="link small"
                title="Threads whose ticket belongs to this one, such as the tasks of an epic, are then filed under this project by themselves"
                onClick={() => setBinding('')}
              >
                Bind to a ticket
              </button>
            )
          )}
        </div>

        <h3 className="settings-sub">
          Threads {live.length > 0 && <span className="count">{live.length}</span>}
        </h3>
        {children.length > 0 && (
          <div className="pp-children">
            {children.map((child) => (
              <button key={child.id} className="chip" onClick={() => openProject(child.id)}>
                <Icon name="folder" size={13} />
                {child.ticket && <span className="ticket-key">{child.ticket}</span>}
                {child.name}
              </button>
            ))}
          </div>
        )}
        <div className="pp-threads">
          {live.map((thread) => (
            <button key={thread.id} className="pp-thread" onClick={() => select(thread.id)}>
              <StatusMark thread={thread} />
              <span className="pp-thread-title">
                {thread.ticket && <span className="ticket-key">{thread.ticket} </span>}
                {thread.title}
              </span>
              <span className={`status-text status-${bucketOf(thread)}`}>{statusLabel(thread)}</span>
              <span className="muted small pp-thread-where">
                {[thread.projectId !== project.id && projects.find((p) => p.id === thread.projectId)?.name, repoNames(thread)].filter(Boolean).join(' · ')}
              </span>
              <span className="muted small">{ago(thread.updatedAt, now)}</span>
            </button>
          ))}
          {!live.length && <p className="muted small">Nothing in progress here.{done > 0 && ` ${done} finished.`}</p>}
        </div>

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
              <div key={entry.folder} className="pp-folder inherited">
                <span className="mono small">{entry.folder}</span>
                <span className="muted small">from {entry.from}</span>
              </div>
            ))}
            {project.folders.map((folder) => (
              <div key={folder} className="pp-folder">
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
            <button className="btn small" onClick={() => void attempt(api.addProjectFolder(project.id))}>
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
              {modelChoices(models, config.model ?? '').map((option) => (
                <option key={option.value} value={option.value}>
                  {option.label}
                </option>
              ))}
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
              placeholder={above.baseBranch ? `${above.baseBranch} (from ${source('baseBranch')})` : 'each repository’s current branch'}
              onSave={(next) => set({ baseBranch: next })}
            />
          </label>
        </div>

        {(settings.jira.enabled || settings.github.enabled) && (
          <div className="field-grid">
            {settings.jira.enabled && flag('jira', 'Jira')}
            {settings.github.enabled && flag('github', 'GitHub pull requests')}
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

        <div className="pp-foot">
          <button className="btn danger small" title="Removes this project. Sub-projects move up one level; threads must be moved or deleted first." onClick={() => void remove()}>
            Remove this project
          </button>
        </div>
      </div>
    </div>
  )
}
