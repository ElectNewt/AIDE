import { app, safeStorage } from 'electron'
import fs from 'node:fs'
import path from 'node:path'
import type { AppState, Item, Project, SearchHit, SecretName, Settings, Thread, ThreadFile } from '../shared/types'
import { describeTool } from '../shared/tools'

const DEFAULT_SETTINGS: Settings = {
  autoRecap: true,
  notifications: true,
  editorCommand: 'code',
  defaultPermissionMode: 'acceptEdits',
  defaultModel: '',
  defaultEffort: '',
  terminalShell: '',
  branchPrefix: 'aide/',
  jira: { enabled: false, baseUrl: '', auth: 'cloud', email: '', hasToken: false },
  github: { enabled: false, hasToken: false }
}

/** Shape of a thread saved before threads could span several repositories. */
interface LegacyThread {
  isolated?: boolean
  branch?: string
  baseSha?: string
  files?: (string | ThreadFile)[]
}

/**
 * Everything AIDE remembers so you don't have to: projects, threads and their
 * state in one JSON file, plus an append-only transcript per thread.
 */
export class Store {
  state: AppState
  private readonly file: string
  private readonly secretsFile: string
  private readonly transcripts: string
  private timer: NodeJS.Timeout | undefined
  private secrets: Partial<Record<SecretName, string>> = {}

  constructor() {
    const dir = app.getPath('userData')
    this.file = path.join(dir, 'aide-state.json')
    this.secretsFile = path.join(dir, 'aide-secrets.json')
    this.transcripts = path.join(dir, 'transcripts')
    fs.mkdirSync(this.transcripts, { recursive: true })
    this.loadSecrets()
    this.state = this.load()
  }

  private load(): AppState {
    let raw: Partial<AppState> = {}
    try {
      raw = JSON.parse(fs.readFileSync(this.file, 'utf8')) as Partial<AppState>
    } catch {
      // First run, or an unreadable file: start clean.
    }
    const projects = raw.projects ?? []
    const threads = (raw.threads ?? []).map((t) => {
      // An agent cannot survive an app restart; say so rather than show a stale spinner.
      if (t.run === 'working' || t.run === 'blocked') {
        t.run = 'idle'
        t.unread = true
        t.activity = undefined
        t.pending = undefined
        t.lastError = 'Interrupted when AIDE was closed. Send a message to continue.'
      }
      t.recapPending = false
      return this.migrate(t, projects)
    })
    const saved = (raw.settings ?? {}) as Partial<Settings>
    const settings: Settings = {
      ...DEFAULT_SETTINGS,
      ...saved,
      jira: { ...DEFAULT_SETTINGS.jira, ...(saved.jira ?? {}), hasToken: Boolean(this.secrets.jira) },
      github: { ...DEFAULT_SETTINGS.github, ...(saved.github ?? {}), hasToken: Boolean(this.secrets.github) }
    }
    // The open-thread limit is gone; drop it from files saved by earlier versions.
    delete (settings as unknown as Record<string, unknown>).wipLimit
    return { projects, threads, settings, models: raw.models ?? [] }
  }

  /** Brings a thread saved by an older version up to the current shape. */
  private migrate(thread: Thread, projects: Project[]): Thread {
    const legacy = thread as Thread & LegacyThread
    if (!Array.isArray(thread.repos)) {
      thread.repos = [
        {
          projectId: thread.projectId,
          name: projects.find((p) => p.id === thread.projectId)?.name ?? path.basename(thread.cwd),
          cwd: thread.cwd,
          isolated: Boolean(legacy.isolated),
          branch: legacy.branch,
          baseSha: legacy.baseSha
        }
      ]
      delete legacy.isolated
      delete legacy.branch
      delete legacy.baseSha
    }
    thread.files = (legacy.files ?? []).map((f) =>
      typeof f === 'string' ? { projectId: thread.projectId, path: f } : f
    )
    thread.model ??= ''
    thread.effort ??= ''
    thread.ticket ??= ''
    thread.mcp ??= []
    thread.queue ??= []
    thread.prs ??= []
    thread.badges ??= []
    return thread
  }

