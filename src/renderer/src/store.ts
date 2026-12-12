import { create } from 'zustand'
import type {
  AccountUsage,
  AideEvent,
  Api,
  Attachment,
  Item,
  LinkGroup,
  ModelOption,
  Plugin,
  PluginKind,
  PluginPlace,
  Project,
  Repo,
  Settings,
  Skill,
  Theme,
  Thread,
  ThreadFile,
  UpdateState
} from '../../shared/types'
import { disposeTerminal, retheme, routeTerminal } from './terminals'

declare global {
  interface Window {
    aide: {
      invoke(method: string, ...args: unknown[]): Promise<unknown>
      onEvent(callback: (event: AideEvent) => void): () => void
      platform: string
    }
  }
}

/** Typed calls into the main process. */
export const api = new Proxy({} as Api, {
  get:
    (_target, method: string) =>
    (...args: unknown[]) =>
      window.aide.invoke(method, ...args)
})

export const isMac = window.aide.platform === 'darwin'

export type Dialog = 'switcher' | 'settings' | 'park' | 'delete' | 'ship' | 'update' | null

/** How the sidebar arranges threads: by who has to act, or inside the projects they belong to. */
export type Grouping = 'status' | 'tree'

const dark = window.matchMedia('(prefers-color-scheme: dark)')
let theme: Theme = 'light'

/** Puts the chosen look on the page; "system" follows the operating system, also when it changes. */
function applyTheme(next: Theme): void {
  theme = next
  const resolved = next === 'system' ? (dark.matches ? 'dark' : 'light') : next
  if (document.documentElement.dataset.theme === resolved) return
  document.documentElement.dataset.theme = resolved
  retheme()
}
dark.addEventListener('change', () => applyTheme(theme))

interface UiState {
  ready: boolean
  projects: Project[]
  repos: Repo[]
  threads: Record<string, Thread>
  settings: Settings
  /** Models this account can use, learned from the first agent run. */
  models: ModelOption[]
  /** What the Claude account has used of its plan. */
  usage: AccountUsage | null
  /** Whether there is a newer AIDE to take, for a copy that runs from its own checkout. */
  update: UpdateState | null
  /** What the integrations know about each thread, kept current by the main process. */
  links: Record<string, LinkGroup[]>
  /** Writing a new thread, in place of a thread or the overview. */
  composing: boolean
  /** The project a new thread is being written for. */
  composeIn: string | null
  /** The project whose page is on screen, in place of a thread or the overview. */
  projectPage: string | null
  grouping: Grouping
  items: Record<string, Item[]>
  stream: Record<string, string>
  /** What each thread's agent can run as "/name". */
  skills: Record<string, Skill[]>
  /** What you were typing in each thread, kept while you are elsewhere. */
  drafts: Record<string, string>
  /** The images attached to what you are writing, per thread and for the new-thread page ("new"). */
  draftImages: Record<string, Attachment[]>
  /** How many images are still being read into each of those. */
  attaching: Record<string, number>
  /** A message to scroll to and highlight, after jumping to it from search. */
  focusItem: { threadId: string; itemId: string } | null
  /** The thread that has your focus: the only one on screen, or the active pane of the split. */
  selectedId: string | null
  /** Two threads side by side, left then right. One of them is `selectedId`. */
  split: [string, string] | null
  /** What you added to AIDE yourself: tabs and side-panel sections. */
  plugins: Plugin[]
  /** The plugin tab showing in each thread; none means its conversation. */
  pluginTab: Record<string, string | null>
  /** Threads whose terminal panel is open. */
  terminals: Record<string, boolean>
  /** Whether the context panel on the right is shown. */
  showContext: boolean
  /** `/mcp` was typed in a thread: its side panel unfolds the MCP servers, filtered by what followed it. */
  mcpRequest: { threadId: string; filter: string; at: number } | null
  /** Shown when you return to a thread after a while: how long you were away. */
  reentry: { threadId: string; awayMs: number } | null
  dialog: Dialog
  /** File open in the diff viewer, and the thread it belongs to. */
  openFile: (ThreadFile & { threadId: string }) | null
  error: string | null

