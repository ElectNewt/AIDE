import { useEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import type { PlaceRef, PlacedPiece, Plugin, PluginKind, PluginPlace, Project, Thread } from '../../../shared/types'
import { draftWith, givenAddress, landsAfter, movedLayout, PLUGIN_SCHEME, pieceAddress, pieceKey, piecesFor, pluginNeeds } from '../../../shared/types'
import { api, attempt, useStore } from '../store'
import { Icon } from './icons'

/** Where a piece of a plugin is shown: in a thread, or on the page of a project or sub-project. */
export type Place = { thread: Thread; project?: undefined } | { project: Project; thread?: undefined }

const refOf = (at: Place): PlaceRef => (at.thread ? { threadId: at.thread.id } : { projectId: at.project.id })

/**
 * The pieces of one kind your plugins add here, in the order they show: the
 * pages of this thread or project, or its sections.
 */
export function usePieces(at: Place, kind: PluginKind): PlacedPiece[] {
  const plugins = useStore((s) => s.plugins)
  const projects = useStore((s) => s.projects)
  const settings = useStore((s) => s.settings)
  const projectId = at.thread ? at.thread.projectId : at.project.id
  const place = at.thread ? 'thread' : 'project'
  return useMemo(() => piecesFor(plugins, projects, settings, projectId, place, kind), [plugins, projects, settings, projectId, place, kind])
}

async function writeMessage(at: Place, text: string): Promise<void> {
  if (!at.thread) throw new Error('Only a thread has a message box.')
  const { id } = at.thread
  const state = useStore.getState()
  state.setDraft(id, draftWith(state.drafts[id] ?? '', text))
  state.setOpenFile(null)
  state.setPluginTab(id, null)
  setTimeout(() => document.querySelector<HTMLTextAreaElement>(`[data-thread="${id}"] .composer textarea`)?.focus(), 0)
}

/** What a dragged piece is carried as. Not plain text, so it cannot be dropped into what you are typing. */
const CARRIED = 'application/x-aide-piece'

/**
 * What makes a piece something you pick up and put somewhere else: on its tab,
 * or on the heading of its section.
 */
export function dragHandle(entry: PlacedPiece): { draggable: true; onDragStart(event: React.DragEvent): void; onDragEnd(): void } {
  return {
    draggable: true,
    onDragStart(event) {
      event.dataTransfer.setData(CARRIED, entry.key)
      event.dataTransfer.effectAllowed = 'move'
      // Once the drag has begun: the places to drop appear then, and changing the page while it begins makes the drag stop.
      setTimeout(() => useStore.getState().setDragPiece({ key: entry.key, place: entry.piece.place, kind: entry.piece.kind }), 0)
    },
    onDragEnd() {
      // After the same wait, so that a drag let go at once does not leave the places to drop behind.
      setTimeout(() => useStore.getState().setDragPiece(null), 0)
    }
  }
}

/**
 * A place a dragged piece can be dropped: on another piece, to sit in front
 * of it or take its place, or at the end of a spot. Only pieces of the same
 * kind are taken, and only where dropping would change something.
 */
export function useDrop(
  all: PlacedPiece[],
  spot: string,
  target: string | null
): { taking: boolean; over: boolean; after: boolean; handlers: { onDragOver(event: React.DragEvent): void; onDragLeave(event: React.DragEvent): void; onDrop(event: React.DragEvent): void } } {
  const drag = useStore((s) => s.dragPiece)
  const [over, setOver] = useState(false)
  // A piece of another kind is not among these, so there is nothing to remember for it here.
  const layout = drag ? movedLayout(all, drag.key, spot, target) : null
  const taking = Boolean(layout)
  useEffect(() => {
    if (!taking) setOver(false)
  }, [taking])
  return {
    taking,
    over: taking && over,
    after: Boolean(drag && target && landsAfter(all, drag.key, target)),
    handlers: {
      onDragOver(event) {
        if (!taking) return
        event.preventDefault()
        event.dataTransfer.dropEffect = 'move'
        setOver(true)
      },
      onDragLeave(event) {
        if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setOver(false)
      },
      onDrop(event) {
        if (!layout) return
        event.preventDefault()
        setOver(false)
        useStore.getState().setDragPiece(null)
        void attempt(api.setPluginLayout(layout))
      }
    }
  }
}

/** The end of a spot, shown while a section is dragged: drop it here and it sits last at this spot. */
export function DropSlot({ all, spot }: { all: PlacedPiece[]; spot: string }): React.JSX.Element | null {
  const drop = useDrop(all, spot, null)
  if (!drop.taking) return null
  return <div className={`drop-slot ${drop.over ? 'over' : ''}`} {...drop.handlers} />
}

function PluginTab({ entry, tabs, active, onPick }: { entry: PlacedPiece; tabs: PlacedPiece[]; active: boolean; onPick(): void }): React.JSX.Element {
  const drop = useDrop(tabs, '', entry.key)
  return (
    <button
      role="tab"
      aria-selected={active}
      className={`thread-tab ${active ? 'on' : ''} ${drop.over ? (drop.after ? 'drop-after' : 'drop-before') : ''}`}
      title={`${entry.plugin.name}: ${entry.piece.title}${tabs.length > 1 ? '. Drag it to put it somewhere else among the tabs.' : ''}`}
      onClick={onPick}
      {...(tabs.length > 1 ? dragHandle(entry) : {})}
      {...drop.handlers}
    >
      {entry.piece.title}
    </button>
  )
}

/**
 * The view's own content first, then the pages your plugins add. Shown only
 * where a plugin adds a page. The page that shows puts its few actions at the
 * far end.
 */
export function TabStrip({
  first,
  tabs,
  active,
  onPick,
  actions
}: {
  /** What the first tab is called: the thread's conversation, the project itself. */
  first: string
  tabs: PlacedPiece[]
  active: string | null | undefined
  onPick(key: string | null): void
  actions?(slot: HTMLElement | null): void
}): React.JSX.Element {
  return (
    <div className="thread-tabs" role="tablist">
      <button role="tab" aria-selected={active === null} className={`thread-tab ${active === null ? 'on' : ''}`} onClick={() => onPick(null)}>
        {first}
      </button>
      {tabs.map((entry) => (
        <PluginTab key={entry.key} entry={entry} tabs={tabs} active={active === entry.key} onPick={() => onPick(entry.key)} />
      ))}
      <span className="grow" />
      <span className="thread-tab-actions" ref={actions} />
    </div>
  )
}

/** The part of Electron's embedded page this needs. */
interface PageView extends HTMLElement {
  src: string
  reload(): void
  goBack(): void
  canGoBack(): boolean
  getURL(): string
  send(channel: string, ...args: unknown[]): void
  insertCSS(css: string): Promise<string>
}

const plain = (error: unknown): string => (error instanceof Error ? error.message : String(error)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

/**
 * What a piece shows, where it shows a page. A plugin's own page is a part of
 * AIDE: it has AIDE's look, is told what it is shown for, and can run the
 * plugin's commands. A web address shows that site, with storage of its own
 * per plugin so you sign in once. Neither has a browser's bar.
 */
function usePluginView(
  at: Place,
  entry: PlacedPiece,
  className: string
): { element: React.JSX.Element; own: boolean; loading: boolean; failed: string; canBack: boolean; back(): void; again(): void; current(): string } {
  const view = useRef<PageView>(null)
  const own = Boolean(entry.piece.page)
  const address = (): string => pieceAddress(entry.plugin, entry.piece, at, useStore.getState().projects)
  // Worked out when it opens. Loading it again works it out anew, for a ticket or branch that came later.
  const [start] = useState(address)
  const [loading, setLoading] = useState(true)
  const [ready, setReady] = useState(false)
  const [failed, setFailed] = useState('')
  const [canBack, setCanBack] = useState(false)
  const place = useRef(at)
  place.current = at

  useEffect(() => {
    const page = view.current
    if (!page) return
    const history = (): void => {
      try {
        setCanBack(page.canGoBack())
      } catch {
        // The page is not there yet.
      }
    }
    const began = (): void => {
      setLoading(true)
      setFailed('')
    }
    const ended = (): void => {
      setLoading(false)
      history()
    }
    const there = (): void => {
      setReady(true)
      // The plugin's style sheet for a web page, again on every page load: it hides what is not needed in AIDE.
      const css = entry.piece.css
      if (css && !own) {
        void page.insertCSS(css).catch(() => undefined)
      }
    }
    const broke = (event: Event): void => {
      const error = event as Event & { errorCode?: number; errorDescription?: string; isMainFrame?: boolean }
      // -3 is a load that was replaced by another one, not a failure.
      if (error.isMainFrame && error.errorCode !== -3) setFailed(error.errorDescription || 'The page could not be loaded.')
    }
    // A plugin's own page asks for what it is shown for, or to run one of its plugin's commands.
    const asked = (event: Event): void => {
      const { channel, args } = event as Event & { channel?: string; args?: unknown[] }
      if (!own || channel !== 'aide:ask' || !page.getURL().startsWith(`${PLUGIN_SCHEME}://${entry.plugin.id}/`)) return
      const [id, method, given] = (args ?? []) as [number, string, unknown[]]
      const input = Array.isArray(given) ? given : []
      const where = refOf(place.current)
      const work: Promise<unknown> =
        method === 'context'
          ? api.pluginContext(where)
          : method === 'run'
            ? api.pluginRun(entry.plugin.id, String(input[0]), input[1], where)
            : method === 'open'
              ? api.openExternal(String(input[0]))
              : method === 'write'
                ? writeMessage(place.current, String(input[0]))
                : Promise.reject(new Error(`AIDE has no "${method}" for a plugin.`))
      work.then(
        (value) => page.send('aide:reply', id, true, value),
        (error: unknown) => page.send('aide:reply', id, false, plain(error))
      )
    }
    page.addEventListener('did-navigate', history)
    page.addEventListener('did-navigate-in-page', history)
    page.addEventListener('did-start-loading', began)
    page.addEventListener('did-stop-loading', ended)
    page.addEventListener('did-fail-load', broke)
    page.addEventListener('dom-ready', there)
    page.addEventListener('ipc-message', asked)
    return () => {
      page.removeEventListener('did-navigate', history)
      page.removeEventListener('did-navigate-in-page', history)
      page.removeEventListener('did-start-loading', began)
      page.removeEventListener('did-stop-loading', ended)
      page.removeEventListener('did-fail-load', broke)
      page.removeEventListener('dom-ready', there)
      page.removeEventListener('ipc-message', asked)
    }
  }, [own, entry.plugin.id, entry.piece.css])

  // Tell the plugin's page when what it is shown for changes: a ticket, a branch, the look.
  const theme = useStore((s) => s.settings.theme)
  const facts = at.thread
    ? [at.thread.ticket, at.thread.ticketTitle, at.thread.title, at.thread.state, at.thread.repos.map((repo) => `${repo.name}:${repo.branch ?? ''}`).join(',')].join('|')
    : [at.project.ticket, at.project.ticketTitle, at.project.ticketStatus, at.project.name].join('|')
  const told = useRef('')
  useEffect(() => {
    const now = `${facts}|${theme}`
    if (!own || !ready) return
    // The page asked for its context itself when it loaded; only what changes after that is sent.
    if (!told.current) return void (told.current = now)
    if (told.current === now) return
    told.current = now
    void api.pluginContext(refOf(place.current)).then(
      (context) => view.current?.send('aide:context', context),
      () => undefined
    )
  }, [own, ready, facts, theme])

  return {
    element: <webview ref={view as never} className={className} src={start} partition={`persist:plugin-${entry.plugin.id}`} {...({ allowpopups: 'true' } as object)} />,
    own,
    loading,
    failed,
    canBack,
    back: () => view.current?.goBack(),
    again: () => {
      const page = view.current
      if (!page) return
      // Its own page loads as it is now on disk; a web address starts from its address, filled in afresh.
      if (own) page.reload()
      else page.src = address()
    },
    current: () => view.current?.getURL() || start
  }
}

/**
 * What a plugin still needs before it can work, in place of the piece that
 * cannot work without it: what is missing, and what to do about it.
 */
export function PluginNeeds({ plugin }: { plugin: Plugin }): React.JSX.Element {
  const [checking, setChecking] = useState(false)
  const again = (): void => {
    setChecking(true)
    void attempt(api.checkPlugins(plugin.id)).finally(() => setChecking(false))
  }
  return (
    <div className="plugin-needs">
      {pluginNeeds(plugin).map((check) => (
        <div key={check.command} className="plugin-need">
          <b>{check.title}</b>
          {check.fix && <span>{check.fix}</span>}
          {check.said && <span className="muted small mono">{check.said}</span>}
        </div>
      ))}
      <button className="btn small" disabled={checking} onClick={again}>
        {checking ? 'Checking…' : 'Check again'}
      </button>
    </div>
  )
}

/** A plugin's checks, each with how it stands: for where you look after your plugins. */
export function PluginChecks({ plugin }: { plugin: Plugin }): React.JSX.Element | null {
  const [checking, setChecking] = useState(false)
  if (!plugin.checks.length || plugin.error) return null
  const again = (): void => {
    setChecking(true)
    void attempt(api.checkPlugins(plugin.id)).finally(() => setChecking(false))
  }
  return (
    <div className="plugin-checks">
      <span className="plugin-place-name">Needs</span>
      {plugin.checks.map((check) => (
        <div key={check.command} className={`plugin-check ${check.ok === false ? 'missing' : check.ok ? 'ok' : ''}`}>
          <span className="plugin-check-mark">{check.ok === false ? '✕' : check.ok ? '✓' : '·'}</span>
          <span>
            {check.title}
            {check.ok === false && check.fix && <span className="plugin-check-fix"> — {check.fix}</span>}
            {check.ok === false && check.said && <span className="muted small mono plugin-check-said">{check.said}</span>}
          </span>
        </div>
      ))}
      <button className="link small" disabled={checking} onClick={again}>
        {checking ? 'Checking…' : 'Check again'}
      </button>
    </div>
  )
}

/** A page a plugin adds as a tab: the whole space of the thread or project is its own. */
function PluginPage(props: { at: Place; entry: PlacedPiece; shown: boolean; slot: HTMLElement | null }): React.JSX.Element {
  // A plugin that lacks something it needs says so where its page would be; the page loads once that is there.
  if (pluginNeeds(props.entry.plugin).length) {
    return (
      <div className={`plugin-page ${props.shown ? '' : 'away'}`}>
        <div className="plugin-needs-page">
          <h3>{props.entry.piece.title} is not ready yet</h3>
          <PluginNeeds plugin={props.entry.plugin} />
        </div>
      </div>
    )
  }
  if (props.entry.piece.ask) {
    return <AskedPage {...props} />
  }
  return <PluginPageView {...props} />
}

/**
 * A web page whose address you give for each project. Until there is one, the
 * tab asks for it; once there is, it shows that page, with a way to change it.
 */
function AskedPage(props: { at: Place; entry: PlacedPiece; shown: boolean; slot: HTMLElement | null }): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const [changing, setChanging] = useState(false)
  const address = pieceAddress(props.entry.plugin, props.entry.piece, props.at, projects)
  if (!address || changing) {
    return (
      <div className={`plugin-page ${props.shown ? '' : 'away'}`}>
        <AskAddress at={props.at} entry={props.entry} onDone={address ? () => setChanging(false) : undefined} />
      </div>
    )
  }
  // A new address is a new page: it loads from the start.
  return <PluginPageView key={address} {...props} onChange={() => setChanging(true)} />
}

/** Asks for the web address a page shows for this project, and for the projects inside it. */
function AskAddress({ at, entry, onDone }: { at: Place; entry: PlacedPiece; onDone?(): void }): React.JSX.Element {
  const projects = useStore((s) => s.projects)
  const projectId = at.thread ? at.thread.projectId : at.project.id
  const project = projects.find((known) => known.id === projectId)
  const given = givenAddress(projects, projectId, entry.key)
  const [value, setValue] = useState(given.address)
  const [busy, setBusy] = useState(false)
  const typed = value.trim()
  const fits = /^https?:\/\/\S+$/i.test(typed)
  const save = (address: string): void => {
    setBusy(true)
    void attempt(api.updateProject(projectId, { config: { pageAddresses: { [entry.key]: address } } })).then(() => {
      setBusy(false)
      onDone?.()
    })
  }
  const inherited = given.from && given.from.id !== projectId
  return (
    <div className="plugin-needs-page plugin-ask">
      <h3>{entry.piece.title}</h3>
      <p className="muted">{entry.piece.ask}</p>
      <form
        className="plugin-ask-row"
        onSubmit={(event) => {
          event.preventDefault()
          if (fits && !busy) {
            save(typed)
          }
        }}
      >
        <input
          className="input"
          autoFocus
          value={value}
          disabled={busy}
          placeholder="https://…"
          onChange={(event) => setValue(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Escape' && onDone) {
              event.stopPropagation()
              onDone()
            }
          }}
        />
        <button className="btn primary small" type="submit" disabled={!fits || busy}>
          Show it here
        </button>
        {onDone && (
          <button className="btn small" type="button" disabled={busy} onClick={onDone}>
            Cancel
          </button>
        )}
      </form>
      <p className="muted small">
        For {project?.name ?? 'this project'} and the projects inside it.
        {inherited && ` Now it shows the one of ${given.from?.name}.`}
      </p>
      {given.address && !inherited && (
        <button className="link small" disabled={busy} onClick={() => save('')}>
          Show nothing here
        </button>
      )}
    </div>
  )
}

