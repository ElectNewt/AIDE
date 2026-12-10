import type { LinkItem, LinkState, TicketPreview, TicketRef, Tone } from '../../shared/types'
import { jiraToMarkdown } from './jiraMarkup'
import { getJson, HttpError, type Integration, type IntegrationContext } from './types'

interface JiraStatus {
  name?: string
  statusCategory?: { key?: string }
}

interface JiraIssueRef {
  key: string
  fields?: {
    summary?: string
    status?: JiraStatus
    issuetype?: { name?: string }
  }
}

interface JiraIssue extends JiraIssueRef {
  fields?: JiraIssueRef['fields'] & {
    description?: string | null
    assignee?: { displayName?: string } | null
    parent?: JiraIssueRef
  }
}

const KEY = /^[A-Z][A-Z0-9]{1,9}-\d{1,6}$/

function baseUrl(ctx: IntegrationContext): string {
  const url = ctx.settings.jira.baseUrl.trim().replace(/\/+$/, '')
  if (!/^https?:\/\/[^/]+/i.test(url)) throw new Error('Set the Jira site address in Settings, e.g. https://yourcompany.atlassian.net')
  return url
}

function authHeaders(ctx: IntegrationContext): Record<string, string> {
  const token = ctx.secret('jira')
  if (!token) throw new Error('Add your Jira API token in Settings.')
  if (ctx.settings.jira.auth === 'server') return { Authorization: `Bearer ${token}` }
  const email = ctx.settings.jira.email.trim()
  if (!email) throw new Error('Add the email of your Atlassian account in Settings.')
  return { Authorization: `Basic ${Buffer.from(`${email}:${token}`).toString('base64')}` }
}

async function fetchIssue(ctx: IntegrationContext, key: string, fields: string): Promise<JiraIssue> {
  if (!KEY.test(key)) throw new Error(`"${key}" does not look like a Jira issue key.`)
  try {
    // API v2 exists on both Jira Cloud and Data Center, and returns descriptions as plain text.
    return await getJson<JiraIssue>(`${baseUrl(ctx)}/rest/api/2/issue/${key}?fields=${fields}`, authHeaders(ctx))
  } catch (err) {
    if (err instanceof HttpError) {
      if (err.status === 401) throw new Error('Jira rejected the credentials. Check the email and token in Settings.')
      if (err.status === 403) throw new Error(`Your Jira account may not view ${key}.`)
      if (err.status === 404) throw new Error(`Jira has no issue ${key}, or your account cannot see it.`)
      throw new Error(`Jira answered with an error (${err.status}).`)
    }
    if (err instanceof Error && (err.name === 'TimeoutError' || err.name === 'TypeError')) {
      throw new Error('Could not reach Jira. Check the site address and your network or VPN.')
    }
    throw err
  }
}

/** Jira sorts every status, whatever a team calls it, into one of three categories. */
function stateOf(status: JiraStatus | undefined): { state: LinkState; tone: Tone } {
  const category = status?.statusCategory?.key
  if (category === 'done') return { state: 'done', tone: 'done' }
  if (category === 'indeterminate') return { state: 'progress', tone: 'progress' }
  return { state: 'todo', tone: 'neutral' }
}

function toItem(ctx: IntegrationContext, relation: string, issue: JiraIssueRef, meta?: string): LinkItem {
  return {
    id: `jira:${relation}:${issue.key}`,
    kind: 'ticket',
    relation,
    label: issue.key,
    title: issue.fields?.summary ?? '',
    url: `${baseUrl(ctx)}/browse/${issue.key}`,
    status: issue.fields?.status?.name,
    ...stateOf(issue.fields?.status),
    meta: meta ?? issue.fields?.issuetype?.name
  }
}

export const jira: Integration = {
  id: 'jira',

  enabled: (ctx) => ctx.settings.jira.enabled,

  /** Only what this thread is about: its ticket, and the parent that says why the ticket exists. */
  async links(thread, ctx) {
    if (!thread.ticket) return undefined
    const issue = await fetchIssue(ctx, thread.ticket, 'summary,status,issuetype,assignee,parent')
    const fields = issue.fields ?? {}
    const items: LinkItem[] = [
      toItem(
        ctx,
        'Ticket',
        issue,
        [fields.issuetype?.name, fields.assignee?.displayName].filter(Boolean).join(' · ') || undefined
      )
    ]
    if (fields.parent) items.push(toItem(ctx, 'Parent', fields.parent))
    return { integration: 'jira', title: 'Jira', items }
  },

  async lookupTicket(key, ctx): Promise<TicketPreview> {
    const issue = await fetchIssue(ctx, key, 'summary,status,description')
    return {
      key: issue.key,
      title: issue.fields?.summary ?? '',
      description: jiraToMarkdown(issue.fields?.description ?? '').slice(0, 6000),
      status: issue.fields?.status?.name,
      state: stateOf(issue.fields?.status).state,
      url: `${baseUrl(ctx)}/browse/${issue.key}`
    }
  },

  /** Follows "parent" upwards: sub-task to task, task to epic, epic to whatever your Jira puts above epics. */
  async ancestors(key, ctx): Promise<TicketRef[]> {
    const out: TicketRef[] = []
    let current = key
    for (let level = 0; level < 6; level++) {
      const parent = (await fetchIssue(ctx, current, 'summary,status,issuetype,parent')).fields?.parent
      if (!parent?.key || parent.key === key || out.some((seen) => seen.key === parent.key)) break
      out.push({
        key: parent.key,
        title: parent.fields?.summary ?? parent.key,
        status: parent.fields?.status?.name,
        state: stateOf(parent.fields?.status).state,
        url: `${baseUrl(ctx)}/browse/${parent.key}`
      })
      current = parent.key
    }
    return out
  }
}
