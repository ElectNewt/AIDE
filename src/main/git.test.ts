import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import * as git from './git'
import { isInside, pathKey } from './projects'

// A repository of its own in a temporary folder. Worktrees go under the home
// folder, so the home folder is a temporary one too: nothing real is touched.
let tmp: string
let repo: string
const run = (cwd: string, ...args: string[]): string => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const write = (dir: string, file: string, text: string): void => fs.writeFileSync(path.join(dir, file), text)

beforeAll(() => {
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aide-git-')))
  vi.stubEnv('USERPROFILE', path.join(tmp, 'home'))
  vi.stubEnv('HOME', path.join(tmp, 'home'))
  // If this does not hold, the tests below would write into your real home folder: stop here.
  if (os.homedir() !== path.join(tmp, 'home')) throw new Error('The home folder could not be pointed at a temporary one.')

  repo = path.join(tmp, 'shop')
  fs.mkdirSync(repo)
  run(repo, 'init', '-q', '-b', 'main')
  run(repo, 'config', 'user.name', 'Test')
  run(repo, 'config', 'user.email', 'test@example.com')
  run(repo, 'config', 'commit.gpgsign', 'false')
  run(repo, 'config', 'core.autocrlf', 'false')
  write(repo, 'a.txt', 'one\ntwo\n')
  write(repo, 'b.txt', 'keep\n')
  write(repo, '.gitignore', 'node_modules/\n.env\n')
  run(repo, 'add', '-A')
  run(repo, 'commit', '-q', '-m', 'first')
})
afterAll(() => {
  vi.unstubAllEnvs()
  fs.rmSync(tmp, { recursive: true, force: true })
})

describe('names', () => {
  it('makes a name safe for a branch and a folder', () => {
    expect(git.slugify('Fix the stale cache!')).toBe('fix-the-stale-cache')
    expect(git.slugify('  SHOP-482: Añadir caché  ')).toBe('shop-482-an-adir-cache')
    expect(git.slugify('!!!')).toBe('thread')
    expect(git.slugify('a'.repeat(60)).length).toBe(36)
    expect(git.slugify('word '.repeat(12))).not.toMatch(/-$/)
  })
  it('compares folders the way the system does', () => {
    expect(isInside(path.join(tmp, 'shop', 'src'), path.join(tmp, 'shop'))).toBe(true)
    expect(isInside(path.join(tmp, 'shop'), path.join(tmp, 'shop'))).toBe(true)
    expect(isInside(path.join(tmp, 'shop-2'), path.join(tmp, 'shop'))).toBe(false)
    expect(isInside(tmp, path.join(tmp, 'shop'))).toBe(false)
    if (process.platform === 'win32') expect(pathKey('C:\\Repos\\Shop')).toBe(pathKey('c:\\repos\\shop'))
  })
})

describe('a repository', () => {
  it('is told from a plain folder', async () => {
    expect(await git.isRepo(repo)).toBe(true)
    expect(await git.isRepo(tmp)).toBe(false)
    expect(await git.currentBranch(repo)).toBe('main')
    expect(await git.headSha(repo)).toMatch(/^[0-9a-f]{40}$/)
    expect(await git.listBranches(repo)).toEqual(['main'])
  })

  it('has no worktrees before its first commit, and says so', async () => {
    const empty = path.join(tmp, 'empty')
    fs.mkdirSync(empty)
    run(empty, 'init', '-q')
    expect(await git.headSha(empty)).toBeUndefined()
    await expect(git.createWorktree({ name: 'empty', path: empty }, 'ws-empty', 'empty', 'aide/x')).rejects.toThrow(/has no commits yet/)
  })

  it('reads where origin lives from either form of address', async () => {
    expect(await git.originRemote(repo)).toBeUndefined()
    run(repo, 'remote', 'add', 'origin', 'https://github.com/acme/shop.git')
    expect(await git.originRemote(repo)).toEqual({ host: 'github.com', owner: 'acme', repo: 'shop' })
    run(repo, 'remote', 'set-url', 'origin', 'git@github.acme.dev:team/sub/shop.git')
    expect(await git.originRemote(repo)).toEqual({ host: 'github.acme.dev', owner: 'team/sub', repo: 'shop' })
    run(repo, 'remote', 'remove', 'origin')
  })
})

