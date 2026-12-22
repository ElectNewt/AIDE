import os from 'node:os'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { Item, ModelOption, Thread } from '../shared/types'
import { Inbox } from './session'

vi.mock('electron', () => ({ app: { getPath: () => os.tmpdir() } }))

type Message = Record<string, unknown>
type ReportedModel = { value: string; displayName: string; description: string; resolvedModel: string }

const opus = (version: string): ReportedModel[] =>
  ['default', 'opus'].map((value) => ({
    value,
    displayName: `Opus ${version}`,
    description: '',
    resolvedModel: `claude-opus-${version.replace('.', '-')}`
  }))
let reportedModels: ReportedModel[] = []

/** Stands in for a Claude Code process: it reads its input and answers each message, unless told otherwise. */
class FakeProcess {
  readonly received: string[] = []
  readonly priorities: (string | undefined)[] = []
  inputEnded = false
  private out = new Inbox<Message>()
  /** Messages that this process does not answer by itself. */
  hold = new Set<string>()

  constructor(
    prompt: AsyncIterable<{ message: { content: unknown }; priority?: string }>,
    readonly options: Record<string, unknown>
  ) {
    void (async () => {
      for await (const message of prompt) {
        const text = String(message.message.content)
        this.received.push(text)
        this.priorities.push(message.priority)
        if (!this.hold.has(text)) {
          this.answer(`Done: ${text}`)
        }
      }
      this.inputEnded = true
      this.out.close()
    })()
    ;(options.abortController as AbortController).signal.addEventListener('abort', () => this.out.close())
  }

  emit(message: Message): void {
    this.out.push(message)
  }

  answer(text: string): void {
    this.emit({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'text', text }] } })
    this.emit({ type: 'result', subtype: 'success', is_error: false, total_cost_usd: 0, result: text })
  }

  background(...descriptions: string[]): void {
    this.emit({
      type: 'system',
      subtype: 'background_tasks_changed',
      tasks: descriptions.map((description, i) => ({ task_id: `task-${i}`, task_type: 'local_bash', description }))
    })
  }

  async interrupt(): Promise<void> {
    this.emit({ type: 'result', subtype: 'error_during_execution', is_error: true, total_cost_usd: 0, errors: [] })
  }

  stopped: string[] = []
  async stopTask(id: string): Promise<void> {
    this.stopped.push(id)
  }

  async setPermissionMode(): Promise<void> {}
  async getContextUsage(): Promise<{ maxTokens: number; totalTokens: number }> {
    return { maxTokens: 0, totalTokens: 0 }
  }
  async accountInfo(): Promise<Record<string, unknown>> {
    return {}
  }
  async mcpServerStatus(): Promise<[]> {
    return []
  }
  async supportedCommands(): Promise<[]> {
    return []
  }
  private readonly models = reportedModels
  async supportedModels(): Promise<ReportedModel[]> {
    return this.models
  }

  [Symbol.asyncIterator](): AsyncIterator<Message> {
    return this.out[Symbol.asyncIterator]()
  }
}

const processes: FakeProcess[] = []

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: ({ prompt, options }: { prompt: AsyncIterable<{ message: { content: unknown } }>; options: Record<string, unknown> }) => {
    const process = new FakeProcess(prompt, options)
    processes.push(process)
    return process
  },
  createSdkMcpServer: (config: { name: string }) => ({ type: 'sdk', name: config.name, instance: {} }),
  tool: (name: string) => ({ name })
}))

const { AgentManager } = await import('./agent')

async function until(check: () => boolean, ms = 3000): Promise<void> {
  const end = Date.now() + ms
  while (!check()) {
    if (Date.now() > end) {
      throw new Error('Timed out')
    }
    await new Promise((resolve) => setTimeout(resolve, 5))
  }
}

