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
    const edited = await git.diff(tree.path, tree.baseSha, 'a.txt')
    expect(edited.isNew).toBe(false)
    expect(edited.text).toContain('+three')
    expect(await git.diff(tree.path, tree.baseSha, 'new.txt')).toEqual({ text: '', isNew: true })

    expect(await git.commitAll(tree.path, 'change things')).toBe(true)
    expect(await git.commitAll(tree.path, 'nothing left')).toBe(false)
    expect(await git.branchStatus(tree.path, tree.baseSha)).toMatchObject({ dirty: 0, commits: 1 })
    // Committed work still counts as changed since the thread began.
    expect((await git.changes(tree.path, tree.baseSha)).map((change) => `${change.path}:${change.status}`)).toEqual(['a.txt:modified', 'b.txt:deleted', 'new.txt:added'])

    await git.removeWorktree(repo, tree.path)
    expect(fs.existsSync(tree.path)).toBe(false)
  })
})

describe('the changes of one file', () => {
  it('are only the edited lines when the file was also renamed', async () => {
    const dir = path.join(tmp, 'renames')
    fs.mkdirSync(dir)
    run(dir, 'init', '-q', '-b', 'main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(dir, 'config', key, value)
    }
    const lines = Array.from({ length: 40 }, (_, i) => `line ${i + 1}`)
    write(dir, 'cart.txt', lines.join('\n') + '\n')
    run(dir, 'add', '-A')
    run(dir, 'commit', '-q', '-m', 'first')
    const base = await git.headSha(dir)

    run(dir, 'mv', 'cart.txt', 'basket.txt')
    write(dir, 'basket.txt', lines.with(19, 'edited').join('\n') + '\n')
    const renamed = await git.diff(dir, base, 'basket.txt')
    expect(renamed.isNew).toBe(false)
    expect(renamed.text).toContain('-line 20\n+edited\n')
    expect(renamed.text).not.toContain('line 1\n')
  })

  it('are the whole file only while it is new, committed or not', async () => {
    const base = await git.headSha(repo)
    const tree = await git.createWorktree({ name: 'shop', path: repo }, 'ws-new-file', 'shop', 'aide/new-file')
    write(tree.path, 'new.txt', 'hello\n')
    expect((await git.diff(tree.path, base, 'new.txt')).isNew).toBe(true)
    run(tree.path, 'add', '-A')
    run(tree.path, '-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '-m', 'add')
    expect((await git.diff(tree.path, base, 'new.txt')).isNew).toBe(true)
    expect(await git.diff(tree.path, base, 'a.txt')).toEqual({ text: '', isNew: false })
    await expect(git.diff(tree.path, 'no-such-commit', 'a.txt')).rejects.toThrow()
    await git.removeWorktree(repo, tree.path)
  })
})

describe('a branch and its origin', () => {
  // A repository with an origin of its own in the temporary folder, apart from the one above.
  let origin: string
  let clone: string
  const commit = (dir: string, file: string, message: string): void => {
    write(dir, file, `${message}\n`)
    run(dir, 'add', '-A')
    run(dir, 'commit', '-q', '-m', message)
  }

  beforeAll(() => {
    origin = path.join(tmp, 'acme.git')
    run(tmp, 'init', '-q', '--bare', '-b', 'main', origin)
    clone = path.join(tmp, 'acme')
    run(tmp, 'clone', '-q', origin, clone)
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(clone, 'config', key, value)
    }
    commit(clone, 'a.txt', 'first')
    run(clone, 'push', '-q', '-u', 'origin', 'main')
  })

  it('starts new work from origin when the local branch is only behind it', async () => {
    // Someone else pushes a commit; the local main does not have it yet.
    const other = path.join(tmp, 'acme-other')
    run(tmp, 'clone', '-q', origin, other)
    for (const [key, value] of [['user.name', 'Other'], ['user.email', 'other@example.com'], ['commit.gpgsign', 'false']]) {
      run(other, 'config', key, value)
    }
    commit(other, 'b.txt', 'second')
    run(other, 'push', '-q', 'origin', 'main')

    expect(await git.freshBase(clone, 'main')).toBe('origin/main')
    expect(run(clone, 'rev-parse', 'origin/main')).toBe(run(other, 'rev-parse', 'HEAD'))
  })

  it('keeps the local branch when it has commits origin does not have', async () => {
    run(clone, 'merge', '-q', '--ff-only', 'origin/main')
    commit(clone, 'c.txt', 'mine')
    expect(await git.freshBase(clone, 'main')).toBe('main')
  })

  it('uses the branch as it is when origin does not have it', async () => {
    run(clone, 'branch', 'only-here')
    expect(await git.freshBase(clone, 'only-here')).toBe('only-here')
    expect(await git.hasBranch(clone, 'only-here')).toBe(true)
    expect(await git.hasBranch(clone, 'nowhere')).toBe(false)
  })

  it('renames a branch nobody else has, in a worktree too, and tells a published one apart', async () => {
    const tree = await git.createWorktree({ name: 'acme', path: clone }, 'ws-rename', 'acme', 'aide/fix-cache-1a2b3c')
    expect(await git.isPublished(tree.path, tree.branch)).toBe(false)

    const next = await git.freeBranchName(clone, 'aide/SHOP-482-fix-cache-1a2b3c')
    expect(next).toBe('aide/SHOP-482-fix-cache-1a2b3c')
    await git.renameBranch(tree.path, tree.branch, next)
    expect(await git.currentBranch(tree.path)).toBe(next)
    // The name is taken now, so the next one asked for gets a number.
    expect(await git.freeBranchName(clone, next)).toBe(`${next}-2`)

    expect(await git.isPublished(clone, 'main')).toBe(true)
    await git.removeWorktree(clone, tree.path)
  })

  it('finds the checkouts an agent made in a thread\'s folder, with their repository and starting point', async () => {
    run(clone, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
    run(clone, 'fetch', '-q', 'origin')
    const folder = path.join(tmp, 'home', '.aide', 'worktrees', 'ws-found')
    fs.mkdirSync(path.join(folder, 'notes'), { recursive: true })
    const made = path.join(folder, 'acme')
    run(clone, 'worktree', 'add', '-q', '-b', 'SHOP-9-by-hand', made, 'origin/main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(made, 'config', key, value)
    }
    const start = run(made, 'rev-parse', 'HEAD')
    commit(made, 'd.txt', 'by hand')

    const found = await git.checkoutsIn(folder)
    expect(found.map((checkout) => ({ ...checkout, path: path.basename(checkout.path) }))).toEqual([
      { path: 'acme', commonDir: await git.commonDir(clone), branch: 'SHOP-9-by-hand' }
    ])
    expect(await git.forkPoint(made)).toEqual({ baseBranch: 'main', baseSha: start })
    expect(await git.checkoutsIn(path.join(tmp, 'nowhere'))).toEqual([])
    await git.removeWorktree(clone, made)
  })

  it('shows only the branch\'s own work after it takes in newer commits of the branch it came from', async () => {
    run(clone, 'fetch', '-q', 'origin')
    const tree = await git.createWorktree({ name: 'acme', path: clone }, 'ws-rebase', 'acme', 'aide/SHOP-482-rebase', 'origin/main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(tree.path, 'config', key, value)
    }
    commit(tree.path, 'mine.txt', 'my work')
    expect(await git.workBase(tree.path, tree.baseSha, 'main')).toBe(tree.baseSha)

    // Others land work on main; the branch is rebased on it.
    const other = path.join(tmp, 'acme-other')
    run(other, 'pull', '-q', '--ff-only', 'origin', 'main')
    commit(other, 'theirs-1.txt', 'their work')
    commit(other, 'theirs-2.txt', 'more of their work')
    run(other, 'push', '-q', 'origin', 'main')
    run(tree.path, 'fetch', '-q', 'origin')
    run(tree.path, 'rebase', '-q', 'origin/main')

    const names = async (base: string | undefined): Promise<string[]> => (await git.changes(tree.path, base)).map((change) => change.path)
    // The start saved when the checkout was made now brings in the others' files too.
    expect(await names(tree.baseSha)).toEqual(['mine.txt', 'theirs-1.txt', 'theirs-2.txt'])
    const base = await git.workBase(tree.path, tree.baseSha, 'main')
    expect(base).toBe(run(tree.path, 'rev-parse', 'origin/main'))
    expect(await names(base)).toEqual(['mine.txt'])
    expect((await git.branchStatus(tree.path, base)).commits).toBe(1)

    // The local main is behind origin's: its older common commit does not move the start back.
    expect(await git.workBase(tree.path, base, 'main')).toBe(base)
    // Without a branch to compare with, the saved start stays.
    expect(await git.workBase(tree.path, tree.baseSha, undefined)).toBe(tree.baseSha)
    await git.removeWorktree(clone, tree.path)
  })

  it('looks for changes again with few git processes while the branch has not moved', async () => {
    run(clone, 'fetch', '-q', 'origin')
    const tree = await git.createWorktree({ name: 'acme', path: clone }, 'ws-polled', 'acme', 'aide/SHOP-482-polled', 'origin/main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(tree.path, 'config', key, value)
    }
    const look = async (): Promise<string[]> =>
      (await git.changes(tree.path, await git.workBase(tree.path, tree.baseSha, 'main'))).map((change) => `${change.path}:${change.status}:${change.added}`)
    commit(tree.path, 'polled.txt', 'committed')
    expect(await look()).toEqual(['polled.txt:added:1'])

    const trace = path.join(tmp, 'polled-trace.txt')
    write(tree.path, 'polled.txt', 'committed\nand more\n')
    vi.stubEnv('GIT_TRACE', trace)
    const again = await look()
    vi.stubEnv('GIT_TRACE', undefined)
    expect(again).toEqual(['polled.txt:added:2'])
    const started = fs.readFileSync(trace, 'utf8').split('\n').filter((line) => line.includes('trace: built-in: git '))
    expect(started.length).toBeLessThanOrEqual(3)
    await git.removeWorktree(clone, tree.path)
  })

  it('sees work pushed straight to main, with no pull request, as landed once fetched', async () => {
    run(clone, 'fetch', '-q', 'origin')
    const tree = await git.createWorktree({ name: 'acme', path: clone }, 'ws-landed', 'acme', 'aide/SHOP-482-landed', 'origin/main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(tree.path, 'config', key, value)
    }
    expect(await git.isLanded(tree.path, tree.baseSha, 'main')).toBe(false)

    commit(tree.path, 'landed.txt', 'pushed to main')
    expect(await git.isLanded(tree.path, tree.baseSha, 'main')).toBe(false)

    const other = path.join(tmp, 'acme-other')
    run(tree.path, 'push', '-q', origin, 'HEAD:main')
    run(other, 'pull', '-q', '--ff-only', 'origin', 'main')
    commit(other, 'after.txt', 'pushed after it')
    run(other, 'push', '-q', 'origin', 'main')
    expect(run(tree.path, 'branch', '-r', '--contains', 'HEAD')).toBe('')
    expect(await git.isLanded(tree.path, tree.baseSha, 'main')).toBe(true)
    expect(await git.isLanded(tree.path, undefined, 'main')).toBe(false)
    expect(await git.isLanded(tree.path, tree.baseSha, undefined)).toBe(false)

    commit(tree.path, 'later.txt', 'made after the push')
    expect(await git.isLanded(tree.path, tree.baseSha, 'main')).toBe(false)
    await git.removeWorktree(clone, tree.path)
  })

  it('sees work merged through a pull request as landed, squashed or rebased too', async () => {
    const other = path.join(tmp, 'acme-other')
    const branch = async (name: string, files: string[]): Promise<git.Worktree> => {
      run(clone, 'fetch', '-q', 'origin')
      const tree = await git.createWorktree({ name: 'acme', path: clone }, `ws-${name}`, 'acme', `aide/SHOP-482-${name}`, 'origin/main')
      for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
        run(tree.path, 'config', key, value)
      }
      for (const file of files) commit(tree.path, file, `${name} ${file}`)
      run(tree.path, 'push', '-q', origin, `HEAD:refs/heads/aide/SHOP-482-${name}`)
      run(other, 'fetch', '-q', 'origin')
      run(other, 'checkout', '-q', 'main')
      run(other, 'pull', '-q', '--ff-only', 'origin', 'main')
      return tree
    }

    const squashed = await branch('squash', ['s1.txt', 's2.txt'])
    run(other, 'merge', '-q', '--squash', `origin/aide/SHOP-482-squash`)
    run(other, 'commit', '-q', '-m', 'Squashed pull request')
    run(other, 'push', '-q', 'origin', 'main')
    expect(await git.isLanded(squashed.path, squashed.baseSha, 'main')).toBe(true)

    const rebased = await branch('rebase', ['r1.txt', 'r2.txt'])
    commit(other, 'first-on-main.txt', 'landed before it')
    run(other, 'cherry-pick', `${rebased.baseSha}..origin/aide/SHOP-482-rebase`)
    run(other, 'push', '-q', 'origin', 'main')
    expect(await git.isLanded(rebased.path, rebased.baseSha, 'main')).toBe(true)

    const partly = await branch('partly', ['p1.txt', 'p2.txt'])
    run(other, 'cherry-pick', `origin/aide/SHOP-482-partly~1`)
    run(other, 'push', '-q', 'origin', 'main')
    expect(await git.isLanded(partly.path, partly.baseSha, 'main')).toBe(false)

    for (const tree of [squashed, rebased, partly]) await git.removeWorktree(clone, tree.path)
  })

  it('does not see work as landed when origin cannot be reached', async () => {
    run(clone, 'fetch', '-q', 'origin')
    const tree = await git.createWorktree({ name: 'acme', path: clone }, 'ws-offline', 'acme', 'aide/SHOP-482-offline', 'origin/main')
    for (const [key, value] of [['user.name', 'Test'], ['user.email', 'test@example.com'], ['commit.gpgsign', 'false']]) {
      run(tree.path, 'config', key, value)
    }
    commit(tree.path, 'offline.txt', 'not pushed')
    const url = run(clone, 'remote', 'get-url', 'origin')
    run(clone, 'remote', 'set-url', 'origin', path.join(tmp, 'gone.git'))
    try {
      expect(await git.isLanded(tree.path, tree.baseSha, 'main')).toBe(false)
    } finally {
      run(clone, 'remote', 'set-url', 'origin', url)
      await git.removeWorktree(clone, tree.path)
    }
  })
})

