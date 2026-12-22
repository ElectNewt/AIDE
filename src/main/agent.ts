import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { isDeepStrictEqual } from 'node:util'
import type {
  AgentDefinition,
  CanUseTool,
  McpServerConfig,
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import type {
  AccountUsage,
  AideEvent,
  Attachment,
  Effort,
  Item,
  ModelOption,
  PendingRequest,
  Repo,
  RequestResponse,
  Skill,
  Thread,
  ThreadRepo,
  UsageLimit
} from '../shared/types'
import { attachedNote, closedPrs, findPrUrls, isImage, permissionGroup, promptCacheAfter, type CacheUsage } from '../shared/types'
import { describeTool, isFileEditTool } from '../shared/tools'
import * as attachments from './attachments'
import * as git from './git'
import { signInToMcp, type SignInSession } from './mcpSignIn'
import { hasOwnMemoryFolder, memoryFolderOf } from './memory'
import { isInside } from './projects'
import { repoAgents, repoMcpServers } from './repoSetup'
import { IDLE_CLOSE_MS, Inbox, liveTasks, mustRestart, sessionKey } from './session'
import type { Store } from './store'

type Sdk = typeof import('@anthropic-ai/claude-agent-sdk')
let sdk: Promise<Sdk> | undefined
// The SDK is ESM-only; load it lazily so the app starts even if it is missing.
const loadSdk = (): Promise<Sdk> => (sdk ??= import('@anthropic-ai/claude-agent-sdk'))

export interface Host {
  store: Store
  emit(event: AideEvent): void
  /** Persist and broadcast a thread after changing it. */
  touch(thread: Thread): void
  notify(thread: Thread, body: string): void
  /** Explicit path to the Claude Code binary, when the SDK's default lookup would not work. */
  claudePath(): string | undefined
  openExternal(url: string): void
  /** A turn ended: a branch may have been pushed or a pull request opened meanwhile. */
  turnEnded(thread: Thread): void
  /** Every repository of the thread's projects, whether the thread uses it yet or not. */
  reposFor(thread: Thread): Repo[]
  /** Where the thread sits in the tree of projects, e.g. "Payments › Checkout rewrite". */
  placeOf(thread: Thread): string
  /** The folders of the thread's project and of the projects it is inside. */
  foldersFor(thread: Thread): string[]
  /** The standing instructions of the thread's project and of those above it. */
  instructionsFor(thread: Thread): string | undefined
  /** Gives the thread the repository of that name, with a checkout of its own where the thread uses them. */
  useRepo(thread: Thread, name: string): Promise<ThreadRepo>
  /** Links a ticket to the thread and names its branches after it while nobody else has them. Says what it did. */
  linkTicket(thread: Thread, key: string, title?: string): Promise<string>
  /** For a file in a project's original checkout: where this thread changes it instead, in its own checkout. */
  redirect(thread: Thread, file: string): Promise<{ repo: ThreadRepo; file: string } | undefined>
  /** A file was changed in a repository the thread did not use yet: the repository joins the thread. */
  adoptRepo(thread: Thread, file: string): Promise<ThreadRepo | undefined>
}

/** The built-in tools AIDE gives an agent whose project has more repositories than the thread uses. */
const AIDE_SERVER = 'aide'

const CODE_COMMENTS = [
  'Code comments: do not write them. This covers inline comments, comment blocks and doc comments, in code and in tests.',
  'A comment repeats the code, goes stale, or lets a shortcut stay in. Names and structure say what the code does. The reason for a change goes in the commit message or the pull request. A known shortcut or open problem becomes a ticket.',
  'Leave the comments that are already there, unless your change makes one wrong. Write a comment only when the user or the repository\'s own instructions ask for it.',
  'Before you finish a change, look at its diff and remove every comment line it adds.'
].join(' ')

/** Built-in commands that only make sense inside Claude Code's own terminal UI. */
const TERMINAL_ONLY = new Set([
  'agents', 'auto-mode-setup', 'autocompact', 'chrome', 'color', 'config', 'doctor', 'effort', 'exit', 'fast',
  'focus', 'heapdump', 'help', 'hooks', 'ide', 'keybindings', 'login', 'logout', 'mcp', 'memory', 'mobile', 'model',
  'output-style', 'permissions', 'plugin', 'remote-control', 'rename', 'resume', 'rewind', 'sandbox', 'status',
  'statusline', 'stickers', 'tasks', 'teleport', 'terminal-setup', 'theme', 'upgrade', 'vim', 'voice'
])

/** Tool calls whose output names the pull request they just opened. */
const OPENS_PR = /\bgh\s+pr\s+create\b|create_pull_request|create_pr\b/i
const CLOSES_PR = /\bgh\s+pr\s+close\b/i

/** One turn of a thread's agent: from your message (or Claude Code's own start) to its result. */
interface Run {
  /** The process the turn runs in, once it is attached to one. */
  query?: Query
  /** Claude Code started this turn by itself, e.g. when work in the background ended. */
  own: boolean
  /** The turn's message starts with what AIDE kept of a lost session. */
  carried: boolean
  /** Claude Code no longer has the session the turn tried to resume. */
  lost: boolean
  /** Resolves when the turn is over. */
  done: Promise<void>
  finish: () => void
  stopRequested: boolean
  resolvers: Map<string, (r: RequestResponse) => void>
  /** Serialises permission prompts so the user answers one at a time. */
  gate: Promise<unknown>
  stream: string
  streamTimer?: NodeJS.Timeout
  /** tool_use id -> transcript item, to attach results. */
  tools: Map<string, Extract<Item, { kind: 'tool' }>>
  errored: boolean
  openedPrs: string[]
  /** When the context window was last measured during this turn. */
  contextAt: number
}

/**
 * The Claude Code process of a thread. It lives across turns, as in the
 * terminal, so what the agent runs in the background (a build, the tests, an
 * agent) goes on between turns, and Claude Code can start a turn by itself
 * when that work ends.
 */
interface Session {
  abort: AbortController
  query: Query
  inbox: Inbox<SDKUserMessage>
  /** What the process was started with; see `sessionKey`. */
  key: string
  /** The turn in progress, if any. */
  turn?: Run
  idleTimer?: NodeJS.Timeout
  /** Resolves when the process has ended. */
  ended: Promise<void>
  stderr: string[]
}

const sleep = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms).unref())

/** The plan-usage report, of which only this part is read. Not a stable part of the SDK yet. */
interface UsageReport {
  subscription_type?: string | null
  rate_limits_available?: boolean
  rate_limits?: {
    limits?:
      | {
          kind: string
          group: string
          percent: number
          resets_at: string | null
          scope?: { model?: { display_name: string } | null } | null
        }[]
      | null
  } | null
}

type UsageQuery = Query & {
  usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET?: (opts?: { skipBehaviors?: boolean }) => Promise<UsageReport>
}

const clip = (s: string, n: number): string => (s.length > n ? s.slice(0, n - 1) + '…' : s)

function toolResultText(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return ''
  return content
    .map((block: { type?: string; text?: string }) =>
      block.type === 'text' ? (block.text ?? '') : block.type ? `[${block.type}]` : ''
    )
    .join('\n')
}

export class AgentManager {
  /** The turn in progress, by thread. */
  private runs = new Map<string, Run>()
  /** The live Claude Code process, by thread. */
  private sessions = new Map<string, Session>()
  private processStarts = new WeakMap<Query, number>()
  private lastStart = 0
  private modelsFromStart = 0
  /** What each thread's agent can run as "/name", as last reported by Claude Code. */
  private skills = new Map<string, Skill[]>()
  private probes = new Map<string, Promise<Skill[]>>()
  private reprobes = new Map<string, NodeJS.Timeout>()
  /** MCP sign-ins waiting in the browser, by thread. */
  private logins = new Map<string, AbortController>()
  private terminalOnly = new Set(TERMINAL_ONLY)
  private usageAt = 0
  private usageProbe: Promise<void> | undefined
  /** What pays for the turns when it is not the plan. */
  private account: { apiKey?: string; provider?: string } = {}

  constructor(private host: Host) {}

  isRunning(threadId: string): boolean {
    return this.runs.has(threadId)
  }

  private addItem(threadId: string, item: Item): void {
    this.host.store.appendItem(threadId, item)
    this.host.emit({ type: 'item', threadId, item })
  }

  private notice(threadId: string, text: string, level: 'info' | 'error' = 'info'): void {
    this.addItem(threadId, { id: randomUUID(), kind: 'notice', text, level, ts: Date.now() })
  }

  /** Puts a line of AIDE's own into the conversation, such as a repository joining the thread. */
  note(threadId: string, text: string, level: 'info' | 'error' = 'info'): void {
    this.notice(threadId, text, level)
  }

