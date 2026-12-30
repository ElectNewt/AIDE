import { app, BrowserWindow, dialog, ipcMain, nativeTheme, net, Notification, protocol, session, shell } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import type {
  AideEvent,
  Api,
  Effort,
  FileChange,
  LinkBadge,
  LinkGroup,
  PlaceRef,
  PlacedPiece,
  Project,
  Repo,
  ResolvedConfig,
  ShipRepo,
  ShipResult,
  Thread,
  ThreadRepo,
  ThreadSuggestion
} from '../shared/types'
import { asTicketKey, findIssue, findTicketKey, namedIn, parsePrUrl, piecesFor, PLUGIN_SCHEME, pluginNeeds, pluginsFor, projectChain, projectSubtree, resolveConfig, shortenIssueLinks, threadName, workName } from '../shared/types'
import { AgentManager } from './agent'
import * as attachments from './attachments'
import * as git from './git'
import { anyEnabled, hasTickets, linksFor, lookupTicket, ticketAncestors } from './integrations'
import * as github from './integrations/github'
import type { IntegrationContext } from './integrations/types'
import * as plugins from './plugins'
import { PLUGIN_STYLE } from './pluginStyle'
import * as updates from './updates'
import * as prepare from './prepare'
import { addFolder, isInside, pathKey, removeProject, syncRepos } from './projects'
import { adoptShellPath } from './shellPath'
import { Store } from './store'
import { Terminals } from './terminal'

let win: BrowserWindow | null = null
let store: Store
let agents: AgentManager
let terminals: Terminals
/** The threads on screen right now; their updates do not need a notification. */
let visible = new Set<string>()

function emit(event: AideEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send('aide:event', event)
}

function touch(thread: Thread): void {
  store.save()
  emit({ type: 'thread', thread })
}

function notify(thread: Thread, body: string): void {
  if (!store.state.settings.notifications || !Notification.isSupported()) return
  if (win?.isFocused() && visible.has(thread.id)) return
  const notification = new Notification({ title: threadName(thread), body, silent: false })
  notification.on('click', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    emit({ type: 'focus-thread', id: thread.id })
  })
  notification.show()
  // Showing one is when Electron makes that shortcut.
  setTimeout(ownDevShortcut, 3000).unref()
}

/**
 * In a packaged app the SDK's bundled Claude Code binary sits inside app.asar,
 * where it cannot be executed; point at the unpacked copy instead.
 */
function claudePath(): string | undefined {
  if (!app.isPackaged) return undefined
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const dir = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai')
  for (const variant of [`${process.platform}-${process.arch}`, `${process.platform}-${process.arch}-musl`]) {
    const candidate = path.join(dir, `claude-agent-sdk-${variant}`, exe)
    if (fs.existsSync(candidate)) return candidate
  }
  return undefined
}

/**
 * What the integrations may use. For work in a project, an integration that
 * the project or one above it switched off counts as off.
 */
function integrationContext(projectId?: string): IntegrationContext {
  const settings = store.state.settings
  const secret = (name: Parameters<IntegrationContext['secret']>[0]): string | undefined => store.secret(name)
  if (!projectId) return { settings, secret }
  const config = resolveConfig(store.state.projects, settings, projectId)
  return {
    settings: {
      ...settings,
      jira: { ...settings.jira, enabled: settings.jira.enabled && config.jira },
      github: { ...settings.github, enabled: settings.github.enabled && config.github }
    },
    secret
  }
}

function requireThread(id: string): Thread {
  const thread = store.thread(id)
  if (!thread) throw new Error('Thread not found')
  return thread
}

/** The repository of a thread a request refers to. */
function requireRepo(thread: Thread, repoId: string): ThreadRepo {
  const repo = thread.repos.find((r) => r.repoId === repoId)
  if (!repo) throw new Error('That repository is not part of this thread.')
  return repo
}

/* ---------- projects and their repositories ---------- */

function emitProjects(): void {
  emit({ type: 'projects', projects: store.state.projects, repos: store.state.repos })
}

let scanning: Promise<void> | undefined

/** Looks through the projects' folders again, so a repository cloned meanwhile is simply there. */
function rescan(): Promise<void> {
  scanning ??= (async () => {
    try {
      const next = await syncRepos(store.state.projects, store.state.repos, store.state.threads)
      if (JSON.stringify(next) === JSON.stringify(store.state.repos)) return
      store.state.repos = next
      store.save()
      emitProjects()
    } finally {
      scanning = undefined
    }
  })()
  return scanning
}

/** The repositories a thread can pick up: those of its project and of every project that one is inside. */
function reposOf(thread: Thread): Repo[] {
  const ids = new Set([
    ...projectChain(store.state.projects, thread.projectId).map((project) => project.id),
    ...thread.projectIds,
    ...thread.repos.map((repo) => repo.projectId)
  ])
  return store.state.repos.filter((repo) => ids.has(repo.projectId))
}

/* ---- the tree of projects, and tickets that place threads in it ---- */

/** Puts a thread into a project and tells the window. */
function moveThreadTo(thread: Thread, projectId: string): void {
  if (thread.projectId === projectId) return
  // Repositories it took from where it was stay usable.
  thread.projectIds = [...new Set([projectId, ...thread.repos.map((repo) => repo.projectId)])]
  thread.projectId = projectId
  touch(thread)
}

/** The project that stands for a ticket, made inside `parent` when there is none yet. */
function ticketProject(ticket: { key: string; title: string; status?: string; state?: Project['ticketState']; url?: string }, parent: Project): Project {
  let project = store.state.projects.find((p) => p.ticket === ticket.key)
  if (!project) {
    project = { id: randomUUID(), name: ticket.title || ticket.key, parentId: parent.id, ticket: ticket.key, auto: true, folders: [], config: {}, createdAt: Date.now() }
    store.state.projects.push(project)
  } else if (project.auto && ticket.title) {
    project.name = ticket.title
  }
  project.ticketTitle = ticket.title || project.ticketTitle
  project.ticketStatus = ticket.status
  project.ticketState = ticket.state
  project.ticketUrl = ticket.url ?? project.ticketUrl
  project.ticketAt = Date.now()
  return project
}

/** Whether a thread is about the very ticket or GitHub issue a project stands for. */
function standsFor(project: Project, thread: Thread): boolean {
  if (project.ticket) return thread.ticket === project.ticket
  return Boolean(project.issue && thread.issue && project.issue.url.toLowerCase() === thread.issue.url.toLowerCase())
}

/** Files a thread under the project that stands for its GitHub issue, where you made one. */
function placeByIssue(thread: Thread): void {
  if (!thread.issue || thread.ticket || thread.placedByHand) return
  const home = store.state.projects.find((project) => project.issue && standsFor(project, thread))
  if (!home || settledUnder(home.id, thread.projectId)) return
  moveThreadTo(thread, home.id)
  store.save()
}

/** A project that was just linked gathers the threads already working on that ticket or issue. */
function gatherInto(project: Project): void {
  for (const thread of store.state.threads) {
    if (!thread.placedByHand && standsFor(project, thread) && !settledUnder(project.id, thread.projectId)) moveThreadTo(thread, project.id)
  }
}

/** Whether a project already sits under the one its ticket belongs to, with no other ticket's level in between. */
function settledUnder(homeId: string, projectId: string): boolean {
  const chain = projectChain(store.state.projects, projectId)
  const at = chain.findIndex((project) => project.id === homeId)
  return at >= 0 && chain.slice(at + 1).every((project) => !project.ticket)
}

/**
 * Files a thread where its ticket belongs: under the task, epic and
 * initiative the ticket system puts it in, making the levels that are not
 * there yet. Without a ticket, or a hierarchy, the thread stays where you
 * started it.
 */
async function placeByTicket(thread: Thread): Promise<void> {
  const ctx = integrationContext(thread.projectId)
  if (!thread.ticket || !hasTickets(ctx)) return
  const projects = store.state.projects
  let home = projects.find((p) => p.ticket === thread.ticket)
  if (!home) {
    const ancestors = await ticketAncestors(thread.ticket, ctx)
    if (!store.thread(thread.id) || !ancestors.length) return
    // New levels hang under the project you started the thread in, or the nearest one above it that you made yourself.
    const chain = projectChain(projects, thread.projectId)
    let parent = [...chain].reverse().find((p) => !p.auto) ?? chain[0]
    if (!parent) return
    for (const ancestor of [...ancestors].reverse()) parent = ticketProject(ancestor, parent)
    home = parent
  }
  // A project for a ticket gathers every thread on that ticket.
  for (const other of store.state.threads) {
    const target = other.placedByHand ? undefined : projects.find((p) => p.ticket === other.ticket)
    if (target && !settledUnder(target.id, other.projectId)) moveThreadTo(other, target.id)
  }
  if (!thread.placedByHand && !settledUnder(home.id, thread.projectId)) moveThreadTo(thread, home.id)
  store.save()
  emitProjects()
}

/** Keeps the name and status of projects that stand for a ticket or GitHub issue current, a few at a time. */
async function refreshTicketProjects(): Promise<void> {
  const due = store.state.projects
    .filter((project) => (project.ticket || project.issue) && Date.now() - (project.ticketAt ?? 0) > 10 * 60_000)
    .sort((a, b) => (a.ticketAt ?? 0) - (b.ticketAt ?? 0))
    .slice(0, 3)
  let changed = false
  for (const project of due) {
    const ctx = integrationContext(project.id)
    project.ticketAt = Date.now()
    if (!project.ticket) {
      const found = await github.issue(project.issue!, ctx).catch(() => undefined)
      if (found && (found.title !== project.issue!.title || found.state !== project.issue!.state)) {
        Object.assign(project.issue!, found)
        changed = true
      }
      continue
    }
    if (!hasTickets(ctx)) continue
    try {
      const found = await lookupTicket(project.ticket, ctx)
      if (project.auto && found.title) project.name = found.title
      project.ticketTitle = found.title || project.ticketTitle
      project.ticketStatus = found.status
      project.ticketState = found.state
      project.ticketUrl = found.url
      changed = true
    } catch {
      // Unreachable or gone: keep what is known and try again later.
    }
  }
  if (changed) {
    store.save()
    emitProjects()
  }
}

/* ---- making a new worktree ready to work in ---- */

/** What a worktree that was just made got, and what still has to run in it. */
interface Prep {
  copied: string[]
  commands: string[]
}

interface SetupJob {
  repoId: string
  done: Promise<void>
  kill(): void
}

/** Worktrees whose setup has not started, because their thread was not there yet to be told about it. */
const unprepared = new WeakMap<ThreadRepo, Prep>()
/** Setup commands running in new worktrees, by thread. */
const setups = new Map<string, Set<SetupJob>>()
/** New threads whose first message waits until their worktrees are ready. */
const heldForSetup = new Set<string>()

function isPreparing(threadId: string): boolean {
  return Boolean(setups.get(threadId)?.size)
}

/** What applies to a repository in a thread: the thread's project, or the repository's own when it comes from elsewhere. */
function configFor(thread: Thread, repo: Repo): ResolvedConfig {
  const own = projectChain(store.state.projects, thread.projectId).some((project) => project.id === repo.projectId)
  return resolveConfig(store.state.projects, store.state.settings, own ? thread.projectId : repo.projectId)
}

function listed(names: string[]): string {
  return names.length > 4 ? `${names.slice(0, 3).join(', ')} and ${names.length - 3} more` : names.join(', ')
}

function took(seconds: number): string {
  return seconds < 90 ? `${seconds} s` : `${Math.round(seconds / 60)} min`
}

