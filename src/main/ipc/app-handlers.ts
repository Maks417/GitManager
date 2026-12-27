import { BrowserWindow, app, ipcMain, shell } from 'electron'
import { IpcChannels, MenuStateSchema, RendererErrorReportSchema, ToolKindSchema, type UpdateStatus } from '@shared/ipc'
import { describeThrown, log } from '@shared/log'
import { lstat } from 'fs/promises'
import { z } from 'zod'
import { logRendererError } from '../diagnostics'
import { setMenuState } from '../menu'
import { listExternalTools, openInEditor, openInTerminal, pickProgram } from '../open-external'
import { quitGuard } from '../quit'
import { checkForUpdates, getUpdateStatus, installUpdate, subscribeUpdateStatus } from '../updater'
import { subscribeRepoWatch, subscribeRepoWatchState } from '../repo-watcher'
import { listWorktreeItems } from '../../git-worker/client'
import { resolveRepoPath } from '../../git-worker/ops/guards'
import { samePath } from '../../git-worker/ops/worktrees'
import { assertSender } from './assert-sender'
import { parseRepoPath } from './known-repo'

export function registerAppHandlers(): void {
  ipcMain.handle(IpcChannels.updater.status, async (event) => {
    assertSender(event)
    return getUpdateStatus()
  })
  ipcMain.handle(IpcChannels.updater.check, async (event) => {
    assertSender(event)
    return checkForUpdates()
  })
  ipcMain.handle(IpcChannels.updater.install, async (event) => {
    assertSender(event)
    installUpdate(quitGuard)
  })

  ipcMain.handle(IpcChannels.app.getInfo, async (event) => {
    assertSender(event)
    return {
      name: 'Git Manager',
      version: app.getVersion(),
      architecture: process.arch,
      homepage: 'https://github.com/Maks417/GitManager'
    }
  })

  ipcMain.handle(IpcChannels.app.reloadWindow, async (event) => {
    assertSender(event)
    log('info', 'Window reloaded by the user')
    event.sender.reload()
  })
  ipcMain.on(IpcChannels.app.reportError, (event, raw: unknown) => {
    // Nobody waits for an answer, and throwing here would be an uncaught exception.
    try {
      assertSender(event)
      logRendererError(RendererErrorReportSchema.parse(raw))
    } catch (err) {
      log('debug', 'An error report from the window was refused', describeThrown(err))
    }
  })
  ipcMain.on(IpcChannels.app.reportMenuState, (event, raw: unknown) => {
    try {
      assertSender(event)
      setMenuState(MenuStateSchema.parse(raw))
    } catch (err) {
      log('debug', 'A menu state from the window was refused', describeThrown(err))
    }
  })

  ipcMain.handle(IpcChannels.shell.openExternal, async (event, raw: unknown) => {
    assertSender(event)
    const url = new URL(z.string().parse(raw))
    if (url.protocol !== 'https:' && url.protocol !== 'http:') {
      throw new Error('Only http(s) URLs allowed')
    }
    await shell.openExternal(url.href)
  })

  ipcMain.handle(IpcChannels.shell.showInFolder, async (event, repoPath: unknown, path: unknown) => {
    assertSender(event)
    // Only paths inside the repository, never one that climbs out of it.
    const relPath = z.string().min(1).parse(path)
    const full = resolveRepoPath(parseRepoPath(repoPath), relPath)
    // The system would open nothing, or some other folder, without a word.
    if (!(await lstat(full).catch(() => null))) throw new Error(`${relPath} is not in the working tree any more.`)
    shell.showItemInFolder(full)
  })
  ipcMain.handle(IpcChannels.shell.openWorktreeFolder, async (event, repoPath: unknown, path: unknown) => {
    assertSender(event)
    // Only a folder Git lists as a worktree of the repository.
    const folder = z.string().min(1).parse(path)
    const repo = parseRepoPath(repoPath)
    // The repository's own folder needs no asking (Git lists a submodule's under .git/modules).
    const item = samePath(repo, folder)
      ? { path: repo }
      : (await listWorktreeItems(repo)).find((i) => samePath(i.path, folder))
    if (!item) throw new Error(`${folder} is not a worktree of this repository.`)
    const failure = await shell.openPath(item.path)
    if (failure) throw new Error(failure)
  })
  ipcMain.handle(IpcChannels.shell.openInEditor, async (event, repoPath: unknown, path: unknown) => {
    assertSender(event)
    await openInEditor(parseRepoPath(repoPath), z.string().min(1).nullish().parse(path) ?? null)
  })
  ipcMain.handle(IpcChannels.shell.openInTerminal, async (event, repoPath: unknown, path: unknown) => {
    assertSender(event)
    await openInTerminal(parseRepoPath(repoPath), z.string().min(1).nullish().parse(path) ?? null)
  })
  ipcMain.handle(IpcChannels.shell.listTools, async (event) => {
    assertSender(event)
    return listExternalTools()
  })
  ipcMain.handle(IpcChannels.shell.pickProgram, async (event, kind: unknown) => {
    assertSender(event)
    return pickProgram(BrowserWindow.fromWebContents(event.sender), ToolKindSchema.parse(kind))
  })

  subscribeUpdateStatus((status: UpdateStatus) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcChannels.updater.onStatus, status)
    }
  })

  subscribeRepoWatch((payload) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcChannels.repo.onChanged, payload)
    }
  })

  subscribeRepoWatchState((state) => {
    for (const win of BrowserWindow.getAllWindows()) {
      win.webContents.send(IpcChannels.repo.onWatchState, state)
    }
  })
}
