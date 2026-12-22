import { execFileSync } from 'node:child_process'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

function currentCommit(): string {
  try {
    return execFileSync('git', ['rev-parse', 'HEAD'], { cwd: import.meta.dirname, encoding: 'utf8', stdio: 'pipe', windowsHide: true }).trim()
  } catch {
    return ''
  }
}

export default defineConfig({
  main: {
    define: { __BUILT_FROM__: JSON.stringify(currentCommit()) }
  },
  preload: {
    build: {
      rollupOptions: {
        // index: AIDE's own window. plugin: what a plugin's own page sees of AIDE.
        input: { index: 'src/preload/index.ts', plugin: 'src/preload/plugin.ts' }
      }
    }
  },
  renderer: {
    plugins: [react()]
  }
})
