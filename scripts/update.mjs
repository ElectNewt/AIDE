// Finishes an update of AIDE once AIDE has closed. AIDE starts this itself
// after it took the new changes from git (see src/main/updates.ts): it cannot
// install and build while it runs, because it holds on to files they replace.
//
//   1. waits until AIDE is gone
//   2. npm install
//   3. builds into a folder of its own, and swaps it in only if the build worked,
//      so a build that fails leaves the copy you had
//   4. says how it went in a file AIDE reads when it is back, and starts AIDE again
//
// Usage: node scripts/update.mjs --pid <AIDE's pid> --root <checkout> --result <file> --log <file> --done <text> -- <what AIDE was started with>
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

const argv = process.argv.slice(2)
const split = argv.indexOf('--')
const flags = split < 0 ? argv : argv.slice(0, split)
const startedWith = split < 0 ? [] : argv.slice(split + 1)
const flag = (name) => {
  const at = flags.indexOf(`--${name}`)
  return at < 0 ? '' : (flags[at + 1] ?? '')
}
const root = path.resolve(flag('root') || '.')
const resultFile = flag('result')
const logFile = flag('log') || path.join(root, 'update.log')
const pid = Number(flag('pid'))

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))
fs.writeFileSync(logFile, `Updating AIDE in ${root}\n${new Date().toISOString()}\n`)
const log = (text) => fs.appendFileSync(logFile, `${text}\n`)

function alive(id) {
  try {
    process.kill(id, 0)
    return true
  } catch {
    return false
  }
}

/** Runs one step with what it says going to the log. */
function run(title, command, args, shell = false) {
  log(`\n--- ${title}: ${command} ${args.join(' ')}`)
  const out = fs.openSync(logFile, 'a')
  try {
    const result = spawnSync(command, args, { cwd: root, shell, stdio: ['ignore', out, out], windowsHide: true })
    if (result.error) throw new Error(`${title} could not be started: ${result.error.message}`)
    if (result.status !== 0) throw new Error(`${title} ended with an error.`)
  } finally {
    fs.closeSync(out)
  }
}

/** Renaming can fail for a moment while a virus scanner looks at new files. */
async function patiently(work) {
  for (let attempt = 0; ; attempt++) {
    try {
      return work()
    } catch (error) {
      if (attempt >= 20) throw error
      await sleep(250)
    }
  }
}

let outcome = { ok: true, text: flag('done') || 'Updated.' }
try {
  for (let waited = 0; pid && alive(pid) && waited < 60_000; waited += 200) await sleep(200)
  // Its last helpers let go of their files a moment after it.
  await sleep(800)

  // npm is a script on Windows, so it goes through the shell there.
  run('npm install', 'npm', ['install', '--no-audit', '--no-fund'], true)

  const fresh = path.join(root, 'out.new')
  const out = path.join(root, 'out')
  const old = path.join(root, 'out.old')
  fs.rmSync(fresh, { recursive: true, force: true })
  run('Build', process.execPath, [path.join(root, 'node_modules', 'electron-vite', 'bin', 'electron-vite.js'), 'build', '--outDir', 'out.new'])
  if (!fs.existsSync(path.join(fresh, 'main', 'index.js'))) throw new Error('The build left nothing to start.')
  fs.rmSync(old, { recursive: true, force: true })
  if (fs.existsSync(out)) await patiently(() => fs.renameSync(out, old))
  await patiently(() => fs.renameSync(fresh, out))
  fs.rmSync(old, { recursive: true, force: true })
  log('\nDone.')
} catch (error) {
  log(`\nStopped: ${error.message}`)
  outcome = { ok: false, text: `The update did not finish: ${error.message} AIDE runs as it was before. What happened is in ${logFile}` }
}

if (resultFile) {
  try {
    fs.writeFileSync(resultFile, JSON.stringify(outcome))
  } catch (error) {
    log(`Could not leave word for AIDE: ${error.message}`)
  }
}

// Start AIDE again the way it was started, with the Electron this checkout has now.
try {
  const electron = createRequire(path.join(root, 'package.json'))('electron')
  spawn(electron, startedWith.length ? startedWith : [root], { cwd: root, detached: true, stdio: 'ignore' }).unref()
} catch (error) {
  log(`AIDE could not be started again: ${error.message}`)
  process.exitCode = 1
}