function PluginPageView({
  at,
  entry,
  shown,
  slot,
  onChange
}: {
  at: Place
  entry: PlacedPiece
  shown: boolean
  slot: HTMLElement | null
  /** For a page whose address you gave: change it. */
  onChange?(): void
}): React.JSX.Element {
  const view = usePluginView(at, entry, 'plugin-view')
  return (
    // Kept in the page while another tab shows, so it does not load again every time you come back to it.
    <div className={`plugin-page ${shown ? '' : 'away'}`}>
      {shown &&
        slot &&
        createPortal(
          <>
            {view.loading && <span className="spinner" />}
            {onChange && (
              <button className="icon-btn tiny" title="Change the address it shows for this project" onClick={onChange}>
                <Icon name="gear" size={13} />
              </button>
            )}
            {view.canBack && (
              <button className="icon-btn tiny" title="Back" onClick={view.back}>
                ‹
              </button>
            )}
            <button className="icon-btn tiny" title={`Load ${entry.piece.title} again`} onClick={view.again}>
              <Icon name="refresh" size={13} />
            </button>
            {!view.own && (
              <button className="icon-btn tiny" title="Open this page in your browser" onClick={() => void attempt(api.openExternal(view.current()))}>
                <Icon name="external" size={13} />
              </button>
            )}
          </>,
          slot
        )}
      {view.failed && <p className="link-error plugin-failed">{view.failed}</p>}
      {view.element}
    </div>
  )
}

