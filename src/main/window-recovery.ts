import { app, dialog, type BrowserWindow, type MessageBoxOptions } from 'electron'
import { describeThrown, log } from '@shared/log'
import { crashAction } from './crash-decision'
import { openLogsFolder } from './diagnostics'

const ASK: MessageBoxOptions = {
  type: 'error',
  title: 'Git Manager',
  message: 'Git Manager ran into a problem and could not show its window.',
  buttons: ['Open logs folder', 'Restart', 'Quit'],
  defaultId: 1,
  cancelId: 2,
  noLink: true
}

/** Log what goes wrong with the window's page, and bring the page back when its process dies. */
export function recoverFromCrashes(win: BrowserWindow): void {
  let lastCrashAt: number | null = null

  win.webContents.on('render-process-gone', (_event, details) => {
    const now = Date.now()
    const action = crashAction(details.reason, now, lastCrashAt)
    log(action === 'ignore' ? 'info' : 'error', 'Window process gone', {
      reason: details.reason,
      exitCode: details.exitCode,
      action
    })
    if (action === 'ignore') return
    lastCrashAt = now
    if (action === 'ask') {
      void askAfterCrash(win).catch((err: unknown) => log('error', 'The crash dialog failed', describeThrown(err)))
      return
    }
    // Not from inside the event: Electron is still taking the old process down.
    setImmediate(() => {
      if (!win.isDestroyed()) win.webContents.reload()
    })
  })
  win.webContents.on('preload-error', (_event, _path, err) => log('error', 'The preload script failed', describeThrown(err)))
  win.webContents.on('did-fail-load', (_event, code, description) => {
    // ERR_ABORTED: a reload replaced a load that was still running.
    if (code !== -3) log('error', 'The window could not load its page', { code, description })
  })
  win.on('unresponsive', () => log('warn', 'The window stopped responding'))
  win.on('responsive', () => log('info', 'The window responds again'))
}

async function askAfterCrash(win: BrowserWindow): Promise<void> {
  for (;;) {
    if (win.isDestroyed()) return
    // A window that crashed before it was first shown cannot carry the dialog.
    const { response } = await (win.isVisible() ? dialog.showMessageBox(win, ASK) : dialog.showMessageBox(ASK))
    if (response === 0) {
      await openLogsFolder()
      continue
    }
    if (response === 1) restartApp()
    app.quit()
    return
  }
}

function restartApp(): void {
  // An AppImage runs from a mount that goes away with it: start the image file again instead.
  const image = process.env.APPIMAGE
  app.relaunch(image ? { execPath: image, args: process.argv.slice(1) } : undefined)
}