function setup(): { agents: InstanceType<typeof AgentManager>; thread: Thread; items: Item[]; models: () => ModelOption[] } {
  const items: Item[] = []
  const thread = {
    id: 'thread-1',
    cwd: os.tmpdir(),
    repos: [],
    queue: [],
    plan: [],
    files: [],
    prs: [],
    mcp: [],
    badges: [],
    permissionMode: 'default',
    model: '',
    effort: '',
    run: 'idle',
    state: 'open',
    unread: false,
    note: '',
    goal: 'Fix the shop checkout',
    title: 'Checkout',
    titleEdited: false,
    ticket: '',
    sessionId: 'session-1',
    costUsd: 0,
    createdAt: 0,
    updatedAt: 0,
    lastViewedAt: 0
  } as unknown as Thread
  const store = {
    thread: (id: string) => (id === thread.id ? thread : undefined),
    appendItem: (_id: string, item: Item) => items.push(item),
    loadTranscript: () => [],
    save: () => undefined,
    state: { settings: { autoRecap: false }, models: [] as ModelOption[], usage: undefined }
  }
  const agents = new AgentManager({
    store: store as never,
    emit: () => undefined,
    touch: () => undefined,
    notify: () => undefined,
    claudePath: () => undefined,
    openExternal: () => undefined,
    turnEnded: () => undefined,
    reposFor: () => [],
    placeOf: () => 'Shop',
    foldersFor: () => [],
    instructionsFor: () => undefined,
    useRepo: async () => {
      throw new Error('not used')
    },
    linkTicket: async () => '',
    redirect: async () => undefined,
    adoptRepo: async () => undefined
  })
  return { agents, thread, items, models: () => store.state.models }
}

const texts = (items: Item[]): string[] => items.filter((item) => item.kind === 'assistant' || item.kind === 'notice').map((item) => (item as { text: string }).text)

