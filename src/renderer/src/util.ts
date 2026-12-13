import { projectChain, threadName } from '../../shared/types'
import type { Project, Effort, ModelOption, Thread, ThreadFile } from '../../shared/types'
import { EFFORTS } from '../../shared/types'

export type Bucket = 'needs' | 'working' | 'open' | 'parked' | 'done'

/** Which sidebar section a thread belongs in: by who has to act, not by project. */
export function bucketOf(thread: Thread): Bucket {
  if (thread.state === 'done') return 'done'
  if (thread.run === 'blocked' || thread.run === 'error' || thread.unread) return 'needs'
  if (thread.run === 'working') return 'working'
  return thread.state === 'parked' ? 'parked' : 'open'
}

export const BUCKET_LABEL: Record<Bucket, string> = {
  needs: 'Needs you',
  working: 'Working',
  open: 'Your move',
  parked: 'Parked',
  done: 'Done'
}

export function statusLabel(thread: Thread): string {
  if (thread.state === 'done') return 'Done'
  if (thread.run === 'blocked') {
    return thread.pending?.kind === 'question'
      ? 'Asking you'
      : thread.pending?.kind === 'plan'
        ? 'Plan to review'
        : thread.pending?.kind === 'signin'
          ? 'Sign-in needed'
          : 'Needs permission'
  }
  if (thread.run === 'error') return 'Error'
  if (thread.run === 'working') return 'Working'
  if (thread.unread) return 'Finished, unread'
  return thread.state === 'parked' ? 'Parked' : 'Your move'
}

export function ago(ts: number, now = Date.now()): string {
  const s = Math.max(0, Math.round((now - ts) / 1000))
  if (s < 45) return 'now'
  const m = Math.round(s / 60)
  if (m < 60) return `${m}m`
  const h = Math.round(m / 60)
  if (h < 24) return `${h}h`
  return `${Math.round(h / 24)}d`
}

export function duration(ms: number): string {
  const m = Math.round(ms / 60000)
  if (m < 60) return `${m} minutes`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h}h ${m % 60}m`
  const d = Math.round(h / 24)
  return `${d} day${d === 1 ? '' : 's'}`
}

export interface Overlap {
  file: ThreadFile
  others: Thread[]
}

const sameFile = (a: ThreadFile, b: ThreadFile): boolean => a.repoId === b.repoId && a.path === b.path

/**
 * Files that more than one live thread has changed in the same repository:
 * the "two threads fixing the same bug" alarm.
 */
export function overlapsFor(thread: Thread, all: Thread[]): Overlap[] {
  if (thread.state === 'done' || !thread.files.length) return []
  const rivals = all.filter((t) => t.id !== thread.id && t.state !== 'done' && t.files.length)
  const result: Overlap[] = []
  for (const file of thread.files) {
    const others = rivals.filter((t) => t.files.some((f) => sameFile(f, file)))
    if (others.length) result.push({ file, others })
  }
  return result
}

/** Where a project sits in the tree: "Payments › Checkout rewrite". */
export function projectPath(projects: Project[], id: string | undefined): string {
  return projectChain(projects, id).map((project) => project.name).join(' › ')
}

/** The project a thread is in, with what it is inside. */
export function projectLabel(thread: Thread, projects: Project[]): string {
  // Deep in a tree, the nearest two levels say enough; the rest is in the tooltip and the sidebar.
  const names = projectChain(projects, thread.projectId).map((project) => project.name)
  if (names.length > 2) return '… › ' + names.slice(-2).join(' › ')
  return names.join(' › ') || thread.repos.map((repo) => repo.name).join(' + ') || 'No project'
}

/** The repositories a thread has picked up so far: "api + web". */
export function repoNames(thread: Thread): string {
  return thread.repos.map((repo) => repo.name).join(' + ')
}

/** Where a thread works: its project, and the repositories it has picked up there so far. */
/** A thread's name as you read it: its ticket key or issue number, then its title. */
export function fullTitle(thread: Thread): string {
  return threadName(thread)
}

export function placeLabel(thread: Thread, projects: Project[]): string {
  const project = projectLabel(thread, projects)
  const repos = thread.repos.map((repo) => repo.name)
  // A project that is one repository of the same name needs saying once.
  if (!repos.length || (repos.length === 1 && project.endsWith(repos[0]))) return project
  return `${project} · ${repos.join(' + ')}`
}

/**
 * The picker's choices: the names that always run their newest version, as
 * Claude Code reports them for the account. Fixed earlier versions are left
 * out; one a thread already runs on still shows, for that thread. The model the
 * default runs shows by its fixed version when no name runs it. Nothing here
 * names a version; until Claude Code has answered for the first time, the four
 * family names stand in.
 */
export function modelChoices(models: ModelOption[], current: string): ModelOption[] {
  const known: ModelOption[] = models.length
    ? models
    : ['fable', 'opus', 'sonnet', 'haiku'].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))
  const named = (m: ModelOption): boolean => m.value !== 'default' && !isFixedVersion(m)
  const defaultModel = known.find((m) => m.value === 'default')?.resolved
  const defaultOnly = (m: ModelOption): boolean =>
    m.value === defaultModel && !known.some((other) => named(other) && other.resolved === defaultModel)
  const list = known.filter((m) => m.value && m.value !== 'default' && (m.value === current || named(m) || defaultOnly(m)))
  if (current && !list.some((m) => m.value === current)) list.push({ value: current, label: current })
  return list
}

/**
 * Whether a choice is one fixed version. "opus" is not: Claude Code runs the
 * newest Opus under that name. "claude-opus-4-8" is, and stays what it is.
 */
export function isFixedVersion(model: ModelOption): boolean {
  return model.resolved ? model.resolved === model.value : /^claude-/.test(model.value)
}

/** The effort levels the model accepts; all of them while the account has not said. */
export function effortChoices(models: ModelOption[], model: string, current: Effort): typeof EFFORTS {
  const known = models.find((m) => m.value === (model || 'default'))?.efforts
  return EFFORTS.filter((effort) => effort.value && (!known?.length || effort.value === current || known.includes(effort.value)))
}

/**
 * The model to show in a picker: your choice, or, with none made, the one
 * that really runs (what the last turn used, else Claude Code's own default).
 */
export function shownModel(models: ModelOption[], chosen: string, active?: string): string {
  if (chosen) return chosen
  const id = active || models.find((m) => m.value === 'default')?.resolved
  if (!id) return ''
  const named = models.find((m) => m.value !== 'default' && (m.value === id || m.resolved === id))
  return named ? named.value : id
}

/** The effort to show in a picker, by the same rule as shownModel. */
export function shownEffort(models: ModelOption[], chosen: Effort, active?: string): Effort {
  if (chosen) return chosen
  const real = (value?: string): Effort | undefined => EFFORTS.find((e) => e.value && e.value === value)?.value
  return real(active) ?? real(models.find((m) => m.value === 'default')?.effort) ?? ''
}

/** "84k" for 84 312, "1.2M" for 1 200 000. */
export function tokens(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(n >= 10_000_000 ? 0 : 1).replace(/\.0$/, '')}M`
  if (n >= 1000) return `${Math.round(n / 1000)}k`
  return String(n)
}