  /** Keeps a message for the thread's next turn without starting one. */
  hold(threadId: string, text: string, images: Attachment[] = []): void {
    const thread = this.host.store.thread(threadId)
    if (!thread) throw new Error('Thread not found')
    if (text || images.length) thread.queue.push({ id: randomUUID(), text, ...(images.length ? { images } : {}) })
    this.host.touch(thread)
  }

  /**
   * Hands your message to the thread's agent and returns immediately. While
   * the agent is busy the message waits in the thread's queue instead, and is
   * sent the moment the current turn ends.
   */
  send(threadId: string, text: string, images: Attachment[] = []): void {
    const thread = this.host.store.thread(threadId)
    if (!thread) throw new Error('Thread not found')
    if (text || images.length) thread.queue.push({ id: randomUUID(), text, ...(images.length ? { images } : {}) })
    if (this.runs.has(threadId)) {
      this.host.touch(thread)
      return
    }
    this.startNext(thread)
  }

  sendNow(threadId: string, messageId: string): void {
    const thread = this.host.store.thread(threadId)
    if (!thread) throw new Error('Thread not found')
    const message = thread.queue.find((queued) => queued.id === messageId)
    if (!message) return
    if (!this.runs.has(threadId)) {
      this.startNext(thread)
      return
    }
    const session = this.sessions.get(threadId)
    if (message.text.startsWith('/') || !session || session.turn !== this.runs.get(threadId) || session.inbox.isClosed) {
      return
    }
    thread.queue = thread.queue.filter((queued) => queued.id !== messageId)
    this.addItem(thread.id, {
      id: message.id,
      kind: 'user',
      text: message.text,
      ts: Date.now(),
      ...(message.images?.length ? { images: message.images } : {})
    })
    session.inbox.push({
      type: 'user',
      message: { role: 'user', content: this.content(thread, message.text, message.images ?? []) },
      parent_tool_use_id: null,
      priority: 'next'
    } as SDKUserMessage)
    this.host.touch(thread)
  }

  unqueue(threadId: string, messageId: string): void {
    const thread = this.host.store.thread(threadId)
    if (!thread) return
    thread.queue = thread.queue.filter((message) => message.id !== messageId)
    this.host.touch(thread)
  }

  /** Starts a turn with what is waiting in the queue. Returns false when nothing is. */
  private startNext(thread: Thread): boolean {
    if (!thread.queue.length) return false
    // Messages written one after another become one turn. A "/skill" must stand alone to be run as one.
    const isCommand = (text: string): boolean => text.startsWith('/')
    let take = 1
    if (!isCommand(thread.queue[0].text)) {
      while (take < thread.queue.length && !isCommand(thread.queue[take].text)) take++
    }
    const batch = thread.queue.splice(0, take)
    for (const message of batch) {
      this.addItem(thread.id, {
        id: message.id,
        kind: 'user',
        text: message.text,
        ts: Date.now(),
        ...(message.images?.length ? { images: message.images } : {})
      })
    }
    thread.run = 'working'
    thread.turnStartedAt = Date.now()
    thread.activity = 'Thinking…'
    thread.lastError = undefined
    thread.unread = false
    if (thread.state === 'done') thread.state = 'open'
    thread.updatedAt = Date.now()
    this.host.touch(thread)
    void this.runTurn(
      thread,
      batch
        .map((message) => message.text)
        .filter(Boolean)
        .join('\n\n'),
      batch.flatMap((message) => message.images ?? [])
    )
    return true
  }

  async stop(threadId: string): Promise<void> {
    const run = this.runs.get(threadId)
    if (!run) return
    run.stopRequested = true
    for (const resolve of run.resolvers.values()) resolve({ allow: false, message: 'Stopped by the user.' })
    run.resolvers.clear()
    const session = this.sessions.get(threadId)
    // Not attached to a process yet: the turn ends before it sends anything.
    if (!session || session.turn !== run) {
      return
    }
    // This ends the turn only; work in the background goes on and has its own stop. If the turn
    // does not end, end the process.
    const force = setTimeout(() => {
      if (session.turn === run) {
        session.abort.abort()
      }
    }, 4000)
    try {
      await session.query.interrupt()
    } catch {
      session.abort.abort()
    }
    await Promise.race([run.done, sleep(4500)])
    clearTimeout(force)
  }

  /** Stops one piece of work the agent left running in the background. */
  async stopTask(threadId: string, taskId: string): Promise<void> {
    await this.sessions.get(threadId)?.query.stopTask(taskId)
  }

  /** Ends the thread's Claude Code process, and with it the work it runs in the background. */
  async close(threadId: string): Promise<void> {
    const session = this.sessions.get(threadId)
    if (!session) {
      return
    }
    this.sessions.delete(threadId)
    clearTimeout(session.idleTimer)
    // With its input closed, Claude Code finishes up and exits; force it if it does not.
    session.inbox.close()
    const force = setTimeout(() => session.abort.abort(), 5000)
    await session.ended
    clearTimeout(force)
  }

  /** Ends every thread's process, as AIDE quits. */
  closeAll(): Promise<void> {
    return Promise.all([...this.sessions.keys()].map((threadId) => this.close(threadId))).then(() => undefined)
  }

  respond(threadId: string, requestId: string, response: RequestResponse): void {
    const resolve = this.runs.get(threadId)?.resolvers.get(requestId)
    if (resolve) resolve(response)
  }

  /**
   * What goes to the agent as your message: the text alone, or the attached
   * images followed by the text. The text also says where each attached file
   * is on disk: an image, so the agent can use the file itself, say to put it
   * in the repository; any other file, so the agent reads it.
   */
  private content(thread: Thread, text: string, attached: Attachment[]): SDKUserMessage['message']['content'] {
    const blocks: { type: 'image'; source: { type: 'base64'; media_type: string; data: string } }[] = []
    const images: string[] = []
    const files: string[] = []
    for (const attachment of attached) {
      try {
        const file = attachments.fileOf(thread.id, attachment)
        if (isImage(attachment)) {
          blocks.push({ type: 'image', source: { type: 'base64', media_type: attachment.mime, data: fs.readFileSync(file).toString('base64') } })
          images.push(file)
        } else files.push(file)
      } catch {
        // The file is gone; the message goes without it.
      }
    }
    const where = attachedNote(images, files)
    if (!where) return text
    const said = text ? `${text}\n\n${where}` : where
    if (!blocks.length) return said
    return [...blocks, { type: 'text', text: said }] as SDKUserMessage['message']['content']
  }

  private newRun(own = false): Run {
    let finish!: () => void
    const done = new Promise<void>((resolve) => (finish = resolve))
    return {
      own,
      carried: false,
      lost: false,
      done,
      finish,
      stopRequested: false,
      resolvers: new Map(),
      gate: Promise.resolve(),
      stream: '',
      tools: new Map(),
      errored: false,
      openedPrs: [],
      contextAt: 0
    }
  }

  private async runTurn(thread: Thread, text: string, images: Attachment[] = []): Promise<void> {
    const run = this.newRun()
    this.runs.set(thread.id, run)
    // A command has to stand alone; what was kept then goes with the next message.
    const carried = thread.carryOver && !text.startsWith('/') ? this.handover(thread) : ''
    run.carried = Boolean(carried)
    try {
      const session = await this.sessionFor(thread)
      // Claude Code may have started a turn of its own meanwhile; then this message goes in after it.
      while (session.turn && session.turn !== run && !run.stopRequested) {
        await session.turn.done
      }
      if (!run.stopRequested) {
        if (session.inbox.isClosed) {
          throw new Error('Claude Code ended before your message reached it. Send it again.')
        }
        if (!session.turn) {
          this.attach(session, run)
        }
        session.inbox.push({
          type: 'user',
          message: { role: 'user', content: this.content(thread, carried + text, images) },
          parent_tool_use_id: null
        } as SDKUserMessage)
        await run.done
      }
    } catch (err) {
      // Claude Code could not be started.
      const message = err instanceof Error ? err.message : String(err)
      run.errored = true
      thread.lastError = message
      this.notice(thread.id, message, 'error')
    }
    if (this.runs.get(thread.id) === run) {
      this.runs.delete(thread.id)
    }
    clearTimeout(run.streamTimer)
    if (run.lost && !run.stopRequested) {
      // Nothing was sent yet. Start a new session and give it what this thread kept.
      await this.close(thread.id)
      thread.sessionId = undefined
      thread.carryOver = true
      thread.context = undefined
      this.notice(
        thread.id,
        'Claude Code no longer has this thread\'s earlier session; it clears sessions that were not touched for a long time. The agent starts a new one from what AIDE kept: the task, the summary, the plan and the end of the conversation.'
      )
      this.host.touch(thread)
      void this.runTurn(thread, text, images)
      return
    }
    await this.settle(thread, run)
  }

  /** Makes the turn the one that the process's messages belong to. */
  private attach(session: Session, run: Run): void {
    run.query = session.query
    session.turn = run
    clearTimeout(session.idleTimer)
  }

