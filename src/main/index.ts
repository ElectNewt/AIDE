import { app, BrowserWindow, dialog, ipcMain, Notification, shell } from 'electron'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { AideEvent, Api, Effort, FileChange, LinkBadge, Project, ShipRepo, ShipResult, Thread, ThreadRepo } from '../shared/types'
import { findTicketKey, parsePrUrl } from '../shared/types'
import { AgentManager } from './agent'
import * as git from './git'
import { linksFor, lookupTicket } from './integrations'
import * as github from './integrations/github'
import type { IntegrationContext } from './integrations/types'
import { Store } from './store'
import { Terminals } from './terminal'

let win: BrowserWindow | null = null
let store: Store
let agents: AgentManager
let terminals: Terminals
/** The threads on screen right now; their updates do not need a notification. */
let visible = new Set<string>()

function emit(event: AideEvent): void {
  if (win && !win.isDestroyed()) win.webContents.send('aide:event', event)
}

function touch(thread: Thread): void {
  store.save()
  emit({ type: 'thread', thread })
}

function notify(thread: Thread, body: string): void {
  if (!store.state.settings.notifications || !Notification.isSupported()) return
  if (win?.isFocused() && visible.has(thread.id)) return
  const notification = new Notification({ title: thread.title, body, silent: false })
  notification.on('click', () => {
    if (!win) return
    if (win.isMinimized()) win.restore()
    win.show()
    win.focus()
    emit({ type: 'focus-thread', id: thread.id })
  })
  notification.show()
}

/**
 * In a packaged app the SDK's bundled Claude Code binary sits inside app.asar,
 * where it cannot be executed; point at the unpacked copy instead.
 */
function claudePath(): string | undefined {
  if (!app.isPackaged) return undefined
  const exe = process.platform === 'win32' ? 'claude.exe' : 'claude'
  const dir = path.join(process.resourcesPath, 'app.asar.unpacked', 'node_modules', '@anthropic-ai')
  for (const variant of [`${process.platform}-${process.arch}`, `${process.platform}-${process.arch}-musl`]) {
    const candidate = path.join(dir, `claude-agent-sdk-${variant}`, exe)
    if (fs.existsSync(candidate)) return candidate
  }
  return undefined
}

function integrationContext(): IntegrationContext {
  return { settings: store.state.settings, secret: (name) => store.secret(name) }
}

function requireThread(id: string): Thread {
  const thread = store.thread(id)
  if (!thread) throw new Error('Thread not found')
  return thread
}

/** The repository of a thread a request refers to; the primary one when none is named. */
function requireRepo(thread: Thread, projectId?: string): ThreadRepo {
  const repo = projectId ? thread.repos.find((r) => r.projectId === projectId) : thread.repos[0]
  if (!repo) throw new Error('That repository is not part of this thread.')
  return repo
}

/** Resolves a repo-relative path, refusing anything that escapes the repository's folder. */
function resolveInRepo(repo: ThreadRepo, file: string): string {
  const abs = path.resolve(repo.cwd, file)
  const rel = path.relative(repo.cwd, abs)
  if (rel.startsWith('..') || path.isAbsolute(rel)) throw new Error('That file is outside this thread.')
  return abs
}

function titleFrom(prompt: string): string {
  const line = prompt.trim().split('\n')[0].replace(/\s+/g, ' ')
  return line.length > 60 ? line.slice(0, 59) + '…' : line || 'New thread'
}

/** Drops a leading "SHOP-482: " from text whose ticket is already known. */
function stripTicket(text: string, ticket: string): string {
  if (!ticket) return text
  const lead = text.trimStart()
  if (!lead.toUpperCase().startsWith(ticket)) return text
  return lead.slice(ticket.length).replace(/^[\s:.\-–—]+/, '') || text
}

const isEffort = (value: string): value is Effort => ['', 'low', 'medium', 'high', 'xhigh', 'max'].includes(value)

