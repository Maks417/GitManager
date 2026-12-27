import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc'
import { assertToolsAllowed } from '../open-external'
import { loadPreferences, savePreferences } from '../storage'
import { applyThemePreference } from '../theme'
import { setPeriodicChecks } from '../updater'
import { assertSender } from './assert-sender'

export function registerPrefsHandlers(): void {
  ipcMain.handle(IpcChannels.prefs.get, async (event) => {
    assertSender(event)
    return loadPreferences()
  })
  ipcMain.handle(IpcChannels.prefs.set, async (event, partial: unknown) => {
    assertSender(event)
    assertToolsAllowed(partial)
    const next = savePreferences(partial as Record<string, unknown>)
    applyThemePreference(next.theme)
    setPeriodicChecks(next.checkUpdatesOnStart)
    return next
  })
}