  /**
   * The turn that a message of the process belongs to. Without one, Claude Code
   * started a turn by itself (work in the background ended): it shows as a turn
   * of its own, and ends as yours do.
   */
  private turnOf(thread: Thread, session: Session): Run {
    if (session.turn) {
      return session.turn
    }
    // Your message is on its way to the process: what comes now belongs to it.
    const waiting = this.runs.get(thread.id)
    if (waiting && !waiting.query) {
      this.attach(session, waiting)
      return waiting
    }
    const run = this.newRun(true)
    this.attach(session, run)
    this.runs.set(thread.id, run)
    thread.run = 'working'
    thread.turnStartedAt = Date.now()
    thread.activity = 'Thinking…'
    thread.lastError = undefined
    thread.updatedAt = Date.now()
    this.host.touch(thread)
    void run.done.then(async () => {
      if (this.runs.get(thread.id) === run) {
        this.runs.delete(thread.id)
      }
      clearTimeout(run.streamTimer)
      await this.settle(thread, run)
    })
    return run
  }

  /** The options of a new process for the thread, without what a running one can change. */
  private async sessionOptions(thread: Thread): Promise<Options> {
    const base = this.options(thread)
    const tools = await this.repoTools(thread)
    return {
      ...base,
      ...tools,
      mcpServers: { ...base.mcpServers, ...tools.mcpServers },
      systemPrompt: { type: 'preset', preset: 'claude_code', append: this.briefing(thread) }
    }
  }

  /**
   * The thread's live process, or a new one. A process started with what the thread no longer has
   * (another folder, a repository more, a ticket linked) starts again, resuming the same
   * conversation, unless work runs in its background: that would stop with it.
   */
  private async sessionFor(thread: Thread): Promise<Session> {
    const options = await this.sessionOptions(thread)
    const key = sessionKey(options)
    const live = this.sessions.get(thread.id)
    if (live && !live.inbox.isClosed) {
      if (!mustRestart(live.key, key, thread.background?.length ?? 0)) {
        return live
      }
      await this.close(thread.id)
    }
    return this.open(thread, options, key)
  }

  private async open(thread: Thread, options: Options, key: string): Promise<Session> {
    const { query } = await loadSdk()
    let ended!: () => void
    const session = {
      abort: new AbortController(),
      inbox: new Inbox<SDKUserMessage>(),
      key,
      ended: new Promise<void>((resolve) => (ended = resolve)),
      stderr: []
    } as unknown as Session
    session.query = query({
      prompt: session.inbox,
      options: {
        ...options,
        resume: thread.sessionId,
        forkSession: Boolean(thread.sessionId),
        abortController: session.abort,
        model: thread.model || undefined,
        effort: thread.effort || undefined,
        permissionMode: thread.permissionMode,
        // Always on, so "Allow all" can also be switched on while a turn is running. It skips nothing by itself.
        allowDangerouslySkipPermissions: true,
        includePartialMessages: true,
        // AIDE shows each piece of background work with its own stop, so Stop ends only the turn.
        perTaskStopAffordance: true,
        canUseTool: this.permissionHandler(thread, session),
        // An MCP server may ask you to open a page mid-turn, typically to sign in.
        onElicitation: async (request, { signal }) => {
          if (request.mode !== 'url' || !request.url) return { action: 'decline' }
          const response = await this.ask(
            thread,
            this.turnOf(thread, session),
            {
              id: randomUUID(),
              kind: 'signin',
              toolName: request.serverName,
              input: { url: request.url, message: request.message },
              canAlways: false
            },
            signal,
            `${request.serverName} asks you to sign in.`
          )
          if (!response.allow) return { action: 'decline' }
          this.host.openExternal(request.url)
          return { action: 'accept' }
        },
        stderr: (data) => {
          session.stderr.push(data)
          if (session.stderr.length > 30) session.stderr.shift()
        }
      }
    })
    this.noteStart(session.query)
    this.sessions.set(thread.id, session)
    void this.pump(thread, session).finally(ended)
    return session
  }

  /** Reads everything the process says, for as long as it lives. */
  private async pump(thread: Thread, session: Session): Promise<void> {
    // Claude Code keeps a session only so long. One it no longer has cannot be resumed.
    const resumed = Boolean(thread.sessionId)
    const sessionLost = (why?: string): boolean => resumed && /No conversation found with session ID/i.test(why ?? '')
    try {
      for await (const message of session.query) {
        if (message.type === 'system' && message.subtype === 'background_tasks_changed') {
          this.setBackground(thread, session, liveTasks(message.tasks))
          continue
        }
        if (message.type === 'system' && message.subtype === 'task_notification') {
          // Claude Code says so when work it ran in the background ended; at a resume it only tidies up.
          if (message.summary && !message.reason) this.notice(thread.id, message.summary)
          continue
        }
        const top = (message.type === 'assistant' || message.type === 'stream_event') && !message.parent_tool_use_id
        const run = session.turn ?? (top ? this.turnOf(thread, session) : undefined)
        if (!run) {
          // Between turns: what the process reports about itself, and what agents in the background change.
          if (message.type !== 'result') this.handle(thread, { ...this.newRun(), query: session.query }, message)
          continue
        }
        if (message.type === 'result' && message.subtype !== 'success' && sessionLost(message.errors?.join('\n'))) {
          run.lost = true
          session.turn = undefined
          run.finish()
          continue
        }
        this.handle(thread, run, message)
        if (message.type === 'result') {
          if (run.carried && message.subtype === 'success' && !message.is_error) thread.carryOver = undefined
          // While the session is still there to ask: how full its context is now.
          await Promise.race([this.readContext(thread, session.query), sleep(2500)])
          if (session.turn === run) session.turn = undefined
          run.finish()
          this.closeWhenIdle(thread, session)
        }
      }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      const run = session.turn
      if (run && sessionLost(message)) {
        run.lost = true
      } else if (run && !run.stopRequested && !session.abort.signal.aborted) {
        run.errored = true
        const detail = session.stderr.join('').trim().split('\n').slice(-6).join('\n')
        thread.lastError = message
        this.notice(thread.id, detail ? `${message}\n${detail}` : message, 'error')
      } else if (!run && thread.background?.length && !session.abort.signal.aborted && !session.inbox.isClosed) {
        this.notice(thread.id, `Claude Code ended, and the work it ran in the background stopped with it: ${message}`, 'error')
      }
    } finally {
      if (this.sessions.get(thread.id) === session) {
        this.sessions.delete(thread.id)
      }
      clearTimeout(session.idleTimer)
      session.inbox.close()
      if (thread.background?.length) {
        thread.background = undefined
        this.host.touch(thread)
      }
      const run = session.turn
      session.turn = undefined
      run?.finish()
    }
  }

  private setBackground(thread: Thread, session: Session, tasks: Thread['background'] & object): void {
    thread.background = tasks.length ? tasks : undefined
    this.host.touch(thread)
    this.closeWhenIdle(thread, session)
  }

  /** A process with no turn and no work in the background closes after a while. */
  private closeWhenIdle(thread: Thread, session: Session): void {
    clearTimeout(session.idleTimer)
    if (session.turn || thread.background?.length) {
      return
    }
    session.idleTimer = setTimeout(() => {
      if (this.sessions.get(thread.id) === session && !session.turn && !thread.background?.length) {
        void this.close(thread.id)
      }
    }, IDLE_CLOSE_MS)
    session.idleTimer.unref()
  }

  /**
   * What a new session needs to carry on a thread whose earlier session is gone, from what AIDE itself
   * kept. It goes in front of your next message, once.
   */
  private handover(thread: Thread): string {
    const clip = (value: string, max: number): string => (value.length > max ? value.slice(0, max).trimEnd() + ' …' : value)
    const items = this.host.store.loadTranscript(thread.id)
    // The message being sent now is already in the transcript; it follows this text anyway.
    while (items.length && (items[items.length - 1].kind === 'user' || items[items.length - 1].kind === 'notice')) items.pop()
    const lines: string[] = []
    let room = 24_000
    for (let i = items.length - 1; i >= 0 && room > 0; i--) {
      const item = items[i]
      let line = ''
      if (item.kind === 'user') line = `Developer: ${clip(item.text, 3000)}`
      else if (item.kind === 'assistant') line = `You: ${clip(item.text, 3000)}`
      else if (item.kind === 'tool') {
        const input = item.input ?? {}
        const what = input.file_path ?? input.path ?? input.command ?? input.pattern ?? input.url ?? input.description ?? ''
        line = `(you used ${item.name}${typeof what === 'string' && what ? ': ' + clip(what, 160) : ''}${item.isError ? ', which failed' : ''})`
      }
      if (!line) continue
      lines.unshift(line)
      room -= line.length
    }
    const parts = [
      'A note from AIDE, the app this session runs in, not from the developer: this task was already under way in an earlier session, and that session\'s memory is no longer available. Below is what was kept of it. Files may have changed since, so check the code and its git state before you rely on any of it, then carry on with the developer\'s message at the end.',
      `The task as it was first given:\n${clip(thread.goal, 4000)}`
    ]
    if (thread.recap?.summary) parts.push(`Where it stood after the last turn:\n${thread.recap.summary}${thread.recap.next ? `\nNext step noted then: ${thread.recap.next}` : ''}`)
    if (thread.note.trim()) parts.push(`The developer's own note on this task:\n${clip(thread.note.trim(), 2000)}`)
    if (thread.plan.length) {
      parts.push('The plan at the time:\n' + thread.plan.map((step) => `- [${step.status === 'completed' ? 'x' : step.status === 'in_progress' ? '~' : ' '}] ${step.content}`).join('\n'))
    }
    if (thread.files.length) {
      parts.push('Files this task had changed:\n' + thread.files.slice(0, 80).map((file) => `- ${file.path}`).join('\n'))
    }
    if (lines.length) parts.push(`The end of the earlier conversation${lines.length < items.length ? ' (the older part is left out)' : ''}:\n${lines.join('\n')}`)
    parts.push('The developer\'s message now:\n')
    return parts.join('\n\n')
  }

