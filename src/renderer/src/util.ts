import type { Effort, ModelOption, Thread, ThreadFile } from '../../shared/types'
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

const sameFile = (a: ThreadFile, b: ThreadFile): boolean => a.projectId === b.projectId && a.path === b.path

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

/** "api" for one repository, "api + web" for several. */
export function repoLabel(thread: Thread): string {
  return thread.repos.map((repo) => repo.name).join(' + ') || 'Unknown project'
}

/** The picker's choices: Claude Code's default, the account's models, and the thread's own if unlisted. */
export function modelChoices(models: ModelOption[], current: string): ModelOption[] {
  const known = models.length
    ? models
    : ['fable', 'opus', 'sonnet', 'haiku'].map((value) => ({ value, label: value[0].toUpperCase() + value.slice(1) }))
  const list = known.filter((m) => m.value && m.value !== 'default')
  if (current && !list.some((m) => m.value === current)) list.push({ value: current, label: current })
  return list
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

export function sortByRecent(threads: Thread[]): Thread[] {
  return [...threads].sort((a, b) => b.updatedAt - a.updatedAt)
}

export type LoadLevel = 'ok' | 'busy' | 'heavy' | 'over'

/** How heavy it is to have this many threads open: fine up to 3, then yellow, orange, and red past 8. */
export function loadLevel(openThreads: number): LoadLevel {
  if (openThreads <= 3) return 'ok'
  if (openThreads <= 5) return 'busy'
  if (openThreads <= 8) return 'heavy'
  return 'over'
}