describe('a thread’s own checkout', () => {
  it('gets a folder and a branch of its own, and the next free name when the branch is taken', async () => {
    const base = await git.headSha(repo)
    const first = await git.createWorktree({ name: 'shop', path: repo }, 'ws-one', 'shop', 'aide/fix-cache')
    expect(first).toEqual({ path: path.join(tmp, 'home', '.aide', 'worktrees', 'ws-one', 'shop'), branch: 'aide/fix-cache', baseSha: base })
    expect(fs.existsSync(path.join(first.path, 'a.txt'))).toBe(true)
    expect(await git.currentBranch(first.path)).toBe('aide/fix-cache')

    const second = await git.createWorktree({ name: 'shop', path: repo }, 'ws-two', 'shop', 'aide/fix-cache')
    expect(second.branch).toBe('aide/fix-cache-2')

    await git.removeWorktree(repo, second.path)
    expect(fs.existsSync(second.path)).toBe(false)
    // Its folder for the thread goes with the last worktree in it.
    expect(fs.existsSync(path.dirname(second.path))).toBe(false)
    expect(await git.deleteBranch(repo, 'aide/fix-cache-2')).toBe(true)
    expect(await git.deleteBranch(repo, 'aide/fix-cache-2')).toBe(false)
  })

  it('shows what changed since it began, committed or not', async () => {
    const tree = await git.createWorktree({ name: 'shop', path: repo }, 'ws-changes', 'shop', 'aide/changes')
    run(tree.path, 'config', 'user.name', 'Test')
    run(tree.path, 'config', 'user.email', 'test@example.com')
    expect(await git.changes(tree.path, tree.baseSha)).toEqual([])
    expect(await git.branchStatus(tree.path, tree.baseSha)).toEqual({ dirty: 0, commits: 0, unpushed: undefined, hasRemote: false })

    write(tree.path, 'a.txt', 'one\ntwo\nthree\n')
    fs.rmSync(path.join(tree.path, 'b.txt'))
    write(tree.path, 'new.txt', 'hello\n')
    write(tree.path, '.env', 'SECRET=1\n')
    expect(await git.changes(tree.path, tree.baseSha)).toEqual([
      { path: 'a.txt', status: 'modified', added: 1, removed: 0 },
      { path: 'b.txt', status: 'deleted', added: 0, removed: 1 },
      { path: 'new.txt', status: 'untracked' }
    ])
    expect((await git.branchStatus(tree.path, tree.baseSha)).dirty).toBe(3)
    expect(await git.isIgnored(tree.path, '.env')).toBe(true)
    expect(await git.isIgnored(tree.path, 'new.txt')).toBe(false)
    expect(await git.ignored(tree.path)).toEqual(['.env'])
    expect(await git.diff(tree.path, tree.baseSha, 'a.txt')).toContain('+three')

    expect(await git.commitAll(tree.path, 'change things')).toBe(true)
    expect(await git.commitAll(tree.path, 'nothing left')).toBe(false)
    expect(await git.branchStatus(tree.path, tree.baseSha)).toMatchObject({ dirty: 0, commits: 1 })
    // Committed work still counts as changed since the thread began.
    expect((await git.changes(tree.path, tree.baseSha)).map((change) => `${change.path}:${change.status}`)).toEqual(['a.txt:modified', 'b.txt:deleted', 'new.txt:added'])

    await git.removeWorktree(repo, tree.path)
    expect(fs.existsSync(tree.path)).toBe(false)
  })
})