/** The pages your plugins add that have been opened here; the one that is picked shows. */
export function PluginPages({ at, tabs, active, slot }: { at: Place; tabs: PlacedPiece[]; active: string | null; slot: HTMLElement | null }): React.JSX.Element | null {
  const [opened, setOpened] = useState<string[]>([])
  useEffect(() => {
    if (active) setOpened((was) => (was.includes(active) ? was : [...was, active]))
  }, [active])
  const pages = tabs.filter((entry) => opened.includes(entry.key) || entry.key === active)
  if (!pages.length) return null
  return (
    <>
      {pages.map((entry) => (
        <PluginPage key={entry.key} at={at} entry={entry} shown={entry.key === active} slot={slot} />
      ))}
    </>
  )
}

/**
 * A section that shows a page of the plugin: a small view of its own, as tall
 * as the plugin says, inside a project's page or a thread's side panel.
 */
export function PluginFrame({ at, entry }: { at: Place; entry: PlacedPiece }): React.JSX.Element {
  const view = usePluginView(at, entry, 'plugin-frame-view')
  return (
    <div className="plugin-frame" style={{ height: entry.piece.height }}>
      {view.failed && <p className="link-error">{view.failed}</p>}
      {view.element}
    </div>
  )
}

/** How a plugin's pieces are laid out where you switch them: by where they show, then by kind. */
const PLACES: { place: PluginPlace; label: string; kinds: { kind: PluginKind; label: string }[] }[] = [
  {
    place: 'project',
    label: 'On a project',
    kinds: [
      { kind: 'page', label: 'Pages' },
      { kind: 'section', label: 'Sections' }
    ]
  },
  {
    place: 'thread',
    label: 'In a thread',
    kinds: [
      { kind: 'page', label: 'Pages' },
      { kind: 'section', label: 'Side panel' }
    ]
  }
]

