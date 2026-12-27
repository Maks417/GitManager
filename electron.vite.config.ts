import { resolve } from 'path'
import { defineConfig } from 'electron-vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { fontsourceWoff2Only } from './services/build/fontsource-woff2'

const CSP_PLACEHOLDER = '__CONTENT_SECURITY_POLICY__'

/** Vite HMR and React Refresh need inline scripts, eval and a websocket to the dev server. */
const DEV_CSP =
  "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self' ws://localhost:* http://localhost:*"

/** Packaged renderer: bundled scripts only, no eval, no network. Monaco injects <style> tags. */
const PROD_CSP =
  "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; worker-src 'self' blob:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'none'"

function contentSecurityPolicy(): Plugin {
  let isDev = false
  return {
    name: 'git-manager-csp',
    configResolved(config) {
      isDev = config.command === 'serve'
    },
    transformIndexHtml(html) {
      // Fail the build rather than ship a page without a policy.
      if (!html.includes(CSP_PLACEHOLDER)) throw new Error('index.html is missing the CSP placeholder')
      return html.replace(CSP_PLACEHOLDER, isDev ? DEV_CSP : PROD_CSP)
    }
  }
}

export default defineConfig({
  main: {
    define: {
      // Set by the release workflow when it signs with a Developer ID; see src/main/updater.ts.
      __MAC_SIGNED__: JSON.stringify(process.env.GIT_MANAGER_MAC_SIGNED === '1')
    },
    resolve: {
      alias: {
        '@shared': resolve('src/shared'),
        '@history-core': resolve('src/history-core'),
        '@merge-core': resolve('src/merge-core')
      }
    },
    build: {
      minify: true,
      externalizeDeps: { exclude: ['zod', 'electron-updater'] },
      rolldownOptions: {
        input: {
          index: resolve('src/main/index.ts'),
          'git-utility': resolve('src/git-worker/utility-entry.ts')
        }
      }
    }
  },
  preload: {
    resolve: {
      alias: {
        '@shared': resolve('src/shared')
      }
    }
  },
  renderer: {
    resolve: {
      alias: {
        '@renderer': resolve('src/renderer/src'),
        '@shared': resolve('src/shared'),
        '@history-core': resolve('src/history-core'),
        '@merge-core': resolve('src/merge-core')
      }
    },
    plugins: [react(), contentSecurityPolicy()],
    css: {
      postcss: { plugins: [fontsourceWoff2Only()] }
    },
    build: {
      // electron-vite leaves the renderer unminified; the page keeps every loaded script's source in memory.
      minify: true
    },
    optimizeDeps: {
      // The parts of Monaco that src/renderer/src/lib/monaco-api.ts and monaco-json.ts import.
      include: [
        'monaco-editor/editor',
        'monaco-editor/features/*/register',
        'monaco-editor/editor/contrib/suggest/browser/suggestController',
        'monaco-editor/languages/definitions/register.all',
        'monaco-editor/languages/features/json/tokenization',
        '@monaco-editor/react'
      ]
    },
    worker: {
      format: 'es'
    }
  }
})
