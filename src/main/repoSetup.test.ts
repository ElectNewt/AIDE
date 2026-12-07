import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { expandVariables, inFolder, parseFrontmatter, repoAgents, repoMcpServers } from './repoSetup'

let root: string
let home: string

function write(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, text)
}

beforeAll(() => {
  root = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aide-repo-setup-')))
  home = path.join(root, 'home')
  fs.mkdirSync(home)
  vi.stubEnv('CLAUDE_CONFIG_DIR', '')
})
afterAll(() => {
  vi.unstubAllEnvs()
  fs.rmSync(root, { recursive: true, force: true })
})

describe('the frontmatter of an agent file', () => {
  it('gives the fields and the text after them', () => {
    const { fields, body } = parseFrontmatter('---\nname: reviewer\ndescription: "Reviews a diff."\ntools: Read, Grep\n---\n\nYou review.\n')
    expect(fields).toEqual({ name: 'reviewer', description: 'Reviews a diff.', tools: 'Read, Grep' })
    expect(body).toBe('You review.')
  })
  it('reads lists and text that goes on over several lines', () => {
    const { fields } = parseFrontmatter('---\ndescription: >\n  Reviews a diff\n  of the shop.\ntools:\n  - Read\n  - Bash\n---\nBody')
    expect(fields).toEqual({ description: 'Reviews a diff of the shop.', tools: ['Read', 'Bash'] })
  })
  it('is empty when the file has none', () => {
    expect(parseFrontmatter('Just text')).toEqual({ fields: {}, body: 'Just text' })
  })
})

describe('the agents of a repository', () => {
  it('are read from .claude/agents, with their tools and model', () => {
    const repo = path.join(root, 'shop')
    write(path.join(repo, '.claude', 'agents', 'reviewer.md'), '---\nname: shop-reviewer\ndescription: Reviews shop code.\ntools: Read, Grep, Bash\nmodel: sonnet\n---\nYou review the shop.\n')
    write(path.join(repo, '.claude', 'agents', 'helper.md'), '---\ndescription: Helps.\n---\nYou help.\n')
    write(path.join(repo, '.claude', 'agents', 'broken.md'), '---\nname: broken\n---\nNo description.\n')
    expect(repoAgents(repo)).toEqual({
      helper: { description: 'Helps.', prompt: 'You help.' },
      'shop-reviewer': { description: 'Reviews shop code.', prompt: 'You review the shop.', tools: ['Read', 'Grep', 'Bash'], model: 'sonnet' }
    })
  })
  it('are none when the repository has no agents folder', () => {
    expect(repoAgents(path.join(root, 'nothing-here'))).toEqual({})
  })
})

describe('variables in .mcp.json', () => {
  it('are filled in from the environment, or from their default', () => {
    expect(expandVariables('${HOST}/api', { HOST: 'https://acme.test' })).toBe('https://acme.test/api')
    expect(expandVariables('${PORT:-8080}', {})).toBe('8080')
  })
  it('leave the value out when one is missing', () => {
    expect(expandVariables('Bearer ${TOKEN}', {})).toBeUndefined()
  })
})

describe('the MCP servers of a repository', () => {
  const servers = JSON.stringify({
    mcpServers: {
      tools: { command: 'shop-tools', args: ['mcp', '--port', '${SHOP_PORT:-9000}'] },
      docs: { type: 'http', url: 'https://docs.acme.test/mcp' },
      other: { command: 'other' }
    }
  })

  it('are only those you allowed in the settings of the original checkout', () => {
    const original = path.join(root, 'allowed')
    const worktree = path.join(root, 'allowed-worktree')
    write(path.join(worktree, '.mcp.json'), servers)
    write(path.join(original, '.claude', 'settings.local.json'), JSON.stringify({ enabledMcpjsonServers: ['tools', 'docs'] }))
    const found = repoMcpServers(worktree, original, home)
    expect(Object.keys(found).sort()).toEqual(['docs', 'tools'])
    expect(found.docs).toEqual({ type: 'http', url: 'https://docs.acme.test/mcp' })
    expect(found.tools).toEqual({ type: 'stdio', ...inFolder(worktree, 'shop-tools', ['mcp', '--port', '9000']) })
  })
  it('are all of them when you allowed every server of the project, except those you turned off', () => {
    const repo = path.join(root, 'all')
    write(path.join(repo, '.mcp.json'), servers)
    write(path.join(repo, '.claude', 'settings.local.json'), JSON.stringify({ enableAllProjectMcpServers: true, disabledMcpjsonServers: ['other'] }))
    expect(Object.keys(repoMcpServers(repo, repo, home)).sort()).toEqual(['docs', 'tools'])
  })
  it('follow what you chose for the project in .claude.json', () => {
    const repo = path.join(root, 'chosen')
    write(path.join(repo, '.mcp.json'), servers)
    write(path.join(home, '.claude.json'), JSON.stringify({ projects: { [repo]: { enabledMcpjsonServers: ['other'] } } }))
    expect(Object.keys(repoMcpServers(repo, repo, home))).toEqual(['other'])
    fs.rmSync(path.join(home, '.claude.json'))
  })
  it('are none that you did not allow', () => {
    const repo = path.join(root, 'unknown')
    write(path.join(repo, '.mcp.json'), servers)
    expect(repoMcpServers(repo, repo, home)).toEqual({})
  })
})

describe('a server that runs in its repository', () => {
  it('starts inside that folder on macOS and Linux', () => {
    expect(inFolder('/work/shop', 'yarn', ['start'], 'darwin')).toEqual({
      command: '/bin/sh',
      args: ['-c', 'cd "$1" && shift && exec "$@"', 'sh', '/work/shop', 'yarn', 'start']
    })
  })
  it('starts as it is on Windows', () => {
    expect(inFolder('C:\\work\\shop', 'yarn', ['start'], 'win32')).toEqual({ command: 'yarn', args: ['start'] })
  })
})