function openPath(target: string): Promise<void> {
  const command = store.state.settings.editorCommand.trim()
  if (!command) return shell.openPath(target).then(() => undefined)
  return new Promise<void>((resolve) => {
    // shell: true so Windows finds launchers such as code.cmd on PATH.
    const child = spawn(`${command} "${target}"`, { shell: true, detached: true, stdio: 'ignore' })
    child.on('error', () => void shell.openPath(target).then(() => resolve()))
    child.on('spawn', () => {
      child.unref()
      resolve()
    })
  })
}

const api: Api = {
  async getState() {
    return store.state
  },

  async addProject() {
    if (!win) return null
    const picked = await dialog.showOpenDialog(win, {
      title: 'Add a project folder',
      properties: ['openDirectory', 'createDirectory']
    })
    const dir = picked.filePaths[0]
    if (picked.canceled || !dir) return null
    const existing = store.state.projects.find((p) => path.resolve(p.path) === path.resolve(dir))
    if (existing) return existing
    const project: Project = {
      id: randomUUID(),
      name: path.basename(dir),
      path: dir,
      isGit: await git.isRepo(dir),
      createdAt: Date.now()
    }
    store.state.projects.push(project)
    store.save()
    emit({ type: 'projects', projects: store.state.projects })
    return project
  },

  async removeProject(id) {
    if (store.state.threads.some((t) => t.repos.some((r) => r.projectId === id))) {
      throw new Error('This project still has threads. Delete them first.')
    }
    store.state.projects = store.state.projects.filter((p) => p.id !== id)
    store.save()
    emit({ type: 'projects', projects: store.state.projects })
  },

  async listBranches(projectId) {
    const project = store.project(projectId)
    if (!project?.isGit) return { branches: [], current: null }
    const [branches, current] = await Promise.all([
      git.listBranches(project.path),
      git.currentBranch(project.path)
    ])
    return { branches, current }
  },

  async createThread(input) {
    const projects = [...new Set(input.projectIds)].map((id) => {
      const project = store.project(id)
      if (!project) throw new Error('Project not found')
      return project
    })
    if (!projects.length) throw new Error('Pick a project for this thread.')
    const prompt = input.prompt.trim()
    if (!prompt) throw new Error('Describe what this thread should do.')

    const id = randomUUID()
    const settings = store.state.settings
    const ticket = (input.ticket.trim().toUpperCase() || (settings.jira.enabled ? findTicketKey(prompt) : '')).slice(0, 40)
    // The ticket key is shown beside the title and leads the branch name; do not repeat it in either.
    const title = titleFrom(stripTicket(prompt, ticket))
    // One name for the thread's workspace folder and its branch in every repository.
    const name = `${ticket ? ticket + '-' : ''}${git.slugify(title)}-${id.slice(0, 6)}`
    const branchName = `${settings.branchPrefix.trim()}${name}`

    const repos: ThreadRepo[] = []
    const folders = new Set<string>()
    try {
      for (const [index, project] of projects.entries()) {
        // The folder may have become a repository (or stopped being one) since it was added.
        project.isGit = await git.isRepo(project.path)
        let folder = git.slugify(project.name)
        while (folders.has(folder)) folder += '-2'
        folders.add(folder)
        if (project.isGit && input.isolated) {
          const base = index === 0 ? input.baseBranch : undefined
          const worktree = await git.createWorktree(project, name, folder, branchName, base)
          repos.push({
            projectId: project.id,
            name: project.name,
            cwd: worktree.path,
            isolated: true,
            branch: worktree.branch,
            baseSha: worktree.baseSha,
            baseBranch: base || ((await git.currentBranch(project.path)) ?? undefined)
          })
        } else {
          repos.push({
            projectId: project.id,
            name: project.name,
            cwd: project.path,
            isolated: false,
            branch: project.isGit ? ((await git.currentBranch(project.path)) ?? undefined) : undefined,
            baseSha: project.isGit ? await git.headSha(project.path) : undefined
          })
        }
      }
    } catch (err) {
      // Do not leave half a workspace behind when one repository fails.
      for (const repo of repos) {
        const project = store.project(repo.projectId)
        if (repo.isolated && project) await git.removeWorktree(project.path, repo.cwd)
      }
      throw err
    }

    const now = Date.now()
    const thread: Thread = {
      id,
      projectId: repos[0].projectId,
      title,
      titleEdited: false,
      goal: prompt,
      run: 'idle',
      state: 'open',
      unread: false,
      cwd: repos[0].cwd,
      repos,
      permissionMode: input.permissionMode,
      model: input.model,
      effort: input.effort ?? '',
      queue: [],
      ticket,
      prs: [],
      badges: [],
      mcp: [],
      plan: [],
      files: [],
      note: '',
      costUsd: 0,
      createdAt: now,
      updatedAt: now,
      lastViewedAt: now
    }
    store.state.threads.push(thread)
    touch(thread)
    agents.send(id, prompt)
    return thread
  },

  async send(threadId, text) {
    // An empty message is how you release messages that were held back when you stopped the agent.
    if (!text.trim() && !requireThread(threadId).queue.length) return
    agents.send(threadId, text.trim())
  },

  async unqueue(threadId, messageId) {
    agents.unqueue(threadId, messageId)
  },

  async stop(threadId) {
    await agents.stop(threadId)
  },

  async respond(threadId, requestId, response) {
    agents.respond(threadId, requestId, response)
  },

  async updateThread(threadId, patch) {
    const thread = requireThread(threadId)
    if (typeof patch.title === 'string' && patch.title.trim()) {
      thread.title = patch.title.trim().slice(0, 120)
      thread.titleEdited = true
    }
    if (typeof patch.note === 'string') thread.note = patch.note
    if (patch.state === 'open' || patch.state === 'parked' || patch.state === 'done') thread.state = patch.state
    if (
      patch.permissionMode === 'default' ||
      patch.permissionMode === 'acceptEdits' ||
      patch.permissionMode === 'plan' ||
      patch.permissionMode === 'bypassPermissions'
    ) {
      const changed = patch.permissionMode !== thread.permissionMode
      thread.permissionMode = patch.permissionMode
      if (changed) agents.setPermissionMode(thread)
    }
    if (typeof patch.model === 'string' && patch.model !== thread.model) {
      thread.model = patch.model.slice(0, 100)
      agents.setModel(thread)
    }
    if (typeof patch.effort === 'string' && patch.effort !== thread.effort && isEffort(patch.effort)) {
      thread.effort = patch.effort
      agents.setEffort(thread)
    }
    if (typeof patch.ticket === 'string') {
      const ticket = patch.ticket.trim().toUpperCase().slice(0, 40)
      if (ticket !== thread.ticket) {
        thread.ticket = ticket
        thread.ticketTitle = undefined
      }
    }
    touch(thread)
  },

  async setVisible(threadIds) {
    const next = new Set(threadIds.filter((id): id is string => typeof id === 'string'))
    // Stamp the threads you are leaving as well, so "you were away" counts from when you left.
    for (const id of new Set([...visible, ...next])) {
      const thread = store.thread(id)
      if (!thread) continue
      thread.lastViewedAt = Date.now()
      // A blocked thread stays flagged until you actually answer it.
      if (next.has(id) && thread.unread && thread.run !== 'blocked') {
        thread.unread = false
        emit({ type: 'thread', thread })
      }
    }
    visible = next
    store.save()
  },

  async termOpen(threadId, cols, rows) {
    return terminals.open(threadId, requireThread(threadId).cwd, Number(cols), Number(rows))
  },

  async termWrite(threadId, data) {
    terminals.write(threadId, String(data))
  },

  async termResize(threadId, cols, rows) {
    terminals.resize(threadId, Number(cols), Number(rows))
  },

  async termKill(threadId) {
    terminals.close(threadId)
  },

  async deleteThread(threadId, removeWorktree) {
    const thread = requireThread(threadId)
    agents.cancelMcpLogin(threadId)
    await agents.stop(threadId)
    // A shell sitting in the worktree would keep Windows from removing the folder.
    if (terminals.close(threadId)) await new Promise((resolve) => setTimeout(resolve, 400))
    if (removeWorktree) {
      for (const repo of thread.repos) {
        const project = store.project(repo.projectId)
        if (repo.isolated && project) await git.removeWorktree(project.path, repo.cwd)
      }
    }
    store.state.threads = store.state.threads.filter((t) => t.id !== threadId)
    store.deleteTranscript(threadId)
    store.save()
    visible.delete(threadId)
    emit({ type: 'thread-removed', id: threadId })
  },

  async getTranscript(threadId) {
    return store.loadTranscript(threadId)
  },

  async getChanges(threadId) {
    const thread = requireThread(threadId)
    const all: FileChange[] = []
    for (const repo of thread.repos) {
      const mine = thread.files.filter((f) => f.projectId === repo.projectId).map((f) => f.path)
      const tag = { projectId: repo.projectId, repo: repo.name }
      if (!repo.baseSha) {
        all.push(...mine.map((file) => ({ ...tag, path: file, status: 'modified' as const })))
        continue
      }
      const changed = await git.changes(repo.cwd, repo.baseSha)
      // In a shared folder, show only what this thread itself touched.
      const visible = repo.isolated ? changed : changed.filter((change) => mine.includes(change.path))
      all.push(...visible.map((change) => ({ ...tag, ...change })))
    }
    return all
  },

  async getDiff(threadId, projectId, file) {
    const repo = requireRepo(requireThread(threadId), projectId)
    resolveInRepo(repo, file)
    return git.diff(repo.cwd, repo.baseSha, file)
  },

  async readFile(threadId, projectId, file) {
    const repo = requireRepo(requireThread(threadId), projectId)
    const abs = resolveInRepo(repo, file)
    const stat = await fs.promises.stat(abs)
    if (stat.size > 1_500_000) return '(File is too large to preview. Open it in your editor.)'
    const buffer = await fs.promises.readFile(abs)
    if (buffer.subarray(0, 8000).includes(0)) return '(Binary file.)'
    return buffer.toString('utf8')
  },

  async openInEditor(threadId, projectId, file) {
    const repo = requireRepo(requireThread(threadId), projectId)
    await openPath(file ? resolveInRepo(repo, file) : repo.cwd)
  },

  async revealThread(threadId, projectId) {
    await shell.openPath(requireRepo(requireThread(threadId), projectId).cwd)
  },

  async refreshRecap(threadId) {
    await agents.recap(requireThread(threadId))
  },

  async getLinks(threadId) {
    const thread = requireThread(threadId)
    const groups = await linksFor(thread, integrationContext())
    // Remember the ticket's title so the sidebar and the agent can use it without another lookup.
    const items = groups.flatMap((g) => g.items)
    const ticket = items.find((item) => item.relation === 'Ticket' && item.label === thread.ticket)
    // Keep each link's state on the thread, so the sidebar and overview can show it at a glance.
    const badges: LinkBadge[] = items
      .filter((item) => item.kind && item.state && (item.kind === 'pr' || item === ticket))
      .map((item) => ({ kind: item.kind!, state: item.state!, label: item.label, status: item.status ?? '', url: item.url }))
    const failed = groups.some((group) => group.error)
    const changed = !failed && JSON.stringify(badges) !== JSON.stringify(thread.badges)
    if (changed) thread.badges = badges
    if (ticket?.title && ticket.title !== thread.ticketTitle) thread.ticketTitle = ticket.title
    else if (!changed) return groups
    touch(thread)
    return groups
  },

  async linkPr(threadId, url, linked) {
    const thread = requireThread(threadId)
    const ref = parsePrUrl(url.trim())
    if (!ref) throw new Error('That is not a pull request address. It looks like https://github.com/owner/repo/pull/123.')
    const canonical = `https://${ref.host}/${ref.owner}/${ref.repo}/pull/${ref.number}`
    thread.prs = thread.prs.filter((existing) => existing !== canonical)
    if (linked) {
      if (!github.isGithubHost(ref.host)) throw new Error('Only GitHub pull requests can be attached.')
      thread.prs.push(canonical)
    }
    touch(thread)
  },

  async refreshSession(threadId) {
    return agents.refreshSession(requireThread(threadId))
  },

  async mcpLogin(threadId, server) {
    const thread = requireThread(threadId)
    if (!thread.mcp.some((s) => s.name === server)) throw new Error('This thread has no such MCP server.')
    await agents.mcpLogin(thread, server)
  },

  async cancelMcpLogin(threadId) {
    agents.cancelMcpLogin(threadId)
  },

  async shipStatus(threadId) {
    const thread = requireThread(threadId)
    const out: ShipRepo[] = []
    for (const repo of thread.repos) {
      const base: ShipRepo = { projectId: repo.projectId, name: repo.name, branch: repo.branch, dirty: 0, commits: 0, hasRemote: false }
      if (!repo.baseSha) {
        out.push({ ...base, blocked: 'Not a git repository.' })
        continue
      }
      if (!repo.isolated) {
        // Committing "everything" in a folder other threads share would sweep up their work too.
        out.push({ ...base, blocked: 'Shared folder: commit from your editor, or ask the agent to.' })
        continue
      }
      const [status, target] = await Promise.all([
        git.branchStatus(repo.cwd, repo.baseSha),
        github.target(repo, store.project(repo.projectId)?.path)
      ])
      out.push({ ...base, ...status, github: target ? { slug: target.slug, base: target.base } : undefined })
    }
    return out
  },

  async ship(threadId, input) {
    const thread = requireThread(threadId)
    if (agents.isRunning(threadId)) throw new Error('The agent is still working. Wait for its turn to end, or stop it.')
    const message = input.message.trim()
    const results: ShipResult[] = []
    for (const repo of thread.repos) {
      if (!input.projectIds.includes(repo.projectId) || !repo.isolated || !repo.branch) continue
      const result: ShipResult = { repo: repo.name, committed: false, pushed: false }
      results.push(result)
      // One repository failing must not stop the others; say what happened instead.
      try {
        const before = await git.branchStatus(repo.cwd, repo.baseSha)
        if (before.dirty) {
          if (!message) throw new Error('Write a commit message.')
          result.committed = await git.commitAll(repo.cwd, message)
        }
        if (!input.push) continue
        const status = await git.branchStatus(repo.cwd, repo.baseSha)
        if (!status.commits) {
          result.note = 'Nothing to push.'
          continue
        }
        if (!status.hasRemote) {
          result.note = 'No remote named origin to push to.'
          continue
        }
        if (status.unpushed !== 0) await git.push(repo.cwd, repo.branch)
        result.pushed = true
        if (!input.pr) continue
        const target = await github.target(repo, store.project(repo.projectId)?.path)
        if (!target) {
          result.note = 'Pushed. Its remote is not on GitHub, so open the pull request there yourself.'
          continue
        }
        const jira = store.state.settings.jira
        const pr: github.NewPullRequest = {
          host: target.host,
          slug: target.slug,
          head: repo.branch,
          base: target.base,
          title: `${thread.ticket ? `${thread.ticket}: ` : ''}${thread.title}`,
          body: [
            thread.recap?.summary,
            thread.ticket && jira.enabled && jira.baseUrl
              ? `Ticket: ${jira.baseUrl.replace(/\/+$/, '')}/browse/${thread.ticket}`
              : thread.ticket && `Ticket: ${thread.ticket}`
          ]
            .filter(Boolean)
            .join('\n\n'),
          draft: input.draft
        }
        result.prUrl = await github.createPr(pr, integrationContext())
        if (result.prUrl) {
          if (!thread.prs.includes(result.prUrl)) thread.prs.push(result.prUrl)
        } else {
          result.compareUrl = github.compareUrl(pr)
          result.note = 'Pushed. Finish opening the pull request on GitHub.'
        }
      } catch (err) {
        result.note = err instanceof Error ? err.message : String(err)
      }
    }
    await agents.refreshFiles(thread)
    thread.updatedAt = Date.now()
    touch(thread)
    return results
  },

  async search(query) {
    return store.search(String(query))
  },

  async githubAuth() {
    return github.auth(integrationContext())
  },

  async githubSignIn() {
    return github.signIn(integrationContext())
  },

  async lookupTicket(key) {
    return lookupTicket(key, integrationContext())
  },

  async setSettings(patch) {
    const settings = store.state.settings
    if (typeof patch.autoRecap === 'boolean') settings.autoRecap = patch.autoRecap
    if (typeof patch.notifications === 'boolean') settings.notifications = patch.notifications
    if (typeof patch.editorCommand === 'string') settings.editorCommand = patch.editorCommand.slice(0, 200)
    if (patch.defaultPermissionMode) settings.defaultPermissionMode = patch.defaultPermissionMode
    if (typeof patch.defaultModel === 'string') settings.defaultModel = patch.defaultModel.slice(0, 100)
    if (typeof patch.defaultEffort === 'string' && isEffort(patch.defaultEffort)) settings.defaultEffort = patch.defaultEffort
    if (typeof patch.terminalShell === 'string') settings.terminalShell = patch.terminalShell.trim().slice(0, 300)
    if (typeof patch.branchPrefix === 'string') {
      // Keep it a valid start of a git branch name.
      settings.branchPrefix = patch.branchPrefix.replace(/[^A-Za-z0-9/_.-]/g, '').replace(/^[/.-]+/, '').slice(0, 40)
    }
    if (patch.jira) {
      if (typeof patch.jira.enabled === 'boolean') settings.jira.enabled = patch.jira.enabled
      if (typeof patch.jira.baseUrl === 'string') settings.jira.baseUrl = patch.jira.baseUrl.trim().slice(0, 300)
      if (patch.jira.auth === 'cloud' || patch.jira.auth === 'server') settings.jira.auth = patch.jira.auth
      if (typeof patch.jira.email === 'string') settings.jira.email = patch.jira.email.trim().slice(0, 200)
    }
    if (patch.github && typeof patch.github.enabled === 'boolean') settings.github.enabled = patch.github.enabled
    store.save()
    emit({ type: 'settings', settings })
  },

  async setSecret(name, value) {
    if (name !== 'jira' && name !== 'github') throw new Error('Unknown secret')
    store.setSecret(name, String(value).trim())
    github.forgetTokens()
    emit({ type: 'settings', settings: store.state.settings })
  },

  async openExternal(url) {
    if (/^https?:\/\//i.test(url)) await shell.openExternal(url)
  }
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1440,
    height: 900,
    minWidth: 980,
    minHeight: 600,
    backgroundColor: '#0e1014',
    title: 'AIDE',
    autoHideMenuBar: true,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true
    }
  })
  win.once('ready-to-show', () => win?.show())
  win.on('closed', () => (win = null))

  // The UI never navigates; links in agent output open in the system browser.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, url) => {
    if (url !== win?.webContents.getURL()) {
      event.preventDefault()
      if (/^https?:\/\//i.test(url) && !url.startsWith(process.env.ELECTRON_RENDERER_URL ?? '\0')) {
        void shell.openExternal(url)
      }
    }
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(path.join(__dirname, '../renderer/index.html'))
}

// Lets a development or test run keep its data apart from your real threads.
if (process.env.AIDE_USER_DATA) app.setPath('userData', path.resolve(process.env.AIDE_USER_DATA))

void app.whenReady().then(() => {
  if (process.platform === 'win32') app.setAppUserModelId('dev.aide.app')
  store = new Store()
  agents = new AgentManager({
    store,
    emit,
    touch,
    notify,
    claudePath,
    openExternal: (url) => {
      if (/^https?:\/\//i.test(url)) void shell.openExternal(url)
    }
  })

  terminals = new Terminals(emit, () => store.state.settings.terminalShell)
  // So the model and effort pickers can name what "nothing chosen" really runs.
  void agents.probeDefaults().catch(() => undefined)

  ipcMain.handle('aide:call', async (_event, method: string, ...args: unknown[]) => {
    if (!Object.hasOwn(api, method)) throw new Error(`Unknown method: ${method}`)
    const fn = api[method as keyof Api] as (...a: unknown[]) => Promise<unknown>
    return fn(...args)
  })

  createWindow()
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('before-quit', () => {
  terminals?.closeAll()
  store?.flush()
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
