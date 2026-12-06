import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// The update script, run for real against a checkout made of stand-ins: an
// "npm" that only notes it was called, a build that works or fails on request,
// and an "electron" that is node itself, so "starting AIDE again" runs a
// script that leaves a note. Nothing is installed or built, and no app starts.
const script = path.resolve(__dirname, 'update.mjs')
let tmp: string

beforeAll(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'aide-update-'))
})
afterAll(() => {
  // What was started again may hold on to its folder for a moment.
  fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 200 })
})

function checkout(name: string, build: 'works' | 'fails' | 'leaves nothing'): string {
  const root = path.join(tmp, name)
  const file = (relative: string, text: string): void => {
    const full = path.join(root, relative)
    fs.mkdirSync(path.dirname(full), { recursive: true })
    fs.writeFileSync(full, text)
  }
  file('package.json', '{ "name": "copy" }')
  file('out/main/index.js', 'old build')
  file('node_modules/electron/package.json', '{ "name": "electron", "main": "index.js" }')
  file('node_modules/electron/index.js', 'module.exports = process.execPath')
  file(
    'node_modules/electron-vite/bin/electron-vite.js',
    `const fs = require('node:fs')
     console.log('build called with ' + process.argv.slice(2).join(' '))
     if (${JSON.stringify(build)} === 'fails') { console.error('error TS1005: something is wrong'); process.exit(1) }
     if (${JSON.stringify(build)} === 'works') { fs.mkdirSync('out.new/main', { recursive: true }); fs.writeFileSync('out.new/main/index.js', 'new build') }`
  )
  file('bin/npm.cmd', '@echo off\r\necho %* > npm-called.txt\r\n')
  file('bin/npm', '#!/bin/sh\necho "$@" > npm-called.txt\n')
  fs.chmodSync(path.join(root, 'bin', 'npm'), 0o755)
  file('again.js', `require('node:fs').writeFileSync(process.argv[2], process.argv.slice(3).join(' '))`)
  return root
}

function update(root: string, more: string[] = []): { result: { ok: boolean; text: string }; log: string; status: number | null } {
  const env: NodeJS.ProcessEnv = { ...process.env }
  const key = Object.keys(env).find((name) => name.toLowerCase() === 'path') ?? 'PATH'
  env[key] = path.join(root, 'bin') + path.delimiter + (env[key] ?? '')
  const again = [path.join(root, 'again.js'), path.join(root, 'started-again.txt'), '--some', 'flag']
  const ran = spawnSync(
    process.execPath,
    [script, '--root', root, '--result', path.join(root, 'result.json'), '--log', path.join(root, 'update.log'), ...more, '--', ...again],
    { env, encoding: 'utf8' }
  )
  return {
    result: JSON.parse(fs.readFileSync(path.join(root, 'result.json'), 'utf8')),
    log: fs.readFileSync(path.join(root, 'update.log'), 'utf8'),
    status: ran.status
  }
}

async function appears(file: string): Promise<string> {
  for (let waited = 0; waited < 10_000; waited += 100) {
    if (fs.existsSync(file) && fs.statSync(file).size) return fs.readFileSync(file, 'utf8')
    await new Promise((resolve) => setTimeout(resolve, 100))
  }
  throw new Error(`${file} never appeared`)
}
const built = (root: string): string => fs.readFileSync(path.join(root, 'out', 'main', 'index.js'), 'utf8')

describe('finishing an update', () => {
  it('installs, builds, swaps the new build in and starts AIDE again as it was started', async () => {
    const root = checkout('works', 'works')
    const { result, log, status } = update(root, ['--done', 'Updated: 3 new changes.'])
    expect(status).toBe(0)
    expect(result).toEqual({ ok: true, text: 'Updated: 3 new changes.' })
    expect(fs.readFileSync(path.join(root, 'npm-called.txt'), 'utf8').trim()).toBe('install --no-audit --no-fund')
    expect(log).toContain('build called with build --outDir out.new')
    expect(built(root)).toBe('new build')
    expect(fs.existsSync(path.join(root, 'out.new'))).toBe(false)
    expect(fs.existsSync(path.join(root, 'out.old'))).toBe(false)
    expect(await appears(path.join(root, 'started-again.txt'))).toBe('--some flag')
  })

  it('keeps the build you had when the new one does not build, says so, and still comes back', async () => {
    const root = checkout('fails', 'fails')
    const { result, log } = update(root)
    expect(result.ok).toBe(false)
    expect(result.text).toMatch(/The update did not finish: Build ended with an error\. AIDE runs as it was before\./)
    expect(result.text).toContain(path.join(root, 'update.log'))
    expect(log).toContain('error TS1005')
    expect(built(root)).toBe('old build')
    expect(await appears(path.join(root, 'started-again.txt'))).toBe('--some flag')
  })

  it('does not swap in a build that left nothing to start', async () => {
    const root = checkout('empty', 'leaves nothing')
    const { result } = update(root)
    expect(result.ok).toBe(false)
    expect(result.text).toContain('The build left nothing to start.')
    expect(built(root)).toBe('old build')
    await appears(path.join(root, 'started-again.txt'))
  })

  it('waits for AIDE to be gone before it touches anything', async () => {
    const root = checkout('waits', 'works')
    // Something that stays for a second and a half stands in for AIDE closing.
    const aide = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 1500)'], { stdio: 'ignore' })
    const began = Date.now()
    const { result } = update(root, ['--pid', String(aide.pid)])
    expect(result.ok).toBe(true)
    expect(Date.now() - began).toBeGreaterThan(1500)
    await appears(path.join(root, 'started-again.txt'))
  })
})