describe('the Claude Code process of a thread', () => {
  beforeEach(() => {
    processes.length = 0
  })

  it('lives on between turns, as in the terminal', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'first')
    await until(() => texts(items).includes('Done: first') && thread.run === 'idle')
    agents.send(thread.id, 'second')
    await until(() => texts(items).includes('Done: second') && thread.run === 'idle')
    expect(processes).toHaveLength(1)
    expect(processes[0].received).toEqual(['first', 'second'])
    expect(processes[0].inputEnded).toBe(false)
    expect(processes[0].options.resume).toBe('session-1')
    await agents.close(thread.id)
    expect(processes[0].inputEnded).toBe(true)
  })

  it('carries a conversation on under a new session id each time its process starts again', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'one')
    await until(() => texts(items).includes('Done: one') && thread.run === 'idle')
    expect(processes[0].options).toMatchObject({ resume: 'session-1', forkSession: true })
    processes[0].emit({ type: 'system', subtype: 'init', session_id: 'session-2', model: 'claude-opus-5-5', mcp_servers: [] })
    await until(() => thread.sessionId === 'session-2')
    await agents.close(thread.id)

    agents.send(thread.id, 'two')
    await until(() => texts(items).includes('Done: two') && thread.run === 'idle')
    expect(processes[1].options).toMatchObject({ resume: 'session-2', forkSession: true })
    await agents.close(thread.id)
  })

  it('lets go of a pull request the agent closes in the turn that opened it, and keeps one closed later', async () => {
    const { agents, thread, items } = setup()
    const bash = (id: string, command: string, result: string): void => {
      processes[0].emit({ type: 'assistant', parent_tool_use_id: null, message: { content: [{ type: 'tool_use', id, name: 'Bash', input: { command } }] } })
      processes[0].emit({ type: 'user', parent_tool_use_id: null, message: { content: [{ type: 'tool_result', tool_use_id: id, content: result }] } })
    }
    agents.send(thread.id, 'ship it')
    await until(() => texts(items).includes('Done: ship it') && thread.run === 'idle')
    bash('tool-1', 'gh pr create --repo acme/shop-fork --title Fix', 'https://github.com/acme/shop-fork/pull/1')
    await until(() => thread.prs.includes('https://github.com/acme/shop-fork/pull/1'))
    bash('tool-2', 'gh pr create --repo acme/shop --title Fix', 'https://github.com/acme/shop/pull/9')
    bash('tool-3', 'gh pr close 1 --repo acme/shop-fork', '✓ Closed pull request acme/shop-fork#1 (Fix)')
    await until(() => !thread.prs.includes('https://github.com/acme/shop-fork/pull/1'))
    expect(thread.prs).toEqual(['https://github.com/acme/shop/pull/9'])
    processes[0].answer('Done')
    await until(() => texts(items).includes('Done') && thread.run === 'idle')

    agents.send(thread.id, 'close it')
    await until(() => texts(items).includes('Done: close it') && thread.run === 'idle')
    bash('tool-4', 'gh pr close 9 --repo acme/shop', '✓ Closed pull request acme/shop#9 (Fix)')
    processes[0].answer('Closed')
    await until(() => texts(items).includes('Closed') && thread.run === 'idle')
    expect(thread.prs).toEqual(['https://github.com/acme/shop/pull/9'])
    await agents.close(thread.id)
  })

  it('starts a first conversation without forking', async () => {
    const { agents, thread, items } = setup()
    thread.sessionId = undefined
    agents.send(thread.id, 'hello')
    await until(() => texts(items).includes('Done: hello') && thread.run === 'idle')
    expect(processes[0].options.resume).toBeUndefined()
    expect(processes[0].options.forkSession).toBeFalsy()
    await agents.close(thread.id)
  })

  it('keeps work in the background running after the turn, and shows the turn Claude Code starts when it ends', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'build it')
    const [process] = await (async () => {
      await until(() => processes.length === 1)
      return processes
    })()
    process.background('npm run build')
    await until(() => thread.run === 'idle' && Boolean(thread.background?.length))
    expect(thread.background).toEqual([{ id: 'task-0', kind: 'local_bash', description: 'npm run build' }])
    expect(process.inputEnded).toBe(false)

    // The build ends; Claude Code says so and starts a turn by itself.
    process.background()
    process.emit({ type: 'system', subtype: 'task_notification', task_id: 'task-0', status: 'completed', output_file: '', summary: 'Background command "npm run build" completed (exit code 0)' })
    process.emit({ type: 'stream_event', parent_tool_use_id: null, event: { type: 'message_start' } })
    await until(() => thread.run === 'working')
    process.answer('The build passed.')
    await until(() => thread.run === 'idle' && texts(items).includes('The build passed.'))
    expect(thread.background).toBeUndefined()
    expect(texts(items)).toContain('Background command "npm run build" completed (exit code 0)')
    expect(agents.isRunning(thread.id)).toBe(false)
    expect(processes).toHaveLength(1)
    await agents.close(thread.id)
  })

  it('starts again for a turn that needs other options, but not while work runs in the background', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'one')
    await until(() => texts(items).includes('Done: one') && thread.run === 'idle')
    processes[0].background('npm test')
    await until(() => Boolean(thread.background?.length))

    // Linking a ticket changes what the agent is told; the tests in the background keep the process.
    thread.ticket = 'SHOP-482'
    agents.send(thread.id, 'two')
    await until(() => texts(items).includes('Done: two') && thread.run === 'idle')
    expect(processes).toHaveLength(1)

    processes[0].background()
    await until(() => !thread.background)
    agents.send(thread.id, 'three')
    await until(() => texts(items).includes('Done: three') && thread.run === 'idle')
    expect(processes).toHaveLength(2)
    expect(processes[0].inputEnded).toBe(true)
    expect(processes[1].received).toEqual(['three'])
    expect(String((processes[1].options.systemPrompt as { append?: string }).append)).toContain('SHOP-482')
    await agents.close(thread.id)
  })

  it('tells the agent not to write code comments, which the prompt of newer models leaves out', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'one')
    await until(() => texts(items).includes('Done: one') && thread.run === 'idle')
    const append = String((processes[0].options.systemPrompt as { append?: string }).append)
    expect(append).toContain('Code comments: do not write them.')
    expect(append).toContain('remove every comment line it adds')
    await agents.close(thread.id)
  })

  it('can open the artifacts of your account, unless you switched them off', async () => {
    const artifactSwitch = async (): Promise<string | undefined> => {
      processes.length = 0
      const { agents, thread, items } = setup()
      agents.send(thread.id, 'hello')
      await until(() => texts(items).includes('Done: hello') && thread.run === 'idle')
      await agents.close(thread.id)
      return (processes[0].options.env as NodeJS.ProcessEnv).CLAUDE_CODE_ARTIFACT
    }
    try {
      vi.stubEnv('CLAUDE_CODE_ARTIFACT', undefined)
      expect(await artifactSwitch()).toBe('1')
      vi.stubEnv('CLAUDE_CODE_ARTIFACT', '0')
      expect(await artifactSwitch()).toBe('0')
    } finally {
      vi.unstubAllEnvs()
    }
  })

  it('ends only the turn on Stop; the process and its background work go on', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'warm up')
    await until(() => texts(items).includes('Done: warm up') && thread.run === 'idle')
    const [process] = processes
    process.hold.add('long job')
    process.background('dotnet build')
    agents.send(thread.id, 'long job')
    await until(() => process.received.includes('long job'))
    await agents.stop(thread.id)
    await until(() => thread.run === 'idle')
    expect(texts(items)).toContain('Stopped.')
    expect(process.inputEnded).toBe(false)
    expect(thread.background).toHaveLength(1)

    await agents.stopTask(thread.id, 'task-0')
    expect(process.stopped).toEqual(['task-0'])
    await agents.close(thread.id)
    expect(process.inputEnded).toBe(true)
    expect(thread.background).toBeUndefined()
  })

  it('gives one queued message to the running turn at once, and keeps the others for when it ends', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'warm up')
    await until(() => texts(items).includes('Done: warm up') && thread.run === 'idle')
    const [process] = processes
    process.hold.add('build the front end')
    process.hold.add('fix the review comment')
    agents.send(thread.id, 'build the front end')
    await until(() => process.received.includes('build the front end'))
    agents.send(thread.id, 'fix the review comment')
    agents.send(thread.id, 'then write the summary')
    const [urgent] = thread.queue

    agents.sendNow(thread.id, urgent.id)
    await until(() => process.received.includes('fix the review comment'))
    expect(process.priorities.at(-1)).toBe('next')
    expect(thread.queue.map((message) => message.text)).toEqual(['then write the summary'])
    expect(items.filter((item) => item.kind === 'user').map((item) => (item as { text: string }).text)).toEqual([
      'warm up',
      'build the front end',
      'fix the review comment'
    ])
    expect(thread.run).toBe('working')

    process.answer('Both done')
    await until(() => texts(items).includes('Done: then write the summary') && thread.run === 'idle')
    expect(process.received).toEqual(['warm up', 'build the front end', 'fix the review comment', 'then write the summary'])
    expect(process.priorities.at(-1)).toBeUndefined()
    await agents.close(thread.id)
  })

  it('keeps a command in the queue, because a command must start a turn of its own', async () => {
    const { agents, thread, items } = setup()
    agents.send(thread.id, 'warm up')
    await until(() => texts(items).includes('Done: warm up') && thread.run === 'idle')
    const [process] = processes
    process.hold.add('long job')
    agents.send(thread.id, 'long job')
    await until(() => process.received.includes('long job'))
    agents.send(thread.id, '/review')
    agents.sendNow(thread.id, thread.queue[0].id)
    expect(thread.queue.map((message) => message.text)).toEqual(['/review'])
    expect(process.received).toEqual(['warm up', 'long job'])
    process.answer('Long job done')
    await until(() => process.received.includes('/review') && thread.run === 'idle')
    await agents.close(thread.id)
  })

  it('sends the queue as usual when no turn runs', async () => {
    const { agents, thread, items } = setup()
    thread.queue.push({ id: 'held-1', text: 'held back' })
    agents.sendNow(thread.id, 'held-1')
    await until(() => texts(items).includes('Done: held back') && thread.run === 'idle')
    expect(processes[0].priorities).toEqual([undefined])
    expect(thread.queue).toEqual([])
    await agents.close(thread.id)
  })
})

