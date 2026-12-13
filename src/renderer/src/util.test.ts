import { describe, expect, it } from 'vitest'
import type { ModelOption, Thread } from '../../shared/types'
import { ago, bucketOf, countdown, duration, elapsed, filterMcp, isLongText, mcpCommand, modelChoices, plainError, resetsIn, statusLabel, tokens, usageLevel } from './util'

const thread = (more: Partial<Thread>): Thread => ({ state: 'open', run: 'idle', unread: false, ...more }) as Thread

describe('which group a thread is listed under', () => {
  it('puts what waits for you first, whatever else is true of it', () => {
    expect(bucketOf(thread({ run: 'blocked' }))).toBe('needs')
    expect(bucketOf(thread({ run: 'error' }))).toBe('needs')
    expect(bucketOf(thread({ unread: true, state: 'parked' }))).toBe('needs')
  })
  it('then working, then parked or your move; done is done', () => {
    expect(bucketOf(thread({ run: 'working' }))).toBe('working')
    expect(bucketOf(thread({ state: 'parked' }))).toBe('parked')
    expect(bucketOf(thread({}))).toBe('open')
    expect(bucketOf(thread({ state: 'done', run: 'error', unread: true }))).toBe('done')
  })
  it('says in words how a thread stands', () => {
    expect(statusLabel(thread({ run: 'blocked', pending: { kind: 'question' } as Thread['pending'] }))).toBe('Asking you')
    expect(statusLabel(thread({ run: 'blocked', pending: { kind: 'plan' } as Thread['pending'] }))).toBe('Plan to review')
    expect(statusLabel(thread({ run: 'blocked' }))).toBe('Needs permission')
    expect(statusLabel(thread({ unread: true }))).toBe('Finished, unread')
    expect(statusLabel(thread({}))).toBe('Your move')
  })
})

describe('times and amounts as you read them', () => {
  const now = 1_700_000_000_000
  it('says how long ago', () => {
    expect(ago(now - 10_000, now)).toBe('now')
    expect(ago(now - 5 * 60_000, now)).toBe('5m')
    expect(ago(now - 3 * 3_600_000, now)).toBe('3h')
    expect(ago(now - 2 * 86_400_000, now)).toBe('2d')
    expect(ago(now + 60_000, now)).toBe('now')
  })
  it('says how long something took or has been running', () => {
    expect(duration(8 * 60_000)).toBe('8 minutes')
    expect(duration(135 * 60_000)).toBe('2h 15m')
    expect(duration(30 * 3_600_000)).toBe('1 day')
    expect(elapsed(42_000)).toBe('42s')
    expect(elapsed(80_000)).toBe('1m 20s')
    expect(elapsed(3_725_000)).toBe('1h 02m')
  })
  it('counts down in seconds only for the last minute', () => {
    expect(countdown(42_000)).toBe('42s')
    expect(countdown(59_400)).toBe('1m')
    expect(countdown(60_001)).toBe('2m')
    expect(countdown(39 * 60_000 + 1_000)).toBe('40m')
    expect(countdown(3_600_000)).toBe('1h')
    expect(countdown(3_725_000)).toBe('1h 3m')
    expect(countdown(-5)).toBe('0s')
  })
  it('says when a limit starts again', () => {
    expect(resetsIn(now - 1, now)).toBe('now')
    expect(resetsIn(now + 25 * 60_000, now)).toBe('in 25m')
    expect(resetsIn(now + 130 * 60_000, now)).toBe('in 2h 10m')
  })
  it('shortens token counts and grades how full a limit is', () => {
    expect(tokens(950)).toBe('950')
    expect(tokens(84_312)).toBe('84k')
    expect(tokens(1_200_000)).toBe('1.2M')
    expect(tokens(12_000_000)).toBe('12M')
    expect([10, 70, 89, 90].map(usageLevel)).toEqual(['ok', 'busy', 'busy', 'over'])
  })
})

describe('the /mcp command', () => {
  it('is answered by AIDE, with what follows it as the filter', () => {
    expect(mcpCommand('/mcp')).toBe('')
    expect(mcpCommand('  /mcp  ')).toBe('')
    expect(mcpCommand('/mcp acme docs')).toBe('acme docs')
    expect(mcpCommand('/MCP shop')).toBe('shop')
  })
  it('leaves every other message for the agent', () => {
    expect(mcpCommand('/mcpx')).toBeUndefined()
    expect(mcpCommand('/mcp-setup')).toBeUndefined()
    expect(mcpCommand('look at /mcp')).toBeUndefined()
    expect(mcpCommand('/compact')).toBeUndefined()
  })
})

