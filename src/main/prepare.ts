import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import * as git from './git'

/**
 * A new worktree holds only what git tracks. This brings it to where your own
 * checkout is: the local files git ignores (settings, secrets) copied in, and
 * the project's setup command run once (restoring packages, say).
 */

/** The lines of a setting that is a list: no blanks, no "#" comments. */
function lines(text: string | undefined): string[] {
  return (text ?? '')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line && !line.startsWith('#'))
}

/** A path as written in a list, made relative to the repository. Undefined when it points outside it. */
function relative(text: string): string | undefined {
  const clean = text
    .replace(/\\/g, '/')
    .replace(/^(\.?\/)+/, '')
    .replace(/\/+$/, '')
  if (!clean || /^[A-Za-z]:/.test(clean) || clean.split('/').includes('..')) return undefined
  return clean
}

/** "*" is anything within one name, "**" anything across folders, "?" one character. */
function pattern(text: string): RegExp {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]
    if (ch === '*' && text[i + 1] === '*') {
      i++
      if (text[i + 1] === '/') {
        i++
        out += '(?:.*/)?'
      } else out += '.*'
    } else if (ch === '*') out += '[^/]*'
    else if (ch === '?') out += '[^/]'
    else out += ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
  }
  return new RegExp(`^${out}$`, process.platform === 'linux' ? '' : 'i')
}

/**
 * Copies the listed files from your own checkout into a new worktree and
 * returns what it copied. Only what git ignores is taken: anything else would
 * show up as a change and end up in a commit. A name without a folder is
 * looked for at any depth. Nothing already in the worktree is overwritten.
 */
export async function copyLocal(source: string, dest: string, list: string | undefined): Promise<string[]> {
  const wanted = new Set<string>()
  const loose: { test: RegExp; anywhere: boolean }[] = []
  for (const line of lines(list)) {
    const rel = relative(line)
    if (!rel) continue
    if (/[*?]/.test(rel) || !rel.includes('/')) loose.push({ test: pattern(rel), anywhere: !rel.includes('/') })
    else if (fs.existsSync(path.join(source, rel)) && (await git.isIgnored(source, rel))) wanted.add(rel)
  }
  if (loose.length) {
    for (const entry of await git.ignored(source)) {
      const rel = entry.replace(/\/$/, '')
      const name = rel.slice(rel.lastIndexOf('/') + 1)
      if (loose.some((one) => one.test.test(one.anywhere ? name : rel))) wanted.add(rel)
    }
  }
  const copied: string[] = []
  for (const rel of [...wanted].sort()) {
    const to = path.join(dest, rel)
    if (fs.existsSync(to)) continue
    try {
      await fs.promises.mkdir(path.dirname(to), { recursive: true })
      await fs.promises.cp(path.join(source, rel), to, { recursive: true, force: false })
      copied.push(rel)
    } catch {
      // Unreadable or gone meanwhile: the worktree simply goes without it.
    }
  }
  return copied
}

/** Whether a folder has the file a setup line asks for; "*" works in the file's name. */
function has(dir: string, marker: string): boolean {
  const rel = relative(marker)
  if (!rel) return false
  if (!/[*?]/.test(rel)) return fs.existsSync(path.join(dir, rel))
  const name = pattern(path.posix.basename(rel))
  try {
    return fs.readdirSync(path.join(dir, path.posix.dirname(rel))).some((entry) => name.test(entry))
  } catch {
    return false
  }
}

/**
 * The setup commands that apply to one worktree, in order. A line is a
 * command, or "file => command" for one that only runs where that file is,
 * so one list serves repositories of different kinds.
 */
export function setupFor(dir: string, rules: string | undefined): string[] {
  const out: string[] = []
  for (const line of lines(rules)) {
    // The file comes first and has no spaces, so an arrow inside a command is not taken for one.
    const rule = /^([^\s"'=>]+)\s+=>\s+(.+)$/.exec(line)
    if (!rule) out.push(line)
    else if (has(dir, rule[1])) out.push(rule[2].trim())
  }
  return out
}

export interface SetupResult {
  ok: boolean
  seconds: number
  /** The end of what the command printed. */
  tail: string
}

/** Runs one setup command in a worktree, through the system's shell, the way you would type it. */
export function run(cwd: string, command: string, timeoutMs = 15 * 60_000): { done: Promise<SetupResult>; kill(): void } {
  const started = Date.now()
  let tail = ''
  let timedOut = false
  const windows = process.platform === 'win32'
  const child = spawn(command, { cwd, shell: true, windowsHide: true, detached: !windows, stdio: ['ignore', 'pipe', 'pipe'] })
  const kill = (): void => {
    if (child.exitCode !== null || !child.pid) return
    // The shell is only the parent of what really runs: stop the whole tree.
    if (windows) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined)
    else {
      try {
        process.kill(-child.pid, 'SIGTERM')
      } catch {
        child.kill()
      }
    }
  }
  const keep = (chunk: Buffer): void => {
    tail = (tail + chunk.toString('utf8')).slice(-3000)
  }
  child.stdout?.on('data', keep)
  child.stderr?.on('data', keep)
  const timer = setTimeout(() => {
    timedOut = true
    kill()
  }, timeoutMs)
  const done = new Promise<SetupResult>((resolve) => {
    const end = (ok: boolean, more = ''): void => {
      clearTimeout(timer)
      resolve({ ok, seconds: Math.round((Date.now() - started) / 1000), tail: (tail.trim() + more).trim() })
    }
    child.on('error', (err) => end(false, `\n${err.message}`))
    child.on('close', (code) => end(code === 0 && !timedOut, timedOut ? `\nStopped: it ran longer than ${Math.round(timeoutMs / 60_000)} minutes.` : ''))
  })
  return { done, kill }
}
