import { useEffect, useState } from 'react'
import { ContextPanel } from './components/ContextPanel'
import { DeleteDialog, ParkDialog, SettingsDialog, ShipDialog, Switcher } from './components/Dialogs'
import { NewThread } from './components/NewThread'
import { Overview } from './components/Overview'
import { ProjectPage } from './components/ProjectPage'
import { Sidebar } from './components/Sidebar'
import { ThreadView } from './components/ThreadView'
import { useStore } from './store'
import { bucketOf, sortByRecent } from './util'

let started = false

/** Jumps to the next thread that is waiting on you, cycling past the current one. */
function jumpToNextNeedingYou(): void {
  const { threads, selectedId, select } = useStore.getState()
  const waiting = sortByRecent(Object.values(threads).filter((t) => bucketOf(t) === 'needs')).reverse()
  if (!waiting.length) return
  const index = waiting.findIndex((t) => t.id === selectedId)
  select(waiting[(index + 1) % waiting.length].id)
}

/** Two threads side by side, with a divider you can drag. Clicking in a pane gives it your focus. */
function SplitView({ left, right }: { left: string; right: string }): React.JSX.Element | null {
  const a = useStore((s) => s.threads[left])
  const b = useStore((s) => s.threads[right])
  const selectedId = useStore((s) => s.selectedId)
  const [share, setShare] = useState(() => Number(localStorage.getItem('aide.split')) || 50)
  if (!a || !b) return null

  const drag = (e: React.MouseEvent<HTMLDivElement>): void => {
    e.preventDefault()
    const box = e.currentTarget.parentElement!.getBoundingClientRect()
    let latest = share
    const move = (ev: MouseEvent): void => {
      // Neither pane narrower than about 300 px, while the window allows it.
      const least = Math.min(45, (300 / box.width) * 100)
      latest = Math.max(least, Math.min(100 - least, ((ev.clientX - box.left) / box.width) * 100))
      setShare(latest)
    }
    const up = (): void => {
      window.removeEventListener('mousemove', move)
      window.removeEventListener('mouseup', up)
      localStorage.setItem('aide.split', latest.toFixed(1))
    }
    window.addEventListener('mousemove', move)
    window.addEventListener('mouseup', up)
  }

  const pane = (thread: typeof a, basis: number): React.JSX.Element => (
    <div
      className={`pane ${thread.id === selectedId ? 'focused' : ''}`}
      style={{ flexBasis: `${basis}%` }}
      onMouseDownCapture={() => useStore.getState().focusPane(thread.id)}
      onFocusCapture={() => useStore.getState().focusPane(thread.id)}
    >
      <ThreadView key={thread.id} thread={thread} inSplit />
    </div>
  )

  return (
    <>
      {pane(a, share)}
      <div className="pane-divider" title="Drag to resize" onMouseDown={drag} onDoubleClick={() => setShare(50)} />
      {pane(b, 100 - share)}
    </>
  )
}

export function App(): React.JSX.Element | null {
  const ready = useStore((s) => s.ready)
  const selected = useStore((s) => (s.selectedId ? s.threads[s.selectedId] : undefined))
  const split = useStore((s) => s.split)
  const composing = useStore((s) => s.composing)
  const project = useStore((s) => (s.projectPage ? s.projects.find((p) => p.id === s.projectPage) : undefined))
  const showContext = useStore((s) => s.showContext)
  const dialog = useStore((s) => s.dialog)
  const error = useStore((s) => s.error)

  useEffect(() => {
    if (!started) {
      started = true
      void useStore.getState().init()
    }
    const onKey = (e: KeyboardEvent): void => {
      const s = useStore.getState()
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      // Keys typed into a terminal belong to the shell, apart from the two that manage the panels.
      const inTerminal = e.target instanceof Element && Boolean(e.target.closest('.terminal-host'))
      if (e.ctrlKey && !e.altKey && !e.metaKey && (e.key === '`' || e.key === '\\')) {
        if (e.key === '`') {
          if (s.selectedId) s.toggleTerminal(s.selectedId)
        } else s.toggleSplit()
        e.preventDefault()
        return
      }
      if (inTerminal && !e.metaKey) return
      if (e.key === 'Escape') {
        if (s.dialog) s.setDialog(null)
        else if (s.openFile) s.setOpenFile(null)
        return
      }
      if (!mod || e.altKey) return
      if (key === 'k') s.setDialog(s.dialog === 'switcher' ? null : 'switcher')
      else if (key === 'n') s.compose()
      else if (key === 'j') jumpToNextNeedingYou()
      else if (key === 'o') s.select(null)
      else if (key === ',') s.setDialog('settings')
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  useEffect(() => {
    if (!error) return
    const timer = setTimeout(() => useStore.getState().setError(null), 8000)
    return () => clearTimeout(timer)
  }, [error])

  if (!ready) return null

  const context = selected && showContext

  return (
    <div className={`app ${context ? 'with-context' : ''}`}>
      <Sidebar />
      <main className={`main ${split ? 'split' : ''}`}>
        {split ? (
          <SplitView left={split[0]} right={split[1]} />
        ) : selected ? (
          <ThreadView key={selected.id} thread={selected} />
        ) : composing ? (
          <NewThread />
        ) : project ? (
          <ProjectPage key={project.id} project={project} />
        ) : (
          <Overview />
        )}
      </main>
      {context && <ContextPanel key={selected.id} thread={selected} />}

      {dialog === 'switcher' && <Switcher />}
      {dialog === 'settings' && <SettingsDialog />}
      {dialog === 'park' && selected && <ParkDialog thread={selected} />}
      {dialog === 'delete' && selected && <DeleteDialog thread={selected} />}
      {dialog === 'ship' && selected && <ShipDialog thread={selected} />}

      {error && (
        <div className="toast" role="alert" onClick={() => useStore.getState().setError(null)}>
          {error}
        </div>
      )}
    </div>
  )
}