/**
 * Runs the project's setup commands in a worktree that was just made, in the
 * background, and says in the conversation how it went. The repository shows
 * as "preparing" meanwhile.
 */
function beginSetup(thread: Thread, entry: ThreadRepo): void {
  const prep = unprepared.get(entry)
  if (!prep) return
  unprepared.delete(entry)
  const copied = prep.copied.length ? `copied ${listed(prep.copied)} from your checkout` : ''
  if (!prep.commands.length) {
    if (copied) agents.note(thread.id, `Prepared ${entry.name}: ${copied}.`)
    return
  }
  let current: { kill(): void } | undefined
  let stopped = false
  const work = async (): Promise<void> => {
    agents.note(thread.id, `Preparing ${entry.name}: ${copied ? `${copied}, ` : ''}running ${prep.commands.join(', then ')}.`)
    let seconds = 0
    for (const command of prep.commands) {
      if (stopped) break
      entry.preparing = command
      touch(thread)
      const running = prepare.run(entry.cwd, command)
      current = running
      const result = await running.done
      seconds += result.seconds
      if (result.ok || stopped) continue
      const end = result.tail.split('\n').slice(-12).join('\n')
      entry.setupFailed = `${command} ended with an error.${end ? `\n${end}` : ''}`
      break
    }
    entry.preparing = undefined
    if (!store.thread(thread.id) || stopped) return
    if (entry.setupFailed) agents.note(thread.id, `Setting up ${entry.name} failed: ${entry.setupFailed}`, 'error')
    else agents.note(thread.id, `${entry.name} is ready${seconds >= 1 ? `, after ${took(seconds)}` : ''}.`)
    touch(thread)
  }
  const jobs = setups.get(thread.id) ?? new Set<SetupJob>()
  setups.set(thread.id, jobs)
  const job: SetupJob = {
    repoId: entry.repoId,
    done: Promise.resolve(),
    kill: () => {
      stopped = true
      current?.kill()
    }
  }
  jobs.add(job)
  entry.setupFailed = undefined
  entry.preparing = prep.commands[0]
  job.done = work()
    .catch(() => undefined)
    .finally(() => {
      entry.preparing = undefined
      jobs.delete(job)
      if (!jobs.size) setups.delete(thread.id)
      // The first message waited for this.
      if (!isPreparing(thread.id) && heldForSetup.delete(thread.id) && store.thread(thread.id) && !agents.isRunning(thread.id)) agents.send(thread.id, '')
    })
}

/** Resolves when a repository's setup has finished, or after a while if it takes long. */
function settled(threadId: string, repoId: string, withinMs: number): Promise<void> {
  const jobs = [...(setups.get(threadId) ?? [])].filter((job) => job.repoId === repoId)
  if (!jobs.length) return Promise.resolve()
  return Promise.race([Promise.all(jobs.map((job) => job.done)).then(() => undefined), new Promise<void>((resolve) => setTimeout(resolve, withinMs).unref())])
}

/** One at a time per thread, so two repositories opened at once never land in the same folder. */
const opening = new Map<string, Promise<unknown>>()

/**
 * Gives a thread a repository. Where the thread works in checkouts of its
 * own, that is a new worktree on the thread's branch; otherwise the
 * repository's folder itself. Asking again for one it has is harmless.
 */
function openRepo(thread: Thread, repo: Repo, base?: string): Promise<ThreadRepo> {
  const work = (opening.get(thread.id) ?? Promise.resolve()).then(async (): Promise<ThreadRepo> => {
    const existing = thread.repos.find((r) => r.repoId === repo.id)
    if (existing) return existing
    const isGit = await git.isRepo(repo.path)
    const entry: ThreadRepo = { repoId: repo.id, projectId: repo.projectId, name: repo.name, cwd: repo.path, isolated: false }
    if (isGit && thread.isolated) {
      // A thread from before repositories could join later has no folder of its own yet.
      const first = thread.repos.find((r) => r.isolated)
      const nested = first && pathKey(path.dirname(path.dirname(first.cwd))) === pathKey(path.dirname(git.workspaceDir('x')))
      thread.workspace ??= first && nested ? path.basename(path.dirname(first.cwd)) : `${git.slugify(thread.title)}-${thread.id.slice(0, 6)}`
      thread.branchName ??= first?.branch ?? `${store.state.settings.branchPrefix.trim()}${thread.workspace}`
      const taken = new Set(thread.repos.map((r) => path.basename(r.cwd)))
      let folder = git.slugify(repo.name)
      while (taken.has(folder)) folder += '-2'
      // The chosen branch, else the one the project names where this repository has it, else origin's main branch.
      base = await git.startBranch(repo.path, base, configFor(thread, repo).baseBranch)
      // A named branch starts from origin's newer copy when the local one is only behind it.
      const start = base ? await git.freshBase(repo.path, base) : undefined
      const worktree = await git.createWorktree(repo, thread.workspace, folder, thread.branchName, start)
      entry.cwd = worktree.path
      entry.isolated = true
      entry.branch = worktree.branch
      entry.baseSha = worktree.baseSha
      entry.baseBranch = base || ((await git.currentBranch(repo.path)) ?? undefined)
      // A worktree has only what git tracks: bring over the local files the project names, and note what has to run in it.
      const config = configFor(thread, repo)
      unprepared.set(entry, {
        copied: await prepare.copyLocal(repo.path, worktree.path, config.copyFiles).catch(() => []),
        commands: prepare.setupFor(worktree.path, config.setup)
      })
    } else if (isGit) {
      entry.branch = (await git.currentBranch(repo.path)) ?? undefined
      entry.baseSha = await git.headSha(repo.path)
    }
    thread.repos.push(entry)
    return entry
  })
  opening.set(
    thread.id,
    work.catch(() => undefined)
  )
  return work
}

/** A repository joined a thread that is already under way: show it, and look for its pull request. */
function repoJoined(thread: Thread, repo: ThreadRepo): void {
  if (!store.thread(thread.id)) return
  agents.note(thread.id, `Now also working in ${repo.name}${repo.isolated && repo.branch ? `, on its own branch ${repo.branch}` : ''}.`)
  beginSetup(thread, repo)
  touch(thread)
  refreshLinksSoon(thread, 500)
}

/** Each repository's shared git folder, read once: it tells which repository a checkout belongs to. */
const commonDirs = new Map<string, Promise<string | undefined>>()

/**
 * A checkout in the thread's own folder that AIDE did not make, because the agent made it with git,
 * is the thread's work too: it joins the thread with its branch, so its changes and its pull request
 * show with the thread.
 */
async function adoptCheckouts(thread: Thread): Promise<void> {
  if (!thread.isolated || !thread.workspace || !store.thread(thread.id)) {
    return
  }
  for (const checkout of await git.checkoutsIn(git.workspaceDir(thread.workspace))) {
    if (thread.repos.some((used) => pathKey(used.cwd) === pathKey(checkout.path))) {
      continue
    }
    let repo: Repo | undefined
    for (const candidate of reposOf(thread).filter((r) => r.isGit)) {
      if (!commonDirs.has(candidate.path)) {
        commonDirs.set(candidate.path, git.commonDir(candidate.path))
      }
      const shared = await commonDirs.get(candidate.path)
      if (shared && pathKey(shared) === pathKey(checkout.commonDir)) {
        repo = candidate
        break
      }
    }
    // One checkout of each repository per thread: a second one stays the agent's own business.
    if (!repo || thread.repos.some((used) => used.repoId === repo.id)) {
      continue
    }
    const start = await git.forkPoint(checkout.path)
    const entry: ThreadRepo = {
      repoId: repo.id,
      projectId: repo.projectId,
      name: repo.name,
      cwd: checkout.path,
      isolated: true,
      branch: checkout.branch ?? undefined,
      baseSha: start.baseSha,
      baseBranch: start.baseBranch
    }
    thread.repos.push(entry)
    agents.note(thread.id, `Found the checkout of ${repo.name} in this thread's folder${entry.branch ? `, on branch ${entry.branch}` : ''}. It is part of this thread now.`)
    touch(thread)
    refreshLinksSoon(thread, 500)
  }
}

/** Finds one of the thread's available repositories by the name the agent or you gave it. */
function repoNamed(thread: Thread, name: string): Repo | undefined {
  const wanted = name.trim().replace(/\\/g, '/').replace(/\/+$/, '').toLowerCase()
  const all = reposOf(thread)
  return (
    all.find((repo) => repo.name.toLowerCase() === wanted) ??
    all.find((repo) => pathKey(repo.path) === pathKey(name.trim())) ??
    all.find((repo) => path.basename(repo.path).toLowerCase() === wanted)
  )
}

