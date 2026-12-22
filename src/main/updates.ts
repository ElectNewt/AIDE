import { app } from 'electron'
import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import type { UpdateState } from '../shared/types'

declare const __BUILT_FROM__: string

/**
 * AIDE updating itself, for a copy that runs from its own git checkout: it
 * looks whether the branch it follows has changes it lacks, and on your word
 * takes them, builds itself again and comes back. An installed copy has no
 * checkout to update and is left alone.
 *
 * Taking the changes is a fast-forward only, so nothing of your own in the
 * checkout is ever overwritten: where that is not possible it says why and
 * does nothing. Installing and building happen after AIDE has closed, in
 * scripts/update.mjs, because a running copy holds on to files they replace.
 */

/** Started with "npm run dev", which rebuilds as files change but cannot be started again from here. */
const dev = Boolean(process.env.ELECTRON_RENDERER_URL)
const root = (): string => app.getAppPath()

let state: UpdateState = { can: false, dev, follows: '', changes: [] }
let tell: (state: UpdateState) => void = () => undefined
let dataDir = ''

function set(patch: Partial<UpdateState>): void {
  state = { ...state, ...patch }
  tell(state)
}

function git(args: string[], timeout = 20_000): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      // No terminal exists to type a password into; fail instead of hanging.
      { cwd: root(), windowsHide: true, timeout, maxBuffer: 8 * 1024 * 1024, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim())) : resolve(stdout.trim()))
    )
  })
}

async function runningCommit(): Promise<string> {
  const builtFrom = typeof __BUILT_FROM__ === 'string' ? __BUILT_FROM__ : ''
  if (dev || !builtFrom) return 'HEAD'
  return git(['rev-parse', '--verify', '--quiet', `${builtFrom}^{commit}`]).catch(() => 'HEAD')
}

const resultFile = (): string => path.join(dataDir, 'update-result.json')
const logFile = (): string => path.join(dataDir, 'update.log')

/** Git's own words for why it would not take the changes, as something you can act on. */
function why(error: unknown): string {
  const said = error instanceof Error ? error.message : String(error)
  if (/local changes|would be overwritten/i.test(said)) {
    const files = said
      .split('\n')
      .filter((line) => /^\s+\S/.test(line))
      .map((line) => line.trim())
      .slice(0, 5)
    return `Files changed in this copy of AIDE stand in the way${files.length ? `: ${files.join(', ')}` : ''}. Commit or undo them in ${root()}, then update again.`
  }
  if (/fast-forward|diverg/i.test(said)) return `This copy of AIDE has commits of its own, so it cannot simply take the new ones. Bring it up to date with git in ${root()}.`
  if (/could not resolve host|unable to access|could not read from remote|timed out|ETIMEDOUT/i.test(said)) return 'The repository could not be reached.'
  return said.split('\n').filter(Boolean).slice(-2).join(' ')
}

/** Looks whether the branch this copy follows, or its own checkout, has changes it was not built from. */
export async function check(): Promise<void> {
  if (app.isPackaged || state.busy) return
  if (!fs.existsSync(path.join(root(), '.git'))) return
  set({ busy: 'checking' })
  try {
    // A checkout that follows no branch has nowhere to take changes from.
    const follows = await git(['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{u}']).catch(() => '')
    if (!follows) return set({ can: false, follows: '', changes: [], busy: undefined, error: undefined })
    set({ can: true, follows })
    await git(['fetch', '--quiet'], 60_000)
    const log = await git(['log', '--format=%s', '-n', '50', 'HEAD', '@{u}', '--not', await runningCommit()])
    set({ changes: log ? log.split('\n') : [], checkedAt: Date.now(), error: undefined, busy: undefined })
  } catch (error) {
    set({ busy: undefined, error: why(error) })
  }
}

/** Starts the script that finishes the update once this copy has closed. */
function finishAfterClosing(done: string): Promise<void> {
  const args = [
    path.join(root(), 'scripts', 'update.mjs'),
    '--pid',
    String(process.pid),
    '--root',
    root(),
    '--result',
    resultFile(),
    '--log',
    logFile(),
    '--done',
    done,
    // What this copy was started with, so that it comes back the same way.
    '--',
    ...process.argv.slice(1)
  ]
  const env = { ...process.env }
  delete env.ELECTRON_RUN_AS_NODE
  return new Promise((resolve, reject) => {
    const options = { cwd: root(), detached: true, stdio: 'ignore' as const, windowsHide: true, env }
    // Node comes from your own installation, not from AIDE's, which is one of the files an update may replace.
    // On macOS an app started from the Dock does not have your shell's PATH, so the shell finds node.
    const child = process.platform === 'darwin' ? spawn(process.env.SHELL || '/bin/zsh', ['-lc', 'exec node "$@"', 'node', ...args], options) : spawn('node', args, options)
    child.once('error', () => reject(new Error(`Node.js was not found, so AIDE cannot build itself again. Run "npm install" and "npm run build" in ${root()}, then start AIDE.`)))
    child.once('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

/**
 * Takes the changes and, unless this is a development run, builds AIDE again
 * and starts it anew. `close` closes this copy; the rest happens after that.
 */
export async function apply(close: () => void): Promise<void> {
  if (!state.can || state.busy) return
  set({ busy: 'updating', error: undefined, note: undefined })
  try {
    const before = await git(['rev-parse', await runningCommit()])
    await git(['pull', '--ff-only', '--quiet'], 120_000)
    const taken = Number(await git(['rev-list', '--count', `${before}..HEAD`])) || 0
    const count = taken === 1 ? '1 new change' : `${taken} new changes`
    if (dev) {
      // "npm run dev" belongs to the terminal it was started in; only you can start it again.
      const text = taken ? `Took ${count}. Start AIDE again to use what changed outside the window; run "npm install" first if the dependencies changed.` : 'Nothing new to take.'
      return set({ busy: undefined, changes: [], checkedAt: Date.now(), note: { ok: true, text } })
    }
    await finishAfterClosing(taken ? `Updated: ${count}.` : 'Built again from what this copy has.')
    close()
  } catch (error) {
    set({ busy: undefined, error: why(error) })
  }
}

export function clearNote(): void {
  if (state.note) set({ note: undefined })
}

/**
 * Begins looking for updates. What the last update did is read once, to be
 * said now that AIDE is back.
 */
export function start(onChange: (state: UpdateState) => void, userData: string): UpdateState {
  tell = onChange
  dataDir = userData
  try {
    const result = JSON.parse(fs.readFileSync(resultFile(), 'utf8')) as { ok?: boolean; text?: string }
    fs.rmSync(resultFile(), { force: true })
    if (typeof result.text === 'string') state = { ...state, note: { ok: result.ok === true, text: result.text.slice(0, 600) } }
  } catch {
    // No update was under way.
  }
  if (!app.isPackaged) {
    setTimeout(() => void check(), 4000).unref()
    setInterval(() => void check(), 30 * 60_000).unref()
  }
  return state
}
