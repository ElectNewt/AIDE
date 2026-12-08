/** What a Claude Code process offers for signing in to one of its MCP servers. */
export interface SignInSession {
  /** Not part of the SDK's published types yet, so it may be missing. */
  mcpAuthenticate?: (name: string) => Promise<SignInStart>
  mcpServerStatus(): Promise<{ name: string; status: string }[]>
  reconnectMcpServer(name: string): Promise<void>
}

/** Claude Code's answer when a sign-in starts. */
export interface SignInStart {
  /** The page to open in the browser. */
  authUrl?: string
  requiresUserAction?: boolean
  /**
   * True when the sign-in comes back to this computer (Claude Code waits for the browser on a local port).
   * False for a claude.ai connector: you connect it on claude.ai, and nothing comes back here.
   */
  callbackExpected?: boolean
}

export interface SignInOptions {
  open(url: string): void
  signal: AbortSignal
  /** How long to wait for you in the browser. */
  timeoutMs: number
  /** How often to look again. */
  everyMs: number
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

/**
 * Starts the sign-in, opens its page, and waits until the server is connected, you cancel, or the time is up.
 * A claude.ai connector is signed in on claude.ai: Claude Code does not learn of it by itself, so it is asked
 * to connect to the server again each time AIDE looks.
 */
export async function signInToMcp(session: SignInSession, server: string, options: SignInOptions): Promise<void> {
  const wait = options.wait ?? ((ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms)))
  const now = options.now ?? Date.now
  if (!session.mcpAuthenticate) {
    throw new Error(`This version of Claude Code cannot sign in from here. Run "claude mcp login ${server}" in a terminal.`)
  }
  const started = await session.mcpAuthenticate(server)
  if (started.authUrl) {
    options.open(started.authUrl)
  }
  // Without a page to open, the sign-in needs nothing from you; and an older Claude Code does not say.
  const elsewhere = Boolean(started.authUrl) && started.callbackExpected === false
  const deadline = now() + options.timeoutMs
  while (now() < deadline && !options.signal.aborted) {
    await wait(options.everyMs)
    if (options.signal.aborted) {
      break
    }
    if (elsewhere) {
      // Until you finish on claude.ai, this connects to nothing; that is expected.
      await session.reconnectMcpServer(server).catch(() => undefined)
    }
    const status = (await session.mcpServerStatus()).find((s) => s.name === server)?.status
    if (status === 'connected') {
      break
    }
    // A server that signs in on this computer says when it is done, also when it failed. A connector cannot
    // fail before you finished on claude.ai, so for it only a connection ends the wait.
    if (!elsewhere && status && status !== 'needs-auth' && status !== 'pending') {
      break
    }
  }
}
