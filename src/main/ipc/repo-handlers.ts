import { BrowserWindow, app, dialog, ipcMain, shell } from 'electron'
import { isAbsolute, join, normalize, resolve } from 'path'
import { existsSync } from 'fs'
import { stat } from 'fs/promises'
import {
  CloneRequestSchema,
  CreateRepoRequestSchema,
  DroppedPathSchema,
  IpcChannels,
  NewRepoTargetRequestSchema,
  RepoRefreshRequestSchema,
  RepoSessionSnapshotSchema,
  RepoRemoveOptionsSchema,
  type NewRepoTarget,
  type PickedRepository,
  type RepoRemoveResult,
  type Repository
} from '@shared/ipc'
import * as git from '../../git-worker/client'
import { cancelGitIn } from '../../git-worker/client'
import { nestedRepoFolder } from '../../git-worker/ops/submodules'
import { samePath } from '../../git-worker/ops/worktrees'
import { isPathInside } from '../../git-worker/path-utils'
import { knownRepositories, loadPreferences, loadRepositories, saveRepositories } from '../storage'
import { getRepoWatchState, getWatchedRepoPath, noteRepoRefreshed, startRepoWatch, stopRepoWatch } from '../repo-watcher'
import { assertDeletableRepoDir } from '../repo-removal'
import { repoNameFromUrl } from '../clone-target'
import { describeNewRepoTarget } from '../new-repo'
import { backgroundFetch } from '../background-fetch'
import { runCloneOperation } from '../remote-ops'
import { assertSender } from './assert-sender'
import { upsertRepository } from './repo-store'
import { parseRepoPath, parseRepository } from './known-repo'
import { NonEmptyStringSchema, parseAccountId } from './parse'

function storedRepository(rawId: unknown): Repository {
  const id = NonEmptyStringSchema.parse(rawId)
  const repo = loadRepositories().find((r) => r.id === id)
  if (!repo) throw new Error('Repository not found')
  return repo
}

/** How many saved repositories are inspected at once after the list is shown. */
const INSPECT_CONCURRENCY = 4

/**
 * A saved repository as Git sees it now; as saved when it cannot be inspected. So it stays when its own `.git` is
 * gone and Git finds the repository around it instead: that is one the user did not open.
 */
async function inspectSaved(repo: Repository): Promise<Repository> {
  const fresh = await git.inspectRepository(repo.path).catch(() => repo)
  return samePath(fresh.path, repo.path) ? fresh : repo
}

/**
 * The folder of a worktree of the saved repository `rawRepoPath`, from Git's own list. Its `.git` must lead back to
 * that repository, whose settings it then shares: the folder may have been replaced since it was listed.
 */
async function knownWorktreeFolder(rawRepoPath: unknown, folder: string): Promise<string> {
  const repoPath = parseRepoPath(rawRepoPath)
  const item = (await git.listWorktreeItems(repoPath)).find((i) => samePath(i.path, folder))
  if (item) {
    const [own, main] = await Promise.all([git.getGitDirs(item.path), git.getGitDirs(repoPath)])
    if (samePath(own.commonDir, main.commonDir)) return item.path
  }
  throw new Error(`${folder} is not a worktree of this repository.`)
}

/** The folder dropped on the window, or an error that says why the item cannot be added. */
async function droppedFolder(raw: unknown): Promise<string> {
  const path = DroppedPathSchema.parse(raw)
  if (!isAbsolute(path)) throw new Error('Only a folder on this computer can be added as a repository.')
  const info = await stat(path).catch(() => null)
  if (!info) throw new Error(`Could not open ${path}`)
  if (!info.isDirectory()) throw new Error(`Not a folder: ${path}`)
  return path
}

/** Each repository as Git sees it now, in the same order; one that cannot be inspected stays as saved. */
async function inspectRepositories(stored: Repository[]): Promise<Repository[]> {
  const inspected = [...stored]
  let next = 0
  const work = async (): Promise<void> => {
    while (next < stored.length) {
      const index = next++
      inspected[index] = await inspectSaved(stored[index]!)
    }
  }
  await Promise.all(Array.from({ length: Math.min(INSPECT_CONCURRENCY, stored.length) }, work))
  return inspected
}