describe('the models the account offers', () => {
  beforeEach(() => {
    processes.length = 0
    reportedModels = opus('5.5')
  })

  const opusLabel = (models: ModelOption[]): string | undefined => models.find((m) => m.value === 'opus')?.label

  it('takes the new names from the next process, when the one at start still reported the old ones', async () => {
    const { agents, thread, models } = setup()
    await agents.probeDefaults()
    expect(opusLabel(models())).toBe('Opus 5.5')
    reportedModels = opus('5.6')
    await agents.refreshSession(thread)
    expect(opusLabel(models())).toBe('Opus 5.6')
  })

  it('takes the new names when it reads the plan usage, with no thread open', async () => {
    const { agents, models } = setup()
    await agents.probeDefaults()
    reportedModels = opus('5.6')
    await agents.refreshUsage()
    expect(opusLabel(models())).toBe('Opus 5.6')
  })

  it('keeps the new names when a process from before them is asked again', async () => {
    const { agents, thread, items, models } = setup()
    agents.send(thread.id, 'hello')
    await until(() => texts(items).includes('Done: hello') && thread.run === 'idle')
    reportedModels = opus('5.6')
    await agents.probeDefaults()
    await agents.refreshSession(thread)
    expect(opusLabel(models())).toBe('Opus 5.6')
    await agents.close(thread.id)
  })

  it('keeps what the default really runs when a thread with a model of its own reads the list', async () => {
    const { agents, thread, models } = setup()
    await agents.probeDefaults()
    Object.assign(models()[0], { resolved: 'claude-haiku-5-5', effort: 'medium' })
    thread.model = 'opus'
    reportedModels = opus('5.6')
    await agents.refreshSession(thread)
    expect(models()[0]).toMatchObject({ value: 'default', resolved: 'claude-haiku-5-5', effort: 'medium' })
  })
})