/** Resolves a repo-relative path, refusing anything that escapes the repository's folder. */
function resolveInRepo(repo: ThreadRepo, file: string): string {
  const abs = path.resolve(repo.cwd, file)
  const rel = path.relative(repo.cwd, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That file is outside this thread.')
  return abs
}

function titleFrom(prompt: string): string {
  const line = prompt.trim().split('\n')[0].replace(/\s+/g, ' ')
  return line.length > 60 ? line.slice(0, 59) + '…' : line || 'New thread'
}

/** Drops a leading "SHOP-482: " from text whose ticket is already known. */
function stripTicket(text: string, ticket: string): string {
  if (!ticket) return text
  const lead = text.trimStart()
  if (!lead.toUpperCase().startsWith(ticket)) return text
  return lead.slice(ticket.length).replace(/^[\s:.\-–—]+/, '') || text
}

const isEffort = (value: string): value is Effort => ['', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value)

/* ---------- links: kept up to date without being asked ---------- */

/* ---- plugins: sections of your own in a thread's side panel ---- */

/** Looks through the plugin folders and tells the window what is there. */
function loadPlugins(): void {
  const before = store.state.plugins
  store.state.plugins = plugins.scan(store.state.settings.plugins)
  // What its checks last said holds until they have run again.
  for (const plugin of store.state.plugins) {
    const was = before.find((known) => known.id === plugin.id)
    for (const check of plugin.checks) {
      const old = was?.checks.find((known) => known.command === check.command)
      if (old) Object.assign(check, { ok: old.ok, said: old.said })
    }
  }
  sectionCache.clear()
  emit({ type: 'plugins', plugins: store.state.plugins })
  void checkPlugins()
}

let checkedAt = 0
const checking = new Set<string>()

/**
 * Finds out whether each plugin has what it needs: the program it calls is
 * installed, the account it uses is signed in. Until a check has run the
 * plugin is taken to be fine, so nothing flickers when AIDE starts.
 */
async function checkPlugins(only?: string, failingOnly = false): Promise<void> {
  checkedAt = Date.now()
  let changed = false
  const due = store.state.plugins.filter(
    (plugin) =>
      plugin.enabled && !plugin.error && plugin.checks.length > 0 && (!only || plugin.id === only) && (!failingOnly || pluginNeeds(plugin).length > 0) && !checking.has(plugin.id)
  )
  await Promise.all(
    due.map(async (plugin) => {
      checking.add(plugin.id)
      try {
        const results = await plugins.runChecks(plugin)
        const now = store.state.plugins.find((known) => known.id === plugin.id)
        if (!now) return
        const was = JSON.stringify(now.checks)
        now.checks = now.checks.map((check) => results.find((result) => result.command === check.command) ?? check)
        if (JSON.stringify(now.checks) !== was) changed = true
      } finally {
        checking.delete(plugin.id)
      }
    })
  )
  if (!changed) return
  emit({ type: 'plugins', plugins: store.state.plugins })
  // A section that waited for what its plugin needs is asked now.
  for (const threadId of visible) {
    const thread = store.thread(threadId)
    if (thread) void refreshSections(thread).catch(() => undefined)
  }
}

/** What each plugin section last printed for each thread, and when. */
const sectionCache = new Map<string, { at: number; group: LinkGroup }>()

/** Whether any plugin in use has something to say in the side panel. */
function hasSections(): boolean {
  return store.state.plugins.some((plugin) => plugin.enabled && !plugin.error && plugin.pieces.some((piece) => piece.place === 'thread' && piece.command))
}

/** The sections of a thread's side panel that a command fills. */
function threadSections(thread: Thread): PlacedPiece[] {
  // A plugin that lacks something it needs is not asked: its section says what is missing instead.
  return piecesFor(store.state.plugins, store.state.projects, store.state.settings, thread.projectId, 'thread', 'section').filter(
    (entry) => entry.piece.command && !pluginNeeds(entry.plugin).length
  )
}

/**
 * Asks the plugins in use for a thread to fill their sections. Only for a
 * thread on screen: that is the only place the sections show. Each command
 * gets the thread's context as JSON and is asked again once its answer is old.
 */
async function pluginGroups(thread: Thread): Promise<LinkGroup[]> {
  const wanted = threadSections(thread)
  if (!wanted.length) return []
  const { context, env } = pluginContext({ threadId: thread.id })
  const groups = await Promise.all(
    wanted.map(async ({ plugin, piece: section }) => {
      const key = `${thread.id}:${plugin.id}:${section.id}`
      const cached = sectionCache.get(key)
      if (cached && (!visible.has(thread.id) || Date.now() - cached.at < section.every * 1000)) return cached.group
      // Not asked yet: the section shows once there is something to show in it.
      if (!visible.has(thread.id)) return []
      const group = await plugins.runSection(plugin, section, context, env)
      sectionCache.set(key, { at: Date.now(), group })
      return group
    })
  )
  return groups.flat()
}

/** What a thread is to a plugin. */
function threadFacts(thread: Thread): Record<string, unknown> {
  return {
    id: thread.id,
    title: thread.title,
    goal: thread.goal,
    state: thread.state,
    ticket: thread.ticket || null,
    ticketTitle: thread.ticketTitle ?? null,
    issue: thread.issue?.url ?? null,
    branch: thread.repos[0]?.branch ?? thread.branchName ?? null,
    createdAt: new Date(thread.createdAt).toISOString(),
    pullRequests: thread.badges.filter((badge) => badge.kind === 'pr').map((badge) => ({ url: badge.url, state: badge.state }))
  }
}

/**
 * What a plugin is told about where it is shown: a thread with its ticket,
 * branch and repositories, or a project with the ticket it stands for (an
 * epic, say), its repositories and the threads inside it.
 */
function pluginContext(at: PlaceRef): { context: Record<string, unknown>; env: Record<string, string> } {
  const thread = 'threadId' in at ? requireThread(String(at.threadId)) : undefined
  const projectId = thread ? thread.projectId : String((at as { projectId: string }).projectId)
  const chain = projectChain(store.state.projects, projectId)
  if (!thread && !chain.length) throw new Error('Project not found')
  // The ticket of the project, or of the nearest one above it: the epic or initiative the work belongs to.
  const epic = [...chain].reverse().find((project) => project.ticket)
  const theme = store.state.settings.theme
  const shared = {
    place: thread ? 'thread' : 'project',
    theme: theme === 'system' ? (nativeTheme.shouldUseDarkColors ? 'dark' : 'light') : theme,
    project: chain.map((project) => project.name),
    projectTicket: epic ? { key: epic.ticket, title: epic.ticketTitle ?? null, status: epic.ticketStatus ?? null, url: epic.ticketUrl ?? null } : null
  }
  if (thread) {
    const facts = threadFacts(thread)
    return {
      context: {
        ...shared,
        thread: facts,
        repos: thread.repos.map((repo) => ({ name: repo.name, path: store.repo(repo.repoId)?.path ?? null, worktree: repo.cwd, branch: repo.branch ?? null })),
        pullRequests: facts.pullRequests
      },
      env: { AIDE_THREAD: thread.id, AIDE_TICKET: thread.ticket, AIDE_BRANCH: String(facts.branch ?? ''), AIDE_PROJECT: shared.project.join('/') }
    }
  }
  const inside = projectSubtree(store.state.projects, projectId)
  return {
    context: {
      ...shared,
      thread: null,
      repos: store.state.repos
        .filter((repo) => repo.isGit && chain.some((project) => project.id === repo.projectId))
        .map((repo) => ({ name: repo.name, path: repo.path, worktree: repo.path, branch: null })),
      pullRequests: [],
      threads: store.state.threads.filter((thread) => inside.has(thread.projectId)).map(threadFacts)
    },
    env: { AIDE_THREAD: '', AIDE_TICKET: epic?.ticket ?? '', AIDE_BRANCH: '', AIDE_PROJECT: shared.project.join('/') }
  }
}

/** What the plugins in use add to a project's page. Asked while that page is open; each answer is kept as long as its section says. */
async function projectGroups(projectId: string): Promise<LinkGroup[]> {
  const wanted = piecesFor(store.state.plugins, store.state.projects, store.state.settings, projectId, 'project', 'section')
    .filter((entry) => entry.piece.command && !pluginNeeds(entry.plugin).length)
    .map(({ plugin, piece }) => ({ plugin, section: piece }))
  if (!wanted.length) return []
  const { context, env } = pluginContext({ projectId })
  return Promise.all(
    wanted.map(async ({ plugin, section }) => {
      const key = `project:${projectId}:${plugin.id}:${section.id}`
      const cached = sectionCache.get(key)
      if (cached && Date.now() - cached.at < section.every * 1000) return cached.group
      const group = await plugins.runSection(plugin, section, context, env)
      sectionCache.set(key, { at: Date.now(), group })
      return group
    })
  )
}

/** Whether a plugin section of this thread has not been asked yet, or was asked longer ago than it wants. */
function sectionsDue(thread: Thread): boolean {
  if (!hasSections()) return false
  return threadSections(thread).some(({ plugin, piece }) => Date.now() - (sectionCache.get(`${thread.id}:${plugin.id}:${piece.id}`)?.at ?? 0) >= piece.every * 1000)
}

const sectionWork = new Set<string>()

/**
 * Asks only the plugins again, and leaves what Jira and GitHub said as it is:
 * a section may want asking more often than those services should be.
 */
async function refreshSections(thread: Thread): Promise<void> {
  const known = linkCache.get(thread.id)
  if (!known) return void (await refreshLinks(thread))
  if (linkWork.has(thread.id) || sectionWork.has(thread.id)) return
  sectionWork.add(thread.id)
  try {
    const added = await pluginGroups(thread)
    const now = linkCache.get(thread.id)
    if (!now || !store.thread(thread.id)) return
    const groups = [...now.groups.filter((group) => !group.integration.startsWith('plugin:')), ...added]
    linkCache.set(thread.id, { at: now.at, groups })
    emit({ type: 'links', threadId: thread.id, groups })
  } finally {
    sectionWork.delete(thread.id)
  }
}

/** What the integrations last said about each thread, and when. */
const linkCache = new Map<string, { at: number; groups: LinkGroup[] }>()
const linkWork = new Map<string, Promise<LinkGroup[]>>()

/**
 * A thread with no ticket yet takes the key from the branch it works on, e.g.
 * "feature/SHOP-482-cache": nobody should have to type that in twice.
 */
async function ticketFromBranch(thread: Thread): Promise<void> {
  const ctx = integrationContext(thread.projectId)
  if (thread.ticket || !hasTickets(ctx)) return
  for (const repo of thread.repos) {
    if (!repo.baseSha) continue
    // The thread's own branch name starts with the ticket it was created for, so only look where the branch is yours.
    const branch = repo.isolated ? repo.baseBranch : await git.currentBranch(repo.cwd)
    const key = branch ? findTicketKey(branch.toUpperCase()) : ''
    if (!key) continue
    try {
      const found = await lookupTicket(key, ctx)
      thread.ticket = found.key
      thread.ticketTitle = found.title
      void placeByTicket(thread).catch(() => undefined)
      return
    } catch {
      // Not a ticket after all, or the ticket system is unreachable: try again another time.
    }
  }
}

/** Gives a thread its ticket. The thread then sits where that ticket belongs, unless you placed it yourself. */
function setTicket(thread: Thread, ticket: string, title?: string): void {
  if (ticket === thread.ticket) {
    if (title) {
      thread.ticketTitle = title
    }
    return
  }
  thread.ticket = ticket
  thread.ticketTitle = title
  thread.placedByHand = false
  refreshLinksSoon(thread, 100)
  void placeByTicket(thread).catch(() => undefined)
}

/**
 * Links a ticket to a thread that is already under way, typically when its agent starts work on one
 * named later in the conversation. The thread's branches take the ticket's name while they are still
 * only yours; a branch already on origin keeps its name, as a pull request may be open from it.
 */
async function linkTicket(thread: Thread, given: string, givenTitle?: string): Promise<string> {
  const key = asTicketKey(given)
  if (!key) {
    throw new Error(`"${given}" is not a ticket key such as SHOP-482.`)
  }
  const ctx = integrationContext(thread.projectId)
  let title = givenTitle?.trim().slice(0, 200) || ''
  if (hasTickets(ctx)) {
    try {
      title = (await lookupTicket(key, ctx)).title || title
    } catch {
      // The ticket system is unreachable or does not know the key: link it as given.
    }
  }
  setTicket(thread, key, title || undefined)
  const lines = [`This thread is now linked to ${key}${title ? ` ("${title}")` : ''}. AIDE shows it with the thread and gives it to later turns.`]
  if (!thread.isolated) {
    lines.push('The thread works in the original checkouts, so no branch was renamed.')
  } else {
    const config = resolveConfig(store.state.projects, store.state.settings, thread.projectId)
    const wanted = `${config.branchPrefix.trim()}${workName(git.slugify(stripTicket(title || thread.title, key)), thread.id, key)}`
    for (const repo of thread.repos) {
      if (!repo.isolated || !repo.branch) {
        continue
      }
      if (repo.branch.toUpperCase().includes(key)) {
        lines.push(`${repo.name}: the branch ${repo.branch} already carries the key.`)
        continue
      }
      if (await git.isPublished(repo.cwd, repo.branch)) {
        lines.push(`${repo.name}: the branch ${repo.branch} is on origin already, so it keeps its name.`)
        continue
      }
      const next = await git.freeBranchName(store.repo(repo.repoId)?.path ?? repo.cwd, wanted)
      try {
        await git.renameBranch(repo.cwd, repo.branch, next)
        lines.push(`${repo.name}: the branch ${repo.branch} is now ${next}.`)
        repo.branch = next
      } catch (err) {
        lines.push(`${repo.name}: the branch ${repo.branch} could not be renamed: ${err instanceof Error ? err.message : String(err)}`)
      }
    }
    thread.branchName = wanted
    lines.push(`A repository that joins this thread from now on gets the branch ${wanted}.`)
  }
  touch(thread)
  refreshLinksSoon(thread, 500)
  return lines.join('\n')
}

/** When each thread's issue was last read from GitHub. */
const issueReadAt = new Map<string, number>()

/** An issue's title as a thread title. */
const issueTitle = (title: string): string => (title.length > 100 ? title.slice(0, 99) + '…' : title)

/**
 * A thread that works on a GitHub issue is named after it: the number, then
 * the issue's own title. The title is read where the thread's project lets
 * AIDE ask GitHub; until then the thread keeps the name it has.
 */
async function nameByIssue(thread: Thread, maxAgeMs = 5 * 60_000): Promise<void> {
  const ref = thread.issue
  if (!ref || Date.now() - (issueReadAt.get(thread.id) ?? 0) < maxAgeMs) return
  issueReadAt.set(thread.id, Date.now())
  const found = await github.issue(ref, integrationContext(thread.projectId)).catch(() => undefined)
  if (!found || !store.thread(thread.id)) return
  const was = ref.title
  let changed = found.title !== was || found.state !== ref.state
  ref.title = found.title
  ref.state = found.state
  // The issue's title becomes the thread's, unless you gave the thread a name of your own. A name that
  // only repeats the number ("work on 97") stood in for this one. Later, the title follows the issue
  // for as long as the thread still carries it.
  const standIn = new RegExp(`(^|\\D)${ref.number}(\\D|$)`).test(thread.title)
  const follows = was === undefined ? !thread.titleEdited || standIn : thread.title === issueTitle(was)
  if (!thread.ticket && follows && thread.title !== issueTitle(found.title)) {
    thread.title = issueTitle(found.title)
    thread.titleEdited = false
    changed = true
  }
  if (changed) touch(thread)
}

/** Asks the enabled integrations about a thread, remembers the answer and tells the window. */
function refreshLinks(thread: Thread): Promise<LinkGroup[]> {
  const running = linkWork.get(thread.id)
  if (running) return running
  const work = (async (): Promise<LinkGroup[]> => {
    await ticketFromBranch(thread)
    await nameByIssue(thread).catch(() => undefined)
    const known = await linksFor(thread, integrationContext(thread.projectId))
    // What your plugins add comes after; one of them failing is its own affair.
    const groups = [...known, ...(await pluginGroups(thread).catch(() => []))]
    if (!store.thread(thread.id)) return groups
    linkCache.set(thread.id, { at: Date.now(), groups })
    emit({ type: 'links', threadId: thread.id, groups })
    // Remember the ticket's title so the sidebar and the agent can use it without another lookup.
    const items = groups.flatMap((g) => g.items)
    const ticket = items.find((item) => item.relation === 'Ticket' && item.label === thread.ticket)
    // Keep each link's state on the thread, so the sidebar and overview can show it at a glance.
    const badges: LinkBadge[] = items
      .filter((item) => item.kind && item.state && (item.kind === 'pr' || item === ticket))
      .map((item) => ({ kind: item.kind!, state: item.state!, label: item.label, status: item.status ?? '', url: item.url }))
    const failed = known.some((group) => group.error)
    let changed = false
    if (!failed && JSON.stringify(badges) !== JSON.stringify(thread.badges)) {
      thread.badges = badges
      changed = true
    }
    if (ticket?.title && ticket.title !== thread.ticketTitle) {
      thread.ticketTitle = ticket.title
      changed = true
    }
    if (changed) touch(thread)
    void tidyMerged(thread, groups).catch(() => undefined)
    return groups
  })()
  linkWork.set(thread.id, work)
  const done = (): void => void linkWork.delete(thread.id)
  work.then(done, done)
  return work
}

/** When each thread's work was first seen to be merged: its pull requests, or its commits in origin. */
const mergedSince = new Map<string, number>()
const tidying = new Set<string>()
/** How long a merged thread is left alone, so you can still finish up in it. */
const TIDY_AFTER_MS = Number(process.env.AIDE_TIDY_AFTER_MS) || 10 * 60_000

/**
 * Clears up after a thread whose work is merged: its pull requests are all
 * merged, or, with none open, its changes are already in origin's branch (a
 * push straight to main, or a pull request merged, squashed or rebased that
 * GitHub did not tell about). Removes its worktrees and its local branches and
 * marks it done. Nothing is removed that exists nowhere else: a worktree with
 * uncommitted files, or with commits that are not what was merged, keeps the
 * whole thread as it is. The conversation stays; written to again, the thread
 * takes fresh checkouts.
 * Left to itself this waits a while after the merge and never touches a thread
 * that is on screen or busy; marking the thread done yourself asks for it now.
 */
async function tidyMerged(thread: Thread, groups: LinkGroup[], asked = false): Promise<void> {
  const group = groups.find((g) => g.integration === 'github')
  const prs = (group?.items ?? []).filter((item) => item.kind === 'pr')
  const merged = prs.filter((pr) => pr.state === 'merged')
  const own = thread.repos.filter((repo) => repo.isolated)
  if (group?.error || prs.some((pr) => pr.state === 'open' || pr.state === 'draft') || (!merged.length && !own.length)) {
    mergedSince.delete(thread.id)
    return
  }
  const markMerged = (): number => {
    const since = mergedSince.get(thread.id) ?? Date.now()
    mergedSince.set(thread.id, since)
    return since
  }
  if (merged.length) markMerged()
  if (thread.state === 'done' && !own.length) return
  if (!resolveConfig(store.state.projects, store.state.settings, thread.projectId).tidy) return
  if (tidying.has(thread.id) || thread.run !== 'idle' || thread.queue.length || thread.pending || thread.background?.length || isPreparing(thread.id)) return
  if (!asked && visible.has(thread.id)) return

  tidying.add(thread.id)
  try {
    const baseOf = async (repo: ThreadRepo): Promise<string | undefined> => repo.baseBranch || (await git.defaultBranch(repo.cwd))
    const landed = new Map<ThreadRepo, string>()
    const isLanded = async (repo: ThreadRepo): Promise<boolean> => {
      if (landed.has(repo)) return true
      const base = await baseOf(repo)
      if (!base || !(await git.isLanded(repo.cwd, repo.baseSha, base))) return false
      landed.set(repo, base)
      return true
    }
    if (!merged.length) {
      for (const repo of own) if (fs.existsSync(repo.cwd)) await isLanded(repo)
      if (!landed.size) {
        mergedSince.delete(thread.id)
        return
      }
    }
    const since = markMerged()
    if (!asked && Date.now() - Math.max(since, thread.updatedAt) < TIDY_AFTER_MS) return

    const kept: string[] = []
    for (const repo of own) {
      if (!fs.existsSync(repo.cwd)) continue
      const status = await git.branchStatus(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch))
      if (status.dirty) kept.push(`${repo.name} has ${status.dirty} uncommitted ${status.dirty === 1 ? 'file' : 'files'}`)
      else if (status.commits) {
        const mine = merged.filter((pr) => pr.repoId === repo.repoId)
        const head = await git.headSha(repo.cwd)
        if (mine.some((pr) => pr.headSha && pr.headSha === head) || (await isLanded(repo))) continue
        if (mine.length) kept.push(`${repo.name} has commits made after its pull request`)
        else {
          const base = await baseOf(repo)
          kept.push(`${repo.name} has commits that are in no merged pull request${base ? ` nor in origin/${base}` : ''}`)
        }
      }
    }
    const what = merged.length ? 'Its pull requests are merged' : 'Its commits are in origin'
    if (kept.length) {
      const why = kept.join('; ')
      if (thread.tidyKept !== why) {
        thread.tidyKept = why
        agents.note(thread.id, `${what}, but its worktrees stay: ${why}. Nothing is removed while that is so.`)
        touch(thread)
      }
      return
    }

    // Found by its branch until now; once the branch is gone the thread keeps them by their links.
    for (const pr of prs) if (!thread.prs.includes(pr.url)) thread.prs.push(pr.url)
    // A shell or a Claude Code process sitting in a worktree would keep Windows from removing the folder.
    if (own.length) await agents.close(thread.id)
    if (own.length && terminals.close(thread.id)) await new Promise((resolve) => setTimeout(resolve, 400))
    const removed: string[] = []
    const branches = new Set<string>()
    for (const repo of own) {
      const source = store.repo(repo.repoId)
      if (fs.existsSync(repo.cwd)) {
        if (!source) break
        await git.removeWorktree(source.path, repo.cwd)
        // Something still holds the folder open: the rest waits for the next look.
        if (fs.existsSync(repo.cwd)) break
      }
      if (source && repo.branch && (await git.deleteBranch(source.path, repo.branch))) branches.add(repo.branch)
      thread.repos = thread.repos.filter((r) => r !== repo)
      removed.push(repo.name)
    }
    if (!thread.repos.some((repo) => repo.isolated)) {
      if (!fs.existsSync(thread.cwd)) {
        // It started inside a worktree that is gone now: from here on it starts in its own, empty folder.
        const shared = thread.repos[0]?.cwd
        thread.cwd = shared ?? git.workspaceDir(thread.workspace ?? `${git.slugify(thread.title)}-${thread.id.slice(0, 6)}`)
        if (!shared) fs.mkdirSync(thread.cwd, { recursive: true })
      }
      thread.state = 'done'
      thread.tidyKept = undefined
      mergedSince.delete(thread.id)
    }
    if (removed.length) {
      const names = [...branches]
      agents.note(
        thread.id,
        `${merged.length ? `Merged: ${merged.map((pr) => pr.label).join(', ')}` : `Already in ${listed([...landed].map(([repo, base]) => `${repo.name}'s origin/${base}`))}`}. Removed this thread's ${removed.length === 1 ? 'worktree' : 'worktrees'} of ${listed(removed)}` +
          (names.length ? ` and the local branch ${names.join(', ')}` : '') +
          '. The conversation stays; write here again and the agent takes fresh checkouts as it needs them.'
      )
    }
    touch(thread)
  } finally {
    tidying.delete(thread.id)
  }
}