  init(): Promise<void>
  /** Shows a thread; in a split it replaces the pane that has your focus. */
  select(id: string | null, itemId?: string): void
  /** Opens a thread next to the one on screen. */
  openBeside(id: string): void
  /** Opens the page where a new thread is written, for the given project or the one you are in. */
  compose(projectId?: string): void
  /** Shows a project's own page. */
  openProject(projectId: string): void
  setGrouping(grouping: Grouping): void
  /** Moves your focus to a thread that is already on screen. */
  focusPane(id: string): void
  /** Closes one pane of the split; the other fills the window. */
  closePane(id: string): void
  toggleSplit(): void
  toggleTerminal(threadId: string): void
  setPluginTab(threadId: string, key: string | null): void
  /** The piece of a plugin being dragged to another place, while it is. */
  dragPiece: { key: string; place: PluginPlace; kind: PluginKind } | null
  setDragPiece(piece: { key: string; place: PluginPlace; kind: PluginKind } | null): void
  setShowContext(show: boolean): void
  /** Shows the side panel with the thread's MCP servers unfolded and filtered. */
  showMcp(threadId: string, filter: string): void
  clearMcpRequest(): void
  setDraft(threadId: string, text: string): void
  setDraftImages(owner: string, images: Attachment[]): void
  clearFocusItem(): void
  setDialog(dialog: Dialog): void
  setOpenFile(file: ThreadFile | null): void
  dismissReentry(): void
  setError(error: string | null): void
}

const REENTRY_AFTER_MS = 5 * 60 * 1000

/** What you typed and did not send, per thread and for the new-thread page. Kept across restarts. */
const DRAFTS = 'aide.drafts'
function savedDrafts(): Record<string, string> {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFTS) ?? '{}') as unknown
    return saved && typeof saved === 'object' ? (saved as Record<string, string>) : {}
  } catch {
    return {}
  }
}
/** The images attached to it. The files are kept by the main process; this is the list of them. */
const DRAFT_IMAGES = 'aide.draftImages'
function savedDraftImages(): Record<string, Attachment[]> {
  try {
    const saved = JSON.parse(localStorage.getItem(DRAFT_IMAGES) ?? '{}') as unknown
    if (!saved || typeof saved !== 'object') return {}
    return Object.fromEntries(Object.entries(saved as Record<string, unknown>).filter(([, images]) => Array.isArray(images))) as Record<string, Attachment[]>
  } catch {
    return {}
  }
}
let draftTimer: ReturnType<typeof setTimeout> | undefined
function keepDrafts(): void {
  clearTimeout(draftTimer)
  draftTimer = undefined
  const { drafts, draftImages, threads } = useStore.getState()
  // Text for a thread that was deleted goes with it. Before the threads have loaded, nothing is dropped.
  const live = new Set(Object.keys(threads))
  const stays = (id: string): boolean => !live.size || live.has(id) || !/^[0-9a-f-]{36}$/.test(id)
  const kept = Object.entries(drafts).filter(([id, text]) => text.trim() && stays(id))
  if (kept.length) localStorage.setItem(DRAFTS, JSON.stringify(Object.fromEntries(kept)))
  else localStorage.removeItem(DRAFTS)
  const images = Object.entries(draftImages).filter(([id, list]) => list.length && stays(id))
  if (images.length) localStorage.setItem(DRAFT_IMAGES, JSON.stringify(Object.fromEntries(images)))
  else localStorage.removeItem(DRAFT_IMAGES)
}
// Closing the window must not cost the last few keystrokes.
window.addEventListener('pagehide', keepDrafts)

/** The threads on screen, the one with your focus first. */
let initialised = false

function onScreen(state: Pick<UiState, 'selectedId' | 'split'>): string[] {
  return [...new Set([state.selectedId, ...(state.split ?? [])].filter((id): id is string => Boolean(id)))]
}

/** Tells the main process what is on screen, so it marks it seen and does not notify about it. */
function syncVisible(state: Pick<UiState, 'selectedId' | 'split'>): void {
  void api.setVisible(onScreen(state)).catch(() => undefined)
}

/** When each thread's skills and MCP servers were last read, so switching back and forth does not re-read them. */
const probedAt = new Map<string, number>()

