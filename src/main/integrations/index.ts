import type { LinkGroup, Thread, TicketPreview } from '../../shared/types'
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

export async function lookupTicket(key: string, ctx: IntegrationContext): Promise<TicketPreview> {
  const source = ALL.find((integration) => integration.enabled(ctx) && integration.lookupTicket)
  if (!source?.lookupTicket) throw new Error('Enable a ticket integration (such as Jira) in Settings first.')
  return source.lookupTicket(key.trim().toUpperCase(), ctx)
}