/** Refreshes a thread's links soon, for when something just happened that may have changed them. */
function refreshLinksSoon(thread: Thread, delayMs = 1500): void {
  if (!anyEnabled(integrationContext()) && !hasSections()) return
  setTimeout(() => {
    if (store.thread(thread.id)) void refreshLinks(thread).catch(() => undefined)
  }, delayMs).unref()
}

/**
 * Keeps links current the way a status page would: the threads on screen
 * every minute, the other live ones every few minutes, a few per round so a
 * long list never floods the ticket system or GitHub.
 */
async function watchLinks(): Promise<void> {
  const ctx = integrationContext()
  if ((!anyEnabled(ctx) && !hasSections()) || !win || win.isDestroyed()) return
  // Without a GitHub sign-in only a few requests an hour are allowed: then just the threads you are looking at, rarely.
  const signedIn = !ctx.settings.github.enabled || (await github.signedIn(ctx).catch(() => false))
  const now = Date.now()
  const due = store.state.threads
    .filter((thread) => {
      const age = now - (linkCache.get(thread.id)?.at ?? 0)
      if (visible.has(thread.id)) return age > (signedIn ? 60_000 : 5 * 60_000)
      if (!signedIn || thread.state === 'done') return false
      return age > (thread.state === 'parked' ? 30 * 60_000 : 5 * 60_000)
    })
    .sort((a, b) => Number(visible.has(b.id)) - Number(visible.has(a.id)) || b.updatedAt - a.updatedAt)
    .slice(0, 3)
  for (const thread of due) await refreshLinks(thread).catch(() => undefined)
  for (const id of visible) {
    const thread = store.thread(id)
    if (thread && sectionsDue(thread)) await refreshSections(thread).catch(() => undefined)
  }
  await refreshTicketProjects().catch(() => undefined)
}

