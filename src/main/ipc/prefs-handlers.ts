import { ipcMain } from 'electron'
import { IpcChannels } from '@shared/ipc'
import { backgroundFetch } from '../background-fetch'
import { assertToolsAllowed } from '../open-external'
import { loadPreferences, savePreferences } from '../storage'
import { applyThemePreference } from '../theme'
import { setPeriodicChecks } from '../updater'
import { assertSender } from './assert-sender'
import { parsePreferencesPatch } from './parse'

export function registerPrefsHandlers(): void {
  ipcMain.handle(IpcChannels.prefs.get, async (event) => {
    assertSender(event)
    return loadPreferences()
  })
  ipcMain.handle(IpcChannels.prefs.set, async (event, raw: unknown) => {
    assertSender(event)
    const partial = parsePreferencesPatch(raw)
    assertToolsAllowed(partial)
    const next = savePreferences(partial)
    applyThemePreference(next.theme)
    setPeriodicChecks(next.checkUpdatesOnStart)
    backgroundFetch.setPreferences(next)
    return next
  })
}
