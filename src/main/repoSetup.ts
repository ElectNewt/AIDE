import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { AgentDefinition, McpServerConfig } from '@anthropic-ai/claude-agent-sdk'
import { pathKey } from './projects'

/*
 * Claude Code reads a repository's own agents (.claude/agents) and MCP servers (.mcp.json) only from
 * the folder a session starts in. A thread often starts somewhere else: in its own folder, or in the
 * checkout of another repository. These functions read that setup from a repository, so the thread
 * can have it too.
 */

function readJson(file: string): Record<string, unknown> | undefined {
  try {
    const value: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    return value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : undefined
  } catch {
    return undefined
  }
}

const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : [])

/** Splits the frontmatter of an agent file into its fields and the text after it. */
export function parseFrontmatter(text: string): { fields: Record<string, string | string[]>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/.exec(text)
  if (!match) {
    return { fields: {}, body: text.trim() }
  }
  const fields: Record<string, string | string[]> = {}
  let key: string | undefined
  for (const line of match[1].split(/\r?\n/)) {
    const field = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line)
    if (field) {
      key = field[1]
      const value = field[2].trim()
      fields[key] = /^[>|][+-]?$/.test(value) ? '' : value.replace(/^(["'])(.*)\1$/, '$2')
      continue
    }
    const item = /^\s+-\s+(.*)$/.exec(line)
    if (key && item) {
      const list = Array.isArray(fields[key]) ? (fields[key] as string[]) : []
      fields[key] = [...list, item[1].trim().replace(/^(["'])(.*)\1$/, '$2')]
      continue
    }
    // An indented line goes on with the text of the field before it.
    if (key && /^\s+\S/.test(line) && typeof fields[key] === 'string') {
      fields[key] = `${fields[key]} ${line.trim()}`.trim()
    }
  }
  return { fields, body: text.slice(match[0].length).trim() }
}

const list = (value: string | string[] | undefined): string[] | undefined => {
  const items = (Array.isArray(value) ? value : (value ?? '').split(',')).map((item) => item.trim()).filter(Boolean)
  return items.length ? items : undefined
}

/** The agents a repository defines in .claude/agents, by name. */
export function repoAgents(folder: string): Record<string, AgentDefinition> {
  const dir = path.join(folder, '.claude', 'agents')
  let files: string[]
  try {
    files = fs.readdirSync(dir).filter((file) => file.endsWith('.md')).sort()
  } catch {
    return {}
  }
  const agents: Record<string, AgentDefinition> = {}
  for (const file of files) {
    let text: string
    try {
      text = fs.readFileSync(path.join(dir, file), 'utf8')
    } catch {
      continue
    }
    const { fields, body } = parseFrontmatter(text)
    const name = typeof fields.name === 'string' && fields.name ? fields.name : file.slice(0, -3)
    const description = typeof fields.description === 'string' ? fields.description : ''
    if (!description || !body) {
      continue
    }
    const agent: AgentDefinition = { description, prompt: body }
    const tools = list(fields.tools)
    const disallowed = list(fields.disallowedTools)
    if (tools) {
      agent.tools = tools
    }
    if (disallowed) {
      agent.disallowedTools = disallowed
    }
    if (typeof fields.model === 'string' && fields.model) {
      agent.model = fields.model
    }
    agents[name] = agent
  }
  return agents
}

/**
 * Which of a repository's .mcp.json servers you allowed, read where Claude Code keeps that choice: the
 * settings of the original checkout (a worktree has no settings.local.json), your own settings, and
 * the project entry in .claude.json.
 */
function approvals(original: string, home: string): (name: string) => boolean {
  const config = process.env.CLAUDE_CONFIG_DIR?.trim()
  const claudeDir = config || path.join(home, '.claude')
  const sources = [
    readJson(path.join(original, '.claude', 'settings.json')),
    readJson(path.join(original, '.claude', 'settings.local.json')),
    readJson(path.join(claudeDir, 'settings.json'))
  ]
  const projects = readJson(config ? path.join(config, '.claude.json') : path.join(home, '.claude.json'))?.projects
  if (projects && typeof projects === 'object') {
    const key = pathKey(original)
    const entry = Object.entries(projects as Record<string, unknown>).find(([folder]) => pathKey(folder) === key)?.[1]
    if (entry && typeof entry === 'object') {
      sources.push(entry as Record<string, unknown>)
    }
  }
  const all = sources.some((source) => source?.enableAllProjectMcpServers === true)
  const enabled = new Set(sources.flatMap((source) => strings(source?.enabledMcpjsonServers)))
  const disabled = new Set(sources.flatMap((source) => strings(source?.disabledMcpjsonServers)))
  return (name) => !disabled.has(name) && (all || enabled.has(name))
}

/** Fills in ${VAR} and ${VAR:-default} as Claude Code does in .mcp.json. Undefined when a variable is missing. */
export function expandVariables(value: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  let missing = false
  const result = value.replace(/\$\{([A-Za-z_][A-Za-z0-9_]*)(?::-([^}]*))?\}/g, (_, name: string, fallback: string | undefined) => {
    const found = env[name]
    if (found !== undefined && found !== '') {
      return found
    }
    if (fallback !== undefined) {
      return fallback
    }
    missing = true
    return ''
  })
  return missing ? undefined : result
}

function expandAll(values: Record<string, unknown> | undefined): Record<string, string> | undefined | null {
  if (!values) {
    return undefined
  }
  const out: Record<string, string> = {}
  for (const [key, raw] of Object.entries(values)) {
    const value = typeof raw === 'string' ? expandVariables(raw) : undefined
    if (value === undefined) {
      return null
    }
    out[key] = value
  }
  return out
}

/** A command that runs `command` inside `folder`, as Claude Code does for a repository's own servers. */
export function inFolder(folder: string, command: string, args: string[], platform = process.platform): { command: string; args: string[] } {
  if (platform === 'win32') {
    // cmd.exe has no safe way to pass the arguments through; the server starts in the thread's folder.
    return { command, args }
  }
  return { command: '/bin/sh', args: ['-c', 'cd "$1" && shift && exec "$@"', 'sh', folder, command, ...args] }
}

/**
 * The MCP servers of a repository's .mcp.json that you allowed, ready to give to a session that
 * starts outside it. `folder` is where the servers run; `original` is the checkout whose settings
 * hold your choice.
 */
export function repoMcpServers(folder: string, original = folder, home = os.homedir()): Record<string, McpServerConfig> {
  const servers = readJson(path.join(folder, '.mcp.json'))?.mcpServers
  if (!servers || typeof servers !== 'object') {
    return {}
  }
  const allowed = approvals(original, home)
  const out: Record<string, McpServerConfig> = {}
  for (const [name, raw] of Object.entries(servers as Record<string, unknown>)) {
    if (!allowed(name) || !raw || typeof raw !== 'object') {
      continue
    }
    const server = raw as Record<string, unknown>
    if (server.type === 'http' || server.type === 'sse') {
      const url = typeof server.url === 'string' ? expandVariables(server.url) : undefined
      const headers = expandAll(server.headers as Record<string, unknown> | undefined)
      if (url === undefined || headers === null) {
        continue
      }
      out[name] = { type: server.type, url, ...(headers ? { headers } : {}) }
      continue
    }
    if (server.type !== undefined && server.type !== 'stdio') {
      continue
    }
    const command = typeof server.command === 'string' ? expandVariables(server.command) : undefined
    const args = strings(server.args).map((arg) => expandVariables(arg))
    const env = expandAll(server.env as Record<string, unknown> | undefined)
    if (!command || args.some((arg) => arg === undefined) || env === null) {
      continue
    }
    out[name] = { type: 'stdio', ...inFolder(folder, command, args as string[]), ...(env ? { env } : {}) }
  }
  return out
}
