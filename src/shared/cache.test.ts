import { describe, expect, it } from 'vitest'
import { CACHE_1H, CACHE_5M, promptCacheAfter } from './types'

describe('promptCacheAfter', () => {
  it('starts a 5-minute cache when the answer wrote to the 5-minute cache', () => {
    expect(promptCacheAfter({ cache_creation_input_tokens: 900, cache_creation: { ephemeral_5m_input_tokens: 900 } }, 1000, undefined)).toEqual({ at: 1000, ttl: CACHE_5M })
  })

  it('starts an hour cache when the answer wrote to the hour cache', () => {
    expect(promptCacheAfter({ cache_creation_input_tokens: 900, cache_creation: { ephemeral_1h_input_tokens: 900, ephemeral_5m_input_tokens: 0 } }, 1000, undefined)).toEqual({ at: 1000, ttl: CACHE_1H })
  })

  it('a read keeps the length the cache was written with and starts it again', () => {
    expect(promptCacheAfter({ cache_read_input_tokens: 5000 }, 9000, { at: 1000, ttl: CACHE_1H })).toEqual({ at: 9000, ttl: CACHE_1H })
  })

  it('a read with nothing known before counts as the 5-minute cache', () => {
    expect(promptCacheAfter({ cache_read_input_tokens: 5000 }, 9000, undefined)).toEqual({ at: 9000, ttl: CACHE_5M })
  })

  it('an answer that used no cache leaves it as it was', () => {
    const before = { at: 1000, ttl: CACHE_5M }
    expect(promptCacheAfter({ cache_creation_input_tokens: 0, cache_read_input_tokens: 0 }, 9000, before)).toBe(before)
    expect(promptCacheAfter(undefined, 9000, before)).toBe(before)
  })
})
