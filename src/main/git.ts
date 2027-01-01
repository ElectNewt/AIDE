import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { FileChange, FileDiff } from '../shared/types'

function git(cwd: string, args: string[]): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      args,
      { cwd, maxBuffer: 32 * 1024 * 1024, windowsHide: true },
      (err, stdout, stderr) => {
        if (err) reject(new Error((stderr || err.message).trim()))
        else resolve(stdout)
      }
    )
  })
}

export async function isRepo(dir: string): Promise<boolean> {
  try {
    return (await git(dir, ['rev-parse', '--is-inside-work-tree'])).trim() === 'true'
  } catch {
    return false
  }
}

export async function headSha(dir: string): Promise<string | undefined> {
  try {
    return (await git(dir, ['rev-parse', '--verify', 'HEAD'])).trim()
  } catch {
    return undefined // A repository with no commits yet.
  }
}

export async function currentBranch(dir: string): Promise<string | null> {
  try {
    const name = (await git(dir, ['rev-parse', '--abbrev-ref', 'HEAD'])).trim()
    return name && name !== 'HEAD' ? name : null
  } catch {
    return null
  }
}

export async function listBranches(dir: string): Promise<string[]> {
  try {
    const out = await git(dir, ['for-each-ref', '--format=%(refname:short)', 'refs/heads'])
    return out.split('\n').map((s) => s.trim()).filter(Boolean)
  } catch {
    return []
  }
}

export function slugify(text: string): string {
  const slug = text
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 36)
    .replace(/-+$/, '')
  return slug || 'thread'
}

export interface Worktree {
  path: string
  branch: string
  baseSha: string
}

/** The folder that holds one thread's worktrees, one subfolder per repository. */
export function workspaceDir(workspace: string): string {
  return path.join(os.homedir(), '.aide', 'worktrees', workspace)
}

/**
 * Gives a thread its own checkout and branch of a repository, so parallel
 * agents never write into each other's files. Worktrees live outside the
 * repository, under ~/.aide/worktrees/<thread>/<repository>.
 */
export async function createWorktree(
  project: { name: string; path: string },
  workspace: string,
  folder: string,
  branch: string,
  base?: string
): Promise<Worktree> {
  const baseRef = base || 'HEAD'
  let baseSha: string
  try {
    baseSha = (await git(project.path, ['rev-parse', '--verify', `${baseRef}^{commit}`])).trim()
  } catch {
    throw new Error(
      `${project.name} has no commits yet, so it cannot have worktrees. Make a first commit, or create the thread without isolation.`
    )
  }
  const root = workspaceDir(workspace)
  fs.mkdirSync(root, { recursive: true })
  const dir = path.join(root, folder)
  // A name that is taken, here or on origin, belongs to earlier work: this checkout gets the next free one.
  const name = await freeBranchName(project.path, branch)
  await git(project.path, ['worktree', 'add', '-b', name, dir, baseSha])
  return { path: dir, branch: name, baseSha }
}

