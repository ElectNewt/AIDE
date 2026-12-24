/// <reference lib="dom" />
import { contextBridge, ipcRenderer } from 'electron'

/**
 * What a plugin's own page sees of AIDE: window.aide. The page asks the thread
 * or project view it sits in, which knows what it is shown for; it reaches
 * nothing of AIDE directly. Only pages from a plugin's folder get it.
 */
if (location.protocol === 'aide-plugin:') {
  let asked = 0
  const waiting = new Map<number, { resolve(value: unknown): void; reject(error: Error): void }>()
  const ask = (method: string, ...args: unknown[]): Promise<unknown> =>
    new Promise((resolve, reject) => {
      const id = ++asked
      waiting.set(id, { resolve, reject })
      ipcRenderer.sendToHost('aide:ask', id, method, args)
    })
  ipcRenderer.on('aide:reply', (_event, id: number, ok: boolean, value: unknown) => {
    const pending = waiting.get(id)
    waiting.delete(id)
    if (!pending) return
    if (ok) pending.resolve(value)
    else pending.reject(new Error(typeof value === 'string' ? value : 'It did not work.'))
  })

  const look = (theme: unknown): void => {
    if (theme === 'dark' || theme === 'light') document.documentElement.dataset.theme = theme
  }
  const changed = new Set<(context: unknown) => void>()
  ipcRenderer.on('aide:context', (_event, context: { theme?: string } | null) => {
    look(context?.theme)
    for (const listener of changed) listener(context)
  })
  const first = ask('context')
  void first.then((context) => look((context as { theme?: string } | null)?.theme)).catch(() => undefined)

  contextBridge.exposeInMainWorld('aide', {
    /** The thread or project this page is shown for: ticket, branch, repositories and so on. */
    context: (): Promise<unknown> => ask('context'),
    /** Called when that changes, such as a ticket or a branch that came later. */
    onContext: (listener: (context: unknown) => void): void => {
      changed.add(listener)
    },
    /** Runs one of the commands the plugin names in its aide-plugin.json and gives back what it printed. */
    run: (command: string, input?: unknown): Promise<unknown> => ask('run', String(command), input),
    write: (text: string): Promise<unknown> => ask('write', String(text)),
    /** Opens a web address in your browser. */
    open: (url: string): Promise<unknown> => ask('open', String(url))
  })
}