  /** The repositories of the thread's projects it has not picked up yet. */
  private unopened(thread: Thread): Repo[] {
    return this.host.reposFor(thread).filter((repo) => !thread.repos.some((used) => used.repoId === repo.id))
  }

  /**
   * AIDE's own tools for the agent. Every thread gets one to link the ticket it works on. A thread
   * whose projects hold more repositories than it uses also gets a tool to take one into use, and a
   * guard that keeps changes out of the original checkouts, which belong to you and to other threads.
   */
  private async repoTools(thread: Thread): Promise<Partial<Options>> {
    const withRepos = this.unopened(thread).length > 0
    const { createSdkMcpServer, tool } = await loadSdk()
    // The same copy of zod the SDK itself loads; a second copy would not be recognised.
    const { z } = await import('zod')
    const text = (value: string, isError = false): { content: { type: 'text'; text: string }[]; isError?: boolean } => ({
      content: [{ type: 'text', text: value }],
      isError: isError || undefined
    })
    const linkTool = tool(
      'link_ticket',
      'Links a Jira or other ticket to this thread, when the developer asks you to work on a ticket that the thread does not show yet. AIDE then shows the ticket with the thread, and the thread\'s branches take the ticket\'s key in their name while they are not on origin yet. Do not create or rename branches for this by hand.',
      {
        key: z.string().describe('The ticket key, e.g. "SHOP-482".'),
        title: z.string().optional().describe('The ticket\'s title, when you know it. The branch name uses its words.')
      },
      async ({ key, title }) => {
        try {
          return text(await this.host.linkTicket(thread, key, title))
        } catch (err) {
          return text(err instanceof Error ? err.message : String(err), true)
        }
      }
    )
    const repoTools = [
      tool(
        'use_repository',
        'Takes a repository of this project into use for this task and returns the folder to work in. Call it before changing anything in a repository this thread does not use yet. Safe to call again.',
        { name: z.string().describe('The repository name as listed, e.g. "api" or "backend/api".') },
        async ({ name }) => {
          try {
            const repo = await this.host.useRepo(thread, name)
            const setup = repo.preparing
              ? ` It is still being set up: \`${repo.preparing}\` is running there now, started for you. Reading and editing files is fine. Before you build or run tests there, call this tool again: it answers once the setup has finished.`
              : repo.setupFailed
                ? ` Setting it up failed: ${repo.setupFailed}`
                : ''
            return text(
              (repo.isolated
                ? `${repo.name} is ready at ${repo.cwd}, on this task's own branch ${repo.branch}. Make every change to ${repo.name} in that folder.`
                : `${repo.name} is at ${repo.cwd}. It is shared with other work, so change only what this task needs.`) + setup
            )
          } catch (err) {
            return text(err instanceof Error ? err.message : String(err), true)
          }
        }
      ),
      tool('list_repositories', 'Lists every repository of this thread\'s projects and whether this thread uses it yet.', {}, async () =>
        text(
          this.host
            .reposFor(thread)
            .map((repo) => {
              const used = thread.repos.find((r) => r.repoId === repo.id)
              return used ? `${repo.name}: in use, work in ${used.cwd}` : `${repo.name}: not in use yet, original at ${repo.path}`
            })
            .join('\n') || 'No repositories.'
        )
      )
    ]
    const server = createSdkMcpServer({
      name: AIDE_SERVER,
      alwaysLoad: true,
      tools: withRepos ? [linkTool, ...repoTools] : [linkTool]
    })
    const tools: Partial<Options> = {
      mcpServers: { [AIDE_SERVER]: server },
      allowedTools: [`mcp__${AIDE_SERVER}__link_ticket`, ...(withRepos ? [`mcp__${AIDE_SERVER}__use_repository`, `mcp__${AIDE_SERVER}__list_repositories`] : [])]
    }
    if (!withRepos) {
      return tools
    }
    return {
      ...tools,
      hooks: {
        PreToolUse: [
          {
            matcher: 'Edit|Write|MultiEdit|NotebookEdit',
            hooks: [
              async (input) => {
                if (input.hook_event_name !== 'PreToolUse') return {}
                const args = (input.tool_input ?? {}) as { file_path?: unknown; notebook_path?: unknown }
                const target = args.file_path ?? args.notebook_path
                if (typeof target !== 'string' || !target) return {}
                const abs = path.isAbsolute(target) ? target : path.join(thread.cwd, target)
                const moved = await this.host.redirect(thread, abs).catch(() => undefined)
                if (!moved) return {}
                return {
                  hookSpecificOutput: {
                    hookEventName: 'PreToolUse',
                    permissionDecision: 'deny',
                    permissionDecisionReason:
                      `That file is in the original checkout of ${moved.repo.name}, which this task must not change. ` +
                      `This task has its own checkout of ${moved.repo.name} at ${moved.repo.cwd} (branch ${moved.repo.branch}). ` +
                      `Make the change to ${moved.file} instead.`
                  }
                }
              }
            ]
          }
        ]
      }
    }
  }

  /** What the agent should know about the thread beyond the conversation: its repositories and ticket. */
  private briefing(thread: Thread): string | undefined {
    const parts: string[] = []
    const unopened = this.unopened(thread)
    const inUse = thread.repos
      .map((repo) => `- ${repo.name}: ${repo.cwd}${repo.branch ? ` (branch ${repo.branch})` : ''}`)
      .join('\n')
    if (unopened.length) {
      const listed = unopened.slice(0, 60)
      parts.push(
        [
          `This task belongs to the project ${this.host.placeOf(thread)}. A project here is an area of work whose code is spread over several repositories. Which of them this task needs is for you to find out as you go.`,
          thread.repos.length
            ? `In use by this task${thread.isolated ? ', each as its own checkout' : ''}; make changes here:\n${inUse}`
            : 'This task uses no repository yet.',
          `Other repositories of the project${thread.isolated ? ' (the original checkouts; read them freely, never change them)' : ''}:\n` +
            listed.map((repo) => `- ${repo.name}: ${repo.path}`).join('\n') +
            (unopened.length > listed.length ? `\n- and ${unopened.length - listed.length} more; mcp__${AIDE_SERVER}__list_repositories lists all` : ''),
          thread.isolated
            ? `Before you change anything in one of those, call mcp__${AIDE_SERVER}__use_repository with its name. It gives this task its own checkout of that repository, on the task's branch, and returns the folder. Make every change and run every command that changes files in that folder, not in the original checkout. Take a repository into use only when the task really changes it.`
            : 'Those folders are shared with other work: change only what this task needs.'
        ].join('\n\n')
      )
    } else if (thread.repos.length > 1) {
      parts.push(
        'This task spans several repositories. Each has its own checkout for this task; make all changes inside these folders:\n' + inUse
      )
    }
    const unready = thread.repos.filter((repo) => repo.setupFailed)
    if (unready.length) {
      parts.push(unready.map((repo) => `The setup command for this task's checkout of ${repo.name} failed, so it may lack installed packages. ${repo.setupFailed}`).join('\n\n'))
    }
    if (thread.ticket) {
      parts.push(
        `This work belongs to ticket ${thread.ticket}${thread.ticketTitle ? ` ("${thread.ticketTitle}")` : ''}. ` +
          'Reference that key in commit messages and pull request titles.'
      )
    } else {
      parts.push(
        `This thread has no ticket yet. When the developer asks you to work on one, call mcp__${AIDE_SERVER}__link_ticket with its key: ` +
          'AIDE then shows the ticket and names the thread\'s branches after it. Do not create or switch branches for that yourself.'
      )
    }
    if (thread.issue) {
      const { owner, repo, number, title, url } = thread.issue
      parts.push(
        `This work is GitHub issue ${owner}/${repo}#${number}${title ? ` ("${title}")` : ''}: ${url}. ` +
          `Mention #${number} in the pull request description, so the two are linked.`
      )
    }
    parts.push(CODE_COMMENTS)
    const standing = this.host.instructionsFor(thread)
    if (standing) parts.unshift(standing)
    return parts.join('\n\n')
  }

