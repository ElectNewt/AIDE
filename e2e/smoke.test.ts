import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { _electron as electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'

// Starts the real app, built into out.test/ (npm run test:e2e does that first),
// on data and a home folder of its own, and walks through what needs no agent:
// the first screen, Settings, a plugin from a folder, a project from a folder,
// the plugin's page for that project. No thread is started, so nothing here
// uses your Claude plan, and nothing of your own AIDE is read or changed.
const root = path.resolve(__dirname, '..')
const main = path.join(root, 'out.test', 'main', 'index.js')
const samplePlugin = path.join(root, 'examples', 'plugin')

let tmp: string
let repo: string
let app: ElectronApplication
let page: Page

/** The next folder dialog answers with this folder, in place of a dialog nobody is there to answer. */
async function nextFolderPicked(dir: string): Promise<void> {
  await app.evaluate(({ dialog }, picked) => {
    dialog.showOpenDialog = (async () => ({ canceled: false, filePaths: [picked] })) as unknown as typeof dialog.showOpenDialog
  }, dir)
}

/** What AIDE has saved; it writes a moment after a change, so ask with expect.poll. */
function saved(): { settings: { plugins: { folders: string[] } }; projects: { name: string }[] } | undefined {
  try {
    return JSON.parse(fs.readFileSync(path.join(tmp, 'data', 'aide-state.json'), 'utf8'))
  } catch {
    return undefined
  }
}

/** What the plugin pages on screen say; they are pages of their own inside the window. */
async function pluginPagesText(): Promise<string[]> {
  return app.evaluate(async ({ webContents }) => {
    const pages = webContents.getAllWebContents().filter((contents) => contents.getType() === 'webview')
    return Promise.all(pages.map((contents) => contents.executeJavaScript('document.body.innerText') as Promise<string>))
  })
}

beforeAll(async () => {
  if (!fs.existsSync(main)) throw new Error('Nothing is built in out.test/ yet. Run: npm run test:e2e')
  tmp = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'aide-e2e-')))
  const home = path.join(tmp, 'home')
  fs.mkdirSync(home)

  repo = path.join(tmp, 'shop')
  fs.mkdirSync(repo)
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: repo, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'Test')
  git('config', 'user.email', 'test@example.com')
  git('config', 'commit.gpgsign', 'false')
  for (const subject of ['Add the cart', 'Fix the stale cache']) {
    fs.writeFileSync(path.join(repo, 'notes.txt'), subject)
    git('add', '-A')
    git('commit', '-q', '-m', subject)
  }

  // Its own data and its own home folder; and nothing that would let an agent sign in as you.
  const env: Record<string, string> = {}
  for (const [key, value] of Object.entries(process.env)) {
    if (value !== undefined && !/^(ANTHROPIC_|CLAUDE|ELECTRON_|VITEST)/i.test(key)) env[key] = value
  }
  Object.assign(env, { AIDE_USER_DATA: path.join(tmp, 'data'), HOME: home, USERPROFILE: home })

  app = await electron.launch({ args: [main], cwd: root, env })
  page = await app.firstWindow()
  await page.waitForLoadState('domcontentloaded')
})

afterAll(async () => {
  await app?.close()
  // What was started for the pages may hold on to its folder for a moment.
  if (tmp) fs.rmSync(tmp, { recursive: true, force: true, maxRetries: 20, retryDelay: 250 })
})

describe('AIDE on a computer that has never seen it', () => {
  it('opens on the first screen, with nothing in it', async () => {
    await page.getByRole('heading', { name: /One thread per task/ }).waitFor()
    await page.getByRole('button', { name: 'Add a project folder' }).waitFor()
    expect(fs.existsSync(path.join(tmp, 'data'))).toBe(true)
  })

  it('takes a plugin from a folder you add in Settings', async () => {
    await page.getByTitle(/^Settings/).click()
    await page.getByRole('heading', { name: 'Plugins' }).waitFor()
    await page.getByText('None found yet.').waitFor()

    await nextFolderPicked(samplePlugin)
    await page.getByRole('button', { name: 'Add a folder…' }).click()
    await page.getByText('One of each kind: a page and a section for a project', { exact: false }).waitFor()
    await page.getByText(samplePlugin, { exact: true }).first().waitFor()
    expect(await page.getByText('None found yet.').count()).toBe(0)

    await expect.poll(() => saved()?.settings.plugins.folders).toEqual([samplePlugin])
    await page.getByRole('dialog').getByRole('button', { name: 'Close' }).click()
    await page.getByRole('dialog').waitFor({ state: 'detached' })
  })

  it('makes a project of a folder, and shows the plugin’s pieces on its page', async () => {
    await nextFolderPicked(repo)
    await page.getByRole('button', { name: 'Add a project folder' }).click()
    // The project is listed; its page is one click away.
    await page.locator('.sidebar').getByText('shop', { exact: true }).first().click()
    await expect.poll(() => page.locator('.project-page .pp-name').inputValue()).toBe('shop')

    // The plugin's section sits on the project's page and reads the repository itself.
    await page.getByText('Latest commits', { exact: true }).first().waitFor()
    await expect.poll(async () => (await pluginPagesText()).join('\n'), { timeout: 20_000 }).toContain('Fix the stale cache')

    // And its page is a tab of the project.
    await page.getByText('Commits', { exact: true }).first().click()
    await expect.poll(async () => (await pluginPagesText()).join('\n'), { timeout: 20_000 }).toMatch(/Commits · shop[\s\S]*Add the cart/)
  })

  it('takes files and pictures into the message of a new thread', async () => {
    const kept = path.join(tmp, 'data', 'attachments', 'new')
    await page.locator('.side-nav').getByText('New thread', { exact: true }).click()
    const composer = page.locator('.new-thread .composer')
    await composer.locator('input[type=file]').setInputFiles([
      { name: 'orders.csv', mimeType: 'text/csv', buffer: Buffer.from('id,total\n482,19.99\n') },
      { name: 'empty.log', mimeType: '', buffer: Buffer.alloc(0) },
      { name: 'icon.png', mimeType: 'image/png', buffer: fs.readFileSync(path.join(root, 'build', 'icon.png')) }
    ])
    await composer.locator('.file-chip', { hasText: 'orders.csv' }).waitFor()
    await composer.locator('.file-chip', { hasText: '0 B' }).waitFor()
    await composer.locator('.shot img').waitFor()

    // Dropped anywhere on the page, a file is attached too.
    await page.evaluate(`{
      const dataTransfer = new DataTransfer()
      dataTransfer.items.add(new File(['%PDF-1.7'], 'spec.pdf', { type: 'application/pdf' }))
      document.querySelector('.new-thread h1').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer }))
    }`)
    await composer.locator('.file-chip', { hasText: 'spec.pdf' }).waitFor()
    expect(fs.readdirSync(kept)).toHaveLength(4)

    // Taken out again, nothing of them stays behind.
    for (let left = 3; left >= 0; left--) {
      await composer.locator('.shot').first().hover()
      await composer.locator('.shot-x').first().click()
      await expect.poll(() => fs.readdirSync(kept).length).toBe(left)
    }
  })

  it('kept what was done for the next start', async () => {
    await expect.poll(() => saved()?.projects.map((project) => project.name)).toEqual(['shop'])
    // Nothing was written outside the test's own folders: no thread, so no worktree anywhere.
    expect(fs.existsSync(path.join(tmp, 'home', '.aide', 'worktrees'))).toBe(false)
  })
})
