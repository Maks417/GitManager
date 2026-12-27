import { resolve } from 'path'
import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    environment: 'node',
    include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
    setupFiles: ['tests/setup/git-env.ts'],
    // Many tests run real Git against fixture repositories: one to four seconds each on Windows when the
    // machine is idle, and past the default five seconds as soon as it is busy.
    testTimeout: 20_000,
    hookTimeout: 20_000
  },
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@history-core': resolve('src/history-core'),
      '@merge-core': resolve('src/merge-core'),
      '@renderer': resolve('src/renderer')
    }
  }
})
