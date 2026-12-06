import { defineConfig } from 'vitest/config'

// The quick tests: logic that needs no window. `npm test` runs them.
// The test that starts the whole app is in e2e/, with a config of its own.
export default defineConfig({
  test: {
    include: ['src/**/*.test.ts', 'scripts/**/*.test.ts'],
    environment: 'node',
    // Some tests run git or a plugin's command, which takes longer on a busy computer.
    testTimeout: 20_000
  }
})
