import { BrowserWindow, app, nativeTheme, screen, session } from 'electron'
import { existsSync } from 'fs'
import { join } from 'path'
import { getDevServerUrl, getRendererEntryFile, isTrustedAppUrl } from './app-url'
import { backgroundFetch } from './background-fetch'
import { startDiagnostics } from './diagnostics'
import { registerIpcHandlers } from './ipc'
import { setGitAskpassFolder, startGitWorker } from '../git-worker/client'
import { buildAppMenu, resetMenuState } from './menu'
import { quitGuard } from './quit'
import { restrictPermissions } from './permissions'
import { loadPreferences, loadWindowState, saveWindowState } from './storage'
import { applyThemePreference, applyWindowThemeBackground, resolvedWindowBackground } from './theme'
import { maybeCheckOnStartup } from './updater'
import { WINDOW_MIN, defaultWindowSize, fitWindowBounds } from './window-bounds'
import { recoverFromCrashes } from './window-recovery'
import { restoreWindowState, trackWindowState } from './window-state'

function resolveAppIcon(): string | undefined {
  const candidates = app.isPackaged
    ? [
        join(process.resourcesPath, 'icon.ico'),
        join(process.resourcesPath, 'icon.png'),
        join(process.resourcesPath, 'build', 'icon.ico'),
        join(process.resourcesPath, 'build', 'icon.png')
      ]
    : [join(process.cwd(), 'build', 'icon.ico'), join(process.cwd(), 'build', 'icon.png')]
  return candidates.find((p) => existsSync(p))
}

/** Block Chromium chrome shortcuts; F11 toggles the app window's fullscreen mode. */
function blockChromiumShortcuts(win: BrowserWindow): void {
  win.webContents.on('before-input-event', (event, input) => {
    if (input.type !== 'keyDown') return

    const key = input.key.toLowerCase()
    const ctrlOrCmd = input.control || input.meta

    if (key === 'f12') {
      event.preventDefault()
      return
    }
    if (ctrlOrCmd && input.shift && (key === 'i' || key === 'j' || key === 'c')) {
      event.preventDefault()
      return
    }

    if (key === 'f11') {
      event.preventDefault()
      if (!input.isAutoRepeat) win.setFullScreen(!win.isFullScreen())
      return
    }

    if (key === 'f5') {
      event.preventDefault()
      return
    }
    if (ctrlOrCmd && key === 'r') {
      event.preventDefault()
    }
  })

  win.webContents.on('devtools-opened', () => {
    win.webContents.closeDevTools()
  })
}

function createWindow(): void {
  const icon = resolveAppIcon()
  const windowState = loadWindowState()
  const bounds =
    windowState.bounds && fitWindowBounds(windowState.bounds, windowState.display, screen.getAllDisplays())
  const mainWindow = new BrowserWindow({
    ...(bounds ?? defaultWindowSize(screen.getPrimaryDisplay().workAreaSize)),
    minWidth: WINDOW_MIN.width,
    minHeight: WINDOW_MIN.height,
    show: false,
    title: 'Git Manager',
    backgroundColor: resolvedWindowBackground(),
    ...(icon ? { icon } : {}),
    fullscreenable: true,
    webPreferences: {
      preload: join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: false
    }
  })

  // Again now that the window is on its display: one with another scale factor changes the size given above.
  if (bounds) mainWindow.setBounds(bounds)

  mainWindow.once('ready-to-show', () => {
    restoreWindowState(mainWindow, windowState)
    trackWindowState(mainWindow, saveWindowState, (area) => screen.getDisplayMatching(area))
    mainWindow.show()
  })
  blockChromiumShortcuts(mainWindow)
  recoverFromCrashes(mainWindow)
  // A page that loads (again) reports what it has open once it is up.
  mainWindow.webContents.on('did-navigate', resetMenuState)
  mainWindow.on('closed', resetMenuState)

  mainWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  // The renderer never navigates. This also stops a dropped file (e.g. an .html from a cloned
  // repo) from loading into a window that has the privileged preload bridge.
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (!isTrustedAppUrl(url)) event.preventDefault()
  })

  const devServerUrl = getDevServerUrl()
  if (devServerUrl) {
    void mainWindow.loadURL(devServerUrl)
  } else {
    void mainWindow.loadFile(getRendererEntryFile())
  }
}

// One instance per profile: two would overwrite each other's state files and run two updaters.
const hasInstanceLock = app.requestSingleInstanceLock()
if (!hasInstanceLock) {
  app.quit()
} else {
  // Only the instance that stays writes the log.
  startDiagnostics()
  app.on('second-instance', () => {
    const win = BrowserWindow.getAllWindows()[0]
    if (!win) {
      // Closed, but still waiting for Git: say so instead of ignoring the launch.
      quitGuard.remind()
      return
    }
    if (win.isMinimized()) win.restore()
    win.focus()
  })
}

// A failure in here reaches the unhandledRejection handler, which logs it.
void app.whenReady().then(() => {
  if (!hasInstanceLock) return
  restrictPermissions(session.defaultSession)
  // CSP is a <meta> tag generated per build mode (see electron.vite.config.ts): response-header
  // injection does not apply to the file:// page of packaged builds.
  registerIpcHandlers()
  setGitAskpassFolder(join(app.getPath('userData'), 'askpass'))
  // Forked while the window loads, not on the first Git call.
  startGitWorker()
  // Before any window exists, so its frame and menu bar start in the saved theme.
  applyThemePreference()
  buildAppMenu()
  createWindow()

  const prefs = loadPreferences()
  maybeCheckOnStartup(prefs.checkUpdatesOnStart)
  backgroundFetch.setPreferences(prefs)

  nativeTheme.on('updated', () => {
    if (loadPreferences().theme === 'system') applyWindowThemeBackground('system')
  })

  app.on('activate', () => {
    if (quitGuard.isQuitting()) quitGuard.remind()
    else if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

// Git started by the app (and the hooks, LFS filters or ssh it started) does not outlive it, but a checkout,
// merge or commit that is under way gets to finish first.
app.on('before-quit', (event) => quitGuard.beforeQuit(event))

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})
