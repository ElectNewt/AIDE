import { execFile, spawn } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { LinkGroup, LinkItem, Plugin, PluginCheck, PluginKind, PluginPiece, PluginPlace, PluginSettings, Tone } from '../shared/types'
import { PROJECT_SPOTS, SIDEBAR_SPOTS } from '../shared/types'
import { slugify } from './git'
import { pathKey } from './projects'

/**
 * Plugins add things of your own to AIDE without changing it. A plugin is a
 * folder with an aide-plugin.json in it, which says what it adds and where:
 * pages and sections of a project, pages of a thread and sections of a
 * thread's side panel. Each is a piece of its own. The folder can live
 * anywhere, such as a clone of a private repository; AIDE only reads it.
 */

const MANIFEST = 'aide-plugin.json'

/** Where plugins are found without being told: one folder per plugin in here. */
export function homeFolder(): string {
  return path.join(os.homedir(), '.aide', 'plugins')
}

function text(value: unknown, max: number): string {
  return typeof value === 'string' ? value.trim().slice(0, max) : ''
}

/** A file inside a plugin's folder, or nothing where the path leads out of it. */
export function fileIn(plugin: Pick<Plugin, 'dir'>, relative: string): string | undefined {
  const file = path.resolve(plugin.dir, relative.replace(/^[\\/]+/, ''))
  const inside = path.relative(plugin.dir, file)
  return inside && !inside.startsWith('..') && !path.isAbsolute(inside) ? file : undefined
}