  /** How full the thread's context window is, as the session itself counts it. */
  private async readContext(thread: Thread, q: Query): Promise<void> {
    try {
      const usage = await q.getContextUsage({ detail: 'summary' })
      if (!usage.maxTokens) return
      thread.context = {
        tokens: usage.totalTokens,
        max: usage.maxTokens,
        percent: Math.max(0, Math.min(100, Math.round((usage.totalTokens / usage.maxTokens) * 100))),
        at: Date.now()
      }
      this.host.touch(thread)
    } catch {
      // Keep the last reading.
    }
  }

  /**
   * How Claude Code is signed in: with your plan, or with an API key or a
   * cloud provider that bills by the token. AIDE adds no credential of its
   * own; this only reports what Claude Code itself uses.
   */
  private noteAccount(seen: { apiKey?: string; provider?: string }): void {
    // 'none' and 'oauth' are the plan's own sign-in; anything else names where an API key comes from.
    const apiKey = seen.apiKey && seen.apiKey !== 'none' && seen.apiKey !== 'oauth' ? seen.apiKey : undefined
    const provider = 'provider' in seen ? (seen.provider && seen.provider !== 'firstParty' ? seen.provider : undefined) : this.account.provider
    if (apiKey === this.account.apiKey && provider === this.account.provider) return
    this.account = { apiKey, provider }
    const state = this.host.store.state
    const usage: AccountUsage = { ...(state.usage ?? { limits: [], at: Date.now() }), apiKey, provider }
    state.usage = usage
    this.host.emit({ type: 'usage', usage })
  }

  /** What the account has used of its plan: the 5-hour window, the week, and per-model weeks. */
  private async readUsage(q: Query): Promise<void> {
    await q.accountInfo().then(
      (info) => this.noteAccount({ apiKey: info.apiKeySource, provider: info.apiProvider }),
      () => undefined
    )
    const ask = (q as UsageQuery).usage_EXPERIMENTAL_MAY_CHANGE_DO_NOT_RELY_ON_THIS_API_YET
    if (!ask) return
    this.usageAt = Date.now()
    const report = await ask.call(q, { skipBehaviors: true })
    const state = this.host.store.state
    const limits: UsageLimit[] = []
    for (const limit of report.rate_limits?.limits ?? []) {
      const model = limit.scope?.model?.display_name
      const kind = limit.group === 'session' ? 'session' : model ? 'model' : limit.group === 'weekly' ? 'weekly' : undefined
      if (!kind || typeof limit.percent !== 'number') continue
      const resetsAt = limit.resets_at ? Date.parse(limit.resets_at) : NaN
      limits.push({
        kind,
        label: kind === 'session' ? '5-hour limit' : kind === 'weekly' ? 'Weekly limit' : `Weekly, ${model}`,
        percent: Math.round(limit.percent),
        resetsAt: Number.isFinite(resetsAt) ? resetsAt : undefined
      })
    }
    const usage: AccountUsage = {
      plan: report.subscription_type ?? undefined,
      ...this.account,
      limits,
      // A warning from the stream stays until the window it was about has started again.
      status: state.usage?.status && limits.some((l) => l.percent >= 80) ? state.usage.status : undefined,
      at: Date.now()
    }
    state.usage = usage
    this.host.emit({ type: 'usage', usage })
  }

  /**
   * Reads the plan usage again, from a turn that is running or else from an
   * idle Claude Code, which costs nothing. At most once every `maxAgeMs`.
   */
  refreshUsage(maxAgeMs = 0): Promise<void> {
    if (Date.now() - this.usageAt < maxAgeMs) return Promise.resolve()
    if (this.usageProbe) return this.usageProbe
    const running = [...this.sessions.values()][0]?.query
    const work = (
      running
        ? this.readUsage(running)
        : this.idle(
            { cwd: os.homedir(), env: { ...process.env }, settingSources: ['user'], pathToClaudeCodeExecutable: this.host.claudePath() },
            30_000,
            async (q) => {
              await this.refreshModels(q)
              await this.readApplied(undefined, q)
              await this.readUsage(q)
            }
          )
    ).catch(() => undefined)
    this.usageProbe = work
    void work.then(() => (this.usageProbe = undefined))
    return work
  }

  /** Switches the model, also for a turn that is already running. */
  setModel(thread: Thread): void {
    this.applyLive(thread, (q) => q.setModel(thread.model || undefined))
  }

  /**
   * Applies a changed setting to the running turn and reads back what is now
   * in effect. Without a running turn, asks an idle session what it would use.
   */
  private applyLive(thread: Thread, change: (q: Query) => Promise<unknown>): void {
    const q = this.sessions.get(thread.id)?.query
    if (!q) {
      // Shortly, so several settings changed together are read once; and after a check
      // that is already under way, because that one was started with the old choices.
      clearTimeout(this.reprobes.get(thread.id))
      this.reprobes.set(
        thread.id,
        setTimeout(() => {
          this.reprobes.delete(thread.id)
          const pending = this.probes.get(thread.id)
          void (pending ? pending.then(() => this.refreshSession(thread)) : this.refreshSession(thread))
        }, 50)
      )
      return
    }
    void change(q)
      .then(() => this.readApplied(thread, q))
      .catch(() => undefined)
  }

  /** What Claude Code really runs: the model and effort after its defaults and the account's limits. */
  private async readApplied(thread: Thread | undefined, q: Query): Promise<void> {
    // Not part of the SDK's published types yet, so treat it as optional.
    const probe = q as Query & { getSettings?: () => Promise<{ applied?: { model?: string | null; effort?: string | null } }> }
    const applied = (await probe.getSettings?.().catch(() => undefined))?.applied
    if (!applied) return
    if (thread) {
      if (applied.model) thread.activeModel = applied.model
      thread.activeEffort = applied.effort ?? undefined
      this.host.touch(thread)
    }
    // With nothing chosen, this is what "the default" stands for; the pickers show it by name.
    if (thread?.model || thread?.effort) return
    const state = this.host.store.state
    const entry = state.models.find((m) => m.value === 'default')
    if (!entry) return
    const resolved = applied.model ?? entry.resolved
    const effort = applied.effort ?? entry.effort
    if (resolved === entry.resolved && effort === entry.effort) return
    entry.resolved = resolved
    entry.effort = effort
    this.host.store.save()
    this.host.emit({ type: 'models', models: state.models })
  }

  /** At start: learns the account's models and what Claude Code uses when nothing is chosen. Costs nothing. */
  async probeDefaults(): Promise<void> {
    await this.idle(
      { cwd: os.homedir(), env: { ...process.env }, settingSources: ['user'], pathToClaudeCodeExecutable: this.host.claudePath() },
      30_000,
      async (q) => {
        await this.refreshModels(q)
        await this.readApplied(undefined, q)
        await this.readUsage(q).catch(() => undefined)
      }
    )
  }

  /** Applies the thread's permission mode to its live process, also while a turn is running. */
  setPermissionMode(thread: Thread): void {
    void this.sessions.get(thread.id)?.query.setPermissionMode(thread.permissionMode).catch(() => undefined)
    const run = this.runs.get(thread.id)
    if (!run) return
    // Switching to "Allow all" also answers the permission request that is waiting right now.
    if (thread.permissionMode === 'bypassPermissions' && thread.pending?.kind === 'permission') {
      run.resolvers.get(thread.pending.id)?.({ allow: true })
    }
  }

  /** Changes how hard the model thinks, also for a turn that is already running. */
  setEffort(thread: Thread): void {
    this.applyLive(thread, (q) => q.applyFlagSettings({ effortLevel: thread.effort || null }))
  }

  /* ---------- skills and MCP servers ---------- */

  private options(thread: Thread): Options {
    const folders = thread.repos.map((repo) => repo.cwd)
    // Files you attached: the agent reads them, and may use an image's file, not only see the picture.
    const attached = attachments.folderIfAny(thread.id)
    if (attached) folders.push(attached)
    if (this.unopened(thread).length) {
      // Checkouts of repositories that join later appear in the thread's own folder; allow it from the start.
      if (thread.isolated && thread.workspace) folders.push(git.workspaceDir(thread.workspace))
      // The rest of the project, to read and find out where the work belongs.
      folders.push(...this.host.foldersFor(thread))
    }
    const extra: string[] = []
    for (const folder of folders) {
      if (isInside(folder, thread.cwd) || extra.some((seen) => isInside(folder, seen))) continue
      extra.push(folder)
    }
    return {
      cwd: thread.cwd,
      // Everything of the thread outside the folder it starts in.
      additionalDirectories: extra.filter((folder) => !extra.some((other) => other !== folder && isInside(folder, other))),
      // Have Claude Code read the CLAUDE.md of those extra repositories too. AIDE_THREAD lets your
      // hooks and scripts tell that they run in an AIDE thread, and which one.
      env: { CLAUDE_CODE_ARTIFACT: '1', ...process.env, CLAUDE_CODE_ADDITIONAL_DIRECTORIES_CLAUDE_MD: '1', AIDE_THREAD: thread.id },
      // Load the same settings Claude Code itself would here, including your MCP servers and skills.
      settingSources: ['user', 'project', 'local'],
      ...this.memorySettings(thread),
      ...this.repoSetup(thread),
      pathToClaudeCodeExecutable: this.host.claudePath()
    }
  }

