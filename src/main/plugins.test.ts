import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import type { Plugin, PluginPiece } from '../shared/types'
import { fileIn, runChecks, runCommand, runSection, scan } from './plugins'

// Every test gets folders of its own under one temporary folder, removed at the end.
let root: string
let count = 0

beforeAll(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-plugins-'))
})
afterAll(() => {
  fs.rmSync(root, { recursive: true, force: true })
})

/** Makes a plugin folder with the given manifest and files, and reads it the way AIDE does. */
function plugin(manifest: unknown, files: Record<string, string> = {}, name = `p${++count}`): Plugin {
  const dir = path.join(root, `case-${++count}`, name)
  fs.mkdirSync(dir, { recursive: true })
  fs.writeFileSync(path.join(dir, 'aide-plugin.json'), typeof manifest === 'string' ? manifest : JSON.stringify(manifest))
  for (const [file, content] of Object.entries(files)) fs.writeFileSync(path.join(dir, file), content)
  // An empty folder stands in for ~/.aide/plugins, so the plugins you really have are left out.
  const found = scan({ folders: [dir], off: [], layout: {} }, path.join(root, 'no-home'))
  expect(found).toHaveLength(1)
  return found[0]
}

const piece = (found: Plugin, id: string): PluginPiece => {
  const match = found.pieces.find((entry) => entry.id === id)
  if (!match) throw new Error(`No piece ${id} among ${found.pieces.map((entry) => entry.id).join(', ')}`)
  return match
}

describe('reading a manifest', () => {
  it('reads the four kinds of piece, each with an id of its own', () => {
    const found = plugin(
      {
        name: 'Obs',
        description: 'Logs and alerts',
        project: { pages: [{ title: 'Board', page: 'board.html' }], sections: [{ title: 'Alerts', command: 'node alerts.mjs' }] },
        thread: { pages: [{ title: 'Logs', url: 'https://logs.example.com/?q={ticket}' }], sidebar: [{ title: 'Alerts', page: 'small.html' }] }
      },
      { 'board.html': '', 'small.html': '' }
    )
    expect(found.error).toBeUndefined()
    expect(found.name).toBe('Obs')
    expect(found.description).toBe('Logs and alerts')
    expect(found.pieces.map((entry) => `${entry.id}:${entry.place}/${entry.kind}`)).toEqual([
      'project-page-board:project/page',
      'project-section-alerts:project/section',
      'thread-page-logs:thread/page',
      'thread-section-alerts:thread/section'
    ])
    expect(piece(found, 'thread-page-logs').url).toBe('https://logs.example.com/?q={ticket}')
    expect(piece(found, 'project-section-alerts').command).toBe('node alerts.mjs')
    expect(piece(found, 'thread-section-alerts').page).toBe('small.html')
  })

  it('takes its name from the folder when the manifest gives none, and its id from the folder always', () => {
    const found = plugin({ name: '', thread: { pages: [{ title: 'A', url: 'https://example.com' }] } }, {}, 'My Tools')
    expect(found.name).toBe('My Tools')
    expect(found.id).toBe('my-tools')
  })

  it('fills in what an entry leaves out', () => {
    const found = plugin({
      project: { sections: [{ title: 'One', command: 'x' }] },
      thread: { sidebar: [{ title: 'Two', command: 'x' }], pages: [{ title: 'Three', url: 'https://example.com' }] }
    })
    expect(piece(found, 'project-section-one')).toMatchObject({ every: 300, height: 240, spot: 'top' })
    expect(piece(found, 'thread-section-two').spot).toBe('after-repositories')
    expect(piece(found, 'thread-page-three')).toMatchObject({ spot: '', order: 100 })
  })

  it('keeps how often and how tall within bounds', () => {
    const found = plugin(
      { thread: { sidebar: [{ title: 'Fast', command: 'x', every: 5 }, { title: 'Tall', page: 'a.html', height: 5000 }, { title: 'Flat', page: 'a.html', height: 10 }] } },
      { 'a.html': '' }
    )
    expect(piece(found, 'thread-section-fast').every).toBe(30)
    expect(piece(found, 'thread-section-tall').height).toBe(1200)
    expect(piece(found, 'thread-section-flat').height).toBe(60)
  })

  it('reads where a piece starts out', () => {
    const found = plugin({
      thread: { pages: [{ title: 'Late', url: 'https://example.com', position: 7 }], sidebar: [{ title: 'Low', command: 'x', position: 'bottom' }] },
      project: { sections: [{ title: 'Mid', command: 'x', position: 'after-threads' }] }
    })
    expect(piece(found, 'thread-page-late').order).toBe(7)
    expect(piece(found, 'thread-section-low').spot).toBe('bottom')
    expect(piece(found, 'project-section-mid').spot).toBe('after-threads')
  })

  it('gives two pieces with the same title different ids', () => {
    const found = plugin({ thread: { pages: [{ title: 'Logs', url: 'https://a.example.com' }, { title: 'Logs', url: 'https://b.example.com' }] } })
    expect(found.pieces.map((entry) => entry.id)).toEqual(['thread-page-logs', 'thread-page-logs-2'])
  })

  it('reads checks and commands', () => {
    const found = plugin({
      thread: { pages: [{ title: 'A', url: 'https://example.com' }] },
      checks: [{ title: 'git', command: 'git --version', fix: 'Install git.' }],
      commands: { search: 'node search.mjs' }
    })
    expect(found.checks).toEqual([{ title: 'git', command: 'git --version', fix: 'Install git.' }])
    expect(found.commands).toEqual({ search: 'node search.mjs' })
  })

  it('reads a page whose address is given per project, with its style sheet', () => {
    const found = plugin(
      { project: { pages: [{ title: 'Dashboard', ask: 'The address of a dashboard', css: 'only-the-board.css' }] } },
      { 'only-the-board.css': 'nav { display: none }' }
    )
    expect(found.error).toBeUndefined()
    expect(found.pieces[0]).toMatchObject({ ask: 'The address of a dashboard', css: 'nav { display: none }', url: undefined, page: undefined })
  })
})