function readPlugin(dir: string): Omit<Plugin, 'id' | 'enabled'> {
  const plugin: Omit<Plugin, 'id' | 'enabled'> = { name: path.basename(dir), dir, pieces: [], checks: [], commands: {} }
  let raw: Record<string, unknown>
  try {
    const parsed: unknown = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('It has to be an object.')
    raw = parsed as Record<string, unknown>
  } catch (err) {
    return { ...plugin, error: `${MANIFEST} cannot be read: ${err instanceof Error ? err.message : String(err)}` }
  }
  plugin.name = text(raw.name, 60) || plugin.name
  plugin.description = text(raw.description, 300) || undefined
  const problems: string[] = []
  const used = new Set<string>()
  const idFor = (name: string): string => {
    let id = slugify(name)
    while (used.has(id)) id += '-2'
    used.add(id)
    return id
  }
  if (raw.tabs !== undefined || raw.sections !== undefined) problems.push('What a plugin adds goes under "project" or "thread": "pages" and "sections" of a project, "pages" and "sidebar" of a thread.')
  // The four kinds, each a list of its own: where it is, what kind it is, and what the list is called.
  const lists: [PluginPlace, PluginKind, string][] = [
    ['project', 'page', 'pages'],
    ['project', 'section', 'sections'],
    ['thread', 'page', 'pages'],
    ['thread', 'section', 'sidebar']
  ]
  for (const [place, kind, list] of lists) {
    const at = raw[place]
    if (at === undefined) continue
    if (!at || typeof at !== 'object' || Array.isArray(at)) {
      if (kind === 'page') problems.push(`"${place}" has to be an object.`)
      continue
    }
    const entries = (at as Record<string, unknown>)[list]
    if (entries === undefined) continue
    if (!Array.isArray(entries)) {
      problems.push(`"${place}.${list}" has to be a list.`)
      continue
    }
    const spots: readonly string[] = place === 'project' ? PROJECT_SPOTS : SIDEBAR_SPOTS
    for (const [index, entry] of (entries as Record<string, unknown>[]).entries()) {
      const title = text(entry?.title, 40)
      const what = `${place}.${list}${title ? `: ${title}` : ''}`
      if (!title) {
        problems.push(`Each entry needs a title (${what}).`)
        continue
      }
      const page = text(entry?.page, 300).replace(/\\/g, '/').replace(/^\.?\/+/, '')
      const url = kind === 'page' ? text(entry?.url, 2000) : ''
      const ask = kind === 'page' ? text(entry?.ask, 200) : ''
      const command = kind === 'section' ? text(entry?.command, 1000) : ''
      if (page) {
        const file = fileIn(plugin, page.split(/[?#]/)[0])
        if (!file || !fs.existsSync(file)) {
          problems.push(`Its page is not in the plugin's folder: ${page} (${what}).`)
          continue
        }
      } else if (kind === 'page' && url && !/^https?:\/\//i.test(url)) {
        problems.push(`A page's "url" starts with http:// or https:// (${what}).`)
        continue
      } else if (kind === 'page' && !url && !ask) {
        problems.push(`A page needs a "page" (a file in the plugin's folder), a "url" that starts with http:// or https://, or an "ask" for an address given per project (${what}).`)
        continue
      } else if (kind === 'section' && !command) {
        problems.push(`A section needs a "page" (a file in the plugin's folder) or a "command" that prints its rows (${what}).`)
        continue
      }
      // A page's position is its place among the tabs; a section's is the spot it sits at.
      let order = 100 + index
      let spot = kind === 'section' ? spots[0] : ''
      if (entry?.position !== undefined) {
        if (kind === 'page') {
          if (Number.isFinite(Number(entry.position))) order = Number(entry.position)
          else problems.push(`A page's "position" is a number: lower comes first among the tabs (${what}).`)
        } else if (spots.includes(String(entry.position))) spot = String(entry.position)
        else problems.push(`Its "position" is one of ${spots.join(', ')} (${what}).`)
      }
      // A web page's style sheet, read now: Look again reads it afresh.
      let css: string | undefined
      if (entry?.css !== undefined) {
        const name = text(entry.css, 300)
        const file = name ? fileIn(plugin, name) : undefined
        if (page || kind !== 'page') {
          problems.push(`Only a page that shows a web address ("url" or "ask") takes a "css" (${what}).`)
        } else if (!file || !fs.existsSync(file)) {
          problems.push(`Its css is not in the plugin's folder: ${name} (${what}).`)
        } else {
          css = fs.readFileSync(file, 'utf8').slice(0, 200_000)
        }
      }
      const every = Number(entry?.every)
      const height = Number(entry?.height)
      plugin.pieces.push({
        id: idFor(`${place}-${kind}-${title}`),
        place,
        kind,
        title,
        page: page || undefined,
        url: page ? undefined : url || undefined,
        ask: page ? undefined : ask || undefined,
        css,
        command: page ? undefined : command || undefined,
        every: Number.isFinite(every) && every > 0 ? Math.max(30, Math.round(every)) : 300,
        height: Number.isFinite(height) && height > 0 ? Math.min(1200, Math.max(60, Math.round(height))) : 240,
        order,
        spot
      } satisfies PluginPiece)
    }
  }
  // What the plugin needs before it can work: each a command that ends without an error when it is there.
  if (raw.checks !== undefined && !Array.isArray(raw.checks)) problems.push('"checks" has to be a list.')
  for (const entry of Array.isArray(raw.checks) ? (raw.checks as Record<string, unknown>[]).slice(0, 12) : []) {
    const title = text(entry?.title, 60)
    const command = text(entry?.command, 1000)
    if (!title || !command) problems.push(`A check needs a title and a command${title ? ` (${title})` : ''}.`)
    else plugin.checks.push({ title, command, fix: text(entry?.fix, 300) || undefined })
  }
  if (raw.commands && typeof raw.commands === 'object' && !Array.isArray(raw.commands)) {
    for (const [name, command] of Object.entries(raw.commands as Record<string, unknown>)) {
      if (/^[\w-]{1,40}$/.test(name) && text(command, 1000)) plugin.commands[name] = text(command, 1000)
      else problems.push(`A command needs a plain name and a command line (${name}).`)
    }
  }
  if (problems.length) plugin.error = problems.join(' ')
  else if (!plugin.pieces.length) plugin.error = `${MANIFEST} adds nothing yet: no pages or sections under "project" or "thread".`
  return plugin
}

/**
 * Every plugin there is: the ones in ~/.aide/plugins and the ones in the
 * folders you added. A folder you add is a plugin itself, or holds one per
 * subfolder.
 */
export function scan(settings: PluginSettings, home = homeFolder()): Plugin[] {
  const dirs: string[] = []
  const take = (dir: string): void => {
    if (!dirs.some((seen) => pathKey(seen) === pathKey(dir))) dirs.push(dir)
  }
  for (const root of [home, ...settings.folders]) {
    try {
      if (fs.existsSync(path.join(root, MANIFEST))) {
        take(root)
        continue
      }
      for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
        if (entry.isDirectory() && fs.existsSync(path.join(root, entry.name, MANIFEST))) take(path.join(root, entry.name))
      }
    } catch {
      // Not there (yet): nothing to find.
    }
  }
  const ids = new Set<string>()
  return dirs.map((dir) => {
    let id = slugify(path.basename(dir))
    while (ids.has(id)) id += '-2'
    ids.add(id)
    return { ...readPlugin(dir), id, enabled: !settings.off.includes(id) }
  })
}

const TONES: Tone[] = ['neutral', 'progress', 'done', 'warn', 'danger']

/** What a section's command printed, as rows. */
function itemsFrom(out: string, plugin: Plugin, section: PluginPiece): LinkItem[] {
  const parsed: unknown = JSON.parse(out)
  const list: unknown = Array.isArray(parsed) ? parsed : (parsed as { items?: unknown } | null)?.items
  if (!Array.isArray(list)) throw new Error('It has to print a JSON list of items, or an object with "items".')
  return list.slice(0, 50).flatMap((entry: Record<string, unknown>, index): LinkItem[] => {
    if (!entry || typeof entry !== 'object') return []
    const title = text(entry.title, 300)
    const label = text(entry.label, 60)
    if (!title && !label) return []
    const url = text(entry.url, 2000)
    const tone = TONES.find((known) => known === entry.tone)
    return [
      {
        id: `plugin:${plugin.id}:${section.id}:${index}`,
        relation: section.title,
        label,
        title,
        url: /^https?:\/\//i.test(url) ? url : '',
        status: text(entry.status, 40) || undefined,
        tone,
        meta: text(entry.meta, 200) || undefined
      }
    ]
  })
}

/**
 * Runs a command of a plugin in the plugin's folder, with JSON on its standard
 * input, and gives back what it printed. Fails with a sentence for the reader
 * where it could not start, ended with an error or took too long.
 */
function exec(plugin: Plugin, command: string, input: unknown, env: Record<string, string>, timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    let out = ''
    let err = ''
    let settled = false
    const finish = (error?: string): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (error) reject(new Error(error))
      else resolve(out)
    }
    const child = spawn(command, { cwd: plugin.dir, shell: true, windowsHide: true, env: { ...process.env, ...env }, stdio: ['pipe', 'pipe', 'pipe'] })
    const timer = setTimeout(() => {
      if (process.platform === 'win32' && child.pid) execFile('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true }, () => undefined)
      else child.kill()
      finish(`Its command did not answer within ${Math.round(timeoutMs / 1000)} seconds.`)
    }, timeoutMs)
    child.stdout?.on('data', (chunk: Buffer) => {
      if (out.length < 5_000_000) out += chunk.toString('utf8')
    })
    child.stderr?.on('data', (chunk: Buffer) => {
      err = (err + chunk.toString('utf8')).slice(-8000)
    })
    child.on('error', (error) => finish(`Its command could not start: ${error.message}`))
    child.on('close', (code) => {
      if (code === 0) return finish()
      // The line that says what went wrong, where there is one; a stack trace's last lines say little.
      const lines = err
        .split('\n')
        .map((line) => line.trim())
        .filter(Boolean)
      const said = lines.find((line) => /error|not found|not recognized|denied/i.test(line)) ?? lines[lines.length - 1]
      finish(`Its command ended with an error${said ? `: ${said.slice(0, 300)}` : '.'}`)
    })
    // A command that never reads its input must not stop the others.
    child.stdin?.on('error', () => undefined)
    child.stdin?.end(JSON.stringify(input))
  })
}