export function registerRepoHandlers(): void {
  /** The folder the user picked whose settings run programs, until it is added or another one is picked. */
  let awaitingYes: string | null = null

  /** Adds the repository of a folder the user picked or dropped (its root, when the folder is inside one). */
  async function addPicked(folder: string, senderId: number): Promise<PickedRepository> {
    let path = folder
    // A folder that was copied here brings its settings along, and some run programs as soon as Git shows the
    // repository. They are read first, before any other command runs there. One on the list was opened before.
    if (!knownRepositories.find(path)) {
      const inspection = await git.invokeNewest(`inspectSettings:${senderId}`, 'inspectRepoSettings', path)
      path = inspection.path
      if (inspection.settings.length > 0 && !knownRepositories.find(path)) {
        awaitingYes = path
        return { outcome: 'confirm', ...inspection }
      }
    }
    const repo = await git.inspectRepository(path)
    upsertRepository(repo)
    return { outcome: 'added', repo }
  }

  ipcMain.handle(IpcChannels.repo.list, async (event) => {
    assertSender(event)
    const stored = loadRepositories()
    // The window shows the saved list at once instead of waiting for Git on every repository (seconds with a
    // few dozen, longer for one on an unreachable share); their current branches and remotes follow.
    const sender = event.sender
    void inspectRepositories(stored).then((inspected) => {
      // Repositories added or removed meanwhile stay as they are now.
      const byId = new Map(stored.map((repo, index) => [repo.id, inspected[index]]))
      const current = loadRepositories()
      const merged = current.map((repo) => byId.get(repo.id) ?? repo)
      if (JSON.stringify(merged) !== JSON.stringify(current)) saveRepositories(merged)
      if (!sender.isDestroyed()) sender.send(IpcChannels.repo.onListRefreshed, merged)
    })
    return stored
  })

  ipcMain.handle(IpcChannels.repo.add, async (event, rawPath: unknown, worktreeOf?: unknown) => {
    assertSender(event)
    // Not any folder the renderer names: that would let it work in every repository on the computer.
    let path = NonEmptyStringSchema.parse(rawPath)
    if (worktreeOf !== undefined && worktreeOf !== null) path = await knownWorktreeFolder(worktreeOf, path)
    else if (path !== awaitingYes) throw new Error('Choose the folder with Add local repository.')
    const repo = await git.inspectRepository(path)
    awaitingYes = null
    upsertRepository(repo)
    return repo
  })

  ipcMain.handle(IpcChannels.repo.removalInfo, async (event, rawId: unknown) => {
    assertSender(event)
    const repo = storedRepository(rawId)
    const info = await git.inspectRepoForRemoval(repo.path)
    return { path: resolve(repo.path), ...info }
  })

  ipcMain.handle(IpcChannels.repo.worktreeInfo, async (event, rawId: unknown) => {
    assertSender(event)
    const repo = storedRepository(rawId)
    return git.getWorktreeInfo(repo.path, repo.worktreeOf ?? null)
  })

  ipcMain.handle(IpcChannels.repo.remove, async (event, rawId: unknown, rawOptions?: unknown): Promise<RepoRemoveResult> => {
    assertSender(event)
    const id = NonEmptyStringSchema.parse(rawId)
    const options = RepoRemoveOptionsSchema.optional().parse(rawOptions) ?? {}
    const repos = loadRepositories()
    const repo = repos.find((r) => r.id === id)
    if (!repo) return { warning: null }
    backgroundFetch.holdBack(repo.path)

    // Asked before the folder goes: afterwards Git can no longer tell which repository it belonged to.
    // A failure (logged by the worker) only means that no worktree record is pruned.
    const mainPath = options.pruneWorktree
      ? (repo.worktreeOf ??
        (await git
          .getWorktreeInfo(repo.path, null)
          .then((info) => info.linkedTo?.mainPath ?? null)
          .catch(() => null)))
      : null

    if (options.deleteFiles && existsSync(repo.path)) {
      const target = assertDeletableRepoDir(repo.path, {
        home: app.getPath('home'),
        protectedPaths: [app.getPath('userData'), app.getAppPath(), process.resourcesPath]
      })

      const watched = getWatchedRepoPath()
      if (watched && isPathInside(target, watched)) stopRepoWatch()
      cancelGitIn(target)
      // Give watchers / git child processes a moment to release handles (esp. Windows).
      await new Promise((r) => setTimeout(r, 150))

      try {
        // Recoverable on purpose: the folder goes to the Recycle Bin / Trash, never a permanent delete.
        await shell.trashItem(target)
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err)
        throw new Error(
          `Could not move the folder to the Trash:\n${target}\n\n${msg}\n\nClose other programs using these files and try again, or delete the folder manually.`
        )
      }
    }

    saveRepositories(repos.filter((r) => r.id !== id))
    if (!mainPath) return { warning: null }
    // The repository is off the list either way; a worktree record Git keeps is worth a note, not a failure.
    const warning = await git
      .pruneWorktree(mainPath, repo.path)
      .catch((err: unknown) => `Could not remove the worktree record: ${err instanceof Error ? err.message : String(err)}`)
    return { warning }
  })

  ipcMain.handle(IpcChannels.repo.openDialog, async (event): Promise<PickedRepository | null> => {
    assertSender(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    return addPicked(result.filePaths[0], event.sender.id)
  })

  ipcMain.handle(IpcChannels.repo.addDropped, async (event, rawPath: unknown): Promise<PickedRepository> => {
    assertSender(event)
    return addPicked(await droppedFolder(rawPath), event.sender.id)
  })

  ipcMain.handle(IpcChannels.repo.addNested, async (event, repoPath: unknown, path: unknown): Promise<PickedRepository> => {
    assertSender(event)
    // Only a folder inside a saved repository that is one itself.
    return addPicked(await nestedRepoFolder(parseRepoPath(repoPath), NonEmptyStringSchema.parse(path)), event.sender.id)
  })

  ipcMain.handle(IpcChannels.repo.inspectNewRepo, async (event, raw: unknown): Promise<NewRepoTarget> => {
    assertSender(event)
    const request = NewRepoTargetRequestSchema.parse(raw)
    const parentDir = request.parentDir.trim()
    const { path, problem } = describeNewRepoTarget(parentDir, request.name)
    const [defaultBranch, insideRepo] = await Promise.all([
      git.getDefaultBranchName(),
      path && !problem ? git.getEnclosingWorkTree(parentDir) : Promise.resolve(null)
    ])
    return { path, problem, insideRepo, defaultBranch, suggestedParent: app.getPath('documents') }
  })

  ipcMain.handle(IpcChannels.repo.create, async (event, raw: unknown) => {
    assertSender(event)
    const request = CreateRepoRequestSchema.parse(raw)
    // Checked again here: the dialog's last check may be older than the folder's current state.
    const { path, problem } = describeNewRepoTarget(request.parentDir.trim(), request.name)
    if (problem || !path) throw new Error(problem ?? 'Choose where to create the repository.')
    const result = await git.createRepository({
      path,
      name: request.name,
      initialBranch: request.initialBranch,
      readme: request.readme
    })
    upsertRepository(result.repo)
    return result
  })

  ipcMain.handle(IpcChannels.repo.clone, async (event, raw: unknown) => {
    assertSender(event)
    const request = CloneRequestSchema.parse(raw)
    if (!isAbsolute(request.targetDir)) {
      throw new Error('Enter the full path of the parent folder, or choose it with Browse.')
    }
    const target = join(request.targetDir, repoNameFromUrl(request.url))
    const result = await runCloneOperation(event.sender, { opId: request.opId, url: request.url, target })
    if (result.outcome === 'done') upsertRepository(result.repo)
    return result
  })

  ipcMain.handle(IpcChannels.repo.pickDirectory, async (event) => {
    assertSender(event)
    const win = BrowserWindow.fromWebContents(event.sender)
    const result = await dialog.showOpenDialog(win!, {
      properties: ['openDirectory', 'createDirectory']
    })
    if (result.canceled || !result.filePaths[0]) return null
    return result.filePaths[0]
  })

  /** Bumped by every watch / unwatch request, so a slower earlier request never starts a stale watch. */
  let watchRequest = 0

  ipcMain.handle(IpcChannels.repo.watch, async (event, repoPath: unknown) => {
    assertSender(event)
    const path = parseRepoPath(repoPath)
    const request = ++watchRequest
    const prefs = loadPreferences()
    if (prefs.liveStatusWatch === false) {
      stopRepoWatch()
      return null
    }
    // Linked worktrees and submodules keep HEAD, the index and refs outside the work tree. When Git cannot say
    // (the worker logs why), the watcher looks for a plain `.git` folder.
    const gitDirs = await git.getGitDirs(path).catch(() => undefined)
    if (request !== watchRequest) return getRepoWatchState()
    startRepoWatch(path, {
      ignoreFilter: (root, paths) => git.filterIgnoredPaths(root, paths),
      ignoredFolderFilter: (root, folders) => git.filterIgnoredFolders(root, folders),
      trackedNoise: (root) => git.invokeNewest('trackedNoise', 'getTrackedNoise', root),
      gitDirs,
      // When the repository cannot be watched (Linux's inotify limit, a network drive that dropped), changes
      // are polled instead, and only while one of the app's windows is focused.
      pollFingerprint: (root) => git.getWatchFingerprint(root),
      shouldPoll: () => BrowserWindow.getAllWindows().some((win) => win.isFocused())
    })
    return getRepoWatchState()
  })

  ipcMain.handle(IpcChannels.repo.unwatch, async (event) => {
    assertSender(event)
    watchRequest++
    stopRepoWatch()
  })

  ipcMain.handle(IpcChannels.repo.get, async (event, id: unknown) => {
    assertSender(event)
    const key = parseAccountId(id)
    const existing = loadRepositories().find(
      (r) => r.id === key || normalize(r.path).toLowerCase() === normalize(key).toLowerCase()
    )
    if (!existing) return null
    const fresh = await inspectSaved(existing)
    upsertRepository(fresh)
    return fresh
  })

  ipcMain.handle(IpcChannels.repo.refresh, async (event, raw: unknown) => {
    assertSender(event)
    const parsed = RepoRefreshRequestSchema.parse(raw)
    // The record as saved, not as sent: its `worktreeOf` names a folder that removing the repository changes.
    const saved = parseRepository(parsed.repoPath)
    const request = { ...parsed, repoPath: saved.path, baseRepository: saved }
    const startedAt = performance.now()
    const snapshot = RepoSessionSnapshotSchema.parse(await git.refreshRepoSession(request))
    // Watch batches of changes made before this refresh started (the app's own action) are dropped.
    noteRepoRefreshed(request.repoPath, request.scope, startedAt)
    // Not when it was removed from the list meanwhile.
    if (request.persistRepository && snapshot.repository && knownRepositories.find(saved.path)) {
      upsertRepository(snapshot.repository)
    }
    return snapshot
  })

  ipcMain.handle(IpcChannels.repo.status, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getStatus(parseRepoPath(repoPath))
  })

  ipcMain.handle(IpcChannels.repo.branches, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getBranches(parseRepoPath(repoPath))
  })

  ipcMain.handle(IpcChannels.repo.remoteBranches, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getRemoteBranches(parseRepoPath(repoPath))
  })

  ipcMain.handle(IpcChannels.repo.tags, async (event, repoPath: unknown) => {
    assertSender(event)
    return git.getTags(parseRepoPath(repoPath))
  })
}
