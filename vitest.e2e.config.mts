import { defineConfig } from 'vitest/config'

// The test that starts AIDE itself. `npm run test:e2e` builds the app into
// out.test/ first, so it never touches the build a running copy uses.
export default defineConfig({
  test: {
    include: ['e2e/**/*.test.ts'],
    environment: 'node',
    testTimeout: 90_000,
    hookTimeout: 90_000,
    // One app at a time.
    fileParallelism: false
  }
})
