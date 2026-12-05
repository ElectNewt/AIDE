import type { LinkGroup, SecretName, Settings, Thread, TicketPreview, TicketRef } from '../../shared/types'

export interface IntegrationContext {
  settings: Settings
  secret(name: SecretName): string | undefined
}

/**
 * An optional connection to an outside system. Each one is switched on in
 * Settings and contributes a group to a thread's Links panel. To add another
 * system (Linear, GitLab, Azure DevOps…), implement this and register it in
 * ./index.ts.
 */
export interface Integration {
  id: string
  enabled(ctx: IntegrationContext): boolean
  /** What this system knows about the thread, or undefined when it has nothing to say. */
  links(thread: Thread, ctx: IntegrationContext): Promise<LinkGroup | undefined>
  /** For ticket systems: fetch a ticket so a thread can be started from it. */
  lookupTicket?(key: string, ctx: IntegrationContext): Promise<TicketPreview>
  /** For ticket systems with a hierarchy: what the ticket is part of, nearest first (its task, epic, initiative). */
  ancestors?(key: string, ctx: IntegrationContext): Promise<TicketRef[]>
}

export async function getJson<T>(url: string, headers: Record<string, string>): Promise<T> {
  const response = await fetch(url, {
    headers: { Accept: 'application/json', ...headers },
    signal: AbortSignal.timeout(12_000)
  })
  if (!response.ok) throw new HttpError(response.status, await response.text().catch(() => ''))
  return (await response.json()) as T
}

export async function sendJson<T>(url: string, headers: Record<string, string>, body: unknown): Promise<T> {
  const response = await fetch(url, {
    method: 'POST',
    headers: { Accept: 'application/json', 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(20_000)
  })
  if (!response.ok) throw new HttpError(response.status, await response.text().catch(() => ''))
  return (await response.json()) as T
}

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly body: string
  ) {
    super(`HTTP ${status}`)
  }
}
