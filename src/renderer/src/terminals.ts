import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import type { AideEvent } from '../../shared/types'

/**
 * The on-screen side of each thread's terminal. The shell itself lives in the
 * main process; here one xterm per thread is kept alive, so switching threads
 * or hiding the panel never loses what was on it.
 */
interface Live {
  term: Terminal
  fit: FitAddon
  host: HTMLDivElement
  opened: boolean
  /** The shell is running and its earlier output has been replayed. */
  ready: boolean
  starting: boolean
  exited: boolean
}

const live = new Map<string, Live>()

const call = (method: string, ...args: unknown[]): Promise<unknown> => window.aide.invoke(method, ...args)

function start(threadId: string, t: Live): void {
  if (t.starting) return
  t.starting = true
  t.exited = false
  call('termOpen', threadId, t.term.cols, t.term.rows).then(
    (earlier) => {
      // Output sent while this call was in flight is part of `earlier`; from here on it arrives as events.
      if (typeof earlier === 'string' && earlier) t.term.write(earlier)
      t.ready = true
      t.starting = false
    },
    (err: unknown) => {
      const message = (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
      t.term.write(`\r\n\x1b[31m${message}\x1b[0m\r\nPress Enter to try again.\r\n`)
      t.starting = false
      t.exited = true
    }
  )
}

const cssColor = (name: string, fallback: string): string =>
  getComputedStyle(document.documentElement).getPropertyValue(name).trim() || fallback

/** The terminal's colours, taken from the page so it follows the light or dark look. */
function palette(): NonNullable<ConstructorParameters<typeof Terminal>[0]>['theme'] {
  return {
    background: cssColor('--term-bg', '#ffffff'),
    foreground: cssColor('--text', '#1f2328'),
    cursor: cssColor('--accent', '#2f6feb'),
    selectionBackground: cssColor('--select', 'rgba(47, 111, 235, 0.25)'),
    black: cssColor('--term-black', '#1f2328'),
    red: cssColor('--term-red', '#c62f2f'),
    green: cssColor('--term-green', '#1a7f37'),
    yellow: cssColor('--term-yellow', '#8a5a00'),
    blue: cssColor('--term-blue', '#0969da'),
    magenta: cssColor('--term-magenta', '#8250df'),
    cyan: cssColor('--term-cyan', '#1b7c83'),
    white: cssColor('--term-white', '#6e7781'),
    brightBlack: cssColor('--term-bright-black', '#57606a'),
    brightRed: cssColor('--term-red', '#c62f2f'),
    brightGreen: cssColor('--term-green', '#1a7f37'),
    brightYellow: cssColor('--term-yellow', '#8a5a00'),
    brightBlue: cssColor('--term-blue', '#0969da'),
    brightMagenta: cssColor('--term-magenta', '#8250df'),
    brightCyan: cssColor('--term-cyan', '#1b7c83'),
    brightWhite: cssColor('--term-bright-white', '#8c959f')
  }
}

/** Gives every open terminal the colours of the look that was just switched to. */
export function retheme(): void {
  for (const t of live.values()) t.term.options.theme = palette()
}

function create(threadId: string): Live {
  const host = document.createElement('div')
  host.className = 'terminal-host'
  const term = new Terminal({
    fontFamily: cssColor('--mono', 'monospace'),
    fontSize: 13,
    lineHeight: 1.2,
    cursorBlink: true,
    scrollback: 8000,
    theme: palette()
  })
  const fit = new FitAddon()
  term.loadAddon(fit)
  const t: Live = { term, fit, host, opened: false, ready: false, starting: false, exited: false }

  term.onData((data) => {
    if (t.exited) {
      if (data === '\r') start(threadId, t)
    } else if (t.ready) void call('termWrite', threadId, data)
  })

  term.attachCustomKeyEventHandler((e) => {
    if (e.type !== 'keydown') return true
    const ctrl = e.ctrlKey && !e.altKey && !e.metaKey
    // The app's own shortcuts for the terminal and the split view.
    if (ctrl && (e.key === '`' || e.key === '\\')) return false
    // Copy the selection instead of interrupting the shell; Ctrl+C without one still interrupts.
    if (ctrl && e.key.toLowerCase() === 'c' && (e.shiftKey || term.hasSelection())) {
      void navigator.clipboard.writeText(term.getSelection())
      term.clearSelection()
      e.preventDefault()
      return false
    }
    // Let the browser paste; xterm picks the text up from the paste event.
    if (ctrl && e.key.toLowerCase() === 'v') return false
    return true
  })

  live.set(threadId, t)
  return t
}

/** Shows the thread's terminal inside `container`, starting its shell on first use. Returns the undo. */
export function attachTerminal(threadId: string, container: HTMLElement): () => void {
  const t = live.get(threadId) ?? create(threadId)
  container.appendChild(t.host)
  if (!t.opened) {
    t.term.open(t.host)
    t.opened = true
  }
  const fitNow = (): void => {
    if (!t.host.isConnected || !container.clientHeight) return
    try {
      t.fit.fit()
    } catch {
      return
    }
    if (t.ready && !t.exited) void call('termResize', threadId, t.term.cols, t.term.rows)
  }
  fitNow()
  if (!t.ready) start(threadId, t)
  const observer = new ResizeObserver(fitNow)
  observer.observe(container)
  t.term.focus()
  return () => {
    observer.disconnect()
    t.host.remove()
  }
}

export function focusTerminal(threadId: string): void {
  live.get(threadId)?.term.focus()
}

/** Forgets the on-screen terminal of a thread, e.g. after its shell was ended on purpose. */
export function disposeTerminal(threadId: string): void {
  const t = live.get(threadId)
  if (!t) return
  live.delete(threadId)
  t.host.remove()
  t.term.dispose()
}

/** Feeds what the shell printed, or that it ended, to the thread's terminal if it is on screen. */
export function routeTerminal(event: Extract<AideEvent, { type: 'term-data' | 'term-exit' }>): void {
  const t = live.get(event.threadId)
  if (!t) return
  if (event.type === 'term-data') {
    if (t.ready) t.term.write(event.data)
    return
  }
  t.ready = false
  t.exited = true
  t.term.write(`\r\n\x1b[2m[The shell ended${event.code ? ` with code ${event.code}` : ''}. Press Enter to start a new one.]\x1b[0m\r\n`)
}
