import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { UpdateState } from '../shared/types'

let checkout = ''
vi.mock('electron', () => ({ app: { isPackaged: false, getAppPath: () => checkout } }))

let scratch = ''
let elsewhere = ''

const git = (cwd: string, ...args: string[]): string =>
  execFileSync('git', ['-c', 'user.name=Sam', '-c', 'user.email=sam@example.com', '-c', 'commit.gpgsign=false', ...args], { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

const commit = (cwd: string, subject: string): string => {
  git(cwd, 'commit', '--quiet', '--allow-empty', '-m', subject)
  return git(cwd, 'rev-parse', 'HEAD')
}

async function look(builtFrom?: string, dev = false): Promise<UpdateState> {
  vi.resetModules()
  if (builtFrom !== undefined) vi.stubGlobal('__BUILT_FROM__', builtFrom)
  vi.stubEnv('ELECTRON_RENDERER_URL', dev ? 'http://localhost:5173' : undefined)
  const updates = await import('./updates')
  vi.useFakeTimers()
  let state = updates.start((next) => (state = next), scratch)
  vi.useRealTimers()
  await updates.check()
  return state
}

describe('looking for a newer AIDE', () => {
  let built = ''

  beforeEach(() => {
    scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-updates-'))
    const origin = path.join(scratch, 'origin.git')
    checkout = path.join(scratch, 'checkout')
    elsewhere = path.join(scratch, 'elsewhere')
    git(scratch, 'init', '--quiet', '--bare', '-b', 'main', origin)
    git(scratch, 'clone', '--quiet', origin, checkout)
    git(checkout, 'checkout', '--quiet', '-B', 'main')
    built = commit(checkout, 'First')
    git(checkout, 'push', '--quiet', '-u', 'origin', 'main')
    git(scratch, 'clone', '--quiet', origin, elsewhere)
  })

  afterEach(() => {
    vi.unstubAllGlobals()
    vi.unstubAllEnvs()
    fs.rmSync(scratch, { recursive: true, force: true, maxRetries: 5 })
  })

  it('has nothing to offer when it was built from the newest commit', async () => {
    expect(await look(built)).toMatchObject({ can: true, changes: [], error: undefined })
  })

  it('offers a commit the checkout does not have yet', async () => {
    commit(elsewhere, 'From elsewhere')
    git(elsewhere, 'push', '--quiet')
    expect((await look(built)).changes).toEqual(['From elsewhere'])
  })

  it('offers a commit the checkout already has but was not built from', async () => {
    commit(checkout, 'Committed here')
    git(checkout, 'push', '--quiet')
    expect((await look(built)).changes).toEqual(['Committed here'])
  })

  it('offers a commit of the checkout that was not pushed', async () => {
    commit(checkout, 'Only here')
    expect((await look(built)).changes).toEqual(['Only here'])
  })

  it('compares with the checkout when it does not know what it was built from', async () => {
    commit(checkout, 'Committed here')
    for (const unknown of [undefined, '', '0123456789012345678901234567890123456789']) {
      expect(await look(unknown)).toMatchObject({ changes: [], error: undefined })
    }
  })

  it('compares with the checkout in a development run', async () => {
    commit(checkout, 'Committed here')
    expect((await look(built, true)).changes).toEqual([])
  })
})
