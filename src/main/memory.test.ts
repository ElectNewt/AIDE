import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { hasOwnMemoryFolder, memoryFolderOf } from './memory'

let home: string

beforeAll(() => {
  home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aide-memory-')))
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
})
afterAll(() => {
  vi.unstubAllEnvs()
  fs.rmSync(home, { recursive: true, force: true })
})

describe('the memory of a repository', () => {
  it('is the folder Claude Code keeps for a session started in the original checkout', () => {
    expect(memoryFolderOf('/Users/sam/repos/shop', home)).toBe(path.join(home, '.claude', 'projects', '-Users-sam-repos-shop', 'memory'))
    expect(memoryFolderOf('/Users/sam.lee/my repos/shop_2', home)).toBe(path.join(home, '.claude', 'projects', '-Users-sam-lee-my-repos-shop-2', 'memory'))
  })
  it('lives where CLAUDE_CONFIG_DIR says, when it is set', () => {
    vi.stubEnv('CLAUDE_CONFIG_DIR', path.join(home, 'claude-config'))
    expect(memoryFolderOf('/work/shop', home)).toBe(path.join(home, 'claude-config', 'projects', '-work-shop', 'memory'))
    vi.stubEnv('CLAUDE_CONFIG_DIR', '')
  })
  it('is left to you when your settings name a memory folder of your own', () => {
    expect(hasOwnMemoryFolder(home)).toBe(false)
    fs.mkdirSync(path.join(home, '.claude'), { recursive: true })
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ model: 'x' }))
    expect(hasOwnMemoryFolder(home)).toBe(false)
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), JSON.stringify({ autoMemoryDirectory: '~/notes/memory' }))
    expect(hasOwnMemoryFolder(home)).toBe(true)
    fs.writeFileSync(path.join(home, '.claude', 'settings.json'), '{ not json')
    expect(hasOwnMemoryFolder(home)).toBe(false)
  })
})
