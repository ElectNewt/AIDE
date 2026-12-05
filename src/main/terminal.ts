import fs from 'node:fs'
import path from 'node:path'
import type { IPty } from 'node-pty'
import type { AideEvent } from '../shared/types'

type Pty = typeof import('node-pty')
let lib: Promise<Pty> | undefined
// A native module: load it on first use, so the app still starts if it cannot be loaded.
const loadPty = (): Promise<Pty> => (lib ??= import('node-pty'))

interface Session {
  pty: IPty
  /** The tail of everything the shell printed, replayed when the terminal is shown again. */
  buffer: string
  /** Output not yet sent to the window; sent in small batches. */
  pending: string
  timer?: NodeJS.Timeout
}

const KEEP = 400_000

function onPath(exe: string): boolean {
  return (process.env.PATH ?? '')
    .split(path.delimiter)
    .some((dir) => dir && fs.existsSync(path.join(dir, exe)))
}

/** The shell to run: the one from Settings, else PowerShell on Windows and your login shell elsewhere. */
function shellFor(setting: string): { file: string; args: string[] } {
  const custom = setting.trim()
  if (custom) {
    const [file, ...args] = custom.match(/"[^"]+"|\S+/g)?.map((part) => part.replace(/^"|"$/g, '')) ?? [custom]
    return { file, args }
  }
  if (process.platform === 'win32') {
    return { file: onPath('pwsh.exe') ? 'pwsh.exe' : 'powershell.exe', args: ['-NoLogo'] }
  }
  return { file: process.env.SHELL || '/bin/zsh', args: ['-l'] }
}

/**
 * One real shell per thread, started in the thread's working folder. It keeps
 * running while you look at other threads, like the agent does.
 */
export class Terminals {
  private sessions = new Map<string, Session>()

  constructor(
    private emit: (event: AideEvent) => void,
    private shell: () => string
  ) {}

  has(threadId: string): boolean {
    return this.sessions.has(threadId)
  }

  /** Starts the thread's shell if it is not running, and returns what it has printed so far. */
  async open(threadId: string, cwd: string, cols: number, rows: number): Promise<string> {
    const existing = this.sessions.get(threadId)
    if (existing) {
      this.flush(threadId, existing)
      return existing.buffer
    }
    const { spawn } = await loadPty()
    const { file, args } = shellFor(this.shell())
    const env: Record<string, string> = {}
    for (const [key, value] of Object.entries(process.env)) {
      // Leave out what only concerns this app's own process.
      if (value !== undefined && !key.startsWith('ELECTRON_') && key !== 'AIDE_USER_DATA') env[key] = value
    }
    env.TERM = 'xterm-256color'
    env.COLORTERM = 'truecolor'
    let pty: IPty
    try {
      pty = spawn(file, args, {
        name: 'xterm-256color',
        cols: Math.max(20, Math.round(cols) || 80),
        rows: Math.max(5, Math.round(rows) || 24),
        cwd: fs.existsSync(cwd) ? cwd : process.cwd(),
        env
      })
    } catch (err) {
      throw new Error(`Could not start "${file}": ${err instanceof Error ? err.message : String(err)}`)
    }
    const session: Session = { pty, buffer: '', pending: '' }
    this.sessions.set(threadId, session)
    pty.onData((data) => {
      session.buffer = (session.buffer + data).slice(-KEEP)
      session.pending += data
      session.timer ??= setTimeout(() => this.flush(threadId, session), 8)
    })
    pty.onExit(({ exitCode }) => {
      this.flush(threadId, session)
      // A newer shell may have replaced this one already.
      if (this.sessions.get(threadId) === session) this.sessions.delete(threadId)
      this.emit({ type: 'term-exit', threadId, code: exitCode })
    })
    return ''
  }

  private flush(threadId: string, session: Session): void {
    clearTimeout(session.timer)
    session.timer = undefined
    if (!session.pending) return
    const data = session.pending
    session.pending = ''
    this.emit({ type: 'term-data', threadId, data })
  }

  write(threadId: string, data: string): void {
    this.sessions.get(threadId)?.pty.write(data)
  }

  resize(threadId: string, cols: number, rows: number): void {
    const session = this.sessions.get(threadId)
    if (!session || !(cols >= 2) || !(rows >= 1)) return
    try {
      session.pty.resize(Math.round(cols), Math.round(rows))
    } catch {
      // The shell exited between the check and the call.
    }
  }

  /** Ends the thread's shell. Returns whether there was one. */
  close(threadId: string): boolean {
    const session = this.sessions.get(threadId)
    if (!session) return false
    this.sessions.delete(threadId)
    clearTimeout(session.timer)
    try {
      session.pty.kill()
    } catch {
      // Already gone.
    }
    return true
  }

  closeAll(): void {
    for (const threadId of [...this.sessions.keys()]) this.close(threadId)
  }
}
