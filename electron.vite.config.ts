import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'

export default defineConfig({
  main: {},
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
