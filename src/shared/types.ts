/** What the agent is doing right now. */
export type RunState = 'idle' | 'working' | 'blocked' | 'error'

/** Work the agent started in the background (a command, an agent, a watcher). It runs on between turns. */
export interface BackgroundTask {
  id: string
  /** As Claude Code names it, e.g. "local_bash" or "local_agent". */
  kind: string
  description: string
}

/**
 * Where the thread sits in *your* head.
 * open   – counts toward your mental load
 * parked – consciously set aside (with a note to your future self)
 * done   – finished, nothing left to remember
 */
export type ThreadState = 'open' | 'parked' | 'done'

export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'

/** How hard the model thinks; empty means the model's own default. */
export type Effort = '' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export const EFFORTS: { value: Effort; label: string }[] = [
  { value: '', label: 'Not chosen' },
  { value: 'low', label: 'Low effort' },
  { value: 'medium', label: 'Medium effort' },
  { value: 'high', label: 'High effort' },
  { value: 'xhigh', label: 'Extra high effort' },
  { value: 'max', label: 'Max effort' }
]

/**
 * What a project sets for the work under it. Whatever is left out comes from
 * the project above it, and at the top from Settings.
 */
export interface ProjectConfig {
  model?: string
  effort?: Effort
  permissionMode?: PermissionMode
  branchPrefix?: string
  /** The branch new worktrees start from, in the repositories that have it. The others start from origin's main branch. */
  baseBranch?: string
  /** Files git ignores, one per line, copied from your own checkout into each new worktree. */
  copyFiles?: string
  /** Commands run once in each new worktree, one per line; "file => command" runs only where that file is. */
  setup?: string
  /** Whether a thread's worktrees and branches are removed once its pull requests are merged. On unless switched off. */
  tidy?: boolean
  /** Plugins that are not used for this part of the tree, by id. */
  pluginsOff?: string[]
  /** The web address you gave a plugin's page that asks for one, by "plugin/piece". Projects inside use it too. */
  pageAddresses?: Record<string, string>
  /** Standing instructions for every agent that works under this project. */
  instructions?: string
  /** Switches an integration off (or back on) for this part of the tree. */
  jira?: boolean
  github?: boolean
}

/**
 * A project is something you are working on: it holds its own configuration,
 * its threads, and projects inside it, to any depth (an initiative, its epics,
 * their tasks). It is not a repository: its code lives in the repositories
 * found in its folders, and a thread picks up the ones it turns out to need.
 */
export interface Project {
  id: string
  name: string
  /** The project this one is inside; none for one at the top. */
  parentId?: string
  /** The ticket this project stands for, e.g. an epic. */
  ticket?: string
  ticketTitle?: string
  ticketStatus?: string
  ticketState?: LinkState
  ticketUrl?: string
  /** When the ticket was last read. */
  ticketAt?: number
  /** The GitHub issue this project stands for, where it has no ticket. */
  issue?: IssueRef
  /** Made from the ticket system's hierarchy, not by you. */
  auto?: boolean
  /** Folders that are a repository themselves or hold repositories. Projects inside this one use them too. */
  folders: string[]
  config: ProjectConfig
  createdAt: number
}

export type ProjectPatch = {
  name?: string
  /** null moves the project to the top. */
  parentId?: string | null
  /** A ticket key, or the link of a GitHub issue. Empty unlinks. */
  ticket?: string
  /** A null value clears that setting, so it is inherited again. */
  config?: { [K in keyof ProjectConfig]?: ProjectConfig[K] | null }
}

/** A repository of a project, or a plain folder when the project's folder is not under git. */
export interface Repo {
  id: string
  projectId: string
  name: string
  path: string
  isGit: boolean
}

export interface PlanItem {
  id: string
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  activeForm?: string
}

export interface Recap {
  summary: string
  next: string
  updatedAt: number
}

export interface PendingRequest {
  id: string
  /** signin: an MCP server asks you to open a page, usually to sign in. */
  kind: 'permission' | 'question' | 'plan' | 'signin'
  toolName: string
  input: Record<string, unknown>
  title?: string
  canAlways: boolean
}

/** One repository a thread works in. A thread starts with those it is known to need and picks up more as it goes. */
export interface ThreadRepo {
  repoId: string
  /** The project this repository belongs to. */
  projectId: string
  name: string
  /** Folder the agent works in: the thread's worktree of this repo, or the project folder itself. */
  cwd: string
  isolated: boolean
  branch?: string
  /** Commit this repo was at when the thread started; diffs are shown against it. */
  baseSha?: string
  /** Branch the thread started from; a pull request goes back into it. */
  baseBranch?: string
  /** The setup command running in this worktree right now. */
  preparing?: string
  /** Why setting this worktree up failed, when it did. */
  setupFailed?: string
}

/** A file a thread has changed, identified by repository and repo-relative path. */
export interface ThreadFile {
  repoId: string
  path: string
}

export interface McpServer {
  name: string
  status: string
  source?: string
  error?: string
}

export interface ModelOption {
  value: string
  label: string
  description?: string
  /** Effort levels this model accepts, when the account reports them. */
  efforts?: string[]
  /** The full model id this entry runs, e.g. what the alias "opus" or the "default" entry stands for. */
  resolved?: string
  /** On the "default" entry: the effort Claude Code uses when you choose none. */
  effort?: string
}

/** A skill or slash command the thread's agent can run, typed as "/name". */
export interface Skill {
  name: string
  description: string
  argumentHint: string
  /** Claude Code's own, as opposed to yours, the project's or a plugin's. */
  builtin: boolean
}

/**
 * A file attached to a message: an image the agent sees, or any other file it
 * reads from disk. The file itself is kept in AIDE's data folder, with the thread.
 */
export interface Attachment {
  id: string
  /** The file's name as it was picked or dropped. A pasted image has a made-up one. */
  name: string
  mime: string
  /** Bytes on disk. */
  size: number
}

/** The image types Claude sees as pictures. Every other file is handed over as a file on disk. */
export const IMAGE_TYPES: Record<string, string> = { 'image/png': 'png', 'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp' }

/** Files that are not pictures are read by the agent from disk, so they may be large; this keeps the window's copy of them sane. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024

/** What you are told about a file over that size. */
export const tooLarge = (name: string): string =>
  `${name} is too large to attach: files can be up to ${sizeLabel(MAX_FILE_BYTES)}. Put it in the repository, or give the agent its path.`

