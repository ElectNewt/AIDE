import { describe, expect, it } from 'vitest'
import { Inbox, liveTasks, mustRestart, sessionKey } from './session'

async function take<T>(source: AsyncIterator<T>, count: number): Promise<T[]> {
  const out: T[] = []
  for (let i = 0; i < count; i++) {
    const next = await source.next()
    if (next.done) {
      break
    }
    out.push(next.value)
  }
  return out
}

describe('the inbox of a session', () => {
  it('hands out what was pushed, in order, and waits for more while it is open', async () => {
    const inbox = new Inbox<string>()
    const reader = inbox[Symbol.asyncIterator]()
    inbox.push('first')
    expect(await take(reader, 1)).toEqual(['first'])
    let got: string | undefined
    const waiting = reader.next().then((next) => (got = next.value as string))
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(got).toBeUndefined()
    inbox.push('second')
    await waiting
    expect(got).toBe('second')
  })

  it('ends once closed, after what was already pushed', async () => {
    const inbox = new Inbox<string>()
    inbox.push('last')
    inbox.close()
    const seen: string[] = []
    for await (const item of inbox) {
      seen.push(item)
    }
    expect(seen).toEqual(['last'])
    expect(inbox.isClosed).toBe(true)
  })

  it('ends a reader that is waiting when it is closed', async () => {
    const inbox = new Inbox<string>()
    const reader = inbox[Symbol.asyncIterator]()
    const waiting = reader.next()
    inbox.close()
    expect((await waiting).done).toBe(true)
  })

  it('ignores what is pushed after it is closed', async () => {
    const inbox = new Inbox<string>()
    inbox.close()
    inbox.push('late')
    const seen: string[] = []
    for await (const item of inbox) {
      seen.push(item)
    }
    expect(seen).toEqual([])
  })
})

describe('the key of a session', () => {
  const base = {
    cwd: '/work/shop',
    additionalDirectories: ['/work/api'],
    systemPrompt: { type: 'preset', preset: 'claude_code', append: 'Ticket SHOP-482.' },
    allowedTools: ['mcp__aide__link_ticket'],
    mcpServers: { aide: { type: 'sdk', name: 'aide', instance: { live: true } } }
  }

  it('is the same for the same options, whatever the order of their keys', () => {
    const reordered = {
      mcpServers: { aide: { instance: { live: false }, name: 'aide', type: 'sdk' } },
      allowedTools: ['mcp__aide__link_ticket'],
      systemPrompt: { append: 'Ticket SHOP-482.', preset: 'claude_code', type: 'preset' },
      additionalDirectories: ['/work/api'],
      cwd: '/work/shop'
    }
    expect(sessionKey(reordered)).toBe(sessionKey(base))
  })

  it('changes when a repository joins or the briefing changes', () => {
    expect(sessionKey({ ...base, additionalDirectories: ['/work/api', '/work/web'] })).not.toBe(sessionKey(base))
    expect(sessionKey({ ...base, systemPrompt: { ...base.systemPrompt, append: 'Ticket SHOP-483.' } })).not.toBe(sessionKey(base))
    expect(sessionKey({ ...base, cwd: '/work/other' })).not.toBe(sessionKey(base))
  })

  it('changes when an MCP server of a repository is added', () => {
    const more = { ...base, mcpServers: { ...base.mcpServers, shop: { command: 'shop-mcp' } } }
    expect(sessionKey(more)).not.toBe(sessionKey(base))
  })
})

describe('restarting a session for the next turn', () => {
  it('happens when what it was started with changed', () => {
    expect(mustRestart('a', 'b', 0)).toBe(true)
    expect(mustRestart('a', 'a', 0)).toBe(false)
  })

  it('waits while work runs in the background, so that work is not stopped', () => {
    expect(mustRestart('a', 'b', 1)).toBe(false)
  })
})

describe('the background work of a session', () => {
  it('leaves out watchers that are not work of their own', () => {
    expect(
      liveTasks([
        { task_id: 'b1', task_type: 'local_bash', description: 'npm run build' },
        { task_id: 'w1', task_type: 'monitor', description: 'watch', ambient: true }
      ])
    ).toEqual([{ id: 'b1', kind: 'local_bash', description: 'npm run build' }])
  })
})
