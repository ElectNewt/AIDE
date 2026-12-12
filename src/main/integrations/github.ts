import { execFile, spawn } from 'node:child_process'
import { createHash } from 'node:crypto'
import type { GithubAuth, LinkFact, LinkItem, LinkState, PrDetails, Thread, Tone } from '../../shared/types'
import { parsePrUrl, prFileStatus } from '../../shared/types'
import * as git from '../git'
import { getJson, HttpError, sendJson, type Integration, type IntegrationContext } from './types'

interface PullRequest {
  number: number
  title: string
  html_url: string
  state: 'open' | 'closed'
  draft?: boolean
  merged_at?: string | null
  user?: { login?: string }
  head?: { ref?: string; sha?: string }
  requested_reviewers?: unknown[]
}

type Source = NonNullable<GithubAuth['source']>

interface Token {
  value: string
  source: Source
}

/** Only ever talk to hosts that are GitHub: github.com, or an Enterprise host with "github" in its name. */
export const isGithubHost = (host: string): boolean => /(^|\.)github\./i.test(host)

const apiBase = (host: string): string => (host === 'github.com' ? 'https://api.github.com' : `https://${host}/api/v3`)

/* ---------- signing in ---------- */

/** The GitHub CLI's own token for a host, when the CLI is installed and signed in. */
function ghToken(host: string): Promise<string | undefined> {
  return new Promise((resolve) => {
    execFile('gh', ['auth', 'token', '--hostname', host], { windowsHide: true, timeout: 5000 }, (err, stdout) =>
      resolve(err ? undefined : stdout.trim() || undefined)
    )
  })
}

/**
 * Asks git's credential helper for the host's credential. That helper keeps it
 * in the operating system's own store: Windows Credential Manager, or the
 * macOS Keychain. With `interactive`, a helper that can (Git Credential
 * Manager) opens the browser to sign in when it has nothing stored.
 */
function gitCredential(host: string, interactive: boolean): Promise<Record<string, string> | undefined> {
  return new Promise((resolve) => {
    const child = spawn('git', ['credential', 'fill'], {
      windowsHide: true,
      env: {
        ...process.env,
        // Never fall back to asking on a terminal that does not exist.
        GIT_TERMINAL_PROMPT: '0',
        GIT_ASKPASS: '',
        GCM_INTERACTIVE: interactive ? 'auto' : 'never'
      }
    })
    let out = ''
    const timer = setTimeout(() => child.kill(), interactive ? 300_000 : 8000)
    child.stdout.on('data', (chunk: Buffer) => (out += chunk.toString()))
    child.on('error', () => {
      clearTimeout(timer)
      resolve(undefined)
    })
    child.on('close', (code) => {
      clearTimeout(timer)
      if (code !== 0) return resolve(undefined)
      const fields: Record<string, string> = {}
      for (const line of out.split('\n')) {
        const at = line.indexOf('=')
        if (at > 0) fields[line.slice(0, at)] = line.slice(at + 1).trim()
      }
      resolve(fields.password ? fields : undefined)
    })
    child.stdin.end(`protocol=https\nhost=${host}\n\n`)
  })
}

/** Tells the credential helper the credential worked, so it keeps it. */
function approveCredential(fields: Record<string, string>): Promise<void> {
  return new Promise((resolve) => {
    const child = spawn('git', ['credential', 'approve'], { windowsHide: true })
    child.on('error', () => resolve())
    child.on('close', () => resolve())
    child.stdin.end(
      Object.entries(fields)
        .map(([key, value]) => `${key}=${value}`)
        .join('\n') + '\n\n'
    )
  })
}

const cache = new Map<string, { at: number; token: Promise<Token | undefined> }>()

export function forgetTokens(): void {
  cache.clear()
}

/**
 * The credential to use for a host, first match wins: the token saved in AIDE
 * (github.com only, so it never travels to a host it was not issued for), an
 * environment variable, git's credential store, then the GitHub CLI.
 */