  save(): void {
    clearTimeout(this.timer)
    this.timer = setTimeout(() => this.flush(), 250)
  }

  flush(): void {
    clearTimeout(this.timer)
    const tmp = this.file + '.tmp'
    fs.writeFileSync(tmp, JSON.stringify(this.state, null, 2))
    fs.renameSync(tmp, this.file)
  }

  thread(id: string): Thread | undefined {
    return this.state.threads.find((t) => t.id === id)
  }

  project(id: string): Project | undefined {
    return this.state.projects.find((p) => p.id === id)
  }

  /* ---------- secrets: integration tokens, encrypted with the OS keychain ---------- */

  private loadSecrets(): void {
    try {
      const stored = JSON.parse(fs.readFileSync(this.secretsFile, 'utf8')) as Record<string, string>
      for (const [name, value] of Object.entries(stored)) {
        this.secrets[name as SecretName] = safeStorage.decryptString(Buffer.from(value, 'base64'))
      }
    } catch {
      // No secrets yet, or they were encrypted for another user: start without them.
    }
  }

  secret(name: SecretName): string | undefined {
    return this.secrets[name]
  }

  setSecret(name: SecretName, value: string): void {
    if (value && !safeStorage.isEncryptionAvailable()) {
      throw new Error('This system cannot encrypt secrets, so the token was not saved.')
    }
    if (value) this.secrets[name] = value
    else delete this.secrets[name]
    const out: Record<string, string> = {}
    for (const [key, secret] of Object.entries(this.secrets)) {
      if (secret) out[key] = safeStorage.encryptString(secret).toString('base64')
    }
    fs.writeFileSync(this.secretsFile, JSON.stringify(out), { mode: 0o600 })
    this.state.settings[name].hasToken = Boolean(value)
    this.save()
  }

  /* ---------- transcripts ---------- */

  private transcriptPath(threadId: string): string {
    return path.join(this.transcripts, `${threadId}.jsonl`)
  }

  /** Appends an item version. A later line with the same id replaces the earlier one on load. */
  appendItem(threadId: string, item: Item): void {
    fs.appendFileSync(this.transcriptPath(threadId), JSON.stringify(item) + '\n')
  }

  loadTranscript(threadId: string): Item[] {
    let text = ''
    try {
      text = fs.readFileSync(this.transcriptPath(threadId), 'utf8')
    } catch {
      return []
    }
    const byId = new Map<string, Item>()
    for (const line of text.split('\n')) {
      if (!line) continue
      try {
        const item = JSON.parse(line) as Item
        byId.set(item.id, item) // Map keeps first-insertion order, so updates stay in place.
      } catch {
        // Skip a torn line from a crash mid-write.
      }
    }
    return [...byId.values()]
  }

  /**
   * Finds text anywhere in any conversation: what you wrote, what the agent
   * answered, and the commands and files its tools touched. Newest first.
   */
  search(query: string, limit = 60): SearchHit[] {
    const needle = query.trim().toLowerCase()
    if (needle.length < 2) return []
    const hits: SearchHit[] = []
    for (const thread of this.state.threads) {
      let perThread = 0
      const items = this.loadTranscript(thread.id)
      for (let i = items.length - 1; i >= 0 && perThread < 6; i--) {
        const item = items[i]
        const text =
          item.kind === 'tool'
            ? `${describeTool(item.name, item.input)}\n${String(item.input.command ?? item.input.file_path ?? '')}`
            : item.text
        const at = text.toLowerCase().indexOf(needle)
        if (at < 0) continue
        const from = Math.max(0, at - 50)
        const to = Math.min(text.length, at + needle.length + 90)
        const snippet = (from > 0 ? '…' : '') + text.slice(from, to).replace(/\s+/g, ' ') + (to < text.length ? '…' : '')
        hits.push({ threadId: thread.id, itemId: item.id, kind: item.kind, snippet, ts: item.ts })
        perThread++
      }
    }
    return hits.sort((a, b) => b.ts - a.ts).slice(0, limit)
  }

  deleteTranscript(threadId: string): void {
    fs.rmSync(this.transcriptPath(threadId), { force: true })
  }
}