  /**
   * The first repository of the thread's projects, for a thread that starts in its own empty folder
   * and uses no repository yet. Until it takes one, it works with the setup of this one.
   */
  private mainRepo(thread: Thread): Repo | undefined {
    return thread.isolated && !thread.repos.length ? this.host.reposFor(thread)[0] : undefined
  }

  /**
   * Claude Code keeps its auto-memory per folder, and a thread's checkout is a folder of its own. So a
   * thread reads and adds to the memory of its first repository's original checkout: what earlier
   * sessions there learned applies here too. Before it uses a repository, that is the main one.
   */
  private memorySettings(thread: Thread): Pick<Options, 'settings'> {
    const first = thread.repos.find((repo) => repo.isolated)
    const original = first ? this.host.reposFor(thread).find((repo) => repo.id === first.repoId)?.path : this.mainRepo(thread)?.path
    if (!original || hasOwnMemoryFolder()) {
      return {}
    }
    return { settings: { autoMemoryDirectory: memoryFolderOf(original) } }
  }

  /**
   * Claude Code loads a repository's own agents and MCP servers only when the session starts inside
   * it. Give the thread those of the repositories it uses (or of the main one) that it starts outside.
   */
  private repoSetup(thread: Thread): Pick<Options, 'agents' | 'mcpServers'> {
    const known = this.host.reposFor(thread)
    const main = this.mainRepo(thread)
    const repos = main
      ? [{ folder: main.path, original: main.path }]
      : thread.repos.map((repo) => ({ folder: repo.cwd, original: known.find((r) => r.id === repo.repoId)?.path ?? repo.cwd }))
    const agents: Record<string, AgentDefinition> = {}
    const mcpServers: Record<string, McpServerConfig> = {}
    for (const { folder, original } of repos) {
      if (isInside(thread.cwd, folder)) {
        continue
      }
      // The first repository wins a name that two of them use.
      Object.assign(agents, { ...repoAgents(folder), ...agents })
      Object.assign(mcpServers, { ...repoMcpServers(folder, original), ...mcpServers })
    }
    return {
      ...(Object.keys(agents).length ? { agents } : {}),
      ...(Object.keys(mcpServers).length ? { mcpServers } : {})
    }
  }

  private setSkills(threadId: string, commands: { name: string; description: string; argumentHint: string; builtin?: boolean }[]): Skill[] {
    const skills = commands
      // Leave out Claude Code's internal commands and the ones that need its terminal UI.
      .filter((command) => !command.name.startsWith('_') && !(command.builtin && this.terminalOnly.has(command.name)))
      .map((command) => ({
        name: command.name,
        description: command.description,
        argumentHint: command.argumentHint,
        builtin: Boolean(command.builtin)
      }))
      // Your own, the project's and plugins' first; Claude Code's own after.
      .sort((a, b) => Number(a.builtin) - Number(b.builtin) || a.name.localeCompare(b.name))
    this.skills.set(threadId, skills)
    this.host.emit({ type: 'skills', threadId, skills })
    return skills
  }

  /** Reads skills, MCP servers and models from a live Claude Code process. */
  private async readSession(thread: Thread, q: Query): Promise<Skill[]> {
    const [servers, commands] = await Promise.all([q.mcpServerStatus(), q.supportedCommands()])
    // AIDE's own tools are not one of your servers.
    thread.mcp = servers.filter((server) => server.name !== AIDE_SERVER).map(({ name, status, source, error }) => ({ name, status, source, error }))
    this.host.touch(thread)
    // Awaited: an idle session is closed as soon as this returns.
    await this.refreshModels(q)
    await this.readApplied(thread, q).catch(() => undefined)
    return this.setSkills(thread.id, commands)
  }

  /**
   * What this thread's agent can use: its skills and the state of its MCP
   * servers. Asks the running turn, or starts Claude Code just long enough to
   * ask, which costs nothing.
   */
  refreshSession(thread: Thread): Promise<Skill[]> {
    const pending = this.probes.get(thread.id)
    if (pending) return pending
    const work = (async (): Promise<Skill[]> => {
      const running = this.sessions.get(thread.id)?.query
      if (running) return this.readSession(thread, running)
      return this.withIdleSession(thread, 30_000, (q) => this.readSession(thread, q))
    })()
    this.probes.set(thread.id, work)
    const done = (): void => void this.probes.delete(thread.id)
    work.then(done, done)
    return work.catch(() => this.skills.get(thread.id) ?? [])
  }

  /**
   * Starts Claude Code for this thread without giving it a turn, so it can be
   * asked things or left waiting for a browser sign-in. Costs nothing.
   */
  private withIdleSession<T>(thread: Thread, timeoutMs: number, work: (q: Query) => Promise<T>): Promise<T> {
    // With the thread's own choices, so what it reports is what the thread would run.
    return this.idle({ ...this.options(thread), model: thread.model || undefined, effort: thread.effort || undefined }, timeoutMs, work)
  }

  private async idle<T>(options: Options, timeoutMs: number, work: (q: Query) => Promise<T>): Promise<T> {
    const { query } = await loadSdk()
    const abort = new AbortController()
    let release!: () => void
    const hold = new Promise<void>((r) => (release = r))
    async function* idle(): AsyncGenerator<SDKUserMessage> {
      await hold
    }
    const q = query({ prompt: idle(), options: { ...options, abortController: abort, persistSession: false } })
    this.noteStart(q)
    void (async () => {
      try {
        for await (const _ of q) void _
      } catch {
        // Ends when aborted below.
      }
    })()
    const timer = setTimeout(() => abort.abort(), timeoutMs)
    try {
      return await work(q)
    } finally {
      clearTimeout(timer)
      release()
      abort.abort()
    }
  }

  /**
   * Signs in to an MCP server: Claude Code prepares the server's own sign-in,
   * AIDE opens it in your browser, and Claude Code receives the answer and
   * stores the credential where it keeps all of them. Resolves once the server
   * is connected, you cancel, or five minutes pass.
   */
  async mcpLogin(thread: Thread, server: string): Promise<void> {
    if (this.logins.has(thread.id)) throw new Error('A sign-in is already waiting in your browser. Finish or cancel it first.')
    const cancel = new AbortController()
    this.logins.set(thread.id, cancel)
    try {
      await this.withIdleSession(thread, 5 * 60_000 + 15_000, async (q) => {
        await signInToMcp(q as unknown as SignInSession, server, {
          open: (url) => this.host.openExternal(url),
          signal: cancel.signal,
          timeoutMs: 5 * 60_000,
          everyMs: 2000
        })
        await this.readSession(thread, q)
      })
    } finally {
      this.logins.delete(thread.id)
    }
    // A live process has its own connection to the server; have it pick up the new sign-in.
    await this.sessions.get(thread.id)?.query.reconnectMcpServer(server).catch(() => undefined)
    if (thread.mcp.find((s) => s.name === server)?.status === 'needs-auth') {
      throw new Error(cancel.signal.aborted ? 'Sign-in cancelled.' : `The sign-in to ${server} was not completed.`)
    }
  }

  cancelMcpLogin(threadId: string): void {
    this.logins.get(threadId)?.abort()
  }

  /** The turn is over: record the state you will come back to. */
  private async settle(thread: Thread, run: Run): Promise<void> {
    // Close out tool calls that never reported back (stopped or crashed mid-call).
    for (const item of run.tools.values()) {
      if (!item.done) this.addItem(thread.id, { ...item, done: true })
    }
    if (run.stopRequested) this.notice(thread.id, 'Stopped.')
    thread.run = run.errored ? 'error' : 'idle'
    thread.turnStartedAt = undefined
    thread.activity = undefined
    thread.pending = undefined
    thread.updatedAt = Date.now()
    await this.refreshFiles(thread)
    this.host.emit({ type: 'stream', threadId: thread.id, text: '' })
    this.host.turnEnded(thread)
    void this.refreshUsage(20_000)
    // Messages you queued meanwhile go out now, unless you stopped the agent or it failed:
    // then they wait for you, since they were written for a turn that did not finish.
    if (!run.stopRequested && !run.errored && this.host.store.thread(thread.id) && this.startNext(thread)) return
    thread.unread = true
    this.host.touch(thread)
    if (!run.stopRequested) {
      this.host.notify(thread, run.errored ? 'Hit an error and stopped.' : 'Finished its turn. Your move.')
    }
    if (this.host.store.state.settings.autoRecap && !run.errored) void this.recap(thread)
  }