/**
 * The switches for what your plugins add: each plugin, and under it each of
 * its pieces by kind, so you can have a plugin's side panel section without
 * its page, say. What is in the list is switched off.
 */
export function PluginSwitches({
  plugins,
  off,
  hidden = [],
  onChange,
  detail
}: {
  plugins: Plugin[]
  off: string[]
  /** Switched off somewhere above, so there is nothing to decide here. */
  hidden?: string[]
  onChange(key: string, on: boolean): void
  detail?(plugin: Plugin): React.ReactNode
}): React.JSX.Element {
  return (
    <>
      {plugins.map((plugin) => {
        const on = !off.includes(plugin.id)
        const pieces = plugin.pieces.filter((piece) => !hidden.includes(pieceKey(plugin, piece)))
        return (
          <div key={plugin.id} className={`integration plugin-switch ${on && !plugin.error ? 'on' : ''}`}>
            <label className="check">
              <input type="checkbox" checked={on} onChange={(e) => onChange(plugin.id, e.target.checked)} />
              <span>
                <b>{plugin.name}</b>
                {plugin.description && <span className="muted small"> — {plugin.description}</span>}
              </span>
            </label>
            {detail?.(plugin)}
            {on && !plugin.error && pieces.length > 0 && (
              <div className="plugin-pieces">
                {PLACES.map((group) => {
                  const there = pieces.filter((piece) => piece.place === group.place)
                  if (!there.length) return null
                  return (
                    <div key={group.place} className="plugin-place">
                      <div className="plugin-place-name">{group.label}</div>
                      {group.kinds.map(({ kind, label }) => {
                        const ofKind = there.filter((piece) => piece.kind === kind)
                        if (!ofKind.length) return null
                        return (
                          <div key={kind} className="plugin-kind">
                            <span className="muted small">{label}</span>
                            <div className="plugin-kind-list">
                              {ofKind.map((piece) => {
                                const key = pieceKey(plugin, piece)
                                return (
                                  <label key={key} className="check small">
                                    <input type="checkbox" checked={!off.includes(key)} onChange={(e) => onChange(key, e.target.checked)} />
                                    <span>{piece.title}</span>
                                  </label>
                                )
                              })}
                            </div>
                          </div>
                        )
                      })}
                    </div>
                  )
                })}
              </div>
            )}
          </div>
        )
      })}
    </>
  )
}