export const useStore = create<UiState>((set, get) => ({
  ready: false,
  projects: [],
  repos: [],
  threads: {},
  settings: {
    autoRecap: true,
    theme: 'light',
    notifications: true,
    editorCommand: 'code',
    defaultPermissionMode: 'bypassPermissions',
    defaultModel: 'opus',
    defaultEffort: '',
    terminalShell: '',
    branchPrefix: 'aide/',
    jira: { enabled: false, baseUrl: '', auth: 'cloud', email: '', hasToken: false },
    github: { enabled: false, hasToken: false },
    plugins: { folders: [], off: [], layout: {} }
  },
  plugins: [],
  pluginTab: {},
  dragPiece: null,
  models: [],
  usage: null,
  update: null,
  links: {},
  composing: false,
  composeIn: null,
  projectPage: null,
  grouping: localStorage.getItem('aide.grouping') === 'status' ? 'status' : 'tree',
  items: {},
  stream: {},
  skills: {},
  drafts: savedDrafts(),
  draftImages: savedDraftImages(),
  attaching: {},
  focusItem: null,
  selectedId: null,
  split: null,
  terminals: {},
  showContext: localStorage.getItem('aide.context') !== 'hidden',
  reentry: null,
  dialog: null,
  openFile: null,
  mcpRequest: null,
  error: null,

  async init() {
    // Once only: a second subscription would deliver every event twice.
    if (initialised) return
    initialised = true
    const state = await api.getState()
    applyTheme(state.settings.theme)
    set({
      ready: true,
      projects: state.projects,
      repos: state.repos ?? [],
      settings: state.settings,
      models: state.models,
      plugins: state.plugins ?? [],
      usage: state.usage ?? null,
      update: state.update ?? null,
      threads: Object.fromEntries(state.threads.map((t) => [t.id, t]))
    })
    window.aide.onEvent((event) => {
      switch (event.type) {
        case 'thread': {
          set((s) => ({ threads: { ...s.threads, [event.thread.id]: event.thread } }))
          // Looking straight at it counts as having seen it.
          if (onScreen(get()).includes(event.thread.id) && event.thread.unread && event.thread.run !== 'blocked' && document.hasFocus()) {
            syncVisible(get())
          }
          break
        }
        case 'term-data':
        case 'term-exit':
          routeTerminal(event)
          break
        case 'thread-removed':
          set((s) => {
            const threads = { ...s.threads }
            delete threads[event.id]
            // In a split, the remaining pane takes over.
            const stays = s.split?.includes(event.id) ? s.split.find((id) => id !== event.id) ?? null : undefined
            const links = { ...s.links }
            delete links[event.id]
            return {
              threads,
              links,
              split: stays === undefined ? s.split : null,
              selectedId: stays !== undefined ? stays : s.selectedId === event.id ? null : s.selectedId,
              openFile: s.openFile?.threadId === event.id ? null : s.openFile
            }
          })
          disposeTerminal(event.id)
          syncVisible(get())
          break
        case 'projects':
          set({ projects: event.projects, repos: event.repos })
          break
        case 'settings':
          applyTheme(event.settings.theme)
          set({ settings: event.settings })
          break
        case 'models':
          set({ models: event.models })
          break
        case 'plugins':
          set({ plugins: event.plugins })
          break
        case 'update':
          set({ update: event.update })
          break
        case 'usage':
          set({ usage: event.usage })
          break
        case 'links':
          set((s) => ({ links: { ...s.links, [event.threadId]: event.groups } }))
          break
        case 'skills':
          set((s) => ({ skills: { ...s.skills, [event.threadId]: event.skills } }))
          break
        case 'item':
          set((s) => {
            const list = s.items[event.threadId]
            if (!list) return s // Not loaded yet; the transcript fetch will include it.
            const index = list.findIndex((i) => i.id === event.item.id)
            const next = index >= 0 ? list.map((i, n) => (n === index ? event.item : i)) : [...list, event.item]
            return { items: { ...s.items, [event.threadId]: next } }
          })
          break
        case 'stream':
          set((s) => ({ stream: { ...s.stream, [event.threadId]: event.text } }))
          break
        case 'focus-thread':
          get().select(event.id)
          break
      }
    })
    window.addEventListener('focus', () => {
      const state = get()
      if (onScreen(state).some((id) => state.threads[id]?.unread)) syncVisible(state)
    })
  },

  select(id, itemId) {
    const { threads, items, selectedId, split, openFile } = get()
    const focusItem = id && itemId ? { threadId: id, itemId } : null
    // Arriving at a message means showing the conversation, not a diff that happens to be open there.
    const keepFile = openFile && !(focusItem && openFile.threadId === id) ? openFile : null
    if (id && (id === selectedId || split?.includes(id))) {
      // Already on screen: just move there.
      set({ selectedId: id, composing: false, projectPage: null, dialog: null, focusItem, openFile: keepFile })
      syncVisible(get())
      return
    }
    const thread = id ? threads[id] : undefined
    const awayMs = thread ? Date.now() - thread.lastViewedAt : 0
    set({
      selectedId: thread ? id : null,
      composing: false,
      projectPage: null,
      // In a split, the new thread takes the place of the pane you were in.
      split: thread && id && split ? (split.map((pane) => (pane === selectedId ? id : pane)) as [string, string]) : null,
      dialog: null,
      openFile: keepFile && thread && keepFile.threadId !== selectedId ? keepFile : null,
      focusItem: thread ? focusItem : null,
      reentry: thread && awayMs > REENTRY_AFTER_MS && thread.recap ? { threadId: thread.id, awayMs } : null
    })
    syncVisible(get())
    // Learn the thread's skills and the state of its MCP servers; a running turn reports them itself.
    if (thread && thread.run === 'idle' && Date.now() - (probedAt.get(thread.id) ?? 0) > 60_000) {
      probedAt.set(thread.id, Date.now())
      void api.refreshSession(thread.id).catch(() => undefined)
    }
    if (thread && !items[thread.id]) {
      void api.getTranscript(thread.id).then((list) => set((s) => ({ items: { ...s.items, [thread.id]: list } })))
    }
  },

  compose(projectId) {
    const { selectedId, threads, projectPage, composeIn } = get()
    // In the project you are looking at, unless one is named.
    const where = projectId ?? (selectedId ? threads[selectedId]?.projectId : undefined) ?? projectPage ?? composeIn
    set({ composing: true, composeIn: where ?? null, selectedId: null, split: null, dialog: null, openFile: null, focusItem: null, reentry: null })
    syncVisible(get())
  },

  openProject(projectId) {
    set({ projectPage: projectId, composing: false, selectedId: null, split: null, dialog: null, openFile: null, focusItem: null, reentry: null })
    syncVisible(get())
  },

  setGrouping(grouping) {
    localStorage.setItem('aide.grouping', grouping)
    set({ grouping })
  },

  openBeside(id) {
    const { selectedId, split, threads, select } = get()
    if (!threads[id]) return
    if (!selectedId || id === selectedId || split?.includes(id)) return select(id)
    if (split) {
      // Already two on screen: the new one takes the pane you are not in.
      set({ selectedId: split[0] === selectedId ? split[1] : split[0] })
      return select(id)
    }
    // Select it first so it loads like any thread, then put the two side by side.
    select(id)
    set({ split: [selectedId, id] })
    syncVisible(get())
  },

  focusPane(id) {
    const { selectedId, split } = get()
    if (id === selectedId || !split?.includes(id)) return
    set({ selectedId: id })
    syncVisible(get())
  },

  closePane(id) {
    const { split, openFile } = get()
    if (!split?.includes(id)) return
    const stays = split[0] === id ? split[1] : split[0]
    set({ split: null, selectedId: stays, openFile: openFile?.threadId === id ? null : openFile })
    syncVisible(get())
  },

  toggleSplit() {
    const { split, selectedId, threads, closePane, openBeside } = get()
    if (split) {
      // Keep the pane you are in.
      closePane(split[0] === selectedId ? split[1] : split[0])
      return
    }
    if (!selectedId) return
    const other = Object.values(threads)
      .filter((t) => t.id !== selectedId && t.state !== 'done')
      .sort((a, b) => b.updatedAt - a.updatedAt)[0]
    if (other) openBeside(other.id)
    else set({ error: 'There is no other open thread to put beside this one.' })
  },

  toggleTerminal(threadId) {
    set((s) => ({ terminals: { ...s.terminals, [threadId]: !s.terminals[threadId] } }))
  },

  setShowContext(showContext) {
    localStorage.setItem('aide.context', showContext ? 'shown' : 'hidden')
    set({ showContext })
  },

  showMcp(threadId, filter) {
    // The side panel shows the thread that has your focus; in a split, that is the pane you typed in.
    if (get().selectedId !== threadId) {
      get().focusPane(threadId)
    }
    get().setShowContext(true)
    set({ mcpRequest: { threadId, filter, at: Date.now() } })
  },
  clearMcpRequest() {
    set({ mcpRequest: null })
  },

  setDraft(threadId, text) {
    set((s) => ({ drafts: { ...s.drafts, [threadId]: text } }))
    draftTimer ??= setTimeout(keepDrafts, 400)
  },
  setDraftImages(owner, images) {
    set((s) => ({ draftImages: { ...s.draftImages, [owner]: images } }))
    draftTimer ??= setTimeout(keepDrafts, 400)
  },
  clearFocusItem() {
    set({ focusItem: null })
  },
  setDialog(dialog) {
    set({ dialog })
  },
  setPluginTab(threadId, key) {
    set((s) => ({ pluginTab: { ...s.pluginTab, [threadId]: key } }))
  },
  setDragPiece(piece) {
    // An embedded page swallows the drag, so the pages stand aside while a piece is carried over them.
    document.body.classList.toggle('dragging-piece', Boolean(piece))
    set({ dragPiece: piece })
  },
  setOpenFile(file) {
    const { selectedId } = get()
    set({ openFile: file && selectedId ? { ...file, threadId: selectedId } : null })
  },
  dismissReentry() {
    set({ reentry: null })
  },
  setError(error) {
    set({ error })
  }
}))

/** Runs an API call and surfaces a failure in the UI instead of losing it. */
export function errorText(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}

export async function attempt<T>(work: Promise<T>): Promise<T | undefined> {
  try {
    return await work
  } catch (err) {
    useStore.getState().setError(errorText(err))
    return undefined
  }
}