describe('where new work starts', () => {
  // Origin's main branch is "develop" here, as in some real repositories; others use "main" or "master".
  let origin: string
  let clone: string
  const setUp = (dir: string, name: string): void => {
    for (const [key, value] of [['user.name', name], ['user.email', `${name.toLowerCase()}@example.com`], ['commit.gpgsign', 'false']]) {
      run(dir, 'config', key, value)
    }
  }
  const commit = (dir: string, file: string, message: string): void => {
    write(dir, file, `${message}\n`)
    run(dir, 'add', '-A')
    run(dir, 'commit', '-q', '-m', message)
  }

  beforeAll(() => {
    const seed = path.join(tmp, 'shop-seed')
    fs.mkdirSync(seed)
    run(seed, 'init', '-q', '-b', 'develop')
    setUp(seed, 'Test')
    commit(seed, 'a.txt', 'first')
    run(seed, 'branch', 'main')
    origin = path.join(tmp, 'shop-start.git')
    run(tmp, 'clone', '-q', '--bare', seed, origin)
    clone = path.join(tmp, 'shop-start')
    run(tmp, 'clone', '-q', origin, clone)
    setUp(clone, 'Test')
    // The person's own checkout is on a feature branch, not on the main one.
    run(clone, 'checkout', '-q', '-b', 'SHOP-482-feature')
    commit(clone, 'b.txt', 'feature work')
  })

  it('starts from origin’s main branch when nothing else is named', async () => {
    expect(await git.defaultBranch(clone)).toBe('develop')
    expect(await git.startBranch(clone)).toBe('develop')
  })

  it('takes the chosen branch first, then the project’s where the repository has it', async () => {
    expect(await git.startBranch(clone, 'SHOP-482-feature', 'main')).toBe('SHOP-482-feature')
    expect(await git.startBranch(clone, undefined, 'main')).toBe('main')
    expect(await git.startBranch(clone, undefined, 'release')).toBe('develop')
  })

  it('starts from the newest commit of origin’s main branch', async () => {
    const other = path.join(tmp, 'shop-start-other')
    run(tmp, 'clone', '-q', origin, other)
    setUp(other, 'Other')
    commit(other, 'c.txt', 'pushed by someone else')
    run(other, 'push', '-q', 'origin', 'develop')

    const base = await git.freshBase(clone, (await git.startBranch(clone))!)
    expect(base).toBe('origin/develop')
    const tree = await git.createWorktree({ name: 'shop', path: clone }, 'ws-start', 'shop', 'aide/SHOP-482-start', base)
    expect(tree.baseSha).toBe(run(other, 'rev-parse', 'HEAD'))
    await git.removeWorktree(clone, tree.path)
  })

  it('uses the checkout as it is when origin names no main branch', async () => {
    const bare = path.join(tmp, 'shop-no-origin')
    fs.mkdirSync(bare)
    run(bare, 'init', '-q', '-b', 'trunk')
    expect(await git.startBranch(bare)).toBeUndefined()
  })
})
