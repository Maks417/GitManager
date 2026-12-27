import { resolve } from 'path'
import { configDefaults, defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    projects: [
      {
        extends: true,
        test: {
          name: 'node',
          environment: 'node',
          include: ['tests/**/*.test.ts', 'src/**/*.test.ts'],
          // The smoke suite starts the built app: `npm run test:e2e`.
          exclude: [...configDefaults.exclude, 'tests/renderer/**', 'tests/e2e/**'],
          setupFiles: ['tests/setup/git-env.ts'],
          // Many tests run real Git against fixture repositories: one to four seconds each on Windows when the
          // machine is idle, and past the default five seconds as soon as it is busy.
          testTimeout: 20_000,
          hookTimeout: 20_000
        }
      },
      {
        extends: true,
        test: {
          name: 'renderer',
          environment: 'happy-dom',
          include: ['tests/renderer/**/*.test.{ts,tsx}'],
          setupFiles: ['tests/renderer/helpers/setup.ts'],
          // Timers are fake, so only a busy machine makes these slow.
          testTimeout: 20_000
        }
      }
    ]
  },
  // Said here because the tsconfig found for tests/ need not have the JSX setting.
  oxc: { jsx: { runtime: 'automatic' } },
  resolve: {
    alias: {
      '@shared': resolve('src/shared'),
      '@history-core': resolve('src/history-core'),
      '@merge-core': resolve('src/merge-core'),
      '@renderer': resolve('src/renderer')
    }
  }
})
