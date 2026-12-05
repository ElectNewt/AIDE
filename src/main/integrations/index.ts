import type { LinkGroup, Thread, TicketPreview, TicketRef } from '../../shared/types'
import { github } from './github'
import { jira } from './jira'
import type { Integration, IntegrationContext } from './types'

/** Every integration AIDE knows. Each is off until enabled in Settings. */
const ALL: Integration[] = [jira, github]

const TITLES: Record<string, string> = { jira: 'Jira', github: 'Pull requests' }

/** Asks each enabled integration what it knows about a thread. One failing never hides the others. */
export async function linksFor(thread: Thread, ctx: IntegrationContext): Promise<LinkGroup[]> {
  const groups = await Promise.all(
    ALL.filter((integration) => integration.enabled(ctx)).map(async (integration) => {
      try {
        return await integration.links(thread, ctx)
      } catch (err) {
        return {
          integration: integration.id,
          title: TITLES[integration.id] ?? integration.id,
          items: [],
          error: err instanceof Error ? err.message : String(err)
        }
      }
    })
  )
  return groups.filter((group): group is LinkGroup => Boolean(group))
}

/** Whether any enabled integration knows tickets, so a key in a thread's text or branch can be linked. */
export function hasTickets(ctx: IntegrationContext): boolean {
  return ALL.some((integration) => integration.enabled(ctx) && integration.lookupTicket)
}

/** Whether anything is enabled that can say something about a thread. */
export function anyEnabled(ctx: IntegrationContext): boolean {
  return ALL.some((integration) => integration.enabled(ctx))
}

/** What a ticket is part of, nearest first; empty where the ticket system has no hierarchy. */
export async function ticketAncestors(key: string, ctx: IntegrationContext): Promise<TicketRef[]> {
  const source = ALL.find((integration) => integration.enabled(ctx) && integration.ancestors)
  return source?.ancestors ? source.ancestors(key.trim().toUpperCase(), ctx) : []
}

export async function lookupTicket(key: string, ctx: IntegrationContext): Promise<TicketPreview> {
  const source = ALL.find((integration) => integration.enabled(ctx) && integration.lookupTicket)
  if (!source?.lookupTicket) throw new Error('Enable a ticket integration (such as Jira) in Settings first.')
  return source.lookupTicket(key.trim().toUpperCase(), ctx)
}