/** How worrying a share of a limit is: fine, getting full, nearly out. */
export function usageLevel(percent: number): 'ok' | 'busy' | 'over' {
  if (percent >= 90) return 'over'
  if (percent >= 70) return 'busy'
  return 'ok'
}

/** When a usage window starts again: "in 2h 10m" today, otherwise the weekday and time. */
export function resetsIn(ts: number, now = Date.now()): string {
  const left = ts - now
  if (left <= 0) return 'now'
  const minutes = Math.round(left / 60_000)
  if (minutes < 60) return `in ${minutes}m`
  if (minutes < 24 * 60) return `in ${Math.floor(minutes / 60)}h ${minutes % 60}m`
  const date = new Date(ts)
  return `${date.toLocaleDateString(undefined, { weekday: 'short' })} ${date.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' })}`
}

/** "1m 20s" for a turn that is running. */
export function elapsed(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

export function countdown(ms: number): string {
  const s = Math.max(0, Math.ceil(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.ceil(s / 60)
  if (m < 60) return `${m}m`
  return `${Math.floor(m / 60)}h${m % 60 ? ` ${m % 60}m` : ''}`
}

/** A model id as people say it: "claude-opus-5-5" is "Opus 5.5". */
export function modelName(models: ModelOption[], id: string): string {
  if (!id) return ''
  const known = models.find((m) => m.value !== 'default' && (m.value === id || m.resolved === id))
  if (known) return known.label
  const match = /^claude-([a-z]+)-(\d+)(?:-(\d+))?/.exec(id)
  return match ? `${match[1][0].toUpperCase()}${match[1].slice(1)} ${match[2]}${match[3] ? `.${match[3]}` : ''}` : id
}

export function sortByRecent(threads: Thread[]): Thread[] {
  return [...threads].sort((a, b) => b.updatedAt - a.updatedAt)
}

/** What the open threads are up to, in a few words: how many want you, how many are working. */
export function loadNote(threads: Thread[]): string {
  const open = threads.filter((thread) => thread.state === 'open')
  const needs = open.filter((thread) => bucketOf(thread) === 'needs').length
  const working = open.filter((thread) => bucketOf(thread) === 'working').length
  return [needs > 0 && `${needs} ${needs === 1 ? 'needs' : 'need'} you`, working > 0 && `${working} working`].filter(Boolean).join(' · ')
}

export type LoadLevel = 'ok' | 'busy' | 'heavy' | 'over'

/** How heavy it is to have this many threads open: fine up to 3, then yellow, orange, and red past 8. */
export function loadLevel(openThreads: number): LoadLevel {
  if (openThreads <= 3) return 'ok'
  if (openThreads <= 5) return 'busy'
  if (openThreads <= 8) return 'heavy'
  return 'over'
}

/**
 * What was typed after `/mcp`, when the message is that command: AIDE answers it itself by showing the
 * thread's MCP servers. Undefined for every other message, which goes to the agent.
 */
export function mcpCommand(text: string): string | undefined {
  const match = /^\/mcp(?:\s+([\s\S]*))?$/i.exec(text.trim())
  if (!match) {
    return undefined
  }
  return (match[1] ?? '').trim()
}

/** The servers whose name or state holds every word of the filter, in any order and case. */
export function filterMcp<T extends { name: string; status: string }>(servers: T[], filter: string, label: (status: string) => string): T[] {
  const words = filter.toLowerCase().split(/\s+/).filter(Boolean)
  if (!words.length) {
    return servers
  }
  return servers.filter((server) => {
    const text = `${server.name} ${label(server.status)}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
}

export function isLongText(text: string): boolean {
  return text.length > 500 || text.split('\n').length > 8
}

export function plainError(err: unknown): string {
  return (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
}
