import { describe, expect, it } from 'vitest'
import type { Thread } from '../../shared/types'
import { ago, bucketOf, duration, elapsed, resetsIn, statusLabel, tokens, usageLevel } from './util'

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