function tokenFor(host: string, ctx: IntegrationContext): Promise<Token | undefined> {
  if (host === 'github.com') {
    const saved = ctx.secret('github')
    if (saved) return Promise.resolve({ value: saved, source: 'token' })
    const env = process.env.GH_TOKEN ?? process.env.GITHUB_TOKEN
    if (env) return Promise.resolve({ value: env, source: 'env' })
  } else if (process.env.GH_ENTERPRISE_TOKEN) {
    return Promise.resolve({ value: process.env.GH_ENTERPRISE_TOKEN, source: 'env' })
  }
  const hit = cache.get(host)
  if (hit && Date.now() - hit.at < 10 * 60_000) return hit.token
  const token = (async (): Promise<Token | undefined> => {
    const stored = await gitCredential(host, false)
    if (stored) return { value: stored.password, source: 'git' }
    const cli = await ghToken(host)
    return cli ? { value: cli, source: 'gh' } : undefined
  })()
  cache.set(host, { at: Date.now(), token })
  return token
}

function headers(token: Token | undefined): Record<string, string> {
  return {
    'User-Agent': 'aide-desktop',
    'X-GitHub-Api-Version': '2022-11-28',
    ...(token ? { Authorization: `Bearer ${token.value}` } : {})
  }
}

async function credentialHelper(): Promise<string> {
  return new Promise((resolve) => {
    execFile('git', ['config', '--get-all', 'credential.helper'], { windowsHide: true, timeout: 5000 }, (_err, stdout) =>
      resolve(String(stdout ?? ''))
    )
  })
}

/** How AIDE is signed in to github.com right now, and as whom. */
export async function auth(ctx: IntegrationContext): Promise<GithubAuth> {
  const [token, helper] = await Promise.all([tokenFor('github.com', ctx), credentialHelper()])
  const canSignIn = /manager/i.test(helper)
  if (!token) return { source: null, canSignIn }
  try {
    const user = await getJson<{ login?: string }>('https://api.github.com/user', headers(token))
    return { source: token.source, login: user.login, canSignIn }
  } catch (err) {
    if (err instanceof HttpError && err.status === 401) {
      // A stored credential GitHub no longer accepts is as good as none.
      if (token.source !== 'token') return { source: null, canSignIn }
      throw new Error('GitHub rejected the saved token.')
    }
    return { source: token.source, canSignIn }
  }
}

/** Signs in to github.com in the browser, through Git Credential Manager, which stores the result itself. */
export async function signIn(ctx: IntegrationContext): Promise<GithubAuth> {
  const fields = await gitCredential('github.com', true)
  if (!fields) {
    throw new Error(
      'The sign-in did not complete. It needs Git Credential Manager (part of Git for Windows; on macOS: brew install --cask git-credential-manager).'
    )
  }
  await approveCredential(fields)
  forgetTokens()
  return auth(ctx)
}

/* ---------- issues ---------- */

/**
 * An issue's title and state, for naming the thread that works on it. Asks
 * only where GitHub is switched on for the thread's project, and with the
 * same sign-in as for pull requests.
 */
export async function issue(
  ref: { host: string; owner: string; repo: string; number: number },
  ctx: IntegrationContext
): Promise<{ title: string; state: 'open' | 'closed' } | undefined> {
  const found = await issueText(ref, ctx)
  return found && { title: found.title, state: found.state }
}

/** The same, with what the issue says. */
export async function issueText(
  ref: { host: string; owner: string; repo: string; number: number },
  ctx: IntegrationContext
): Promise<{ title: string; state: 'open' | 'closed'; body: string } | undefined> {
  if (!ctx.settings.github.enabled || !isGithubHost(ref.host)) return undefined
  const token = await tokenFor(ref.host, ctx)
  const found = await getJson<{ title?: string; state?: string; body?: string | null }>(
    `${apiBase(ref.host)}/repos/${ref.owner}/${ref.repo}/issues/${ref.number}`,
    headers(token)
  )
  const title = found.title?.replace(/\s+/g, ' ').trim()
  return title ? { title, state: found.state === 'closed' ? 'closed' : 'open', body: (found.body ?? '').slice(0, 6000) } : undefined
}

/* ---------- pull requests ---------- */