describe('a manifest with a mistake', () => {
  const cases: [string, unknown, RegExp][] = [
    ['text that is not JSON', '{ not json', /cannot be read/],
    ['a list in place of an object', [], /cannot be read/],
    ['nothing to add', { name: 'Empty' }, /adds nothing yet/],
    ['a page file that is not there', { thread: { pages: [{ title: 'Gone', page: 'gone.html' }] } }, /not in the plugin's folder: gone\.html/],
    ['a page that leads out of the folder', { thread: { pages: [{ title: 'Out', page: '../../secret.html' }] } }, /not in the plugin's folder/],
    ['an address that is not http', { thread: { pages: [{ title: 'File', url: 'file:///etc/passwd' }] } }, /starts with http/],
    ['a section with nothing to show', { thread: { sidebar: [{ title: 'Bare' }] } }, /A section needs/],
    ['a command on a full page', { thread: { pages: [{ title: 'Cmd', command: 'x' }] } }, /A page needs/],
    ['a style sheet that is not there', { project: { pages: [{ title: 'Dash', ask: 'An address', css: 'gone.css' }] } }, /css is not in the plugin's folder: gone\.css/],
    ['a style sheet on a section', { project: { sections: [{ title: 'Rows', command: 'x', css: 'a.css' }] } }, /Only a page that shows a web address/],
    ['an entry without a title', { thread: { pages: [{ url: 'https://example.com' }] } }, /needs a title/],
    ['a spot that does not exist', { thread: { sidebar: [{ title: 'Where', command: 'x', position: 'middle' }] } }, /"position" is one of/],
    ['a page position that is not a number', { thread: { pages: [{ title: 'Nan', url: 'https://example.com', position: 'first' }] } }, /is a number/],
    ['the old flat lists', { tabs: [{ title: 'Old', url: 'https://example.com' }] }, /goes under "project" or "thread"/],
    ['a list that is not a list', { thread: { pages: {} } }, /"thread\.pages" has to be a list/],
    ['a check without a command', { thread: { pages: [{ title: 'A', url: 'https://example.com' }] }, checks: [{ title: 'git' }] }, /A check needs a title and a command \(git\)/],
    ['a command with an odd name', { thread: { pages: [{ title: 'A', url: 'https://example.com' }] }, commands: { 'rm -rf': 'x' } }, /plain name/]
  ]
  it.each(cases)('says what is wrong: %s', (_name, manifest, message) => {
    expect(plugin(manifest).error).toMatch(message)
  })
})

describe('finding plugins', () => {
  it('takes a folder that is a plugin, and a folder that holds plugins', () => {
    const base = path.join(root, 'finding')
    const manifest = JSON.stringify({ thread: { pages: [{ title: 'A', url: 'https://example.com' }] } })
    for (const dir of ['single', 'many/one', 'many/two', 'many/not-a-plugin']) fs.mkdirSync(path.join(base, dir), { recursive: true })
    for (const dir of ['single', 'many/one', 'many/two']) fs.writeFileSync(path.join(base, dir, 'aide-plugin.json'), manifest)
    const found = scan({ folders: [path.join(base, 'single'), path.join(base, 'many'), path.join(base, 'missing')], off: ['two'], layout: {} }, path.join(base, 'no-home'))
    expect(found.map((entry) => entry.id).sort()).toEqual(['one', 'single', 'two'])
    expect(found.find((entry) => entry.id === 'two')?.enabled).toBe(false)
    expect(found.find((entry) => entry.id === 'one')?.enabled).toBe(true)
  })

  it('finds the plugins in the home folder too, and lists a folder given twice once', () => {
    const base = path.join(root, 'home')
    fs.mkdirSync(path.join(base, 'plugins', 'mine'), { recursive: true })
    fs.writeFileSync(path.join(base, 'plugins', 'mine', 'aide-plugin.json'), JSON.stringify({ thread: { pages: [{ title: 'A', url: 'https://example.com' }] } }))
    const found = scan({ folders: [path.join(base, 'plugins', 'mine')], off: [], layout: {} }, path.join(base, 'plugins'))
    expect(found.map((entry) => entry.id)).toEqual(['mine'])
  })
})

describe('files of a plugin', () => {
  const dir = path.resolve('/plugins/obs')
  it('gives a file inside the folder', () => {
    expect(fileIn({ dir }, 'pages/logs.html')).toBe(path.join(dir, 'pages', 'logs.html'))
    expect(fileIn({ dir }, '/logs.html')).toBe(path.join(dir, 'logs.html'))
  })
  it('gives nothing for a path that leads out of the folder, or for the folder itself', () => {
    expect(fileIn({ dir }, '../other/secret.txt')).toBeUndefined()
    expect(fileIn({ dir }, 'pages/../../secret.txt')).toBeUndefined()
    expect(fileIn({ dir }, '')).toBeUndefined()
  })
})

describe('running what a plugin names', () => {
  // A command that prints back what it was told, and others that print rows or fail.
  const files = {
    'echo.mjs': "let t = ''; for await (const c of process.stdin) t += c; console.log(JSON.stringify({ got: JSON.parse(t), ticket: process.env.AIDE_TICKET ?? null }))",
    'rows.mjs':
      "console.log(JSON.stringify([{ label: 'api', title: 'High error rate', status: 'firing', tone: 'danger', meta: 'since 14:02', url: 'https://alerts.example.com/1' }, { title: 'Odd tone', tone: 'purple', url: 'javascript:alert(1)' }, { status: 'no title or label' }, 'not a row']))",
    'many.mjs': "console.log(JSON.stringify({ items: Array.from({ length: 80 }, (_, i) => ({ title: 'Row ' + i })) }))",
    'text.mjs': "console.log('plain words')",
    'fail.mjs': "console.error('Error: the service said no'); process.exit(3)"
  }
  const manifest = {
    thread: {
      sidebar: [
        { title: 'Rows', command: 'node rows.mjs' },
        { title: 'Many', command: 'node many.mjs' },
        { title: 'Text', command: 'node text.mjs' },
        { title: 'Fail', command: 'node fail.mjs' }
      ]
    },
    commands: { echo: 'node echo.mjs', text: 'node text.mjs', fail: 'node fail.mjs' },
    checks: [
      { title: 'Node', command: 'node --version' },
      { title: 'Signed in', command: 'node fail.mjs', fix: 'Sign in.' },
      { title: 'Never reached', command: 'node --version' }
    ]
  }
  let found: Plugin
  beforeAll(() => {
    found = plugin(manifest, files)
    expect(found.error).toBeUndefined()
  })

  it('turns what a section prints into rows, and leaves out what is not one', async () => {
    const group = await runSection(found, piece(found, 'thread-section-rows'), {}, {})
    expect(group.error).toBeUndefined()
    expect(group.integration).toBe(`plugin:${found.id}:thread-section-rows`)
    expect(group.items).toHaveLength(2)
    expect(group.items[0]).toMatchObject({ label: 'api', title: 'High error rate', status: 'firing', tone: 'danger', meta: 'since 14:02', url: 'https://alerts.example.com/1' })
    // A colour AIDE does not have is dropped, and so is a link that is not a web address.
    expect(group.items[1]).toMatchObject({ title: 'Odd tone', tone: undefined, url: '' })
  })

  it('takes rows given as "items", and shows fifty at most', async () => {
    const group = await runSection(found, piece(found, 'thread-section-many'), {}, {})
    expect(group.items).toHaveLength(50)
  })

  it('says so when a section prints something else, or its command fails', async () => {
    expect((await runSection(found, piece(found, 'thread-section-text'), {}, {})).error).toMatch(/did not print what was expected/)
    expect((await runSection(found, piece(found, 'thread-section-fail'), {}, {})).error).toBe('Its command ended with an error: Error: the service said no')
  })

  it('gives a page command the context, what the page passed, and the environment', async () => {
    const answer = await runCommand(found, 'echo', { place: 'thread' }, { count: 3 }, { AIDE_TICKET: 'SHOP-1' })
    expect(answer).toEqual({ got: { place: 'thread', input: { count: 3 } }, ticket: 'SHOP-1' })
  })

  it('gives back text where a page command prints no JSON, and fails for one the manifest does not name', async () => {
    expect(String(await runCommand(found, 'text', {}, null, {})).trim()).toBe('plain words')
    await expect(runCommand(found, 'nope', {}, null, {})).rejects.toThrow(/names no command "nope"/)
    await expect(runCommand(found, 'fail', {}, null, {})).rejects.toThrow(/the service said no/)
  })

  it('runs the checks in order and stops at the first that does not pass', async () => {
    const results = await runChecks(found)
    expect(results.map((check) => check.ok)).toEqual([true, false, undefined])
    expect(results[1].said).toBe('Error: the service said no')
    expect(results[1].fix).toBe('Sign in.')
  })
})
