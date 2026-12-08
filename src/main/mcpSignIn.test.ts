import { describe, expect, it } from 'vitest'
import { signInToMcp, type SignInSession, type SignInStart } from './mcpSignIn'

/** Stands in for Claude Code: a server that turns connected once `signedIn` is set, when it is connected again. */
function fake(start: SignInStart | undefined, options: { connectsBySelf?: boolean; failsAfterSignIn?: boolean } = {}) {
  const state = { signedIn: false, status: 'needs-auth', reconnects: 0, opened: [] as string[] }
  const session: SignInSession = {
    mcpAuthenticate: start ? async () => start : undefined,
    async mcpServerStatus() {
      // A server whose sign-in comes back to this computer is connected by Claude Code itself.
      if (options.connectsBySelf && state.signedIn) {
        state.status = options.failsAfterSignIn ? 'failed' : 'connected'
      }
      return [
        { name: 'acme', status: 'connected' },
        { name: 'claude.ai Shop', status: state.status }
      ]
    },
    async reconnectMcpServer() {
      state.reconnects++
      if (state.signedIn) {
        state.status = 'connected'
      }
    }
  }
  return { state, session }
}

/** A clock that moves on only when the sign-in waits; after `signInAt` waits you have finished in the browser. */
function clock(state: { signedIn: boolean }, signInAt: number) {
  let t = 0
  let waits = 0
  return {
    now: () => t,
    wait: async (ms: number) => {
      t += ms
      waits++
      if (waits >= signInAt) {
        state.signedIn = true
      }
    },
    waits: () => waits
  }
}

const run = (session: SignInSession, time: ReturnType<typeof clock>, signal = new AbortController().signal, opened: string[] = []) =>
  signInToMcp(session, 'claude.ai Shop', { open: (url) => opened.push(url), signal, timeoutMs: 60_000, everyMs: 2000, now: time.now, wait: time.wait })

describe('signing in to an MCP server', () => {
  it('opens the page, and connects a claude.ai connector again once you finished there', async () => {
    const { state, session } = fake({ authUrl: 'https://claude.example/connect', requiresUserAction: true, callbackExpected: false })
    const time = clock(state, 3)
    const opened: string[] = []
    await run(session, time, undefined, opened)
    expect(opened).toEqual(['https://claude.example/connect'])
    expect(state.status).toBe('connected')
    expect(time.waits()).toBe(3)
    expect(state.reconnects).toBe(3)
  })

  it('leaves a sign-in that comes back to this computer to Claude Code, without connecting again', async () => {
    const { state, session } = fake({ authUrl: 'https://auth.example/authorize', requiresUserAction: true, callbackExpected: true }, { connectsBySelf: true })
    const time = clock(state, 2)
    await run(session, time)
    expect(state.status).toBe('connected')
    expect(state.reconnects).toBe(0)
    expect(time.waits()).toBe(2)
  })

  it('stops waiting when such a sign-in failed', async () => {
    const { state, session } = fake({ authUrl: 'https://auth.example/authorize', callbackExpected: true }, { connectsBySelf: true, failsAfterSignIn: true })
    const time = clock(state, 2)
    await run(session, time)
    expect(state.status).toBe('failed')
    expect(time.waits()).toBe(2)
  })

  it('gives up when the time is over, if you never finished', async () => {
    const { state, session } = fake({ authUrl: 'https://claude.example/connect', callbackExpected: false })
    const time = clock(state, Infinity)
    await run(session, time)
    expect(state.status).toBe('needs-auth')
    expect(time.waits()).toBe(30)
  })

  it('stops at once when you cancel', async () => {
    const { state, session } = fake({ authUrl: 'https://claude.example/connect', callbackExpected: false })
    const cancel = new AbortController()
    const time = clock(state, Infinity)
    const wait = time.wait
    time.wait = async (ms) => {
      await wait(ms)
      cancel.abort()
    }
    await signInToMcp(session, 'claude.ai Shop', { open: () => undefined, signal: cancel.signal, timeoutMs: 60_000, everyMs: 2000, now: time.now, wait: time.wait })
    expect(state.reconnects).toBe(0)
  })

  it('says what to do when this Claude Code cannot sign in', async () => {
    const { session } = fake(undefined)
    await expect(run(session, clock({ signedIn: false }, 1))).rejects.toThrow('claude mcp login claude.ai Shop')
  })
})