function describe(pr: PullRequest): { status: string; tone: Tone; state: LinkState } {
  if (pr.merged_at) return { status: 'Merged', tone: 'done', state: 'merged' }
  if (pr.state === 'closed') return { status: 'Closed', tone: 'danger', state: 'closed' }
  if (pr.draft) return { status: 'Draft', tone: 'neutral', state: 'draft' }
  return { status: 'Open', tone: 'progress', state: 'open' }
}

const FAILED = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure'])

/** Checks and review of an open pull request. Each part is optional: a failure just leaves it out. */
async function facts(api: string, slug: string, pr: PullRequest, auth: Record<string, string>): Promise<LinkFact[]> {
  const out: LinkFact[] = []
  const sha = pr.head?.sha
  const [runs, combined, reviews] = await Promise.all([
    sha
      ? getJson<{ check_runs: { status: string; conclusion: string | null }[] }>(
          `${api}/repos/${slug}/commits/${sha}/check-runs?per_page=100`,
          auth
        ).catch(() => undefined)
      : undefined,
    sha
      ? getJson<{ state: string; total_count: number }>(`${api}/repos/${slug}/commits/${sha}/status`, auth).catch(
          () => undefined
        )
      : undefined,
    getJson<{ state: string; user?: { login?: string } }[]>(
      `${api}/repos/${slug}/pulls/${pr.number}/reviews?per_page=100`,
      auth
    ).catch(() => undefined)
  ])

  const checks = runs?.check_runs ?? []
  const legacy = combined && combined.total_count > 0 ? combined.state : undefined
  if (checks.length || legacy) {
    const failing = checks.filter((c) => c.conclusion && FAILED.has(c.conclusion)).length
    const running = checks.filter((c) => c.status !== 'completed').length
    if (failing || legacy === 'failure' || legacy === 'error') {
      out.push({ label: failing > 1 ? `${failing} checks failing` : 'Checks failing', tone: 'danger' })
    } else if (running || legacy === 'pending') out.push({ label: 'Checks running', tone: 'progress' })
    else out.push({ label: 'Checks passed', tone: 'done' })
  }

  if (reviews) {
    // Only each reviewer's latest verdict counts.
    const latest = new Map<string, string>()
    for (const review of reviews) {
      if (review.state === 'APPROVED' || review.state === 'CHANGES_REQUESTED' || review.state === 'DISMISSED') {
        latest.set(review.user?.login ?? '', review.state)
      }
    }
    const verdicts = [...latest.values()]
    if (verdicts.includes('CHANGES_REQUESTED')) out.push({ label: 'Changes requested', tone: 'danger' })
    else if (verdicts.includes('APPROVED')) out.push({ label: 'Approved', tone: 'done' })
    else if (pr.requested_reviewers?.length) out.push({ label: 'Review requested', tone: 'warn' })
  }
  return out
}

const factCache = new Map<string, { at: number; facts: LinkFact[] }>()

function explain(err: unknown, where: string, host: string, signedIn: boolean): string {
  if (err instanceof HttpError) {
    if (err.status === 401) return `GitHub rejected the sign-in for ${host}.`
    if (err.status === 403 || err.status === 429) {
      return signedIn ? 'GitHub rate limit reached. Try again in a minute.' : 'GitHub rate limit reached. Sign in to GitHub in Settings.'
    }
    if (err.status === 404 || err.status === 422) {
      return `Cannot see ${where}.${signedIn ? '' : ' Sign in to GitHub in Settings for private repositories.'}`
    }
    return `GitHub answered with an error (${err.status}) for ${where}.`
  }
  return `Could not reach ${host}.`
}

/** Branches nobody opens a pull request from. */
const TRUNKS = new Set(['main', 'master', 'develop', 'dev', 'trunk'])

