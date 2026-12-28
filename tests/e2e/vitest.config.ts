import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

const root = resolve(__dirname, '../..')

/** Its own config, so that `npm test` never starts the app. */
export default defineConfig({
  root,
  test: {
    name: 'e2e',
    environment: 'node',
    include: ['tests/e2e/**/*.e2e.ts'],
    globalSetup: ['tests/e2e/helpers/require-build.ts'],
    // The app's Git inherits this environment: no global or system Git config.
    setupFiles: ['tests/setup/git-env.ts'],
    // One window at a time.
    fileParallelism: false,
    testTimeout: 60_000,
    hookTimeout: 60_000,
    // The default second is short for a step that ends a Git process first, on a busy machine.
    expect: { poll: { timeout: 10_000 } }
  },
  resolve: {
    alias: { '@shared': resolve(root, 'src/shared') }
  }
})