/** Whether an attachment is sent as a picture. */
export const isImage = (attachment: Pick<Attachment, 'mime'>): boolean => attachment.mime in IMAGE_TYPES

/**
 * A name a file can have on Windows and macOS alike, kept as close to the
 * given one as possible: no folders, no characters Windows refuses, no
 * device names like CON, no trailing dots or spaces.
 */
export function safeFileName(name: string, fallback = 'file'): string {
  const base = String(name ?? '').split(/[\\/]/).pop() ?? ''
  // eslint-disable-next-line no-control-regex
  let clean = base.replace(/[<>:"|?*\u0000-\u001f]/g, '_').replace(/[. ]+$/, '').trim()
  if (/^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i.test(clean)) clean = `_${clean}`
  if (!clean || /^\.+$/.test(clean)) clean = fallback
  if (clean.length > 120) {
    const ext = /\.[^.]{1,10}$/.exec(clean)?.[0] ?? ''
    clean = clean.slice(0, 120 - ext.length) + ext
  }
  return clean
}

/**
 * What the agent is told about attached files, after your text: where the
 * images it sees are, in order, and where the other files are, for it to read.
 */
export function attachedNote(images: string[], files: string[]): string {
  const notes: string[] = []
  if (images.length) notes.push(`[${images.length === 1 ? 'Attached image' : 'Attached images, in this order'}: ${images.join(', ')}]`)
  if (files.length) notes.push(`[${files.length === 1 ? 'Attached file, read it from disk' : 'Attached files, read them from disk'}: ${files.join(', ')}]`)
  return notes.join('\n')
}

/** A file size for people: 812 B, 14 KB, 3.2 MB. */
export function sizeLabel(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.round(bytes / 1024)} KB`
  const mb = bytes / (1024 * 1024)
  return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`
}

/** A message you wrote while the agent was busy; it is sent when the current turn ends. */
export interface QueuedMessage {
  id: string
  text: string
  images?: Attachment[]
}

/** State of a linked thing, which decides its icon and colour. */
export type LinkState = 'todo' | 'progress' | 'done' | 'open' | 'draft' | 'merged' | 'closed'

/** The short form of a link, kept on the thread so lists can show its state without asking again. */
export interface LinkBadge {
  kind: 'ticket' | 'pr'
  state: LinkState
  label: string
  status: string
  url: string
}

/** How full the session's context window is, as Claude Code itself counts it. */
export interface ContextUsage {
  tokens: number
  max: number
  /** 0 to 100. */
  percent: number
  at: number
}

export interface PromptCache {
  at: number
  ttl: number
}

export interface CacheUsage {
  cache_creation_input_tokens?: number | null
  cache_read_input_tokens?: number | null
  cache_creation?: { ephemeral_5m_input_tokens?: number | null; ephemeral_1h_input_tokens?: number | null } | null
}

export const CACHE_5M = 5 * 60_000
export const CACHE_1H = 60 * 60_000

export function promptCacheAfter(usage: CacheUsage | undefined, at: number, previous: PromptCache | undefined): PromptCache | undefined {
  if (!usage || !(usage.cache_creation_input_tokens || usage.cache_read_input_tokens)) return previous
  const written = usage.cache_creation
  const ttl = written?.ephemeral_1h_input_tokens ? CACHE_1H : written?.ephemeral_5m_input_tokens ? CACHE_5M : (previous?.ttl ?? CACHE_5M)
  return { at, ttl }
}

/** One of the account's usage windows, such as the 5-hour session or the week. */
export interface UsageLimit {
  /** session: the 5-hour window. weekly: all models over 7 days. model: one model over 7 days. */
  kind: 'session' | 'weekly' | 'model'
  label: string
  /** 0 to 100. */
  percent: number
  /** When the window starts again, in epoch milliseconds. */
  resetsAt?: number
}

/** What the Claude account has used of its plan, and what pays for the turns when the plan does not. */
export interface AccountUsage {
  plan?: string
  /** Set when turns are billed by the token to an API key: where Claude Code takes that key from. */
  apiKey?: string
  /** Set when requests go to a cloud provider or a gateway instead of Anthropic's own service. */
  provider?: string
  limits: UsageLimit[]
  /** Set when Claude reports a limit as nearly or fully used. */
  status?: 'allowed' | 'allowed_warning' | 'rejected'
  at: number
}

export interface Thread {
  id: string
  /** The project this thread is in. */
  projectId: string
  /** Further projects whose repositories this thread may use, besides those above its own. */
  projectIds: string[]
  /** Whether each repository gets a worktree and branch of its own for this thread. */
  isolated: boolean
  /** Name of the thread's folder under ~/.aide/worktrees, which holds its worktrees. */
  workspace?: string
  /** You moved it to its project yourself, so its ticket no longer decides where it is filed. */
  placedByHand?: boolean
  /** The branch this thread creates in every repository it changes. */
  branchName?: string
  title: string
  titleEdited: boolean
  /** The first thing you asked for: what this thread exists to do. */
  goal: string
  run: RunState
  state: ThreadState
  unread: boolean
  sessionId?: string
  /** What you answered "Always allow" for in this thread: kinds of action that no longer ask. */
  allowed?: string[]
  /** The agent's earlier session is gone: its next message starts with what AIDE kept of the thread. */
  carryOver?: boolean
  /** Where the agent starts: the thread's only repository, or the folder that holds all of them. */
  cwd: string
  repos: ThreadRepo[]
  permissionMode: PermissionMode
  /** Model alias or id chosen for this thread; empty means Claude Code's default. */
  model: string
  /** The model the last turn actually ran on. */
  activeModel?: string
  effort: Effort
  /** The effort the last turn actually ran with. */
  activeEffort?: string
  /** Messages waiting for the current turn to end. */
  queue: QueuedMessage[]
  /** Issue key this thread belongs to, e.g. "SHOP-482". Used by the ticket integrations. */
  ticket: string
  ticketTitle?: string
  /** The GitHub issue this thread works on, when its first message linked one. */
  issue?: IssueRef
  /** Pull requests this thread opened or that you attached to it, by URL. */
  prs: string[]
  /** Why its worktrees stayed after its pull requests merged, as last said in the conversation. */
  tidyKept?: string
  /** Last known state of the thread's ticket and pull requests. */
  badges: LinkBadge[]
  mcp: McpServer[]
  plan: PlanItem[]
  files: ThreadFile[]
  recap?: Recap
  recapPending?: boolean
  /** Your own note to your future self. */
  note: string
  /** Live one-liner of what the agent is doing. */
  activity?: string
  lastError?: string
  pending?: PendingRequest
  /** How full this thread's Claude Code session is; read from the session after each step. */
  context?: ContextUsage
  promptCache?: PromptCache
  /** When the turn that is running began. */
  turnStartedAt?: number
  /** Work the agent left running in the background, such as a build. Live; not kept over a restart. */
  background?: BackgroundTask[]
  costUsd: number
  createdAt: number
  updatedAt: number
  lastViewedAt: number
}

export type Item =
  | { id: string; kind: 'user'; text: string; ts: number; images?: Attachment[] }
  | { id: string; kind: 'assistant'; text: string; ts: number }
  | {
      id: string
      kind: 'tool'
      name: string
      input: Record<string, unknown>
      result?: string
      isError?: boolean
      done: boolean
      ts: number
    }
  | { id: string; kind: 'notice'; text: string; level: 'info' | 'error'; ts: number }

export interface FileChange {
  repoId: string
  repo: string
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'
  added?: number
  removed?: number
}

export interface FileDiff {
  text: string
  isNew: boolean
}

export interface PrFile {
  path: string
  status: FileChange['status']
  added: number
  removed: number
  url: string
}

export interface PrDetails {
  title: string
  base: string
  head: string
  author?: string
  files: PrFile[]
  changedFiles: number
}

/* ---------- integrations ---------- */

export type Tone = 'neutral' | 'progress' | 'done' | 'warn' | 'danger'

/** An extra fact about a link, such as a pull request's checks or review. */
export interface LinkFact {
  label: string
  tone: Tone
}

/** One thing a thread is linked to in an outside system: a ticket, its parent, a pull request. */
export interface LinkItem {
  id: string
  /** What it is to this thread, e.g. "Ticket", "Parent", "Pull request". */
  relation: string
  /** Short identifier, e.g. "SHOP-482" or "api#91". */
  label: string
  title: string
  url: string
  status?: string
  tone?: Tone
  meta?: string
  kind?: 'ticket' | 'pr'
  state?: LinkState
  facts?: LinkFact[]
  /** The repository of the thread this belongs to, for a pull request. */
  repoId?: string
  /** The last commit of a pull request's branch. */
  headSha?: string
  /** You attached this yourself, so you can detach it. */
  removable?: boolean
}

export interface LinkGroup {
  integration: string
  title: string
  items: LinkItem[]
  /** Why this integration could not load, shown in place of items. */
  error?: string
}

export interface JiraSettings {
  enabled: boolean
  /** e.g. https://yourcompany.atlassian.net */
  baseUrl: string
  /** cloud: email + API token. server: personal access token (Data Center). */
  auth: 'cloud' | 'server'
  email: string
  hasToken: boolean
}

export interface GithubSettings {
  enabled: boolean
  /** Optional: without a token only public repositories are visible. */
  hasToken: boolean
}

/** How AIDE is signed in to GitHub right now. */
export interface GithubAuth {
  /** token: saved in AIDE. git: your git credential store. gh: the GitHub CLI. env: an environment variable. */
  source: 'token' | 'git' | 'gh' | 'env' | null
  login?: string
  /** Whether git has a credential helper that can run a browser sign-in. */
  canSignIn: boolean
}

/* ---------- updating AIDE itself ---------- */

/** How a copy of AIDE that runs from its own git checkout stands against the branch it follows. */
export interface UpdateState {
  /** Whether this copy can update itself: it runs from a git checkout that follows a branch. An installed copy cannot. */
  can: boolean
  /** Started with "npm run dev": AIDE takes the changes, and you start it again yourself. */
  dev: boolean
  /** What it follows, e.g. "origin/main". */
  follows: string
  /** The changes it does not have yet, newest first: the first line of each. */
  changes: string[]
  checkedAt?: number
  busy?: 'checking' | 'updating'
  /** Why the last look or update did not work. */
  error?: string
  /** What the last update did, said once AIDE is back. */
  note?: { ok: boolean; text: string }
}

/* ---------- plugins ---------- */

/** Where something a plugin adds is shown: in a thread, or on the page of a project or sub-project. */
export type PluginPlace = 'thread' | 'project'

/** The thread or the project a piece of a plugin is shown for. */
export type PlaceRef = { threadId: string } | { projectId: string }

/** The scheme a plugin's own pages are served under: aide-plugin://<plugin>/<file in its folder>. */
export const PLUGIN_SCHEME = 'aide-plugin'

/**
 * What a plugin can add comes in four kinds, each a piece of its own with its
 * own design: a page of a project, a section on a project's page, a page of a
 * thread, and a section in a thread's side panel.
 */
export type PluginKind = 'page' | 'section'

/** Where a section can sit on a project's page. The first is where it goes when the plugin does not say. */
export const PROJECT_SPOTS = ['top', 'after-threads', 'bottom'] as const
/** Where a section can sit in a thread's side panel. The first is where it goes when the plugin does not say. */
export const SIDEBAR_SPOTS = ['after-repositories', 'top', 'after-summary', 'after-feature', 'after-session', 'after-skills', 'bottom'] as const

/** One thing a plugin adds. */
export interface PluginPiece {
  /** Its name within the plugin, e.g. "thread-page-logs". */
  id: string
  /** In a thread, or on a project or sub-project. */
  place: PluginPlace
  /** A page is a tab of its own. A section sits on the project's page, or in the thread's side panel. */
  kind: PluginKind
  title: string
  /** What it shows is a page of the plugin's own: a file in its folder, which talks to AIDE through window.aide. */
  page?: string
  /** A page can be a web address instead, with {ticket}, {branch} and the like filled in. */
  url?: string
  /** A web page whose address you give per project: what to ask for. The address given wins over url. */
  ask?: string
  /** A style sheet from the plugin's folder, added to its web page: to hide what is not needed in AIDE. */
  css?: string
  /** A section can be rows printed by a command of the plugin instead. */
  command?: string
  /** How many seconds what a section's command printed stays good. */
  every: number
  /** How tall a section is that shows a page of the plugin, in pixels. */
  height: number
  /** A page's place among the tabs, and a section's among those at the same spot: lower comes first. */
  order: number
  /** Where a section sits: one of PROJECT_SPOTS, or of SIDEBAR_SPOTS. */
  spot: string
}

/** Something a plugin needs before it can work: a program installed, an account signed in. */
export interface PluginCheck {
  title: string
  /** It passes when this command ends without an error. */
  command: string
  /** What to do when it does not pass. */
  fix?: string
  /** Whether it passed; not there until it has run. */
  ok?: boolean
  /** What the command said when it did not pass. */
  said?: string
}

/** Something of your own added to AIDE: a folder with an aide-plugin.json. */
export interface Plugin {
  id: string
  name: string
  description?: string
  dir: string
  pieces: PluginPiece[]
  /** What it needs before its pieces can work. */
  checks: PluginCheck[]
  /** Commands the plugin's own pages may run, by name. */
  commands: Record<string, string>
  /** Why its manifest could not be used. */
  error?: string
  enabled: boolean
}

export interface PluginSettings {
  /** Folders to look in besides ~/.aide/plugins: a plugin itself, or a folder of plugins. */
  folders: string[]
  /** What you switched off: a plugin by its id, or one piece of it as "plugin/piece". */
  off: string[]
  /** Where you dragged a piece to, by "plugin/piece". A piece that is not here sits where its plugin put it. */
  layout: Record<string, PieceSpot>
}

/** Where you put a piece yourself: the spot a section sits at, and its place among the others there. */
export interface PieceSpot {
  spot?: string
  order: number
}

/** A piece with the plugin it belongs to. */
export interface PlacedPiece {
  /** How it is named where pieces are switched off: the plugin, a slash, the piece. */
  key: string
  plugin: Plugin
  piece: PluginPiece
}

export const pieceKey = (plugin: Plugin, piece: PluginPiece): string => `${plugin.id}/${piece.id}`

/** What a plugin still needs before it can work: its checks that did not pass. */
export const pluginNeeds = (plugin: Plugin): PluginCheck[] => plugin.checks.filter((check) => check.ok === false)

export function draftWith(draft: string, text: string): string {
  const added = text.trim().slice(0, 20_000)
  const kept = draft.trimEnd()
  if (!added || kept === added || kept.endsWith(`\n\n${added}`)) return draft
  return kept ? `${kept}\n\n${added}` : added
}

/** The plugins in use for work in a project. */
export function pluginsFor(plugins: Plugin[], projects: Project[], settings: Settings, projectId: string | undefined): Plugin[] {
  const off = resolveConfig(projects, settings, projectId).pluginsOff
  return plugins.filter((plugin) => plugin.enabled && !plugin.error && !off.includes(plugin.id))
}

/**
 * The pieces of one kind in use at one place: the pages of a thread, say, or
 * the sections of a project. What is switched off in Settings or for the
 * project is left out; the rest comes in the order it is shown in. A piece
 * you dragged somewhere sits there, not where its plugin put it.
 */
export function piecesFor(plugins: Plugin[], projects: Project[], settings: Settings, projectId: string | undefined, place: PluginPlace, kind: PluginKind): PlacedPiece[] {
  const off = [...settings.plugins.off, ...resolveConfig(projects, settings, projectId).pluginsOff]
  const spots: readonly string[] = place === 'project' ? PROJECT_SPOTS : SIDEBAR_SPOTS
  const layout = settings.plugins.layout ?? {}
  return pluginsFor(plugins, projects, settings, projectId)
    .flatMap((plugin) => plugin.pieces.filter((piece) => piece.place === place && piece.kind === kind).map((piece) => ({ key: pieceKey(plugin, piece), plugin, piece })))
    .filter((entry) => !off.includes(entry.key))
    .map((entry) => {
      const yours = layout[entry.key]
      if (!yours) return entry
      const spot = kind === 'section' && yours.spot && spots.includes(yours.spot) ? yours.spot : entry.piece.spot
      return { ...entry, piece: { ...entry.piece, order: yours.order, spot } }
    })
    .map((entry, index) => ({ entry, index }))
    .sort((a, b) => a.entry.piece.order - b.entry.piece.order || a.index - b.index)
    .map(({ entry }) => entry)
}

/**
 * What to remember when a piece is dragged somewhere: to a spot, in front of
 * the piece it was dropped on or, with none, last there. `all` is every piece
 * of that kind shown where it was dragged, in order. Nothing when the piece
 * would end up where it already is.
 */
export function movedLayout(all: PlacedPiece[], key: string, spot: string, target: string | null): Record<string, PieceSpot> | null {
  const moving = all.find((entry) => entry.key === key)
  if (!moving || key === target) return null
  const before = all.filter((entry) => entry.piece.spot === spot)
  const there = before.filter((entry) => entry.key !== key)
  let index = target ? there.findIndex((entry) => entry.key === target) : there.length
  if (index < 0) return null
  // Dropped on a piece further along in its own row, it takes that piece's place: the other moves back.
  if (target && moving.piece.spot === spot && before.indexOf(moving) < before.findIndex((entry) => entry.key === target)) index += 1
  there.splice(index, 0, moving)
  if (moving.piece.spot === spot && there.every((entry, at) => entry === before[at])) return null
  return Object.fromEntries(there.map((entry, order) => [entry.key, spot ? { spot, order } : { order }]))
}

/** On which side of the piece it is dropped on a dragged piece lands. */
export function landsAfter(all: PlacedPiece[], key: string, target: string): boolean {
  const moving = all.find((entry) => entry.key === key)
  const onto = all.find((entry) => entry.key === target)
  return Boolean(moving && onto && moving.piece.spot === onto.piece.spot && all.indexOf(moving) < all.indexOf(onto))
}

/**
 * A plugin tab's web address, for a thread or for a project. {ticket},
 * {ticketTitle}, {epic}, {issue}, {branch}, {repo}, {repos}, {thread},
 * {project}, {since}, {sinceMs}, {now} and {nowMs} are replaced; anything else
 * in braces is left alone. On a project the ticket is the project's own, or
 * that of the nearest project above; {epic} is that one in a thread too.
 */
export function pluginUrl(template: string, at: { thread?: Thread; project?: Project }, projects: Project[]): string {
  const thread = at.thread
  const chain = projectChain(projects, thread ? thread.projectId : at.project?.id)
  const own = chain[chain.length - 1]
  const epic = [...chain].reverse().find((project) => project.ticket)
  const first = thread?.repos[0]
  const since = thread?.createdAt ?? own?.createdAt ?? Date.now()
  const issue = thread ? thread.issue : own?.issue
  const values: Record<string, string> = {
    ticket: thread ? thread.ticket : (epic?.ticket ?? ''),
    ticketTitle: (thread ? thread.ticketTitle : epic?.ticketTitle) ?? '',
    epic: epic?.ticket ?? '',
    issue: issue ? String(issue.number) : '',
    branch: first?.branch ?? thread?.branchName ?? '',
    repo: first?.name ?? '',
    repos: thread?.repos.map((repo) => repo.name).join(',') ?? '',
    thread: thread?.title ?? '',
    project: chain.map((project) => project.name).join('/'),
    since: new Date(since).toISOString(),
    sinceMs: String(since),
    now: new Date().toISOString(),
    nowMs: String(Date.now())
  }
  return template.replace(/\{(\w+)\}/g, (whole, name: string) => (Object.hasOwn(values, name) ? encodeURIComponent(values[name]) : whole))
}

/**
 * The address you gave a page that asks for one, for work in a project: the
 * project's own, or that of the nearest project above that has one.
 */
export function givenAddress(projects: Project[], projectId: string | undefined, key: string): { address: string; from?: Project } {
  const from = [...projectChain(projects, projectId)].reverse().find((project) => project.config?.pageAddresses?.[key])
  return { address: from?.config?.pageAddresses?.[key] ?? '', from }
}

/**
 * Where a piece that shows a page starts: the plugin's own page, or its web
 * address filled in. A page that asks for its address starts from the one you
 * gave; empty when there is none, so you are asked.
 */
export function pieceAddress(plugin: Plugin, piece: PluginPiece, at: { thread?: Thread; project?: Project }, projects: Project[]): string {
  if (piece.page) {
    return `${PLUGIN_SCHEME}://${plugin.id}/${piece.page}`
  }
  const given = piece.ask ? givenAddress(projects, at.thread ? at.thread.projectId : at.project?.id, pieceKey(plugin, piece)).address : ''
  const template = given || piece.url || ''
  return template ? pluginUrl(template, at, projects) : ''
}

export type SecretName = 'jira' | 'github'

export type Theme = 'system' | 'light' | 'dark'

export interface Settings {
  theme: Theme
  autoRecap: boolean
  notifications: boolean
  editorCommand: string
  defaultPermissionMode: PermissionMode
  /** You picked that mode yourself in Settings, so a changed default leaves it alone. */
  modeChosen?: boolean
  /** Model for new threads; empty means Claude Code's default. */
  defaultModel: string
  defaultEffort: Effort
  /** Shell for a thread's terminal, e.g. "pwsh" or "/bin/zsh -l"; empty picks one for you. */
  terminalShell: string
  /** Prefix for the branch each thread creates, e.g. "aide/" or "feature/". */
  branchPrefix: string
  jira: JiraSettings
  github: GithubSettings
  plugins: PluginSettings
}

export type SettingsPatch = Partial<
  Omit<Settings, 'jira' | 'github' | 'plugins'> & {
    jira: Partial<Omit<JiraSettings, 'hasToken'>>
    github: Partial<Omit<GithubSettings, 'hasToken'>>
  }
>

export interface AppState {
  projects: Project[]
  /** The repositories found in the projects' folders. */
  repos: Repo[]
  threads: Thread[]
  settings: Settings
  models: ModelOption[]
  /** Not saved: read from Claude Code while the app runs. */
  usage?: AccountUsage
  /** Not saved: found in the plugin folders while the app runs. */
  plugins: Plugin[]
  /** Not saved: whether there is a newer AIDE to take. */
  update?: UpdateState
}

export type AideEvent =
  | { type: 'thread'; thread: Thread }
  | { type: 'thread-removed'; id: string }
  | { type: 'projects'; projects: Project[]; repos: Repo[] }
  | { type: 'settings'; settings: Settings }
  | { type: 'plugins'; plugins: Plugin[] }
  | { type: 'update'; update: UpdateState }
  | { type: 'models'; models: ModelOption[] }
  | { type: 'usage'; usage: AccountUsage }
  | { type: 'links'; threadId: string; groups: LinkGroup[] }
  | { type: 'skills'; threadId: string; skills: Skill[] }
  | { type: 'item'; threadId: string; item: Item }
  | { type: 'stream'; threadId: string; text: string }
  | { type: 'focus-thread'; id: string }
  | { type: 'term-data'; threadId: string; data: string }
  | { type: 'term-exit'; threadId: string; code: number }

/**
 * What "Always allow" covers when you give it for one tool: the kind of action the tool belongs to.
 * Asking again for every different command is what makes people stop reading the question.
 */
export function permissionGroup(toolName: string): { key: string; label: string } {
  if (['Bash', 'PowerShell', 'BashOutput', 'KillShell', 'KillBash'].includes(toolName)) return { key: 'commands', label: 'commands' }
  if (['Edit', 'Write', 'MultiEdit', 'NotebookEdit'].includes(toolName)) return { key: 'edits', label: 'file changes' }
  if (['WebFetch', 'WebSearch'].includes(toolName)) return { key: 'web', label: 'web access' }
  const server = /^mcp__(.+?)__/.exec(toolName)?.[1]
  if (server) return { key: `mcp:${server}`, label: `${server} tools` }
  return { key: `tool:${toolName}`, label: toolName }
}

/** How a kind of action remembered by "Always allow" reads. */
export function allowedLabel(key: string): string {
  if (key === 'edits') return 'file changes'
  if (key === 'web') return 'web access'
  if (key.startsWith('mcp:')) return `${key.slice(4)} tools`
  return key.replace(/^tool:/, '')
}

export interface RequestResponse {
  allow: boolean
  always?: boolean
  message?: string
  answers?: Record<string, string>
}

export interface NewThreadInput {
  /** The projects the thread works in. */
  projectIds: string[]
  /** Repositories already known to be needed. The rest are picked up as the work reaches them. */
  repoIds: string[]
  prompt: string
  /** Images attached while the message was being written; they move to the new thread. */
  images?: Attachment[]
  isolated: boolean
  /** Branch of the first known repository to start from. Other repositories start from their current HEAD. */
  baseBranch?: string
  permissionMode: PermissionMode
  model: string
  effort: Effort
  ticket: string
}

/** What AIDE worked out from the text of a new thread, before you start it. */
export interface ThreadSuggestion {
  /** The ticket named in the text, when the ticket integration knows it. */
  ticket?: { key: string; title: string; status?: string; state?: LinkState }
  /** Projects this work most likely belongs to, most likely first, each with the reason. */
  projects: { projectId: string; reason: string }[]
  /** Repositories it certainly touches, each with the reason. */
  repos: { repoId: string; reason: string }[]
}

export type ThreadPatch = Partial<
  Pick<Thread, 'title' | 'note' | 'state' | 'permissionMode' | 'model' | 'effort' | 'ticket' | 'allowed'>
>

/** Where one repository of a thread stands on its way to a pull request. */
export interface ShipRepo {
  repoId: string
  name: string
  branch?: string
  /** Files changed but not committed. */
  dirty: number
  /** Commits on the thread's branch since it started. */
  commits: number
  /** Commits not pushed yet; undefined when the branch has never been pushed. */
  unpushed?: number
  hasRemote: boolean
  /** Present when `origin` is on GitHub. */
  github?: { slug: string; base: string }
  /** Why this repository cannot be committed from here, when it cannot. */
  blocked?: string
}

export interface ShipInput {
  repoIds: string[]
  message: string
  push: boolean
  /** Open a pull request for each pushed repository that is on GitHub. */
  pr: boolean
  draft: boolean
}

export interface ShipResult {
  repo: string
  committed: boolean
  pushed: boolean
  prUrl?: string
  /** GitHub page that opens the pull request by hand, when AIDE could not create it itself. */
  compareUrl?: string
  note?: string
}

export interface SearchHit {
  threadId: string
  itemId: string
  kind: Item['kind']
  /** The matching text with some words around it. */
  snippet: string
  ts: number
}

export interface TicketPreview {
  key: string
  title: string
  description: string
  status?: string
  state?: LinkState
  url: string
}

/** A ticket above another in the ticket system's hierarchy, such as the epic of a task. */
export interface TicketRef {
  key: string
  title: string
  status?: string
  state?: LinkState
  url: string
}

/** Everything the UI can ask the main process to do. */
export interface Api {
  getState(): Promise<AppState>
  /** Asks for a folder and makes it a project; the repositories in it are found by themselves. */
  addProject(): Promise<Project | null>
  /** Asks for another folder for a project whose repositories are not all in one place. */
  addProjectFolder(projectId: string): Promise<string | null>
  removeProjectFolder(projectId: string, folder: string): Promise<void>
  /** Makes an empty project, at the top or inside another. */
  createProject(input: { name?: string; parentId?: string }): Promise<Project>
  /** Renames or moves a project, binds it to a ticket, or changes what it configures. */
  updateProject(projectId: string, patch: ProjectPatch): Promise<void>
  /** Moves a thread into another project. */
  moveThread(threadId: string, projectId: string): Promise<void>
  removeProject(id: string): Promise<void>
  /** Looks through the projects' folders again, for repositories cloned or removed meanwhile. */
  rescanProjects(): Promise<void>
  /** A repository's local branches, the one checked out, and origin's main branch (origin/HEAD). */
  listBranches(repoId: string): Promise<{ branches: string[]; current: string | null; main: string | null }>
  /** Gives a thread a repository of one of its projects, with a worktree of its own where the thread uses them. */
  addRepo(threadId: string, repoId: string): Promise<void>
  createThread(input: NewThreadInput): Promise<Thread>
  /** Sends a message, with the files attached to it. While the agent is busy it is queued and sent when the turn ends. */
  send(threadId: string, text: string, images?: Attachment[]): Promise<void>
  /**
   * Keeps a file (an image or any other) for the message being written in a
   * thread, or on the new-thread page (`owner` "new"). `data` is the file, base64-encoded.
   */
  attach(owner: string, file: { name: string; data: string; type?: string }): Promise<Attachment>
  /** An attached image as a data URL, to show it. */
  attachment(owner: string, id: string): Promise<string>
  /** Shows an attached file in Explorer or the Finder. */
  revealAttachment(owner: string, id: string): Promise<void>
  /** Takes a file out of the message being written. */
  detach(owner: string, id: string): Promise<void>
  sendNow(threadId: string, messageId: string): Promise<void>
  unqueue(threadId: string, messageId: string): Promise<void>
  stop(threadId: string): Promise<void>
  /** Stops one piece of work the agent left running in the background. */
  stopTask(threadId: string, taskId: string): Promise<void>
  respond(threadId: string, requestId: string, response: RequestResponse): Promise<void>
  updateThread(threadId: string, patch: ThreadPatch): Promise<void>
  /** Tells the main process which threads are on screen: they count as seen and need no notification. */
  setVisible(threadIds: string[]): Promise<void>
  /** Starts the thread's shell if needed and returns what it has printed so far. */
  termOpen(threadId: string, cols: number, rows: number): Promise<string>
  termWrite(threadId: string, data: string): Promise<void>
  termResize(threadId: string, cols: number, rows: number): Promise<void>
  termKill(threadId: string): Promise<void>
  deleteThread(threadId: string, removeWorktree: boolean): Promise<void>
  getTranscript(threadId: string): Promise<Item[]>
  getChanges(threadId: string): Promise<FileChange[]>
  getDiff(threadId: string, repoId: string, file: string): Promise<FileDiff>
  readFile(threadId: string, repoId: string, file: string): Promise<string>
  openInEditor(threadId: string, repoId?: string, file?: string): Promise<void>
  revealThread(threadId: string, repoId?: string): Promise<void>
  refreshRecap(threadId: string): Promise<void>
  /** What the enabled integrations know about this thread: ticket, parent, pull requests. */
  getLinks(threadId: string, fresh?: boolean): Promise<LinkGroup[]>
  /** Attaches a pull request to the thread by its URL, or detaches one you attached. */
  linkPr(threadId: string, url: string, linked: boolean): Promise<void>
  getPrDetails(threadId: string, url: string): Promise<PrDetails>
  /** Reads the thread's skills and MCP servers from Claude Code without spending a turn. */
  refreshSession(threadId: string): Promise<Skill[]>
  /** Runs the sign-in of an MCP server in your browser and waits for it to finish. */
  mcpLogin(threadId: string, server: string): Promise<void>
  cancelMcpLogin(threadId: string): Promise<void>
  shipStatus(threadId: string): Promise<ShipRepo[]>
  /** Commits, and optionally pushes and opens pull requests, for the chosen repositories. */
  ship(threadId: string, input: ShipInput): Promise<ShipResult[]>
  /** Finds text anywhere in any conversation. */
  search(query: string): Promise<SearchHit[]>
  githubAuth(): Promise<GithubAuth>
  /** Signs in to GitHub in the browser through git's credential manager. */
  githubSignIn(): Promise<GithubAuth>
  /** Reads a new thread's text for its ticket and the repositories it is about. */
  suggestThread(prompt: string): Promise<ThreadSuggestion>
  /** Reads the account's plan usage again. */
  refreshUsage(): Promise<void>
  /** Looks whether there is a newer AIDE to take. */
  checkUpdate(): Promise<void>
  /** Takes the newer AIDE, builds it and starts it in place of this one. */
  applyUpdate(): Promise<void>
  /** Puts away what the last update said. */
  clearUpdateNote(): Promise<void>
  /** Looks a ticket up in the enabled ticket integration, to start a thread from it. */
  lookupTicket(key: string): Promise<TicketPreview>
  /** The ticket or GitHub issue a project stands for, read now, with its text. Null when it has none. */
  readProjectTicket(projectId: string): Promise<TicketPreview | null>
  setSettings(patch: SettingsPatch): Promise<void>
  /** Stores (or with an empty value, forgets) an integration's access token, encrypted on this machine. */
  setSecret(name: SecretName, value: string): Promise<void>
  openExternal(url: string): Promise<void>
  /** Asks for a folder to look for plugins in: a plugin itself, or a folder of plugins. */
  addPluginFolder(): Promise<void>
  removePluginFolder(folder: string): Promise<void>
  setPluginEnabled(id: string, enabled: boolean): Promise<void>
  /** Remember where pieces were dragged to. With null, every piece goes back to where its plugin put it. */
  setPluginLayout(layout: Record<string, PieceSpot> | null): Promise<void>
  /** Looks through the plugin folders again, for one that was added or changed. */
  rescanPlugins(): Promise<void>
  /** Runs the checks of one plugin again, or of all of them: for after you installed or signed in to what it needs. */
  checkPlugins(pluginId?: string): Promise<void>
  /** What a plugin is told about the thread or project it is shown for. */
  pluginContext(at: PlaceRef): Promise<unknown>
  /** Runs one of a plugin's own named commands for one of its pages, and gives back what it printed. */
  pluginRun(pluginId: string, command: string, input: unknown, at: PlaceRef): Promise<unknown>
  /** What the plugins in use add to a project's page. */
  projectSections(projectId: string): Promise<LinkGroup[]>
}

/** A project and everything it is inside, the top one first. */
export function projectChain(projects: Project[], id: string | undefined): Project[] {
  const out: Project[] = []
  let current = projects.find((p) => p.id === id)
  while (current && !out.includes(current)) {
    out.unshift(current)
    const parentId: string | undefined = current.parentId
    current = parentId ? projects.find((p) => p.id === parentId) : undefined
  }
  return out
}

/** The ids of a project and of every project inside it. */
export function projectSubtree(projects: Project[], id: string): Set<string> {
  const ids = new Set([id])
  for (let grew = true; grew; ) {
    grew = false
    for (const project of projects) {
      if (project.parentId && ids.has(project.parentId) && !ids.has(project.id)) {
        ids.add(project.id)
        grew = true
      }
    }
  }
  return ids
}

/** What applies to work in a project once everything above it is taken into account. */
export interface ResolvedConfig {
  model: string
  effort: Effort
  permissionMode: PermissionMode
  branchPrefix: string
  baseBranch: string
  copyFiles: string
  setup: string
  tidy: boolean
  pluginsOff: string[]
  /** Every level's standing instructions, the top one first. */
  instructions: { from: string; text: string }[]
  jira: boolean
  github: boolean
  /** Which project set each value; absent when it comes from Settings. */
  from: Partial<Record<keyof ProjectConfig, string>>
}

export function resolveConfig(projects: Project[], settings: Settings, id: string | undefined): ResolvedConfig {
  const out: ResolvedConfig = {
    model: settings.defaultModel,
    effort: settings.defaultEffort,
    permissionMode: settings.defaultPermissionMode,
    branchPrefix: settings.branchPrefix,
    baseBranch: '',
    copyFiles: '',
    setup: '',
    tidy: true,
    pluginsOff: [],
    instructions: [],
    jira: true,
    github: true,
    from: {}
  }
  for (const project of projectChain(projects, id)) {
    const config = project.config ?? {}
    const take = <K extends Exclude<keyof ProjectConfig, 'instructions'>>(key: K): void => {
      const value = config[key]
      if (value === undefined) return
      ;(out as unknown as Record<string, unknown>)[key] = value
      out.from[key] = project.name
    }
    take('model')
    take('effort')
    take('permissionMode')
    take('branchPrefix')
    take('baseBranch')
    take('copyFiles')
    take('setup')
    take('tidy')
    take('pluginsOff')
    take('jira')
    take('github')
    if (config.instructions?.trim()) out.instructions.push({ from: project.name, text: config.instructions.trim() })
  }
  return out
}

export interface PrRef {
  host: string
  owner: string
  repo: string
  number: number
}

const PR_URL = /https:\/\/([A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/pull\/(\d+)/

/** Reads a pull request URL such as https://github.com/acme/api/pull/91. */
export function parsePrUrl(url: string): PrRef | undefined {
  const match = PR_URL.exec(url)
  return match ? { host: match[1].toLowerCase(), owner: match[2], repo: match[3], number: Number(match[4]) } : undefined
}

/** Every pull request URL in a piece of text, in canonical form. */
export function findPrUrls(text: string): string[] {
  const found = new Set<string>()
  for (const match of text.matchAll(new RegExp(PR_URL, 'g'))) {
    found.add(`https://${match[1].toLowerCase()}/${match[2]}/${match[3]}/pull/${match[4]}`)
  }
  return [...found]
}

const PR_STATE_ORDER: LinkState[] = ['open', 'draft', 'merged', 'closed']

export function orderPrs(items: LinkItem[]): LinkItem[] {
  const rank = (item: LinkItem): number => {
    const at = item.state ? PR_STATE_ORDER.indexOf(item.state) : -1
    return at === -1 ? PR_STATE_ORDER.length : at
  }
  return items
    .map((item, index) => ({ item, index }))
    .sort((a, b) => rank(a.item) - rank(b.item) || a.index - b.index)
    .map(({ item }) => item)
}

export function prFileStatus(githubStatus: string): FileChange['status'] {
  if (githubStatus === 'added') {
    return 'added'
  }
  if (githubStatus === 'removed') {
    return 'deleted'
  }
  if (githubStatus === 'renamed') {
    return 'renamed'
  }
  return 'modified'
}

export function closedPrs(prs: string[], output: string): string[] {
  const closed = [...output.matchAll(/\bClosed pull request ([\w.-]+)\/([\w.-]+)#(\d+)/g)].map(([, owner, repo, number]) =>
    `${owner}/${repo}/pull/${number}`.toLowerCase()
  )
  return prs.filter((url) => {
    const ref = parsePrUrl(url)
    return ref !== undefined && closed.includes(`${ref.owner}/${ref.repo}/pull/${ref.number}`.toLowerCase())
  })
}

/** A GitHub issue, as linked in a thread's first message. Title and state come from GitHub when it can be asked. */
export interface IssueRef {
  url: string
  host: string
  owner: string
  repo: string
  number: number
  title?: string
  state?: 'open' | 'closed'
}

// Only GitHub: github.com, or an Enterprise host with "github" in its name.
const ISSUE_URL = /https:\/\/((?:[A-Za-z0-9-]+\.)*github\.[A-Za-z0-9.-]+)\/([A-Za-z0-9_.-]+)\/([A-Za-z0-9_.-]+)\/issues\/(\d+)/i

/** The first GitHub issue linked in a piece of text, such as https://github.com/acme/api/issues/61. */
export function findIssue(text: string): IssueRef | undefined {
  const match = ISSUE_URL.exec(text)
  if (!match) return undefined
  const host = match[1].toLowerCase()
  return { url: `https://${host}/${match[2]}/${match[3]}/issues/${match[4]}`, host, owner: match[2], repo: match[3], number: Number(match[4]) }
}

/** Text with each issue link cut down to its number, "#61": a link is no name for a thread. */
export function shortenIssueLinks(text: string): string {
  return text.replace(new RegExp(ISSUE_URL, 'gi'), (_all, _host, _owner, _repo, number: string) => `#${number}`)
}

/** What a project stands for, in one shape whether it is a ticket or a GitHub issue. */
export interface ProjectTicket {
  /** "SHOP-100" for a ticket, "api#61" for a GitHub issue. */
  key: string
  title?: string
  status?: string
  state?: LinkState
  url?: string
}

/** The ticket or GitHub issue a project stands for, if any. */
export function ticketOf(project: Pick<Project, 'ticket' | 'ticketTitle' | 'ticketStatus' | 'ticketState' | 'ticketUrl' | 'issue'>): ProjectTicket | undefined {
  if (project.ticket) {
    return { key: project.ticket, title: project.ticketTitle, status: project.ticketStatus, state: project.ticketState, url: project.ticketUrl }
  }
  const issue = project.issue
  if (!issue) return undefined
  return {
    key: `${issue.repo}#${issue.number}`,
    title: issue.title,
    status: issue.state ? (issue.state === 'closed' ? 'Closed' : 'Open') : undefined,
    state: issue.state,
    url: issue.url
  }
}

/** What a thread is filed under, shown before its title: its ticket key, or "61 -" for GitHub issue 61. */
export function keyLabel(thread: Pick<Thread, 'ticket' | 'issue'>): string {
  return thread.ticket || (thread.issue ? `${thread.issue.number} -` : '')
}

/** A thread's name as you read it: "SHOP-482 title" for a ticket, "61 - title" for a GitHub issue. */
export function threadName(thread: Pick<Thread, 'ticket' | 'issue' | 'title'>): string {
  const key = keyLabel(thread)
  return key ? `${key} ${thread.title}` : thread.title
}

const TICKET_KEY = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/

/** Finds an issue key such as "SHOP-482" in free text. */
export function findTicketKey(text: string): string {
  return TICKET_KEY.exec(text)?.[1] ?? ''
}

/**
 * Text with each web address taken out, as a link names a site and not a repository
 * ("shop.slack.com/archives/…" is not the "shop" repository). A GitHub link keeps the name of the
 * repository it points to ("github.com/acme/shop/pull/7" names "shop").
 */
export function withoutLinks(text: string): string {
  return text.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s<>()"']+/gi, (url) => {
    const github = /^https?:\/\/(?:www\.)?github\.com\/[^/\s]+\/([^/\s#?]+)/i.exec(url)
    return github ? ` ${github[1].replace(/\.git$/i, '')} ` : ' '
  })
}

/** Whether the text names something as a word of its own: "fix the shop cache" names "shop", "shopping" does not. */
export function namedIn(text: string, name: string): boolean {
  const lower = withoutLinks(text).toLowerCase()
  const wanted = name.toLowerCase()
  if (wanted.length < 3) {
    return false
  }
  const isWordChar = (c: string | undefined): boolean => Boolean(c && /[a-z0-9_]/.test(c))
  for (let at = lower.indexOf(wanted); at >= 0; at = lower.indexOf(wanted, at + 1)) {
    if (!isWordChar(lower[at - 1]) && !isWordChar(lower[at + wanted.length])) {
      return true
    }
  }
  return false
}

/** The key itself, in capitals, when the text is one ticket key and nothing else ("shop-482" → "SHOP-482"); else "". */
export function asTicketKey(text: string): string {
  const key = text.trim().toUpperCase()
  return new RegExp(`^${TICKET_KEY.source}$`).test(key) ? key : ''
}

/** The name a thread's workspace and branch share: the ticket first, then words of the title, then a piece of the id. */
export function workName(slug: string, id: string, ticket?: string, issueNumber?: number): string {
  const lead = ticket ? `${ticket}-` : issueNumber ? `${issueNumber}-` : ''
  return `${lead}${slug}-${id.slice(0, 6)}`
}