  /** Merges what git says changed with what the agent's edit tools touched. */
  async refreshFiles(thread: Thread): Promise<void> {
    for (const repo of thread.repos) {
      // In a worktree git is the whole truth. In a shared folder other threads'
      // changes show up too, so there keep only what this thread's tools touched.
      if (!repo.isolated || !repo.baseSha) continue
      try {
        const changed = await git.changes(repo.cwd, await git.workBase(repo.cwd, repo.baseSha, repo.baseBranch))
        thread.files = [
          ...thread.files.filter((file) => file.repoId !== repo.repoId),
          ...changed.map((change) => ({ repoId: repo.repoId, path: change.path }))
        ]
      } catch {
        // Keep the tool-derived list.
      }
    }
  }

  private trackFile(thread: Thread, filePath: unknown): void {
    if (typeof filePath !== 'string' || !filePath) return
    const abs = path.isAbsolute(filePath) ? filePath : path.join(thread.cwd, filePath)
    // Find which of the thread's repositories the file lives in.
    for (const repo of thread.repos) {
      const rel = path.relative(repo.cwd, abs)
      if (rel.startsWith('..') || path.isAbsolute(rel)) continue
      const file = { repoId: repo.repoId, path: rel.replace(/\\/g, '/') }
      if (!thread.files.some((f) => f.repoId === file.repoId && f.path === file.path)) thread.files.push(file)
      return
    }
    // In a repository of the project the thread did not use yet: changing it is how it joins.
    void this.host
      .adoptRepo(thread, abs)
      .then((joined) => {
        if (joined) this.trackFile(thread, abs)
      })
      .catch(() => undefined)
  }

  private trackPlan(thread: Thread, toolUseId: string, name: string, input: Record<string, unknown>): void {
    if (name === 'TodoWrite' && Array.isArray(input.todos)) {
      thread.plan = (input.todos as { content: string; status: string; activeForm?: string }[]).map(
        (t, i) => ({
          id: String(i),
          content: String(t.content ?? ''),
          status: t.status === 'completed' || t.status === 'in_progress' ? t.status : 'pending',
          activeForm: t.activeForm
        })
      )
    } else if (name === 'TaskCreate') {
      // The real task id arrives with the tool result; key by the call until then.
      thread.plan.push({
        id: toolUseId,
        content: String(input.subject ?? ''),
        status: 'pending',
        activeForm: typeof input.activeForm === 'string' ? input.activeForm : undefined
      })
    } else if (name === 'TaskUpdate') {
      const index = thread.plan.findIndex((p) => p.id === String(input.taskId))
      if (index < 0) return
      if (input.status === 'deleted') {
        thread.plan.splice(index, 1)
        return
      }
      const item = thread.plan[index]
      if (typeof input.subject === 'string') item.content = input.subject
      if (typeof input.activeForm === 'string') item.activeForm = input.activeForm
      if (input.status === 'pending' || input.status === 'in_progress' || input.status === 'completed') {
        item.status = input.status
      }
    }
  }

  private handle(thread: Thread, run: Run, message: SDKMessage): void {
    switch (message.type) {
      case 'system': {
        if (message.subtype === 'commands_changed') {
          this.setSkills(thread.id, message.commands)
          break
        }
        if (message.subtype === 'local_command_output') {
          // What a command such as /context printed.
          if (message.content.trim()) {
            this.addItem(thread.id, { id: randomUUID(), kind: 'assistant', text: message.content, ts: Date.now() })
          }
          break
        }
        if (message.subtype !== 'init') break
        if (thread.sessionId !== message.session_id) thread.promptCache = undefined
        thread.sessionId = message.session_id
        thread.activeModel = message.model
        // Every turn says what it is billed to; a key that appears in the environment shows at once.
        this.noteAccount({ apiKey: message.apiKeySource })

        thread.mcp = message.mcp_servers.map(({ name, status, source }) => ({ name, status, source }))
        for (const name of message.terminal_slash_commands ?? []) this.terminalOnly.add(name)
        this.host.touch(thread)
        if (run.query) {
          // Also reads what Claude Code really applies, after model support and organisation limits.
          void this.readSession(thread, run.query).catch(() => undefined)
        }
        break
      }

      case 'stream_event': {
        if (message.parent_tool_use_id) break
        const event = message.event as { type: string; delta?: { type: string; text?: string } }
        if (event.type === 'content_block_delta' && event.delta?.type === 'text_delta') {
          run.stream += event.delta.text ?? ''
          run.streamTimer ??= setTimeout(() => {
            run.streamTimer = undefined
            this.host.emit({ type: 'stream', threadId: thread.id, text: run.stream })
          }, 60)
        }
        break
      }

      case 'assistant': {
        const blocks = (message.message.content ?? []) as {
          type: string
          text?: string
          id?: string
          name?: string
          input?: Record<string, unknown>
        }[]
        const top = !message.parent_tool_use_id
        let changed = false
        if (top) {
          const cache = promptCacheAfter(message.message.usage as CacheUsage | undefined, Date.now(), thread.promptCache)
          if (cache !== thread.promptCache) {
            thread.promptCache = cache
            changed = true
          }
        }
        for (const block of blocks) {
          if (block.type === 'text' && block.text?.trim() && top) {
            run.stream = ''
            clearTimeout(run.streamTimer)
            run.streamTimer = undefined
            this.host.emit({ type: 'stream', threadId: thread.id, text: '' })
            this.addItem(thread.id, { id: randomUUID(), kind: 'assistant', text: block.text, ts: Date.now() })
            thread.activity = 'Thinking…'
            changed = true
          } else if (block.type === 'tool_use' && block.id && block.name) {
            const input = block.input ?? {}
            if (isFileEditTool(block.name)) this.trackFile(thread, input.file_path ?? input.notebook_path)
            if (top) {
              this.trackPlan(thread, block.id, block.name, input)
              const item: Extract<Item, { kind: 'tool' }> = {
                id: block.id,
                kind: 'tool',
                name: block.name,
                input,
                done: false,
                ts: Date.now()
              }
              run.tools.set(block.id, item)
              this.addItem(thread.id, item)
              const current = thread.plan.find((p) => p.status === 'in_progress')
              thread.activity = current?.activeForm || describeTool(block.name, input)
            }
            changed = true
          }
        }
        if (changed) this.host.touch(thread)
        // Each answer of the model changes how full the context is; measure it, but not for every block.
        if (top && run.query && Date.now() - run.contextAt > 4000) {
          run.contextAt = Date.now()
          void this.readContext(thread, run.query)
        }
        break
      }

      case 'rate_limit_event': {
        // Claude reports a plan limit: remember how serious it is and read the numbers again.
        const state = this.host.store.state
        const status = message.rate_limit_info.status
        if (state.usage && state.usage.status !== status) {
          state.usage = { ...state.usage, status: status === 'allowed' ? undefined : status }
          this.host.emit({ type: 'usage', usage: state.usage })
        }
        if (run.query && Date.now() - this.usageAt > 30_000) void this.readUsage(run.query).catch(() => undefined)
        break
      }

      case 'user': {
        const content = message.message.content
        if (!Array.isArray(content)) break
        for (const block of content as {
          type: string
          tool_use_id?: string
          content?: unknown
          is_error?: boolean
        }[]) {
          if (block.type !== 'tool_result' || !block.tool_use_id) continue
          const item = run.tools.get(block.tool_use_id)
          if (!item) continue
          item.done = true
          item.isError = Boolean(block.is_error)
          item.result = clip(toolResultText(block.content), 20_000)
          this.addItem(thread.id, item)
          // A pull request the agent opened itself belongs to this thread.
          if (!item.isError && OPENS_PR.test(`${item.name} ${String(item.input.command ?? '')}`)) {
            const opened = findPrUrls(item.result).filter((url) => !thread.prs.includes(url))
            if (opened.length) {
              thread.prs.push(...opened)
              run.openedPrs.push(...opened)
              this.host.touch(thread)
            }
          }
          if (!item.isError && CLOSES_PR.test(String(item.input.command ?? ''))) {
            const undone = closedPrs(run.openedPrs, item.result)
            if (undone.length) {
              thread.prs = thread.prs.filter((url) => !undone.includes(url))
              this.host.touch(thread)
            }
          }
          if (item.name === 'TaskCreate') {
            const created = (message.tool_use_result as { task?: { id?: string } } | undefined)?.task?.id
            const planItem = thread.plan.find((p) => p.id === item.id)
            if (created && planItem) {
              planItem.id = String(created)
              this.host.touch(thread)
            }
          }
        }
        break
      }

      case 'result': {
        if (message.total_cost_usd > thread.costUsd) thread.costUsd = message.total_cost_usd
        if (message.subtype !== 'success' && !run.stopRequested) {
          run.errored = true
          const why = message.errors?.join('\n') || message.subtype.replace(/_/g, ' ')
          thread.lastError = why
          this.notice(thread.id, why, 'error')
        } else if (message.subtype === 'success' && message.is_error && !run.stopRequested) {
          // e.g. not logged in, or the API rejected the request.
          run.errored = true
          thread.lastError = message.result
          this.notice(thread.id, message.result, 'error')
        }
        break
      }
    }
  }