/**
 * Runs a plugin's checks, one after the other: the second often only makes
 * sense once the first passed (signed in to a program that is installed).
 * One that does not pass stops the rest, which stay as they were.
 */
export async function runChecks(plugin: Plugin): Promise<PluginCheck[]> {
  const results: PluginCheck[] = []
  let stopped = false
  for (const check of plugin.checks) {
    if (stopped) {
      results.push({ ...check, ok: undefined, said: undefined })
      continue
    }
    try {
      await exec(plugin, check.command, null, {}, 15_000)
      results.push({ ...check, ok: true, said: undefined })
    } catch (error) {
      const said = (error instanceof Error ? error.message : String(error)).replace(/^Its command (ended with an error|could not start)[:.]?\s*/, '')
      results.push({ ...check, ok: false, said: said || undefined })
      stopped = true
    }
  }
  return results
}

/**
 * Fills a section: its command gets the context of the thread or project as
 * JSON on standard input, and prints a JSON list of rows.
 */
export async function runSection(plugin: Plugin, section: PluginPiece, context: unknown, env: Record<string, string>): Promise<LinkGroup> {
  const group: LinkGroup = { integration: `plugin:${plugin.id}:${section.id}`, title: section.title, items: [] }
  try {
    const out = await exec(plugin, section.command ?? '', context, env, 20_000)
    try {
      group.items = itemsFrom(out, plugin, section)
    } catch (error) {
      group.error = `Its command did not print what was expected. ${error instanceof Error ? error.message : String(error)}`
    }
  } catch (error) {
    group.error = error instanceof Error ? error.message : String(error)
  }
  return group
}

/**
 * Runs one of the commands a plugin names for its own pages. The command gets
 * the context with what the page passed as "input", and what it prints goes
 * back to the page: as a value where it is JSON, as text otherwise.
 */
export async function runCommand(plugin: Plugin, name: string, context: Record<string, unknown>, input: unknown, env: Record<string, string>): Promise<unknown> {
  const command = Object.hasOwn(plugin.commands, name) ? plugin.commands[name] : undefined
  if (!command) throw new Error(`${plugin.name} names no command "${name}" in its ${MANIFEST}.`)
  const out = await exec(plugin, command, { ...context, input: input ?? null }, env, 60_000)
  try {
    return JSON.parse(out)
  } catch {
    return out
  }
}
