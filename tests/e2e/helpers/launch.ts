import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'fs'
import { createRequire } from 'module'
import { tmpdir } from 'os'
import { basename, join, resolve } from 'path'
import { _electron, type ElectronApplication, type Page } from 'playwright-core'
import { afterEach, expect } from 'vitest'
import type { AppPreferences, MenuChannel, Repository } from '@shared/ipc'

// Outside Electron, the package's export is the path of its executable.
const electronPath = createRequire(import.meta.url)('electron') as string

const closers: (() => Promise<void>)[] = []
const pages: Page[] = []
const folders: string[] = []

afterEach(async ({ task }) => {
  const open = pages.splice(0).filter((page) => !page.isClosed())
  if (task.result?.state === 'fail') {
    // Before the apps close: afterwards there is nothing left to show.
    const file = resolve('test-results/e2e', `${task.name.replace(/[^\w-]+/g, '-')}.png`)
    for (const page of open) await page.screenshot({ path: file, timeout: 5000 }).catch(() => undefined)
  }
  await Promise.all(closers.splice(0).map((close) => close()))
  // Windows frees a stopped process's files a moment later.
  for (const dir of folders.splice(0)) rmSync(dir, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
})

export function tempFolder(name: string): string {
  // The real path: Git reports /private/var for macOS's /var, and long names for Windows' short ones.
  const dir = mkdtempSync(join(realpathSync.native(tmpdir()), `gm-e2e-${name}-`))
  folders.push(dir)
  return dir
}

/** Quits the app, and kills it when it does not quit in time; resolves once its process is gone. */
function closerOf(app: ElectronApplication): () => Promise<void> {
  // Asked for now: a closed app no longer tells.
  const child = app.process()
  const exited = new Promise<void>((done) => child.once('exit', () => done()))
  const isGone = (): boolean => child.exitCode !== null || child.signalCode !== null
  return async () => {
    if (isGone()) return
    const kill = setTimeout(() => child.kill('SIGKILL'), 10_000)
    await app.close().catch(() => child.kill('SIGKILL'))
    if (!isGone()) await exited
    clearTimeout(kill)
  }
}

export interface LaunchOptions {
  /** Folders of the repositories on the list; the first one opens, and needs a commit. */
  repos: string[]
  /** The profile of an earlier launch, to start the app again with what it saved. */
  profile?: string
  /** Preferences on top of the seeded ones. */
  prefs?: Partial<AppPreferences>
  /** More variables for the app; its test-only settings start with GIT_MANAGER_TEST_. */
  env?: Record<string, string>
}

export interface RunningApp {
  app: ElectronApplication
  page: Page
  profile: string
  /** Clicks the item of the application menu that sends this command, once it is enabled. */
  menu: (channel: MenuChannel) => Promise<void>
  /** Only needed to start the app again within a test. */
  close: () => Promise<void>
}

function seedProfile(repos: string[], extra: Partial<AppPreferences> = {}): string {
  const profile = tempFolder('profile')
  const state = join(profile, 'state')
  mkdirSync(state)
  const prefs: Partial<AppPreferences> = {
    theme: 'dark',
    // The tests change files themselves: a watcher would refresh at moments of its own.
    liveStatusWatch: false,
    checkUpdatesOnStart: false,
    ...extra
  }
  const list: Repository[] = repos.map((path) => ({
    id: path,
    name: basename(path),
    path,
    currentBranch: 'main',
    remotes: [],
    worktreeOf: null
  }))
  writeFileSync(join(state, 'preferences.json'), JSON.stringify(prefs))
  writeFileSync(join(state, 'repositories.json'), JSON.stringify(list))
  return profile
}

/**
 * Waits until the history is there and nothing is running (Sync is disabled just as long). Before that the sidebar
 * still moves under the pointer, the menu may have no listener yet, and the app ignores a checkout.
 */
export async function idle(page: Page): Promise<void> {
  await page.locator('.history-row').first().waitFor()
  await page.locator('.toolbar-menu > button:enabled', { hasText: 'Sync' }).waitFor()
}

/** Starts the built app on a throwaway profile. It is closed, and the profile removed, after the test. */
export async function launchApp({ repos, prefs, env: extraEnv, profile = seedProfile(repos, prefs) }: LaunchOptions): Promise<RunningApp> {
  const env: Record<string, string> = { GM_E2E_PROFILE: profile }
  for (const [name, value] of Object.entries(process.env)) {
    // These turn Electron into plain Node, point it at a dev server, or pick another Git.
    if (value !== undefined && !/^(ELECTRON_|GIT_MANAGER_|NODE_OPTIONS$|VITEST)/i.test(name)) env[name] = value
  }
  Object.assign(env, extraEnv)
  const app = await _electron.launch({
    executablePath: electronPath,
    args: [
      '-r',
      resolve('tests/e2e/helpers/before-app.cjs'),
      `--user-data-dir=${profile}`,
      // A window behind others keeps painting.
      '--disable-features=CalculateNativeWinOcclusion',
      '--disable-backgrounding-occluded-windows',
      '--disable-renderer-backgrounding',
      resolve('out/main/index.js')
    ],
    env,
    timeout: 30_000
  })
  const close = closerOf(app)
  closers.push(close)
  const page = await app.firstWindow()
  page.setDefaultTimeout(20_000)
  // GM_E2E_WINDOW=1008x655 gives every window the size it has on a hosted Windows runner, whose screen is 1024x768.
  const size = /^(\d+)x(\d+)$/.exec(process.env.GM_E2E_WINDOW ?? '')
  if (size) {
    await app.evaluate(({ BrowserWindow }, [width, height]) => BrowserWindow.getAllWindows()[0]?.setContentSize(width!, height!), [
      Number(size[1]),
      Number(size[2])
    ])
  }
  pages.push(page)
  await idle(page)
  return {
    app,
    page,
    profile,
    close,
    menu: async (channel) => {
      const click = (): Promise<boolean> =>
        app.evaluate(({ Menu }, id) => {
          const item = Menu.getApplicationMenu()?.getMenuItemById(id)
          if (!item?.enabled) return false
          item.click()
          return true
        }, channel)
      await expect.poll(click, { timeout: 10_000, message: `menu item ${channel} is enabled` }).toBe(true)
    }
  }
}