export const github: Integration = {
  id: 'github',

  enabled: (ctx) => ctx.settings.github.enabled,

  /**
   * Only what belongs to this thread: pull requests opened from the branch the
   * thread works on, and pull requests the thread created or you attached.
   */
  async links(thread, ctx) {
    const byUrl = new Map<string, LinkItem>()
    const errors: string[] = []
    let sawGithubRepo = false

    const add = async (
      host: string,
      slug: string,
      pr: PullRequest,
      token: Token | undefined,
      removable: boolean,
      repoId: string | undefined
    ): Promise<void> => {
      if (byUrl.has(pr.html_url)) return
      const state = describe(pr)
      const item: LinkItem = {
        id: `github:${pr.html_url}`,
        kind: 'pr',
        relation: 'Pull request',
        label: `${slug.split('/')[1]}#${pr.number}`,
        title: pr.title,
        url: pr.html_url,
        meta: [pr.head?.ref, pr.user?.login].filter(Boolean).join(' · ') || undefined,
        removable,
        repoId,
        headSha: pr.head?.sha,
        ...state
      }
      byUrl.set(pr.html_url, item)
      if (state.state !== 'open' && state.state !== 'draft') return
      const key = `${pr.html_url}@${pr.head?.sha ?? ''}`
      const cached = factCache.get(key)
      if (cached && Date.now() - cached.at < 60_000) item.facts = cached.facts
      else {
        item.facts = await facts(apiBase(host), slug, pr, headers(token))
        factCache.set(key, { at: Date.now(), facts: item.facts })
      }
    }

    /** Which repository of the thread a GitHub repository is, so each pull request shows under its own. */
    const repoOf = new Map<string, string>()

    for (const repo of thread.repos) {
      const remote = await git.originRemote(repo.cwd)
      if (!remote || !isGithubHost(remote.host)) continue
      sawGithubRepo = true
      repoOf.set(`${remote.host}/${remote.owner}/${remote.repo}`.toLowerCase(), repo.repoId)
      // A thread in a shared folder works on whatever branch is checked out there now.
      const branch = repo.isolated ? repo.branch : await git.currentBranch(repo.cwd)
      if (!branch || (!repo.isolated && TRUNKS.has(branch))) continue
      const slug = `${remote.owner}/${remote.repo}`
      const token = await tokenFor(remote.host, ctx)
      try {
        const head = encodeURIComponent(`${remote.owner}:${branch}`)
        const prs = await getJson<PullRequest[]>(
          `${apiBase(remote.host)}/repos/${slug}/pulls?state=all&per_page=10&head=${head}`,
          headers(token)
        )
        for (const pr of prs) await add(remote.host, slug, pr, token, false, repo.repoId)
      } catch (err) {
        errors.push(explain(err, slug, remote.host, Boolean(token)))
      }
    }

    for (const url of thread.prs) {
      const ref = parsePrUrl(url)
      if (!ref || !isGithubHost(ref.host) || byUrl.has(url)) continue
      sawGithubRepo = true
      const slug = `${ref.owner}/${ref.repo}`
      const token = await tokenFor(ref.host, ctx)
      try {
        const pr = await getJson<PullRequest>(`${apiBase(ref.host)}/repos/${slug}/pulls/${ref.number}`, headers(token))
        await add(ref.host, slug, pr, token, true, repoOf.get(`${ref.host}/${slug}`.toLowerCase()))
      } catch (err) {
        errors.push(explain(err, `${slug}#${ref.number}`, ref.host, Boolean(token)))
      }
    }

    if (!sawGithubRepo) return undefined
    return {
      integration: 'github',
      title: 'Pull requests',
      items: [...byUrl.values()],
      error: errors.length ? [...new Set(errors)].join(' ') : undefined
    }
  }
}

export function prFileUrl(prUrl: string, path: string): string {
  return `${prUrl}/files#diff-${createHash('sha256').update(path).digest('hex')}`
}

interface PrFileJson {
  filename: string
  status: string
  additions: number
  deletions: number
}

const PR_FILES_SHOWN = 100

const detailsCache = new Map<string, { at: number; details: PrDetails }>()