/** Every branch name in use in a repository, its own and those it knows from origin. */
async function takenBranches(dir: string): Promise<Set<string>> {
  const out = await git(dir, ['for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin']).catch(() => '')
  return new Set(
    out
      .split('\n')
      .map((ref) => ref.trim().replace(/^refs\/(heads|remotes\/origin)\//, ''))
      .filter(Boolean)
  )
}

/** The name itself when it is free in the repository, else the next free one: "name-2", "name-3". */
export async function freeBranchName(dir: string, wanted: string): Promise<string> {
  const taken = await takenBranches(dir)
  let name = wanted
  for (let n = 2; taken.has(name); n++) {
    name = `${wanted}-${n}`
  }
  return name
}

/** Whether a branch is already on origin, or set to follow a branch there: then its name is no longer only yours. */
export async function isPublished(cwd: string, branch: string): Promise<boolean> {
  const upstream = await git(cwd, ['rev-parse', '--abbrev-ref', `${branch}@{upstream}`]).catch(() => '')
  if (upstream.trim()) {
    return true
  }
  const remote = await git(cwd, ['rev-parse', '--verify', '--quiet', `refs/remotes/origin/${branch}`]).catch(() => '')
  return Boolean(remote.trim())
}

/** Gives a branch a new name. It works on the branch a worktree has checked out, too. */
export async function renameBranch(cwd: string, from: string, to: string): Promise<void> {
  await git(cwd, ['branch', '-m', from, to])
}

/** Whether the repository has the branch, locally or as origin's copy. */
export async function hasBranch(dir: string, branch: string): Promise<boolean> {
  for (const ref of [`refs/heads/${branch}`, `refs/remotes/origin/${branch}`]) {
    if ((await git(dir, ['rev-parse', '--verify', '--quiet', ref]).catch(() => '')).trim()) {
      return true
    }
  }
  return false
}

/**
 * The branch new work in a repository starts from. The one the person chose, else the one the project
 * names when this repository has it, else origin's main branch (origin/HEAD: "develop" in one
 * repository, "master" or "main" in another). Undefined when none of these exist: the checkout's HEAD.
 */
export async function startBranch(dir: string, chosen?: string, usual?: string): Promise<string | undefined> {
  if (chosen) {
    return chosen
  }
  if (usual && (await hasBranch(dir, usual))) {
    return usual
  }
  const main = await defaultBranch(dir)
  if (main && (await hasBranch(dir, main))) {
    return main
  }
  return undefined
}

/**
 * Where new work on top of a branch should start. Origin's copy, after a short fetch, when it is
 * ahead of the local one: a local "develop" is often weeks old. The local branch when it has commits
 * that origin does not have, so nothing of yours is left out. Without origin, the branch as it is.
 */
export async function freshBase(dir: string, branch: string, fetchMs = 20_000): Promise<string> {
  const remote = `origin/${branch}`
  await fetchBranch(dir, branch, fetchMs)
  const hasRemote = (await git(dir, ['rev-parse', '--verify', '--quiet', `refs/remotes/${remote}`]).catch(() => '')).trim()
  if (!hasRemote) {
    return branch
  }
  const hasLocal = (await git(dir, ['rev-parse', '--verify', '--quiet', `refs/heads/${branch}`]).catch(() => '')).trim()
  if (!hasLocal) {
    return remote
  }
  const behind = await git(dir, ['merge-base', '--is-ancestor', `refs/heads/${branch}`, `refs/remotes/${remote}`])
    .then(() => true)
    .catch(() => false)
  return behind ? remote : branch
}

function fetchBranch(dir: string, branch: string, fetchMs: number): Promise<void> {
  return new Promise<void>((resolve) => {
    execFile(
      'git',
      ['fetch', '--quiet', 'origin', `refs/heads/${branch}:refs/remotes/origin/${branch}`],
      { cwd: dir, windowsHide: true, timeout: fetchMs, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      () => resolve()
    )
  })
}

export async function isLanded(cwd: string, baseSha: string | undefined, branch: string | undefined, fetchMs = 20_000): Promise<boolean> {
  if (!baseSha || !branch) {
    return false
  }
  const own = Number((await git(cwd, ['rev-list', '--count', `${baseSha}..HEAD`]).catch(() => '0')).trim()) || 0
  if (!own) {
    return false
  }
  await fetchBranch(cwd, branch, fetchMs)
  const remote = `refs/remotes/origin/${branch}`
  const inHistory = await git(cwd, ['merge-base', '--is-ancestor', 'HEAD', remote]).then(
    () => true,
    () => false
  )
  if (inHistory) {
    return true
  }
  const [merged, current] = await Promise.all([
    git(cwd, ['merge-tree', '--write-tree', remote, 'HEAD']).catch(() => ''),
    git(cwd, ['rev-parse', '--verify', `${remote}^{tree}`]).catch(() => '')
  ])
  const tree = merged.split('\n')[0].trim()
  return Boolean(tree) && tree === current.trim()
}

/** The folder of a repository's own git data, which all its worktrees share; undefined outside git. */
export async function commonDir(dir: string): Promise<string | undefined> {
  const found = (await git(dir, ['rev-parse', '--path-format=absolute', '--git-common-dir']).catch(() => '')).trim()
  if (!found) {
    return undefined
  }
  try {
    return fs.realpathSync(found)
  } catch {
    return found
  }
}

export interface Checkout {
  path: string
  /** The repository it belongs to, as its shared git folder. */
  commonDir: string
  branch: string | null
}

/** The git checkouts directly inside a folder, such as the worktrees in a thread's own folder. */
export async function checkoutsIn(dir: string): Promise<Checkout[]> {
  let names: string[]
  try {
    names = fs
      .readdirSync(dir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name)
  } catch {
    return []
  }
  const out: Checkout[] = []
  for (const name of names) {
    const folder = path.join(dir, name)
    if (!fs.existsSync(path.join(folder, '.git'))) {
      continue
    }
    const shared = await commonDir(folder)
    if (shared) {
      out.push({ path: folder, commonDir: shared, branch: await currentBranch(folder) })
    }
  }
  return out
}

/** Where the work of a checkout began: the main branch of origin, and the commit where the work left it. */
export async function forkPoint(dir: string): Promise<{ baseBranch?: string; baseSha?: string }> {
  const main = await defaultBranch(dir)
  if (!main) {
    return { baseSha: await headSha(dir) }
  }
  const sha = (await git(dir, ['merge-base', 'HEAD', `refs/remotes/origin/${main}`]).catch(() => '')).trim()
  return { baseBranch: main, baseSha: sha || (await headSha(dir)) }
}

const workBases = new Map<string, { refs: string; base: string }>()

/**
 * The commit the branch's own work starts from now. The saved start is right until the branch takes in
 * newer commits of the branch it came from, by a rebase or a merge. Then the start is the newest commit
 * the two have in common, the same one its pull request compares with.
 */
export async function workBase(cwd: string, baseSha: string | undefined, baseBranch: string | undefined): Promise<string | undefined> {
  if (!baseSha || !baseBranch) {
    return baseSha
  }
  const candidates = [`refs/remotes/origin/${baseBranch}`, `refs/heads/${baseBranch}`]
  const key = JSON.stringify([cwd, baseSha, baseBranch])
  const refs = await git(cwd, ['show-ref', '--head', ...candidates]).catch(() => '')
  const known = workBases.get(key)
  if (refs && known?.refs === refs) {
    return known.base
  }
  const isAncestor = (older: string, newer: string): Promise<boolean> =>
    git(cwd, ['merge-base', '--is-ancestor', older, newer]).then(
      () => true,
      () => false
    )
  // A saved start the branch no longer contains (its history was rewritten) gives way to any common commit.
  let best = (await isAncestor(baseSha, 'HEAD')) ? baseSha : undefined
  for (const ref of candidates) {
    const common = (await git(cwd, ['merge-base', 'HEAD', ref]).catch(() => '')).trim()
    if (!common || common === best) {
      continue
    }
    // Only move forward: an older common commit (a branch not fetched for a while) would show others' work.
    if (!best || (await isAncestor(best, common))) {
      best = common
    }
  }
  if (refs && best) {
    workBases.set(key, { refs, base: best })
  }
  return best ?? baseSha
}

/** Deletes a branch nothing is checked out on any more. Says whether it did. */
export async function deleteBranch(repo: string, branch: string): Promise<boolean> {
  try {
    await git(repo, ['branch', '-D', branch])
    return true
  } catch {
    return false
  }
}

/** What git ignores in a checkout: files one by one, a folder that is ignored as a whole as "name/". */
export async function ignored(dir: string): Promise<string[]> {
  const out = await git(dir, ['ls-files', '--others', '--ignored', '--exclude-standard', '--directory', '-z']).catch(() => '')
  return out.split('\0').filter(Boolean)
}

export async function isIgnored(dir: string, file: string): Promise<boolean> {
  try {
    await git(dir, ['check-ignore', '-q', '--', file])
    return true
  } catch {
    return false
  }
}

/** Removes a thread's workspace folder once its worktrees are gone. Leaves it if anything remains. */
export function removeWorkspaceIfEmpty(dir: string): void {
  const root = path.join(os.homedir(), '.aide', 'worktrees')
  const parent = path.dirname(dir)
  if (path.dirname(parent) !== root) return
  try {
    fs.rmdirSync(parent) // Fails, as intended, when the folder is not empty.
  } catch {
    // Still in use.
  }
}

export interface Remote {
  host: string
  owner: string
  repo: string
}

/** Where the repository's `origin` lives, parsed from either the https or the ssh form. */
export async function originRemote(dir: string): Promise<Remote | undefined> {
  let url: string
  try {
    url = (await git(dir, ['remote', 'get-url', 'origin'])).trim()
  } catch {
    return undefined
  }
  const match =
    /^(?:https?:\/\/|ssh:\/\/)(?:[^@/]+@)?([^/:]+)(?::\d+)?\/(.+?)\/([^/]+?)(?:\.git)?\/?$/.exec(url) ??
    /^(?:[^@]+@)?([^:/]+):(.+?)\/([^/]+?)(?:\.git)?\/?$/.exec(url)
  if (!match) return undefined
  return { host: match[1], owner: match[2], repo: match[3] }
}

/** The branch `origin` treats as its main one, e.g. "main". */
export async function defaultBranch(dir: string): Promise<string | undefined> {
  try {
    const ref = (await git(dir, ['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'])).trim()
    return ref.replace(/^origin\//, '') || undefined
  } catch {
    return undefined
  }
}

export interface BranchStatus {
  /** Files changed but not committed. */
  dirty: number
  /** Commits since `base`. */
  commits: number
  /** Commits not on the branch's upstream yet; undefined when it has none. */
  unpushed?: number
  hasRemote: boolean
}

export async function branchStatus(cwd: string, base: string | undefined): Promise<BranchStatus> {
  const [porcelain, count, upstream, remotes] = await Promise.all([
    git(cwd, ['status', '--porcelain']).catch(() => ''),
    base ? git(cwd, ['rev-list', '--count', `${base}..HEAD`]).catch(() => '0') : Promise.resolve('0'),
    git(cwd, ['rev-list', '--count', '@{upstream}..HEAD']).catch(() => undefined),
    git(cwd, ['remote']).catch(() => '')
  ])
  return {
    dirty: porcelain.split('\n').filter((line) => line.trim()).length,
    commits: Number(count.trim()) || 0,
    unpushed: upstream === undefined ? undefined : Number(upstream.trim()) || 0,
    hasRemote: remotes.split('\n').some((name) => name.trim() === 'origin')
  }
}

/** Commits everything in the working folder. Returns false when there was nothing to commit. */
export async function commitAll(cwd: string, message: string): Promise<boolean> {
  await git(cwd, ['add', '-A'])
  const staged = await git(cwd, ['diff', '--cached', '--name-only'])
  if (!staged.trim()) return false
  await git(cwd, ['commit', '-m', message])
  return true
}

/** Pushes the branch to `origin` and makes that its upstream. Signs in through git's own credential helper. */
export function push(cwd: string, branch: string): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile(
      'git',
      ['push', '--set-upstream', 'origin', `HEAD:refs/heads/${branch}`],
      // No terminal exists to type a password into; fail instead of hanging.
      { cwd, windowsHide: true, timeout: 120_000, env: { ...process.env, GIT_TERMINAL_PROMPT: '0' } },
      (err, _stdout, stderr) => (err ? reject(new Error((stderr || err.message).trim().split('\n').slice(-3).join('\n'))) : resolve())
    )
  })
}

export async function removeWorktree(repo: string, dir: string): Promise<void> {
  try {
    await git(repo, ['worktree', 'remove', '--force', dir])
  } catch {
    // Already gone, or locked by another process: prune what git still lists.
    await git(repo, ['worktree', 'prune']).catch(() => undefined)
  }
  removeWorkspaceIfEmpty(dir)
}

/** A changed file within one repository; the caller adds which repository. */
export type RepoChange = Omit<FileChange, 'repoId' | 'repo'>

const STATUS: Record<string, FileChange['status']> = {
  A: 'added',
  M: 'modified',
  D: 'deleted',
  R: 'renamed',
  C: 'added',
  T: 'modified'
}

/** Everything that differs from the thread's starting commit, committed or not, plus new files. */
export async function changes(cwd: string, base: string | undefined): Promise<RepoChange[]> {
  const byPath = new Map<string, RepoChange>()
  if (base) {
    const lines = (await git(cwd, ['diff', '--raw', '--numstat', base]).catch(() => '')).split('\n')
    for (const line of lines.filter((entry) => entry.startsWith(':'))) {
      const cols = line.split('\t')
      const file = cols[cols.length - 1]
      const letter = cols[0].split(' ')[4][0]
      byPath.set(file, { path: file, status: STATUS[letter] ?? 'modified' })
    }
    for (const line of lines.filter((entry) => !entry.startsWith(':'))) {
      const [added, removed, file] = line.split('\t')
      const change = file ? byPath.get(file) : undefined
      if (!change) continue
      if (added !== '-') change.added = Number(added)
      if (removed !== '-') change.removed = Number(removed)
    }
  }
  const untracked = await git(cwd, ['ls-files', '--others', '--exclude-standard']).catch(() => '')
  for (const file of untracked.split('\n')) {
    if (file.trim() && !byPath.has(file)) byPath.set(file, { path: file, status: 'untracked' })
  }
  return [...byPath.values()].sort((a, b) => a.path.localeCompare(b.path))
}

async function renamedFrom(cwd: string, base: string, file: string): Promise<string | undefined> {
  const fields = (await git(cwd, ['diff', '-M', '--name-status', '--diff-filter=R', '-z', base])).split('\0')
  for (let i = 0; i + 2 < fields.length; i += 3) {
    if (fields[i + 2] === file) return fields[i + 1]
  }
  return undefined
}

export async function diff(cwd: string, base: string | undefined, file: string): Promise<FileDiff> {
  if (!base) return { text: '', isNew: true }
  const existed = (await git(cwd, ['ls-tree', '--name-only', base, '--', file])).trim() !== ''
  const oldPath = existed ? undefined : await renamedFrom(cwd, base, file)
  if (!existed && !oldPath) return { text: '', isNew: true }
  return { text: await git(cwd, ['diff', '-M', base, '--', ...(oldPath ? [oldPath] : []), file]), isNew: false }
}