describe('filtering MCP servers', () => {
  const servers = [
    { name: 'claude.ai Acme Docs', status: 'needs-auth' },
    { name: 'claude.ai Shop', status: 'connected' },
    { name: 'shop-search', status: 'failed' }
  ]
  const label = (status: string): string => ({ 'needs-auth': 'Needs sign-in', connected: 'Connected', failed: 'Failed' })[status] ?? status
  const names = (filter: string): string[] => filterMcp(servers, filter, label).map((s) => s.name)

  it('shows all of them while the filter is empty', () => {
    expect(names('')).toHaveLength(3)
    expect(names('   ')).toHaveLength(3)
  })
  it('matches part of the name, in any case', () => {
    expect(names('SHOP')).toEqual(['claude.ai Shop', 'shop-search'])
    expect(names('docs')).toEqual(['claude.ai Acme Docs'])
  })
  it('needs every word, in any order', () => {
    expect(names('docs acme')).toEqual(['claude.ai Acme Docs'])
    expect(names('shop claude')).toEqual(['claude.ai Shop'])
  })
  it('matches the state as it is shown', () => {
    expect(names('failed')).toEqual(['shop-search'])
    expect(names('sign-in')).toEqual(['claude.ai Acme Docs'])
  })
  it('finds nothing when nothing matches', () => {
    expect(names('figma')).toEqual([])
  })
})

describe('a ticket text that is shown folded at first', () => {
  it('folds a text with many characters or many lines', () => {
    expect(isLongText('a'.repeat(501))).toBe(true)
    expect(isLongText(Array.from({ length: 9 }, () => 'line').join('\n'))).toBe(true)
  })
  it('shows a short text in full', () => {
    expect(isLongText('a'.repeat(500))).toBe(false)
    expect(isLongText(Array.from({ length: 8 }, () => 'line').join('\n'))).toBe(false)
  })
})

describe('an error from main as the person reads it', () => {
  it('drops the words the IPC bridge puts in front', () => {
    expect(plainError(new Error("Error invoking remote method 'api': Error: Jira has no issue SHOP-482."))).toBe('Jira has no issue SHOP-482.')
    expect(plainError('Could not reach Jira.')).toBe('Could not reach Jira.')
  })
})

describe('the models to choose from', () => {
  const reported: ModelOption[] = [
    { value: 'default', label: 'Default (recommended)', resolved: 'claude-fable-5-2' },
    { value: 'opus', label: 'Opus 5.5', resolved: 'claude-opus-5-5' },
    { value: 'claude-opus-5', label: 'Opus 5', resolved: 'claude-opus-5' },
    { value: 'sonnet', label: 'Sonnet 5.5', resolved: 'claude-sonnet-5-5' },
    { value: 'claude-fable-5-2', label: 'Fable 5.2', resolved: 'claude-fable-5-2' },
    { value: 'claude-fable-5-1', label: 'Fable 5.1', resolved: 'claude-fable-5-1' },
    { value: 'haiku', label: 'Haiku 5.5', resolved: 'claude-haiku-5-5' }
  ]
  const values = (current = ''): string[] => modelChoices(reported, current).map((m) => m.value)

  it('lists the names that run the newest version, and no older fixed versions', () => {
    expect(values()).toEqual(expect.arrayContaining(['opus', 'sonnet', 'haiku']))
    expect(values()).not.toContain('claude-opus-5')
    expect(values()).not.toContain('claude-fable-5-1')
    expect(values()).not.toContain('default')
  })
  it('lists the model the default runs when no name runs it', () => {
    expect(values()).toContain('claude-fable-5-2')
  })
  it('does not list the model the default runs twice when a name runs it', () => {
    const withAlias = [...reported, { value: 'fable', label: 'Fable', resolved: 'claude-fable-5-2' }]
    const listed = modelChoices(withAlias, '').map((m) => m.value)
    expect(listed).toContain('fable')
    expect(listed).not.toContain('claude-fable-5-2')
  })
  it('keeps the fixed version a thread already runs on', () => {
    expect(values('claude-opus-5')).toContain('claude-opus-5')
  })
})
