import { app } from 'electron'
import type { AppUpdater } from 'electron-updater'
import type { UpdateStatus } from '@shared/ipc'
import { describeThrown, log } from '@shared/log'
import { nextCheckAt, shouldCheckNow, TICK_MS } from './update-schedule'

/** Set at build time (electron.vite.config.ts): true only in macOS builds signed with a Developer ID. */
declare const __MAC_SIGNED__: boolean

const RELEASE_URL = 'https://github.com/Maks417/GitManager/releases/latest'

/** Squirrel.Mac installs updates only for apps with a Developer ID signature; others update by hand. */
function canInstallUpdates(): boolean {
  return process.platform !== 'darwin' || (typeof __MAC_SIGNED__ !== 'undefined' && __MAC_SIGNED__)
}

/**
 * Loaded on first use to keep it off the startup path. electron-updater is CommonJS and defines
 * `autoUpdater` as a lazy getter, which import() does not detect as a named export (it comes back
 * undefined in the packaged app), so read it from the module object instead.
 */
async function loadAutoUpdater(): Promise<AppUpdater> {
  const mod = (await import('electron-updater')) as unknown as {
    default?: { autoUpdater: AppUpdater }
    autoUpdater?: AppUpdater
  }
  const autoUpdater = mod.default?.autoUpdater ?? mod.autoUpdater
  if (!autoUpdater) throw new Error('The updater is not available in this build.')
  return autoUpdater
}

let status: UpdateStatus = {
  checking: false,
  available: false,
  downloaded: false,
  version: null,
  releaseNotes: null,
  error: null,
  progress: null,
  releaseUrl: null
}

const listeners = new Set<(s: UpdateStatus) => void>()

function emit(): void {
  for (const l of listeners) l({ ...status })
}

function setStatus(partial: Partial<UpdateStatus>): UpdateStatus {
  status = { ...status, ...partial }
  emit()
  return status
}

export function getUpdateStatus(): UpdateStatus {
  return { ...status }
}

export function subscribeUpdateStatus(cb: (s: UpdateStatus) => void): () => void {
  listeners.add(cb)
  return () => listeners.delete(cb)
}

/** The check that is running, if any: there is never a second one next to it. */
let running: Promise<UpdateStatus> | null = null
/** The running check is one the user did not ask for: a failure only goes to the log. */
let quiet = false
/** From an update being found until its download ends; false in builds that only report updates. */
let downloading = false

export function checkForUpdates(): Promise<UpdateStatus> {
  // Asked for while a periodic check runs: this one's failure is shown after all.
  quiet = false
  return running ?? startCheck()
}

function startCheck(): Promise<UpdateStatus> {
  running = runCheck().finally(() => {
    running = null
    dueAt = nextCheckAt(Date.now(), Math.random())
  })
  return running
}

async function runCheck(): Promise<UpdateStatus> {
  setStatus(quiet ? { checking: true } : { checking: true, error: null })

  if (!app.isPackaged) {
    // Dev mode: simulate a no-op check so UI can be exercised
    await new Promise((r) => setTimeout(r, 400))
    return setStatus({
      checking: false,
      available: false,
      downloaded: false,
      version: app.getVersion(),
      releaseNotes: null,
      progress: null,
      error: null
    })
  }

  let logged = false
  try {
    const autoUpdater = await loadAutoUpdater()
    const canInstall = canInstallUpdates()
    autoUpdater.autoDownload = canInstall
    autoUpdater.autoInstallOnAppQuit = canInstall

    autoUpdater.removeAllListeners()
    autoUpdater.on('checking-for-update', () => setStatus({ checking: true }))
    autoUpdater.on('update-available', (info) => {
      downloading = canInstall
      setStatus({
        checking: false,
        error: null,
        available: true,
        version: info.version,
        releaseNotes: typeof info.releaseNotes === 'string' ? info.releaseNotes : null,
        releaseUrl: canInstall ? null : RELEASE_URL
      })
    })
    autoUpdater.on('update-not-available', () =>
      setStatus({ checking: false, error: null, available: false, version: app.getVersion(), releaseUrl: null })
    )
    autoUpdater.on('download-progress', (p) => setStatus({ progress: p.percent }))
    autoUpdater.on('update-downloaded', (info) => {
      downloading = false
      setStatus({
        downloaded: true,
        available: true,
        version: info.version,
        progress: 100
      })
    })
    autoUpdater.on('error', (err) => {
      installFailed?.()
      log('warn', 'Update failed', describeThrown(err))
      logged = true
      // A failed download is shown whoever started the check: the dialogs already say that there is an update.
      const hide = quiet && running !== null && !downloading
      downloading = false
      setStatus(hide ? { checking: false } : { checking: false, error: err.message })
    })

    await autoUpdater.checkForUpdates()
    return getUpdateStatus()
  } catch (err) {
    if (!logged) log('warn', 'Update check failed', describeThrown(err))
    if (quiet) return setStatus({ checking: false })
    return setStatus({
      checking: false,
      error: err instanceof Error ? err.message : String(err)
    })
  }
}

/** From the click until the install fails; the app quits when it succeeds. */
let installing = false
/** Set while the installer has been asked to start: an error then means the app stays open. */
let installFailed: (() => void) | null = null

/**
 * Quit and install. The installer starts before the app quits, and on Windows closes it, so Git has to be done
 * before `quitAndInstall`, not in `before-quit`.
 */
export function installUpdate(quit: { prepare: () => Promise<void>; abandon: () => void }): void {
  if (!app.isPackaged || !canInstallUpdates() || installing) return
  installing = true
  loadAutoUpdater()
    .then(async (autoUpdater) => {
      await quit.prepare()
      installFailed = () => {
        installing = false
        installFailed = null
        quit.abandon()
      }
      autoUpdater.quitAndInstall()
    })
    .catch((err: unknown) => {
      installFailed?.()
      installing = false
      setStatus({ error: err instanceof Error ? err.message : String(err) })
    })
}

/** When the next periodic check is due; null until the first check or until periodic checks are turned on. */
let dueAt: number | null = null
let ticker: NodeJS.Timeout | null = null

/** Checks every few hours while the app is open. Follows the preference, also when it changes; safe to repeat. */
export function setPeriodicChecks(enabled: boolean): void {
  if (!enabled) {
    if (ticker) clearInterval(ticker)
    ticker = null
    return
  }
  if (ticker) return
  dueAt ??= nextCheckAt(Date.now(), Math.random())
  ticker = setInterval(() => {
    const activity = { checking: running !== null, downloading, downloaded: status.downloaded, installing }
    if (dueAt === null || !shouldCheckNow(Date.now(), dueAt, activity)) return
    quiet = true
    void startCheck()
  }, TICK_MS)
  ticker.unref()
}

export function maybeCheckOnStartup(enabled: boolean): void {
  setPeriodicChecks(enabled)
  if (!enabled) return
  setTimeout(() => {
    void checkForUpdates()
  }, 2500)
}
