import type { BackgroundTask } from '../shared/types'

/**
 * The messages for one Claude Code process. Its input stays open until it is
 * closed, so the process lives on between turns, as it does in the terminal:
 * what the agent started in the background keeps running, and Claude Code can
 * start a turn of its own when that work ends.
 */
export class Inbox<T> {
  private items: T[] = []
  private wake?: () => void
  private closed = false

  push(item: T): void {
    if (this.closed) {
      return
    }
    this.items.push(item)
    this.wake?.()
  }

  close(): void {
    this.closed = true
    this.wake?.()
  }

  get isClosed(): boolean {
    return this.closed
  }

  async *[Symbol.asyncIterator](): AsyncGenerator<T> {
    for (;;) {
      const next = this.items.shift()
      if (next !== undefined) {
        yield next
        continue
      }
      if (this.closed) {
        return
      }
      await new Promise<void>((resolve) => (this.wake = resolve))
      this.wake = undefined
    }
  }
}

/** JSON with the keys of every object in order, so the same values always give the same text. */
function stable(value: unknown): string {
  return JSON.stringify(value, (_key, v: unknown) => {
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      return Object.fromEntries(Object.entries(v as Record<string, unknown>).sort(([a], [b]) => a.localeCompare(b)))
    }
    return v
  })
}

/** The part of a session's options that this module reads. */
export interface SessionShape {
  cwd?: string
  additionalDirectories?: string[]
  systemPrompt?: unknown
  settings?: unknown
  settingSources?: string[]
  agents?: unknown
  allowedTools?: string[]
  mcpServers?: Record<string, unknown>
  hooks?: Record<string, unknown>
  pathToClaudeCodeExecutable?: string
}

/**
 * What a process was started with and cannot change while it runs. When the
 * thread's next turn needs another value (a repository joined, its ticket was
 * linked), the process starts again for it and resumes the same conversation.
 * Model, effort and permission mode are left out: a running process changes those.
 */
export function sessionKey(options: SessionShape): string {
  const servers = Object.fromEntries(
    Object.entries(options.mcpServers ?? {}).map(([name, config]) => {
      // A server that runs inside AIDE holds live objects; its name stands for it.
      const type = (config as { type?: string } | undefined)?.type
      return [name, type === 'sdk' ? { type } : config]
    })
  )
  return stable({
    cwd: options.cwd,
    additionalDirectories: options.additionalDirectories ?? [],
    systemPrompt: options.systemPrompt,
    settings: options.settings,
    settingSources: options.settingSources,
    agents: options.agents,
    allowedTools: options.allowedTools ?? [],
    mcpServers: servers,
    hooks: Object.keys(options.hooks ?? {}).sort(),
    claude: options.pathToClaudeCodeExecutable
  })
}

/** Background work as Claude Code reports it, leaving out the watchers that are not work of their own. */
export function liveTasks(
  tasks: { task_id: string; task_type: string; description: string; ambient?: boolean }[]
): BackgroundTask[] {
  return tasks
    .filter((task) => !task.ambient)
    .map((task) => ({ id: task.task_id, kind: task.task_type, description: task.description }))
}

/**
 * Whether the process should start again before the next turn. Never while
 * background work runs in it: that work would stop with it.
 */
export function mustRestart(liveKey: string, nextKey: string, background: number): boolean {
  return liveKey !== nextKey && background === 0
}

/** How long a process with nothing to do stays open before it is closed. */
export const IDLE_CLOSE_MS = 30 * 60_000