  private noteStart(q: Query): void {
    this.processStarts.set(q, ++this.lastStart)
  }

  /** Learns which models this account can use. */
  private async refreshModels(q: Query): Promise<void> {
    const state = this.host.store.state
    const start = this.processStarts.get(q) ?? 0
    if (start <= this.modelsFromStart) return
    try {
      const models = await q.supportedModels()
      if (!models?.length || start <= this.modelsFromStart) return
      this.modelsFromStart = start
      const knownDefault = state.models.find((m) => m.value === 'default')
      const next: ModelOption[] = models.map((m) => ({
        value: m.value,
        label: m.displayName,
        description: m.description,
        efforts: m.supportedEffortLevels ?? [],
        resolved: (m.value === 'default' && knownDefault?.resolved) || (m.resolvedModel ?? ''),
        effort: m.value === 'default' ? knownDefault?.effort : undefined
      }))
      if (isDeepStrictEqual(next, state.models)) return
      state.models = next
      this.host.store.save()
      this.host.emit({ type: 'models', models: state.models })
    } catch {
      return
    }
  }

  /**
   * Puts a request in front of you and waits for the answer; the thread
   * "needs you" meanwhile. Requests queue up so you answer one at a time.
   */
  private ask(
    thread: Thread,
    run: Run,
    request: PendingRequest,
    signal: AbortSignal,
    notification: string
  ): Promise<RequestResponse> {
    const ask = async (): Promise<RequestResponse> => {
      if (run.stopRequested || signal.aborted) return { allow: false, message: 'Stopped by the user.' }
      // "Allow all" means no permission prompt reaches you, whatever the engine still asks about.
      if (request.kind === 'permission' && thread.permissionMode === 'bypassPermissions') return { allow: true }
      // What you allowed for good in this thread does not come back as a question either.
      if (request.kind === 'permission' && thread.allowed?.includes(permissionGroup(request.toolName).key)) return { allow: true }
      thread.pending = request
      thread.run = 'blocked'
      thread.unread = true
      thread.updatedAt = Date.now()
      this.host.touch(thread)
      this.host.notify(thread, notification)

      const response = await new Promise<RequestResponse>((resolve) => {
        run.resolvers.set(request.id, resolve)
        signal.addEventListener('abort', () => resolve({ allow: false }), { once: true })
      })
      run.resolvers.delete(request.id)
      thread.pending = undefined
      thread.run = 'working'
      thread.unread = false
      this.host.touch(thread)
      return response
    }
    const next = run.gate.then(ask, ask)
    run.gate = next.catch(() => undefined)
    return next
  }

  /** Turns a tool permission check into a "needs you" state on the thread. */
  private permissionHandler(thread: Thread, session: Session): CanUseTool {
    return async (toolName, input, options): Promise<PermissionResult> => {
        const run = this.turnOf(thread, session)
        const request: PendingRequest = {
          id: randomUUID(),
          kind: toolName === 'AskUserQuestion' ? 'question' : toolName === 'ExitPlanMode' ? 'plan' : 'permission',
          toolName,
          input,
          title: options.title,
          canAlways: toolName !== 'AskUserQuestion' && toolName !== 'ExitPlanMode'
        }
        const response = await this.ask(
          thread,
          run,
          request,
          options.signal,
          request.kind === 'question'
            ? 'Has a question for you.'
            : request.kind === 'plan'
              ? 'Has a plan ready for your review.'
              : `Needs permission: ${describeTool(toolName, input)}`
        )

        if (!response.allow) {
          return { behavior: 'deny', message: response.message || 'The user declined this action.' }
        }
        if (request.kind === 'question') {
          return { behavior: 'allow', updatedInput: { ...input, answers: response.answers ?? {} } }
        }
        if (request.kind === 'plan') {
          thread.permissionMode = 'acceptEdits'
          this.host.touch(thread)
          void session.query.setPermissionMode('acceptEdits').catch(() => undefined)
        }
        if (response.always && request.kind === 'permission') {
          // AIDE remembers it for the thread. The engine's own rule would cover just this one command line,
          // so the next, slightly different one asked again.
          const group = permissionGroup(toolName).key
          thread.allowed = [...new Set([...(thread.allowed ?? []), group])]
          if (group === 'edits' && thread.permissionMode === 'default') {
            thread.permissionMode = 'acceptEdits'
            void session.query.setPermissionMode('acceptEdits').catch(() => undefined)
          }
          this.host.touch(thread)
        }
        return { behavior: 'allow', updatedInput: input }
    }
  }

  /**
   * Writes the "where was I?" note for a thread: what happened and what comes
   * next, so re-entering the thread does not mean re-reading the conversation.
   */
  async recap(thread: Thread): Promise<void> {
    const items = this.host.store.loadTranscript(thread.id).slice(-40)
    if (!items.length) return
    thread.recapPending = true
    this.host.touch(thread)

    const lastAssistant = [...items].reverse().find((i) => i.kind === 'assistant')
    let summary = lastAssistant?.kind === 'assistant' ? clip(lastAssistant.text.replace(/\s+/g, ' '), 280) : ''
    let next = ''
    let title: string | undefined

    try {
      const { query } = await loadSdk()
      const activity = items
        .map((i) => {
          if (i.kind === 'user') return `DEVELOPER: ${clip(i.text, 1200)}${i.images?.length ? ` [with ${i.images.length} attached file${i.images.length === 1 ? '' : 's'}]` : ''}`
          if (i.kind === 'assistant') return `AGENT: ${clip(i.text, 1500)}`
          if (i.kind === 'tool') return `TOOL: ${describeTool(i.name, i.input)}${i.isError ? ' (failed)' : ''}`
          return `NOTE: ${clip(i.text, 300)}`
        })
        .join('\n')
      const plan = thread.plan.length
        ? thread.plan.map((p) => `- [${p.status}] ${p.content}`).join('\n')
        : '(no explicit plan)'
      const prompt = [
        `Goal of this work thread:\n${clip(thread.goal, 1500)}`,
        `Plan:\n${plan}`,
        `Files changed: ${thread.files.slice(0, 30).map((f) => f.path).join(', ') || '(none)'}`,
        `Recent activity, oldest first:\n${activity}`,
        'Write the re-entry note as JSON.'
      ].join('\n\n')

      const q = query({
        prompt,
        options: {
          model: 'haiku',
          maxTurns: 1,
          tools: [],
          settingSources: [],
          persistSession: false,
          permissionMode: 'dontAsk',
          cwd: os.tmpdir(),
          pathToClaudeCodeExecutable: this.host.claudePath(),
          systemPrompt:
            'You write re-entry notes for a developer who runs several AI coding threads at once and has ' +
            'forgotten this one. Reply with ONLY a JSON object, no code fence: ' +
            '{"title": string, "summary": string, "next": string}. ' +
            '"title": at most 6 words naming the task. ' +
            '"summary": at most 2 sentences on what has been done and the current state. ' +
            '"next": 1 sentence with the single next action, saying whether it is the developer\'s move or the agent\'s. ' +
            'Be concrete: name files, decisions and open questions. Never invent work that is not in the activity.'
        }
      })
      let text = ''
      for await (const message of q) {
        if (message.type === 'result' && message.subtype === 'success' && !message.is_error) text = message.result
      }
      const json = text.match(/\{[\s\S]*\}/)
      if (json) {
        const parsed = JSON.parse(json[0]) as { title?: string; summary?: string; next?: string }
        if (parsed.summary) summary = String(parsed.summary)
        if (parsed.next) next = String(parsed.next)
        if (parsed.title) {
          // The ticket key is shown next to the title already.
          const bare = thread.ticket
            ? String(parsed.title).replace(new RegExp(`^${thread.ticket}[\\s:.\\-–—]*`, 'i'), '')
            : String(parsed.title)
          title = clip(bare || String(parsed.title), 60)
        }
      }
    } catch {
      // Fall back to the agent's last words.
    }

    thread.recapPending = false
    if (summary) thread.recap = { summary, next, updatedAt: Date.now() }
    // A thread named after its GitHub issue keeps that name.
    const named = Boolean(thread.issue?.title) && !thread.ticket
    if (title && !thread.titleEdited && !named) thread.title = title
    this.host.touch(thread)
  }
}
