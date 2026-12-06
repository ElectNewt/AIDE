// Makes a shortcut that starts AIDE from this checkout like an installed app:
// no terminal, its own icon. Run it with "npm run shortcut", which builds first.
//
//   Windows: AIDE on the desktop and in the Start menu
//   macOS:   AIDE.app in ~/Applications (it shows in Launchpad and Spotlight)
//
// The shortcut points at this folder, so keep the folder where it is; run this
// again if you move it. AIDE_SHORTCUT_DIR puts the shortcut in another folder.
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const into = process.env.AIDE_SHORTCUT_DIR

if (!fs.existsSync(path.join(root, 'out', 'main', 'index.js'))) {
  console.error('AIDE is not built yet. Run "npm run shortcut", which builds it first.')
  process.exit(1)
}
// The Electron this checkout installed: the program the shortcut starts, with this folder as the app.
const electron = createRequire(path.join(root, 'package.json'))('electron')

if (process.platform === 'win32') {
  // Everything goes in through the environment, so no path has to be quoted for PowerShell.
  const script = [
    "$places = if ($env:AIDE_SHORTCUT_DIR) { @($env:AIDE_SHORTCUT_DIR) } else { @([Environment]::GetFolderPath('Desktop'), [Environment]::GetFolderPath('Programs')) }",
    '$shell = New-Object -ComObject WScript.Shell',
    'foreach ($place in $places) {',
    "  $link = $shell.CreateShortcut((Join-Path $place 'AIDE.lnk'))",
    '  $link.TargetPath = $env:AIDE_ELECTRON',
    "  $link.Arguments = '\"' + $env:AIDE_ROOT + '\"'",
    '  $link.WorkingDirectory = $env:AIDE_ROOT',
    '  $link.IconLocation = $env:AIDE_ICON',
    "  $link.Description = 'AIDE'",
    '  $link.Save()',
    '  Write-Output $link.FullName',
    '}'
  ].join('\n')
  const made = spawnSync('powershell', ['-NoProfile', '-NonInteractive', '-Command', script], {
    encoding: 'utf8',
    env: { ...process.env, AIDE_ELECTRON: electron, AIDE_ROOT: root, AIDE_ICON: path.join(root, 'build', 'icon.ico') }
  })
  if (made.status !== 0) {
    console.error(made.stderr || 'The shortcut could not be made.')
    process.exit(1)
  }
  console.log(`AIDE now starts from:\n${made.stdout.trim()}`)
} else if (process.platform === 'darwin') {
  const bundle = path.join(into || path.join(os.homedir(), 'Applications'), 'AIDE.app')
  fs.rmSync(bundle, { recursive: true, force: true })
  fs.mkdirSync(path.join(bundle, 'Contents', 'MacOS'), { recursive: true })
  fs.mkdirSync(path.join(bundle, 'Contents', 'Resources'), { recursive: true })
  const quoted = (text) => `'${text.replace(/'/g, `'\\''`)}'`
  fs.writeFileSync(path.join(bundle, 'Contents', 'MacOS', 'AIDE'), `#!/bin/sh\ncd ${quoted(root)}\nexec ${quoted(electron)} ${quoted(root)}\n`, { mode: 0o755 })
  fs.copyFileSync(path.join(root, 'build', 'icon.icns'), path.join(bundle, 'Contents', 'Resources', 'icon.icns'))
  fs.writeFileSync(
    path.join(bundle, 'Contents', 'Info.plist'),
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>CFBundleName</key><string>AIDE</string>
  <key>CFBundleDisplayName</key><string>AIDE</string>
  <key>CFBundleIdentifier</key><string>dev.aide.app.shortcut</string>
  <key>CFBundleExecutable</key><string>AIDE</string>
  <key>CFBundleIconFile</key><string>icon</string>
  <key>CFBundlePackageType</key><string>APPL</string>
  <key>CFBundleVersion</key><string>1</string>
</dict>
</plist>
`
  )
  console.log(`AIDE now starts from:\n${bundle}`)
} else {
  console.log(`No shortcut is made on this system. Start AIDE with:\n${electron} ${root}`)
}