/** Whether a name appears in the text as a word of its own, e.g. "web-shop" in "fix the login in web-shop". */
function openPath(target: string): Promise<void> {
  const command = store.state.settings.editorCommand.trim()
  if (!command) return shell.openPath(target).then(() => undefined)
  return new Promise<void>((resolve) => {
    // shell: true so Windows finds launchers such as code.cmd on PATH.
    const child = spawn(`${command} "${target}"`, { shell: true, detached: true, stdio: 'ignore' })
    child.on('error', () => void shell.openPath(target).then(() => resolve()))
    child.on('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

const api: Api = {
  async getState() {
    return store.state
  },

  async addProject() {
    if (!win) return null
    const picked = await dialog.showOpenDialog(win, {
      title: 'A new project from a folder: a repository, or the folder that holds its repositories',
      properties: ['openDirectory', 'createDirectory']
    })
    const dir = picked.filePaths[0]
    if (picked.canceled || !dir) return null
    const existing = store.state.projects.find((p) => p.folders.some((folder) => pathKey(folder) === pathKey(dir)))
    if (existing) return existing
    const project: Project = { id: randomUUID(), name: path.basename(dir), folders: [dir], config: {}, createdAt: Date.now() }
    store.state.projects.push(project)
    store.save()
    emitProjects()
    await rescan()
    return project
  },

  async createProject(input) {
    const parent = input?.parentId ? store.project(input.parentId) : undefined
    const project: Project = {
      id: randomUUID(),
      name: String(input?.name ?? '').trim().slice(0, 80) || (parent ? 'New sub-project' : 'New project'),
      parentId: parent?.id,
      folders: [],
      config: {},
      createdAt: Date.now()
    }
    store.state.projects.push(project)
    store.save()
    emitProjects()
    return project
  },

  async updateProject(projectId, patch) {
    const project = store.project(projectId)
    if (!project || !patch) return
    if (typeof patch.name === 'string' && patch.name.trim()) {
      project.name = patch.name.trim().slice(0, 80)
      // A name you gave stays, whatever the ticket is called.
      project.auto = false
    }
    if (patch.parentId === null) project.parentId = undefined
    else if (typeof patch.parentId === 'string' && patch.parentId !== project.parentId) {
      if (!store.project(patch.parentId)) throw new Error('Project not found')
      if (projectSubtree(store.state.projects, project.id).has(patch.parentId)) throw new Error('A project cannot be moved into itself.')
      project.parentId = patch.parentId
    }
    if (typeof patch.ticket === 'string') {
      const text = patch.ticket.trim()
      const ctx = integrationContext(project.id)
      const others = store.state.projects.filter((p) => p.id !== project.id)
      const ref = findIssue(text)
      if (ref) {
        // The link of a GitHub issue.
        if (!ctx.settings.github.enabled) throw new Error('GitHub is switched off for this project. Switch it on to link an issue.')
        if (others.some((p) => p.issue?.url.toLowerCase() === ref.url.toLowerCase())) throw new Error(`Another project already stands for ${ref.repo}#${ref.number}.`)
        // Without an answer from GitHub the link still holds; its title and state come later.
        const found = await Promise.race([
          github.issue(ref, ctx).catch(() => undefined),
          new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 6000))
        ])
        if (found) Object.assign(ref, found)
        project.issue = ref
        project.ticket = project.ticketTitle = project.ticketStatus = project.ticketState = project.ticketUrl = undefined
        project.ticketAt = found ? Date.now() : 0
      } else if (text) {
        const key = text.toUpperCase().slice(0, 40)
        if (!hasTickets(ctx)) {
          throw new Error(
            ctx.settings.github.enabled
              ? 'Paste the link of a GitHub issue, such as https://github.com/acme/api/issues/61.'
              : 'Switch on Jira or GitHub in Settings to link a ticket.'
          )
        }
        if (others.some((p) => p.ticket === key)) throw new Error(`Another project already stands for ${key}.`)
        // Read it now: a key that does not exist is better refused than linked.
        const found = await lookupTicket(key, ctx)
        project.ticket = found.key || key
        project.ticketTitle = found.title
        project.ticketStatus = found.status
        project.ticketState = found.state
        project.ticketUrl = found.url
        project.ticketAt = Date.now()
        project.issue = undefined
      } else {
        project.ticket = project.ticketTitle = project.ticketStatus = project.ticketState = project.ticketUrl = undefined
        project.issue = undefined
        project.ticketAt = 0
      }
      if (project.ticket || project.issue) gatherInto(project)
    }
    if (patch.config) {
      const config = project.config
      const text = (value: unknown, max: number): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, max) : undefined)
      const flag = (value: unknown): boolean | undefined => (typeof value === 'boolean' ? value : undefined)
      if ('model' in patch.config) config.model = text(patch.config.model, 100)
      if ('effort' in patch.config) config.effort = typeof patch.config.effort === 'string' && patch.config.effort && isEffort(patch.config.effort) ? patch.config.effort : undefined
      if ('permissionMode' in patch.config) {
        const mode = patch.config.permissionMode
        config.permissionMode = mode === 'default' || mode === 'acceptEdits' || mode === 'plan' || mode === 'bypassPermissions' ? mode : undefined
      }
      if ('branchPrefix' in patch.config) config.branchPrefix = text(patch.config.branchPrefix, 40)?.replace(/[^A-Za-z0-9/_.-]/g, '').replace(/^[/.-]+/, '') || undefined
      if ('baseBranch' in patch.config) config.baseBranch = text(patch.config.baseBranch, 120)
      if ('copyFiles' in patch.config) config.copyFiles = text(patch.config.copyFiles, 4000)
      if ('setup' in patch.config) config.setup = text(patch.config.setup, 4000)
      if ('tidy' in patch.config) config.tidy = flag(patch.config.tidy)
      if ('pluginsOff' in patch.config) {
        const off = patch.config.pluginsOff
        config.pluginsOff = Array.isArray(off) ? off.filter((id): id is string => typeof id === 'string').slice(0, 100) : undefined
        linkCache.clear()
      }
      // Only the addresses named change: an http(s) address is kept, anything else forgets that one.
      if ('pageAddresses' in patch.config) {
        const given = patch.config.pageAddresses
        const kept: Record<string, string> = given === null ? {} : { ...config.pageAddresses }
        for (const [key, value] of Object.entries(given ?? {})) {
          const address = text(value, 2000)
          if (address && /^https?:\/\//i.test(address)) {
            kept[key] = address
          } else {
            delete kept[key]
          }
        }
        config.pageAddresses = Object.keys(kept).length ? kept : undefined
      }
      if ('instructions' in patch.config) config.instructions = text(patch.config.instructions, 8000)
      if ('jira' in patch.config) config.jira = flag(patch.config.jira)
      if ('github' in patch.config) config.github = flag(patch.config.github)
      if ('jira' in patch.config || 'github' in patch.config) linkCache.clear()
    }
    store.save()
    emitProjects()
  },

  async readProjectTicket(projectId) {
    const project = store.project(projectId)
    if (!project) throw new Error('Project not found')
    const ctx = integrationContext(project.id)
    if (project.ticket) {
      const found = await lookupTicket(project.ticket, ctx)
      if (found.title !== project.ticketTitle || found.status !== project.ticketStatus || found.state !== project.ticketState) {
        if (project.auto && found.title) project.name = found.title
        project.ticketTitle = found.title
        project.ticketStatus = found.status
        project.ticketState = found.state
        project.ticketUrl = found.url
        store.save()
        emitProjects()
      }
      project.ticketAt = Date.now()
      return found
    }
    const ref = project.issue
    if (!ref) return null
    const found = await github.issueText(ref, ctx)
    if (!found) throw new Error(ctx.settings.github.enabled ? 'GitHub did not return this issue.' : 'GitHub is switched off for this project.')
    project.ticketAt = Date.now()
    if (found.title !== ref.title || found.state !== ref.state) {
      ref.title = found.title
      ref.state = found.state
      store.save()
      emitProjects()
    }
    return { key: `${ref.repo}#${ref.number}`, title: found.title, description: found.body, status: found.state === 'closed' ? 'Closed' : 'Open', state: found.state, url: ref.url }
  },

  async moveThread(threadId, projectId) {
    const thread = requireThread(threadId)
    if (!store.project(projectId)) throw new Error('Project not found')
    moveThreadTo(thread, projectId)
    // Where you put it is where it stays, whatever its ticket says.
    thread.placedByHand = true
    store.save()
  },

  async addProjectFolder(projectId) {
    const project = store.project(projectId)
    if (!project || !win) return null
    const picked = await dialog.showOpenDialog(win, {
      title: `Add a folder to ${project.name}`,
      properties: ['openDirectory']
    })
    const dir = picked.filePaths[0]
    if (picked.canceled || !dir) return null
    const existing = addFolder(store.state.projects, project.id, dir)
    if (existing) return existing
    store.save()
    emitProjects()
    await rescan()
    return null
  },

  async removeProjectFolder(projectId, folder) {
    const project = store.project(projectId)
    if (!project) return
    project.folders = project.folders.filter((f) => pathKey(f) !== pathKey(String(folder)))
    store.save()
    emitProjects()
    await rescan()
  },

  async removeProject(id) {
    if (!store.project(id)) return
    const affected = store.state.threads.filter((t) => t.projectId === id || t.projectIds.includes(id))
    removeProject(store.state, id)
    store.save()
    emitProjects()
    for (const thread of affected) {
      emit({ type: 'thread', thread })
    }
  },

  async rescanProjects() {
    await rescan()
  },

  async listBranches(repoId) {
    const repo = store.repo(repoId)
    if (!repo?.isGit) return { branches: [], current: null, main: null }
    const [branches, current, main] = await Promise.all([git.listBranches(repo.path), git.currentBranch(repo.path), git.defaultBranch(repo.path)])
    // Origin's main branch is offered even when there is no local copy of it.
    if (main && !branches.includes(main)) {
      branches.unshift(main)
    }
    return { branches, current, main: main ?? null }
  },

  async addRepo(threadId, repoId) {
    const thread = requireThread(threadId)
    const repo = reposOf(thread).find((r) => r.id === repoId)
    if (!repo) throw new Error('That repository is not in one of this thread\'s projects.')
    if (thread.repos.some((r) => r.repoId === repo.id)) return
    repoJoined(thread, await openRepo(thread, repo))
  },

  async createThread(input) {
    const item = store.project(input.projectIds?.[0])
    if (!item) throw new Error('Pick a project for this thread.')
    const prompt = input.prompt.trim()
    if (!prompt) throw new Error('Describe what this thread should do.')

    await rescan()
    const chainIds = projectChain(store.state.projects, item.id).map((project) => project.id)
    const available = store.state.repos.filter((repo) => chainIds.includes(repo.projectId))
    if (!available.length) throw new Error(`${item.name} has no folder to work in yet. Open the project and give it one.`)
    const config = resolveConfig(store.state.projects, store.state.settings, item.id)
    // What is known to be needed now. The rest joins when the work reaches it.
    const first = [...new Set(input.repoIds ?? [])]
      .map((id) => available.find((repo) => repo.id === id))
      .filter((repo): repo is Repo => Boolean(repo))
    if (!first.length && available.length === 1) first.push(available[0])

    const id = randomUUID()
    const ticket = (input.ticket.trim().toUpperCase() || (hasTickets(integrationContext(item.id)) ? findTicketKey(prompt) : '')).slice(0, 40)
    // A GitHub issue linked in the message names the thread: its number, then its title. Wait a moment
    // for GitHub, so the branch carries the name too; without an answer the name comes later.
    const issue = findIssue(prompt)
    if (issue && !ticket) {
      const found = await Promise.race([
        github.issue(issue, integrationContext(item.id)).catch(() => undefined),
        new Promise<undefined>((resolve) => setTimeout(() => resolve(undefined), 4000))
      ])
      if (found) {
        Object.assign(issue, found)
        issueReadAt.set(id, Date.now())
      }
    }
    // The ticket key is shown beside the title and leads the branch name; do not repeat it in either.
    const title = issue?.title && !ticket ? issueTitle(issue.title) : titleFrom(stripTicket(shortenIssueLinks(prompt), ticket))
    // One name for the thread's workspace folder and its branch in every repository.
    const name = workName(git.slugify(title), id, ticket, issue?.number)
    const isolated = input.isolated && available.some((repo) => repo.isGit)

    const now = Date.now()
    const thread: Thread = {
      id,
      projectId: item.id,
      projectIds: [item.id],
      isolated,
      workspace: isolated ? name : undefined,
      branchName: isolated ? `${config.branchPrefix.trim()}${name}` : undefined,
      title,
      titleEdited: false,
      goal: prompt,
      run: 'idle',
      state: 'open',
      unread: false,
      cwd: '',
      repos: [],
      permissionMode: input.permissionMode,
      model: input.model,
      effort: input.effort ?? '',
      queue: [],
      ticket,
      ...(issue ? { issue } : {}),
      prs: [],
      badges: [],
      mcp: [],
      plan: [],
      files: [],
      note: '',
      costUsd: 0,
      createdAt: now,
      updatedAt: now,
      lastViewedAt: now
    }
    try {
      for (const [index, repo] of first.entries()) await openRepo(thread, repo, index === 0 ? input.baseBranch : undefined)
    } catch (err) {
      // Do not leave half a workspace behind when one repository fails.
      for (const repo of thread.repos) {
        const source = store.repo(repo.repoId)
        if (repo.isolated && source) await git.removeWorktree(source.path, repo.cwd)
      }
      throw err
    }
    opening.delete(id)
    if (thread.repos.length) {
      // Start inside the first repository, so its own Claude settings, skills and MCP servers apply.
      thread.cwd = thread.repos[0].cwd
    } else if (isolated) {
      // Nothing is known yet: start in the folder the thread's checkouts will appear in.
      thread.cwd = git.workspaceDir(name)
      fs.mkdirSync(thread.cwd, { recursive: true })
    } else {
      thread.cwd = available[0].path
    }
    store.state.threads.push(thread)
    for (const repo of thread.repos) beginSetup(thread, repo)
    touch(thread)
    const images = attachments.adopt(id, input.images)
    if (isPreparing(id)) {
      // The first message waits until the checkouts are ready to build and test in.
      heldForSetup.add(id)
      agents.hold(id, prompt, images)
    } else agents.send(id, prompt, images)
    // Its ticket, the ticket's parent and any pull request of its branch link themselves,
    // and the ticket's place in the hierarchy decides where the thread is filed.
    refreshLinksSoon(thread, 300)
    void placeByTicket(thread).catch(() => undefined)
    placeByIssue(thread)
    return thread
  },

  async suggestThread(text) {
    const prompt = String(text ?? '')
    const ctx = integrationContext()
    const suggestion: ThreadSuggestion = { projects: [], repos: [] }
    const addProject = (projectId: string, reason: string): void => {
      if (store.project(projectId) && !suggestion.projects.some((p) => p.projectId === projectId)) {
        suggestion.projects.push({ projectId, reason })
      }
    }
    const addRepo = (repoId: string, reason: string): void => {
      const repo = store.repo(repoId)
      if (!repo) return
      if (!suggestion.repos.some((r) => r.repoId === repoId)) suggestion.repos.push({ repoId, reason })
      addProject(repo.projectId, reason)
    }
    for (const project of store.state.projects) {
      if (namedIn(prompt, project.name)) addProject(project.id, 'Named in your message')
    }
    for (const repo of store.state.repos) {
      if (namedIn(prompt, repo.name) || namedIn(prompt, path.basename(repo.path))) addRepo(repo.id, 'Named in your message')
    }

    const key = hasTickets(ctx) ? findTicketKey(prompt) : ''
    if (!key) return suggestion
    try {
      const found = await lookupTicket(key, ctx)
      suggestion.ticket = { key: found.key, title: found.title, status: found.status }
    } catch {
      // Something that only looks like a ticket key, such as "UTF-8", or the ticket system is unreachable.
      return suggestion
    }
    // Other threads on the same ticket show where the work lives.
    for (const thread of [...store.state.threads].sort((a, b) => b.updatedAt - a.updatedAt)) {
      if (thread.ticket !== key) continue
      addProject(thread.projectId, `Holds another thread on ${key}`)
      for (const repo of thread.repos) addRepo(repo.repoId, `Used by another thread on ${key}`)
    }
    // So does a branch named after the ticket.
    await Promise.all(
      store.state.repos
        .filter((repo) => repo.isGit)
        .map(async (repo) => {
          const branches = await git.listBranches(repo.path)
          if (branches.some((branch) => branch.toUpperCase().includes(key))) addRepo(repo.id, `Has a branch for ${key}`)
        })
    )
    return suggestion
  },

  async refreshUsage() {
    await agents.refreshUsage(15_000)
  },

  async checkUpdate() {
    await updates.check()
  },

  async applyUpdate() {
    // A moment for the window to say that it closes and comes back.
    await updates.apply(() => setTimeout(() => app.quit(), 1500))
  },

  async clearUpdateNote() {
    updates.clearNote()
  },

  async send(threadId, text, images) {
    const thread = requireThread(threadId)
    const attached = attachments.existing(threadId, images)
    // An empty message is how you release messages that were held back when you stopped the agent.
    if (!text.trim() && !attached.length && !thread.queue.length) return
    // While a new thread's checkouts are being set up, what you write waits with its first message. "Send now" does not wait.
    if (heldForSetup.has(threadId) && isPreparing(threadId) && (text.trim() || attached.length)) return agents.hold(threadId, text.trim(), attached)
    heldForSetup.delete(threadId)
    agents.send(threadId, text.trim(), attached)
  },

  async attach(owner, file) {
    if (owner !== 'new') requireThread(owner)
    return attachments.save(owner, file)
  },

  async attachment(owner, id) {
    if (owner !== 'new') requireThread(owner)
    return attachments.dataUrl(owner, id)
  },

  async revealAttachment(owner, id) {
    if (owner !== 'new') requireThread(owner)
    shell.showItemInFolder(attachments.pathOf(owner, id))
  },

  async detach(owner, id) {
    if (owner !== 'new') requireThread(owner)
    attachments.remove(owner, id)
  },

  async sendNow(threadId, messageId) {
    requireThread(threadId)
    agents.sendNow(threadId, messageId)
  },

  async unqueue(threadId, messageId) {
    agents.unqueue(threadId, messageId)
  },

  async stop(threadId) {
    await agents.stop(threadId)
  },

  async stopTask(threadId, taskId) {
    await agents.stopTask(threadId, taskId)
  },

  async respond(threadId, requestId, response) {
    agents.respond(threadId, requestId, response)
  },

  async updateThread(threadId, patch) {
    const thread = requireThread(threadId)
    if (typeof patch.title === 'string' && patch.title.trim()) {
      thread.title = patch.title.trim().slice(0, 120)
      thread.titleEdited = true
    }
    if (typeof patch.note === 'string') thread.note = patch.note
    // Only ever taken back from here; it is given by answering a permission question.
    if (Array.isArray(patch.allowed)) thread.allowed = (thread.allowed ?? []).filter((key) => patch.allowed!.includes(key))
    const finished = patch.state === 'done' && thread.state !== 'done'
    if (patch.state === 'open' || patch.state === 'parked' || patch.state === 'done') thread.state = patch.state
    if (
      patch.permissionMode === 'default' ||
      patch.permissionMode === 'acceptEdits' ||
      patch.permissionMode === 'plan' ||
      patch.permissionMode === 'bypassPermissions'
    ) {
      const changed = patch.permissionMode !== thread.permissionMode
      thread.permissionMode = patch.permissionMode
      if (changed) agents.setPermissionMode(thread)
    }
    if (typeof patch.model === 'string' && patch.model !== thread.model) {
      thread.model = patch.model.slice(0, 100)
      agents.setModel(thread)
    }
    if (typeof patch.effort === 'string' && patch.effort !== thread.effort && isEffort(patch.effort)) {
      thread.effort = patch.effort
      agents.setEffort(thread)
    }
    if (typeof patch.ticket === 'string') {
      setTicket(thread, patch.ticket.trim().toUpperCase().slice(0, 40))
    }
    touch(thread)
    // Calling it done is the moment to clear up after it, where its pull requests are merged.
    if (finished && anyEnabled(integrationContext(thread.projectId))) {
      void refreshLinks(thread)
        .then((groups) => tidyMerged(thread, groups, true))
        .catch(() => undefined)
    }
  },

  async setVisible(threadIds) {
    const next = new Set(threadIds.filter((id): id is string => typeof id === 'string'))
    // Stamp the threads you are leaving as well, so "you were away" counts from when you left.
    for (const id of new Set([...visible, ...next])) {
      const thread = store.thread(id)
      if (!thread) continue
      thread.lastViewedAt = Date.now()
      // A blocked thread stays flagged until you actually answer it.
      if (next.has(id) && thread.unread && thread.run !== 'blocked') {
        thread.unread = false
        emit({ type: 'thread', thread })
      }
    }
    const arrived = [...next].filter((id) => !visible.has(id))
    visible = next
    store.save()
    // What you are now looking at should be current, not minutes old.
    for (const id of arrived) {
      const thread = store.thread(id)
      if (!thread) continue
      if (Date.now() - (linkCache.get(id)?.at ?? 0) > 20_000) refreshLinksSoon(thread, 50)
      else if (sectionsDue(thread)) void refreshSections(thread).catch(() => undefined)
    }
  },

  async termOpen(threadId, cols, rows) {
    return terminals.open(threadId, requireThread(threadId).cwd, Number(cols), Number(rows))
  },

  async termWrite(threadId, data) {
    terminals.write(threadId, String(data))
  },

  async termResize(threadId, cols, rows) {
    terminals.resize(threadId, Number(cols), Number(rows))
  },

  async termKill(threadId) {
    terminals.close(threadId)
  },

  async deleteThread(threadId, removeWorktree) {
    const thread = requireThread(threadId)
    agents.cancelMcpLogin(threadId)
    await agents.stop(threadId)
    // Its Claude Code process works in the thread's folders, and so does what it runs in the background.
    await agents.close(threadId)
    // So would a setup command that is still running there.
    heldForSetup.delete(threadId)
    const jobs = [...(setups.get(threadId) ?? [])]
    for (const job of jobs) job.kill()
    if (jobs.length) await Promise.race([Promise.all(jobs.map((job) => job.done)), new Promise((resolve) => setTimeout(resolve, 4000))])
    // A shell sitting in the worktree would keep Windows from removing the folder.
    if (terminals.close(threadId)) await new Promise((resolve) => setTimeout(resolve, 400))
    if (removeWorktree) {
      for (const repo of thread.repos) {
        const source = store.repo(repo.repoId)
        if (repo.isolated && source) await git.removeWorktree(source.path, repo.cwd)
      }
      // A thread that never opened a repository still has its empty folder.
      if (thread.workspace) git.removeWorkspaceIfEmpty(path.join(git.workspaceDir(thread.workspace), 'x'))
    }
    opening.delete(threadId)
    store.state.threads = store.state.threads.filter((t) => t.id !== threadId)
    store.deleteTranscript(threadId)
    attachments.removeAll(threadId)
    store.save()
    visible.delete(threadId)
    linkCache.delete(threadId)
    emit({ type: 'thread-removed', id: threadId })
  },

  async getTranscript(threadId) {
    return store.loadTranscript(threadId)
  },

  async getChanges(threadId) {
    const thread = requireThread(threadId)
    const all: FileChange[] = []
    for (const repo of thread.repos) {
      const mine = thread.files.filter((f) => f.repoId === repo.repoId).map((f) => f.path)
      const tag = { repoId: repo.repoId, repo: repo.name }
      if (!repo.baseSha) {
        all.push(...mine.map((file) => ({ ...tag, path: file, status: 'modified' as const })))
        continue
      }
      const changed = await git.changes(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch))
      // In a shared folder, show only what this thread itself touched.
      const visible = repo.isolated ? changed : changed.filter((change) => mine.includes(change.path))
      all.push(...visible.map((change) => ({ ...tag, ...change })))
    }
    return all
  },

  async getDiff(threadId, repoId, file) {
    const repo = requireRepo(requireThread(threadId), repoId)
    resolveInRepo(repo, file)
    return git.diff(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch), file)
  },

  async readFile(threadId, repoId, file) {
    const repo = requireRepo(requireThread(threadId), repoId)
    const abs = resolveInRepo(repo, file)
    const stat = await fs.promises.stat(abs)
    if (stat.size > 1_500_000) return '(File is too large to preview. Open it in your editor.)'
    const buffer = await fs.promises.readFile(abs)
    if (buffer.subarray(0, 8000).includes(0)) return '(Binary file.)'
    return buffer.toString('utf8')
  },

  async openInEditor(threadId, repoId, file) {
    const thread = requireThread(threadId)
    // Without a repository: the folder the thread works from.
    if (!repoId) return openPath(thread.cwd)
    const repo = requireRepo(thread, repoId)
    await openPath(file ? resolveInRepo(repo, file) : repo.cwd)
  },

  async revealThread(threadId, repoId) {
    const thread = requireThread(threadId)
    await shell.openPath(repoId ? requireRepo(thread, repoId).cwd : thread.cwd)
  },

  async refreshRecap(threadId) {
    await agents.recap(requireThread(threadId))
  },

  async getLinks(threadId, fresh) {
    const thread = requireThread(threadId)
    const cached = linkCache.get(threadId)
    // The watcher keeps this current; a panel that opens gets what is known right away.
    if (cached && !fresh && Date.now() - cached.at < 30_000) return cached.groups
    return refreshLinks(thread)
  },

  async linkPr(threadId, url, linked) {
    const thread = requireThread(threadId)
    const ref = parsePrUrl(url.trim())
    if (!ref) throw new Error('That is not a pull request address. It looks like https://github.com/owner/repo/pull/123.')
    const canonical = `https://${ref.host}/${ref.owner}/${ref.repo}/pull/${ref.number}`
    thread.prs = thread.prs.filter((existing) => existing !== canonical)
    if (linked) {
      if (!github.isGithubHost(ref.host)) throw new Error('Only GitHub pull requests can be attached.')
      thread.prs.push(canonical)
    }
    touch(thread)
    refreshLinksSoon(thread, 50)
  },

  async getPrDetails(threadId, url) {
    const thread = requireThread(threadId)
    return github.prDetails(url, integrationContext(thread.projectId))
  },

  async refreshSession(threadId) {
    return agents.refreshSession(requireThread(threadId))
  },

  async mcpLogin(threadId, server) {
    const thread = requireThread(threadId)
    if (!thread.mcp.some((s) => s.name === server)) throw new Error('This thread has no such MCP server.')
    await agents.mcpLogin(thread, server)
  },

  async cancelMcpLogin(threadId) {
    agents.cancelMcpLogin(threadId)
  },

  async shipStatus(threadId) {
    const thread = requireThread(threadId)
    const out: ShipRepo[] = []
    for (const repo of thread.repos) {
      const base: ShipRepo = { repoId: repo.repoId, name: repo.name, branch: repo.branch, dirty: 0, commits: 0, hasRemote: false }
      if (!repo.baseSha) {
        out.push({ ...base, blocked: 'Not a git repository.' })
        continue
      }
      if (!repo.isolated) {
        // Committing "everything" in a folder other threads share would sweep up their work too.
        out.push({ ...base, blocked: 'Shared folder: commit from your editor, or ask the agent to.' })
        continue
      }
      const [status, target] = await Promise.all([
        git.branchStatus(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch)),
        github.target(repo, store.repo(repo.repoId)?.path)
      ])
      out.push({ ...base, ...status, github: target ? { slug: target.slug, base: target.base } : undefined })
    }
    return out
  },

  async ship(threadId, input) {
    const thread = requireThread(threadId)
    if (agents.isRunning(threadId)) throw new Error('The agent is still working. Wait for its turn to end, or stop it.')
    const message = input.message.trim()
    const results: ShipResult[] = []
    for (const repo of thread.repos) {
      if (!input.repoIds.includes(repo.repoId) || !repo.isolated || !repo.branch) continue
      const result: ShipResult = { repo: repo.name, committed: false, pushed: false }
      results.push(result)
      // One repository failing must not stop the others; say what happened instead.
      try {
        const before = await git.branchStatus(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch))
        if (before.dirty) {
          if (!message) throw new Error('Write a commit message.')
          result.committed = await git.commitAll(repo.cwd, message)
        }
        if (!input.push) continue
        const status = await git.branchStatus(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch))
        if (!status.commits) {
          result.note = 'Nothing to push.'
          continue
        }
        if (!status.hasRemote) {
          result.note = 'No remote named origin to push to.'
          continue
        }
        if (status.unpushed !== 0) await git.push(repo.cwd, repo.branch)
        result.pushed = true
        if (!input.pr) continue
        const target = await github.target(repo, store.repo(repo.repoId)?.path)
        if (!target) {
          result.note = 'Pushed. Its remote is not on GitHub, so open the pull request there yourself.'
          continue
        }
        const jira = store.state.settings.jira
        const pr: github.NewPullRequest = {
          host: target.host,
          slug: target.slug,
          head: repo.branch,
          base: target.base,
          title: `${thread.ticket ? `${thread.ticket}: ` : ''}${thread.title}`,
          body: [
            thread.recap?.summary,
            thread.ticket && jira.enabled && jira.baseUrl
              ? `Ticket: ${jira.baseUrl.replace(/\/+$/, '')}/browse/${thread.ticket}`
              : thread.ticket && `Ticket: ${thread.ticket}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          draft: input.draft
        }
        result.prUrl = await github.createPr(pr, integrationContext())
        if (result.prUrl) {
          if (!thread.prs.includes(result.prUrl)) thread.prs.push(result.prUrl)
        } else {
          result.compareUrl = github.compareUrl(pr)
          result.note = 'Pushed. Finish opening the pull request on GitHub.'
        }
      } catch (err) {
        result.note = err instanceof Error ? err.message : String(err)
      }
    }
    await agents.refreshFiles(thread)
    thread.updatedAt = Date.now()
    touch(thread)
    refreshLinksSoon(thread)
    return results
  },

  async search(query) {
    return store.search(String(query))
  },

  async githubAuth() {
    return github.auth(integrationContext())
  },

  async githubSignIn() {
    return github.signIn(integrationContext())
  },

  async lookupTicket(key) {
    return lookupTicket(key, integrationContext())
  },

  async setSettings(patch) {
    const settings = store.state.settings
    if (patch.theme === 'system' || patch.theme === 'light' || patch.theme === 'dark') settings.theme = patch.theme
    if (typeof patch.autoRecap === 'boolean') settings.autoRecap = patch.autoRecap
    if (typeof patch.notifications === 'boolean') settings.notifications = patch.notifications
    if (typeof patch.editorCommand === 'string') settings.editorCommand = patch.editorCommand.slice(0, 200)
    if (patch.defaultPermissionMode) {
      settings.defaultPermissionMode = patch.defaultPermissionMode
      settings.modeChosen = true
    }
    if (typeof patch.defaultModel === 'string') settings.defaultModel = patch.defaultModel.slice(0, 100)
    if (typeof patch.defaultEffort === 'string' && isEffort(patch.defaultEffort)) settings.defaultEffort = patch.defaultEffort
    if (typeof patch.terminalShell === 'string') settings.terminalShell = patch.terminalShell.trim().slice(0, 300)
    if (typeof patch.branchPrefix === 'string') {
      // Keep it a valid start of a git branch name.
      settings.branchPrefix = patch.branchPrefix.replace(/[^A-Za-z0-9/_.-]/g, '').replace(/^[/.-]+/, '').slice(0, 40)
    }
    if (patch.jira) {
      if (typeof patch.jira.enabled === 'boolean') settings.jira.enabled = patch.jira.enabled
      if (typeof patch.jira.baseUrl === 'string') settings.jira.baseUrl = patch.jira.baseUrl.trim().slice(0, 300)
      if (patch.jira.auth === 'cloud' || patch.jira.auth === 'server') settings.jira.auth = patch.jira.auth
      if (typeof patch.jira.email === 'string') settings.jira.email = patch.jira.email.trim().slice(0, 200)
    }
    if (patch.github && typeof patch.github.enabled === 'boolean') settings.github.enabled = patch.github.enabled
    store.save()
    emit({ type: 'settings', settings })
    // An integration switched on or off changes what every thread is linked to.
    if (patch.jira || patch.github) {
      linkCache.clear()
      for (const id of visible) {
        const thread = store.thread(id)
        if (thread) refreshLinksSoon(thread, 100)
      }
    }
  },

  async setSecret(name, value) {
    if (name !== 'jira' && name !== 'github') throw new Error('Unknown secret')
    store.setSecret(name, String(value).trim())
    github.forgetTokens()
    linkCache.clear()
    emit({ type: 'settings', settings: store.state.settings })
  },

  async openExternal(url) {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  },

  async addPluginFolder() {
    if (!win) return
    const picked = await dialog.showOpenDialog(win, {
      title: 'A plugin (a folder with an aide-plugin.json), or a folder that holds plugins',
      properties: ['openDirectory']
    })
    const dir = picked.filePaths[0]
    if (picked.canceled || !dir) return
    const settings = store.state.settings
    if (!settings.plugins.folders.some((folder) => pathKey(folder) === pathKey(dir))) settings.plugins.folders.push(dir)
    store.save()
    emit({ type: 'settings', settings })
    loadPlugins()
  },

  async removePluginFolder(folder) {
    const settings = store.state.settings
    settings.plugins.folders = settings.plugins.folders.filter((known) => pathKey(known) !== pathKey(String(folder)))
    store.save()
    emit({ type: 'settings', settings })
    loadPlugins()
  },

  async setPluginEnabled(id, enabled) {
    const settings = store.state.settings
    settings.plugins.off = settings.plugins.off.filter((known) => known !== id)
    if (!enabled) settings.plugins.off.push(String(id))
    store.save()
    emit({ type: 'settings', settings })
    loadPlugins()
    linkCache.clear()
    for (const threadId of visible) {
      const thread = store.thread(threadId)
      if (thread) refreshLinksSoon(thread, 100)
    }
  },

  async setPluginLayout(layout) {
    const settings = store.state.settings
    const kept: typeof settings.plugins.layout = layout ? { ...settings.plugins.layout } : {}
    for (const [key, at] of Object.entries(layout ?? {})) {
      if (typeof at?.order !== 'number') continue
      kept[String(key)] = typeof at.spot === 'string' ? { spot: at.spot, order: at.order } : { order: at.order }
    }
    settings.plugins.layout = kept
    store.save()
    emit({ type: 'settings', settings })
  },

  async rescanPlugins() {
    loadPlugins()
    linkCache.clear()
    for (const threadId of visible) {
      const thread = store.thread(threadId)
      if (thread) refreshLinksSoon(thread, 100)
    }
  },

  async checkPlugins(pluginId) {
    await checkPlugins(typeof pluginId === 'string' ? pluginId : undefined)
  },

  async pluginContext(at) {
    return pluginContext(at).context
  },

  async pluginRun(pluginId, command, input, at) {
    const { context, env } = pluginContext(at)
    const projectId = 'threadId' in at ? requireThread(String(at.threadId)).projectId : String(at.projectId)
    const plugin = pluginsFor(store.state.plugins, store.state.projects, store.state.settings, projectId).find((known) => known.id === pluginId)
    if (!plugin) throw new Error('That plugin is not in use here.')
    const needs = pluginNeeds(plugin)[0]
    if (needs) throw new Error(`${plugin.name} needs: ${needs.title}.${needs.fix ? ` ${needs.fix}` : ''}`)
    return plugins.runCommand(plugin, String(command), context, input, env)
  },

  async projectSections(projectId) {
    return projectGroups(String(projectId))
  }
}

/** Serves a plugin's own pages from its folder, and AIDE's look for them. Nothing outside the folder. */
async function pluginFile(request: Request, pluginId: string): Promise<Response> {
  const url = new URL(request.url)
  const plugin = store.state.plugins.find((known) => known.id === pluginId && known.enabled)
  if (!plugin || url.hostname !== pluginId) return new Response('Not found', { status: 404 })
  let wanted = ''
  try {
    wanted = decodeURIComponent(url.pathname)
  } catch {
    return new Response('Not found', { status: 404 })
  }
  if (wanted === '/_aide/style.css') return new Response(PLUGIN_STYLE, { headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': 'no-cache' } })
  let file = plugins.fileIn(plugin, wanted)
  if (file && fs.existsSync(file) && fs.statSync(file).isDirectory()) file = path.join(file, 'index.html')
  if (!file || !fs.existsSync(file)) return new Response('Not found', { status: 404 })
  const answer = await net.fetch(pathToFileURL(file).toString())
  // Always the file as it is now: a plugin you are writing shows its changes on the next load.
  const headers = new Headers(answer.headers)
  headers.set('Cache-Control', 'no-cache')
  return new Response(answer.body, { status: answer.status, headers })
}

const APP_ID = 'dev.aide.app'

/** While developing there is no packaged app for the window to take its icon from. */
const devIcon = app.isPackaged
  ? undefined
  : path.join(__dirname, '../../build', process.platform === 'win32' ? 'icon.ico' : process.platform === 'darwin' ? 'icon-mac.png' : 'icon.png')

/**
 * Windows takes the icon for the taskbar and for notifications from the Start Menu shortcut that carries
 * the app's id. An installed AIDE has its own; while developing, Electron makes one so that notifications
 * work, with Electron's icon. Give that one this app's icon. A run that keeps its data apart (a test) leaves
 * your Start Menu alone too.
 */
function ownDevShortcut(): void {
  if (!devIcon || process.platform !== 'win32' || process.env.AIDE_USER_DATA) return
  try {
    const dir = path.join(app.getPath('appData'), 'Microsoft', 'Windows', 'Start Menu', 'Programs')
    for (const name of fs.readdirSync(dir)) {
      if (!name.toLowerCase().endsWith('.lnk')) continue
      const file = path.join(dir, name)
      try {
        const link = shell.readShortcutLink(file)
        if (link.appUserModelId !== APP_ID || (link.icon && pathKey(link.icon) === pathKey(devIcon))) continue
        shell.writeShortcutLink(file, 'update', { target: link.target, icon: devIcon, iconIndex: 0 })
      } catch {
        // Not a shortcut this app can read: not ours.
      }
    }
  } catch {
    // No Start Menu folder to look in.
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 600,
    backgroundColor: store.state.settings.theme === 'dark' ? '#0e1014' : '#ffffff',
    title: 'AIDE',
    ...(devIcon ? { icon: devIcon } : {}),
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      // For plugin tabs: a web page of yours inside a thread. Each one is checked below before it is let in.
      webviewTag: true
    }
  })
  win.once('ready-to-show', () => win?.show())

  // A plugin tab is an ordinary web page: no access to AIDE, to node or to this window, and only its own
  // sign-in storage. Anything else that asks to be embedded is turned away.
  win.webContents.on('will-attach-webview', (event, prefs, params) => {
    const partition = String(params.partition ?? '')
    const src = String(params.src ?? '')
    const pluginId = /^persist:plugin-([a-z0-9-]+)$/.exec(partition)?.[1]
    // A plugin's own page comes from its folder and gets window.aide; a web page gets nothing of AIDE.
    const own = Boolean(pluginId) && src.startsWith(`${PLUGIN_SCHEME}://${pluginId}/`)
    if (!pluginId || (!own && !/^https?:\/\//i.test(src))) return event.preventDefault()
    if (own) prefs.preload = path.join(__dirname, '../preload/plugin.js')
    else delete prefs.preload
    prefs.nodeIntegration = false
    prefs.contextIsolation = true
    prefs.sandbox = true
    const files = session.fromPartition(partition)
    if (!files.protocol.isProtocolHandled(PLUGIN_SCHEME)) files.protocol.handle(PLUGIN_SCHEME, (request) => pluginFile(request, pluginId))
    // Pages there may copy to the clipboard and go full screen; camera, location and the rest stay refused.
    const allowed = (permission: string): boolean => permission === 'clipboard-sanitized-write' || permission === 'fullscreen'
    const pages = session.fromPartition(partition)
    pages.setPermissionRequestHandler((_contents, permission, allow) => allow(allowed(permission)))
    pages.setPermissionCheckHandler((_contents, permission) => allowed(permission))
  })
  // Back from a terminal or a browser where you installed or signed in to what a plugin needed: look again.
  win.on('focus', () => {
    if (Date.now() - checkedAt > 10_000) void checkPlugins(undefined, true)
  })
  win.on('closed', () => (win = null))

  // The UI never navigates; links in agent output open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win?.webContents.getURL()) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url) && !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\0')) {
        void shell.openExternal(url)
      }
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

// Lets a development or test run keep its data apart from your real threads.
if (process.env.AIDE_USER_DATA) app.setPath('userData', path.resolve(process.env.AIDE_USER_DATA))

// A plugin's own pages behave like pages of a site: relative links, fetch and storage work in them.
protocol.registerSchemesAsPrivileged([{ scheme: PLUGIN_SCHEME, privileges: { standard: true, secure: true, supportFetchAPI: true } }])

// Started from the Dock, AIDE has only the system's PATH: agents need the one your shell sets up.
void adoptShellPath()

void app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId(APP_ID)
  ownDevShortcut()
  if (devIcon && process.platform === 'darwin') app.dock?.setIcon(devIcon)
  store = new Store()
  store.state.plugins = plugins.scan(store.state.settings.plugins)
  void checkPlugins()
  store.state.update = updates.start((update) => {
    store.state.update = update
    emit({ type: 'update', update })
  }, app.getPath('userData'))
  // A page in a plugin tab may open a window of its own, as sign-in pages do; it gets the same plain-web-page terms.
  app.on('web-contents-created', (_event, contents) => {
    if (contents.getType() !== 'webview') return
    // A plugin's own page stays in its folder: it can reach AIDE, so no other site is loaded in its place.
    contents.on('will-navigate', (event, url) => {
      if (!contents.getURL().startsWith(`${PLUGIN_SCHEME}:`) || url.startsWith(`${PLUGIN_SCHEME}:`)) return
      event.preventDefault()
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    })
    contents.setWindowOpenHandler(({ url }) =>
      /^https?:\/\//i.test(url)
        ? { action: 'allow', overrideBrowserWindowOptions: { autoHideMenuBar: true, webPreferences: { nodeIntegration: false, contextIsolation: true, sandbox: true } } }
        : { action: 'deny' }
    )
  })
  agents = new AgentManager({
    store,
    emit,
    touch,
    notify,
    claudePath,
    openExternal: (url) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    },
    turnEnded: (thread) => {
      void adoptCheckouts(thread)
        .catch(() => undefined)
        .finally(() => refreshLinksSoon(thread))
    },
    reposFor: reposOf,
    placeOf: (thread) => projectChain(store.state.projects, thread.projectId).map((project) => project.name).join(' › ') || 'unknown',
    foldersFor: (thread) =>
      store.state.projects
        .filter((project) => projectChain(store.state.projects, thread.projectId).includes(project) || thread.projectIds.includes(project.id))
        .flatMap((project) => project.folders),
    instructionsFor: (thread) => {
      const levels = resolveConfig(store.state.projects, store.state.settings, thread.projectId).instructions
      if (!levels.length) return undefined
      return 'Standing instructions for this work, set by the person you work for:\n\n' + levels.map((level) => `[${level.from}]\n${level.text}`).join('\n\n')
    },
    linkTicket: (thread, key, title) => linkTicket(thread, key, title),
    useRepo: async (thread, name) => {
      let repo = repoNamed(thread, name)
      if (!repo) {
        // Perhaps cloned a moment ago.
        await rescan()
        repo = repoNamed(thread, name)
      }
      if (!repo) {
        const names = reposOf(thread).map((r) => r.name)
        throw new Error(`No repository named "${name}" in this thread's projects. There ${names.length === 1 ? 'is' : 'are'}: ${names.join(', ') || 'none'}.`)
      }
      const had = thread.repos.some((r) => r.repoId === repo.id)
      const entry = await openRepo(thread, repo)
      if (!had) repoJoined(thread, entry)
      // Most setups are done before the agent would build; a long one it can ask about again.
      await settled(thread.id, entry.repoId, 45_000)
      return entry
    },
    redirect: async (thread, file) => {
      if (!thread.isolated || thread.repos.some((r) => isInside(file, r.cwd))) return undefined
      const repo = reposOf(thread).find((r) => r.isGit && isInside(file, r.path))
      if (!repo) return undefined
      const had = thread.repos.some((r) => r.repoId === repo.id)
      const entry = await openRepo(thread, repo)
      if (!had) repoJoined(thread, entry)
      // A repository the thread uses in place has nothing to redirect to.
      if (!entry.isolated) return undefined
      return { repo: entry, file: path.join(entry.cwd, path.relative(repo.path, file)) }
    },
    adoptRepo: async (thread, file) => {
      if (thread.repos.some((r) => isInside(file, r.cwd))) return undefined
      const repo = reposOf(thread).find((r) => isInside(file, r.path))
      if (!repo || thread.repos.some((r) => r.repoId === repo.id)) return undefined
      // Where the thread keeps checkouts of its own, a change to the original is not the thread's work.
      if (thread.isolated && repo.isGit) return undefined
      const entry = await openRepo(thread, repo)
      repoJoined(thread, entry)
      return entry
    }
  })

  terminals = new Terminals(emit, () => store.state.settings.terminalShell)
  // Checkouts an agent made by hand before AIDE looked for them join their threads now.
  for (const thread of store.state.threads) {
    void adoptCheckouts(thread).catch(() => undefined)
  }
  // So the model and effort pickers can name what "nothing chosen" really runs.
  void agents.probeDefaults().catch(() => undefined)

  ipcMain.handle('aide:call', async (_event, method: string, ...args: unknown[]) => {
    if (!Object.hasOwn(api, method)) throw new Error(`Unknown method: ${method}`)
    const fn = api[method as keyof Api] as (...a: unknown[]) => Promise<unknown>
    return fn(...args)
  })

  createWindow()
  void rescan().catch(() => undefined)
  setInterval(() => void watchLinks().catch(() => undefined), 15_000).unref()
  // Plan usage moves with every turn anywhere on the account; read it again now and then while you are here.
  setInterval(() => {
    if (win?.isFocused()) void agents.refreshUsage(5 * 60_000)
  }, 60_000).unref()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  terminals?.closeAll()
  void agents?.closeAll()
  store?.flush()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
