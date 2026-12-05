/** What the agent is doing right now. */
export type RunState = 'idle' | 'working' | 'blocked' | 'error'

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

export interface Project {
  id: string
  name: string
  path: string
  isGit: boolean
  createdAt: number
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

/** One repository a thread works in. A thread has one or more; the first is the primary. */
export interface ThreadRepo {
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
}

/** A file a thread has changed, identified by repository and repo-relative path. */
export interface ThreadFile {
  projectId: string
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

/** A message you wrote while the agent was busy; it is sent when the current turn ends. */
export interface QueuedMessage {
  id: string
  text: string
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

export interface Thread {
  id: string
  /** The primary repository's project. */
  projectId: string
  title: string
  titleEdited: boolean
  /** The first thing you asked for: what this thread exists to do. */
  goal: string
  run: RunState
  state: ThreadState
  unread: boolean
  sessionId?: string
  /** The primary repository's working folder; the agent starts here. */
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
  /** Pull requests this thread opened or that you attached to it, by URL. */
  prs: string[]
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
  costUsd: number
  createdAt: number
  updatedAt: number
  lastViewedAt: number
}

export type Item =
  | { id: string; kind: 'user'; text: string; ts: number }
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
  projectId: string
  repo: string
  path: string
  status: 'added' | 'modified' | 'deleted' | 'renamed' | 'untracked'
  added?: number
  removed?: number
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

export type SecretName = 'jira' | 'github'

export interface Settings {
  autoRecap: boolean
  notifications: boolean
  editorCommand: string
  defaultPermissionMode: PermissionMode
  /** Model for new threads; empty means Claude Code's default. */
  defaultModel: string
  defaultEffort: Effort
  /** Shell for a thread's terminal, e.g. "pwsh" or "/bin/zsh -l"; empty picks one for you. */
  terminalShell: string
  /** Prefix for the branch each thread creates, e.g. "aide/" or "feature/". */
  branchPrefix: string
  jira: JiraSettings
  github: GithubSettings
}

export type SettingsPatch = Partial<
  Omit<Settings, 'jira' | 'github'> & {
    jira: Partial<Omit<JiraSettings, 'hasToken'>>
    github: Partial<Omit<GithubSettings, 'hasToken'>>
  }
>

export interface AppState {
  projects: Project[]
  threads: Thread[]
  settings: Settings
  models: ModelOption[]
}

export type AideEvent =
  | { type: 'thread'; thread: Thread }
  | { type: 'thread-removed'; id: string }
  | { type: 'projects'; projects: Project[] }
  | { type: 'settings'; settings: Settings }
  | { type: 'models'; models: ModelOption[] }
  | { type: 'skills'; threadId: string; skills: Skill[] }
  | { type: 'item'; threadId: string; item: Item }
  | { type: 'stream'; threadId: string; text: string }
  | { type: 'focus-thread'; id: string }
  | { type: 'term-data'; threadId: string; data: string }
  | { type: 'term-exit'; threadId: string; code: number }

export interface RequestResponse {
  allow: boolean
  always?: boolean
  message?: string
  answers?: Record<string, string>
}

export interface NewThreadInput {
  /** Repositories the thread works in; the first is the primary. */
  projectIds: string[]
  prompt: string
  isolated: boolean
  /** Branch of the primary repository to start from. Other repositories start from their current HEAD. */
  baseBranch?: string
  permissionMode: PermissionMode
  model: string
  effort: Effort
  ticket: string
}

export type ThreadPatch = Partial<
  Pick<Thread, 'title' | 'note' | 'state' | 'permissionMode' | 'model' | 'effort' | 'ticket'>
>

/** Where one repository of a thread stands on its way to a pull request. */
export interface ShipRepo {
  projectId: string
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
  projectIds: string[]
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
  url: string
}

/** Everything the UI can ask the main process to do. */
export interface Api {
  getState(): Promise<AppState>
  addProject(): Promise<Project | null>
  removeProject(id: string): Promise<void>
  listBranches(projectId: string): Promise<{ branches: string[]; current: string | null }>
  createThread(input: NewThreadInput): Promise<Thread>
  /** Sends a message. While the agent is busy it is queued and sent when the turn ends. */
  send(threadId: string, text: string): Promise<void>
  unqueue(threadId: string, messageId: string): Promise<void>
  stop(threadId: string): Promise<void>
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
  getDiff(threadId: string, projectId: string, file: string): Promise<string>
  readFile(threadId: string, projectId: string, file: string): Promise<string>
  openInEditor(threadId: string, projectId?: string, file?: string): Promise<void>
  revealThread(threadId: string, projectId?: string): Promise<void>
  refreshRecap(threadId: string): Promise<void>
  /** What the enabled integrations know about this thread: ticket, parent, pull requests. */
  getLinks(threadId: string): Promise<LinkGroup[]>
  /** Attaches a pull request to the thread by its URL, or detaches one you attached. */
  linkPr(threadId: string, url: string, linked: boolean): Promise<void>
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
  /** Looks a ticket up in the enabled ticket integration, to start a thread from it. */
  lookupTicket(key: string): Promise<TicketPreview>
  setSettings(patch: SettingsPatch): Promise<void>
  /** Stores (or with an empty value, forgets) an integration's access token, encrypted on this machine. */
  setSecret(name: SecretName, value: string): Promise<void>
  openExternal(url: string): Promise<void>
}

/** Weinberg's estimate of the share of a day lost to switching, by number of parallel projects. */
export function weinbergLoss(openThreads: number): number {
  if (openThreads <= 1) return 0
  if (openThreads === 2) return 20
  if (openThreads === 3) return 40
  if (openThreads === 4) return 60
  return 75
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

const TICKET_KEY = /\b([A-Z][A-Z0-9]{1,9}-\d{1,6})\b/

/** Finds an issue key such as "SHOP-482" in free text. */
export function findTicketKey(text: string): string {
  return TICKET_KEY.exec(text)?.[1] ?? ''
}