export async function prDetails(url: string, ctx: IntegrationContext): Promise<PrDetails> {
  const ref = parsePrUrl(url)
  if (!ref || !isGithubHost(ref.host)) {
    throw new Error('That is not a GitHub pull request.')
  }
  if (!ctx.settings.github.enabled) {
    throw new Error('GitHub is switched off for this work.')
  }
  const cached = detailsCache.get(url)
  if (cached && Date.now() - cached.at < 30_000) {
    return cached.details
  }
  const slug = `${ref.owner}/${ref.repo}`
  const token = await tokenFor(ref.host, ctx)
  const at = `${apiBase(ref.host)}/repos/${slug}/pulls/${ref.number}`
  try {
    const [pr, files] = await Promise.all([
      getJson<PullRequest & { base?: { ref?: string }; changed_files?: number }>(at, headers(token)),
      getJson<PrFileJson[]>(`${at}/files?per_page=${PR_FILES_SHOWN}`, headers(token))
    ])
    const details: PrDetails = {
      title: pr.title,
      base: pr.base?.ref ?? '',
      head: pr.head?.ref ?? '',
      author: pr.user?.login,
      files: files.map((file) => ({
        path: file.filename,
        status: prFileStatus(file.status),
        added: file.additions,
        removed: file.deletions,
        url: prFileUrl(pr.html_url, file.filename)
      })),
      changedFiles: pr.changed_files ?? files.length
    }
    detailsCache.set(url, { at: Date.now(), details })
    return details
  } catch (err) {
    throw new Error(explain(err, `${slug}#${ref.number}`, ref.host, Boolean(token)))
  }
}

/** Whether there is a credential for github.com; without one GitHub allows only a few requests an hour. */
export async function signedIn(ctx: IntegrationContext): Promise<boolean> {
  return Boolean(await tokenFor('github.com', ctx))
}

/** Where a repository of a thread lives on GitHub, and the branch a pull request from it would go into. */
export async function target(
  repo: Thread['repos'][number],
  projectPath: string | undefined
): Promise<{ host: string; slug: string; base: string } | undefined> {
  const remote = await git.originRemote(repo.cwd)
  if (!remote || !isGithubHost(remote.host)) return undefined
  const base = repo.baseBranch ?? (await git.defaultBranch(projectPath ?? repo.cwd)) ?? 'main'
  return { host: remote.host, slug: `${remote.owner}/${remote.repo}`, base }
}

export interface NewPullRequest {
  host: string
  slug: string
  head: string
  base: string
  title: string
  body: string
  draft: boolean
}

/** The page on GitHub that opens this pull request by hand, with the title and description filled in. */
export function compareUrl(pr: NewPullRequest): string {
  const query = new URLSearchParams({ expand: '1', title: pr.title, body: pr.body })
  return `https://${pr.host}/${pr.slug}/compare/${encodeURIComponent(pr.base)}...${encodeURIComponent(pr.head)}?${query}`
}

/** Opens a pull request. Returns its URL, or undefined when AIDE is not signed in to that host. */
export async function createPr(pr: NewPullRequest, ctx: IntegrationContext): Promise<string | undefined> {
  const token = await tokenFor(pr.host, ctx)
  if (!token) return undefined
  try {
    const created = await sendJson<{ html_url: string }>(`${apiBase(pr.host)}/repos/${pr.slug}/pulls`, headers(token), {
      title: pr.title,
      body: pr.body,
      head: pr.head,
      base: pr.base,
      draft: pr.draft
    })
    return created.html_url
  } catch (err) {
    if (err instanceof HttpError && err.status === 422) {
      // Usually: a pull request for this branch exists already. Find it rather than fail.
      const owner = pr.slug.split('/')[0]
      const existing = await getJson<PullRequest[]>(
        `${apiBase(pr.host)}/repos/${pr.slug}/pulls?state=open&head=${encodeURIComponent(`${owner}:${pr.head}`)}`,
        headers(token)
      ).catch(() => [])
      if (existing[0]) return existing[0].html_url
      let why = ''
      try {
        const parsed = JSON.parse(err.body) as { message?: string; errors?: { message?: string }[] }
        why = parsed.errors?.[0]?.message ?? parsed.message ?? ''
      } catch {
        // Keep the generic message.
      }
      throw new Error(`GitHub would not open the pull request${why ? `: ${why}` : '.'}`)
    }
    if (err instanceof HttpError && (err.status === 401 || err.status === 403 || err.status === 404)) {
      // Signed in, but not allowed to write here: let the user finish in the browser.
      return undefined
    }
    throw err
  }
}
