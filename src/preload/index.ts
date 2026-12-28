import { contextBridge, ipcRenderer, webUtils } from 'electron'
import { IpcChannels, MenuChannels } from '@shared/ipc/channels'

const api = {
  repo: {
    list: () => ipcRenderer.invoke(IpcChannels.repo.list),
    add: (path: string, worktreeOf?: string) => ipcRenderer.invoke(IpcChannels.repo.add, path, worktreeOf),
    remove: (id: string, options?: unknown) => ipcRenderer.invoke(IpcChannels.repo.remove, id, options),
    openDialog: () => ipcRenderer.invoke(IpcChannels.repo.openDialog),
    // The path is read here, not in the page: a `File` made by a script has none, so only a real drop names a folder.
    addDropped: (item: File) => ipcRenderer.invoke(IpcChannels.repo.addDropped, webUtils.getPathForFile(item)),
    addNested: (repoPath: string, path: string) => ipcRenderer.invoke(IpcChannels.repo.addNested, repoPath, path),
    create: (request: unknown) => ipcRenderer.invoke(IpcChannels.repo.create, request),
    inspectNewRepo: (request: unknown) => ipcRenderer.invoke(IpcChannels.repo.inspectNewRepo, request),
    clone: (request: unknown) => ipcRenderer.invoke(IpcChannels.repo.clone, request),
    get: (id: string) => ipcRenderer.invoke(IpcChannels.repo.get, id),
    refresh: (request: unknown) => ipcRenderer.invoke(IpcChannels.repo.refresh, request),
    status: (repoPath: string) => ipcRenderer.invoke(IpcChannels.repo.status, repoPath),
    branches: (repoPath: string) => ipcRenderer.invoke(IpcChannels.repo.branches, repoPath),
    remoteBranches: (repoPath: string) =>
      ipcRenderer.invoke(IpcChannels.repo.remoteBranches, repoPath),
    tags: (repoPath: string) => ipcRenderer.invoke(IpcChannels.repo.tags, repoPath),
    pickDirectory: () => ipcRenderer.invoke(IpcChannels.repo.pickDirectory),
    watch: (repoPath: string) => ipcRenderer.invoke(IpcChannels.repo.watch, repoPath),
    unwatch: () => ipcRenderer.invoke(IpcChannels.repo.unwatch),
    onChanged: (callback: (event: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, event: unknown): void => callback(event)
      ipcRenderer.on(IpcChannels.repo.onChanged, listener)
      return () => ipcRenderer.removeListener(IpcChannels.repo.onChanged, listener)
    },
    onWatchState: (callback: (state: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, state: unknown): void => callback(state)
      ipcRenderer.on(IpcChannels.repo.onWatchState, listener)
      return () => ipcRenderer.removeListener(IpcChannels.repo.onWatchState, listener)
    },
    onListRefreshed: (callback: (repos: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, repos: unknown): void => callback(repos)
      ipcRenderer.on(IpcChannels.repo.onListRefreshed, listener)
      return () => ipcRenderer.removeListener(IpcChannels.repo.onListRefreshed, listener)
    },
    removalInfo: (id: string) => ipcRenderer.invoke(IpcChannels.repo.removalInfo, id),
    worktreeInfo: (id: string) => ipcRenderer.invoke(IpcChannels.repo.worktreeInfo, id)
  },
  history: {
    compare: (request: unknown) => ipcRenderer.invoke(IpcChannels.history.compare, request),
    compareDiff: (request: unknown) => ipcRenderer.invoke(IpcChannels.history.compareDiff, request),
    load: (query: unknown) => ipcRenderer.invoke(IpcChannels.history.load, query),
    commitDetail: (repoPath: string, sha: string) =>
      ipcRenderer.invoke(IpcChannels.history.commitDetail, repoPath, sha),
    fileDiff: (request: unknown) => ipcRenderer.invoke(IpcChannels.history.fileDiff, request),
    workingTreeDiff: (request: unknown) =>
      ipcRenderer.invoke(IpcChannels.history.workingTreeDiff, request),
    fileHistory: (repoPath: string, path: string, skip?: number) =>
      ipcRenderer.invoke(IpcChannels.history.fileHistory, repoPath, path, skip),
    blame: (repoPath: string, path: string, rev?: string) =>
      ipcRenderer.invoke(IpcChannels.history.blame, repoPath, path, rev),
    workTreeFile: (repoPath: string, path: string) =>
      ipcRenderer.invoke(IpcChannels.history.workTreeFile, repoPath, path)
  },
  git: {
    remotes: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.remotes, repoPath),
    saveRemote: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.saveRemote, request),
    removeRemote: (repoPath: string, name: string) => ipcRenderer.invoke(IpcChannels.git.removeRemote, repoPath, name),
    setUpstream: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.setUpstream, request),
    recovery: (repoPath: string, page?: unknown) => ipcRenderer.invoke(IpcChannels.git.recovery, repoPath, page),
    restoreRecovery: (repoPath: string, id: string) => ipcRenderer.invoke(IpcChannels.git.restoreRecovery, repoPath, id),
    deleteRecovery: (repoPath: string, id: string) => ipcRenderer.invoke(IpcChannels.git.deleteRecovery, repoPath, id),
    probe: () => ipcRenderer.invoke(IpcChannels.git.probe),
    stage: (repoPath: string, paths: string[]) => ipcRenderer.invoke(IpcChannels.git.stage, repoPath, paths),
    unstage: (repoPath: string, paths: string[]) => ipcRenderer.invoke(IpcChannels.git.unstage, repoPath, paths),
    applyPartial: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.applyPartial, request),
    commit: (repoPath: string, message: string, amend?: boolean) =>
      ipcRenderer.invoke(IpcChannels.git.commit, repoPath, message, amend),
    fetch: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.fetch, request),
    pull: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.pull, request),
    push: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.push, request),
    cancelOperation: (opId: string) => ipcRenderer.invoke(IpcChannels.git.cancelOperation, opId),
    stopLong: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.stopLong, repoPath),
    onProgress: (callback: (progress: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, progress: unknown): void => callback(progress)
      ipcRenderer.on(IpcChannels.git.onProgress, listener)
      return () => ipcRenderer.removeListener(IpcChannels.git.onProgress, listener)
    },
    backgroundFetch: (repoPath: string | null) => ipcRenderer.invoke(IpcChannels.git.backgroundFetch, repoPath),
    onBackgroundFetch: (callback: (state: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, state: unknown): void => callback(state)
      ipcRenderer.on(IpcChannels.git.onBackgroundFetch, listener)
      return () => ipcRenderer.removeListener(IpcChannels.git.onBackgroundFetch, listener)
    },
    onCredentialPrompt: (callback: (prompt: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, prompt: unknown): void => callback(prompt)
      ipcRenderer.on(IpcChannels.git.onCredentialPrompt, listener)
      return () => ipcRenderer.removeListener(IpcChannels.git.onCredentialPrompt, listener)
    },
    onCredentialDone: (callback: (id: string) => void) => {
      const listener = (_: Electron.IpcRendererEvent, id: string): void => callback(id)
      ipcRenderer.on(IpcChannels.git.onCredentialDone, listener)
      return () => ipcRenderer.removeListener(IpcChannels.git.onCredentialDone, listener)
    },
    answerCredential: (answer: unknown) => ipcRenderer.invoke(IpcChannels.git.answerCredential, answer),
    checkout: (repoPath: string, ref: string) => ipcRenderer.invoke(IpcChannels.git.checkout, repoPath, ref),
    checkoutRemoteBranch: (repoPath: string, remoteRef: string) =>
      ipcRenderer.invoke(IpcChannels.git.checkoutRemoteBranch, repoPath, remoteRef),
    createBranch: (repoPath: string, name: string, checkout?: boolean, startPoint?: string) =>
      ipcRenderer.invoke(IpcChannels.git.createBranch, repoPath, name, checkout, startPoint),
    renameBranch: (repoPath: string, name: string, newName: string) =>
      ipcRenderer.invoke(IpcChannels.git.renameBranch, repoPath, name, newName),
    deleteBranch: (repoPath: string, name: string, force?: boolean) =>
      ipcRenderer.invoke(IpcChannels.git.deleteBranch, repoPath, name, force),
    worktreeList: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.worktreeList, repoPath),
    worktreeAdd: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.worktreeAdd, request),
    worktreeRemove: (repoPath: string, path: string, force?: boolean) =>
      ipcRenderer.invoke(IpcChannels.git.worktreeRemove, repoPath, path, force),
    worktreeLock: (repoPath: string, path: string, reason?: string) =>
      ipcRenderer.invoke(IpcChannels.git.worktreeLock, repoPath, path, reason),
    worktreeUnlock: (repoPath: string, path: string) => ipcRenderer.invoke(IpcChannels.git.worktreeUnlock, repoPath, path),
    worktreePrune: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.worktreePrune, repoPath),
    merge: (repoPath: string, ref: string) => ipcRenderer.invoke(IpcChannels.git.merge, repoPath, ref),
    rebase: (repoPath: string, upstream: string) =>
      ipcRenderer.invoke(IpcChannels.git.rebase, repoPath, upstream),
    rebaseContinue: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.rebaseContinue, repoPath),
    rebaseAbort: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.rebaseAbort, repoPath),
    rebaseInProgress: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.rebaseInProgress, repoPath),
    rebaseSkip: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.rebaseSkip, repoPath),
    editableCommits: (repoPath: string, from: string) =>
      ipcRenderer.invoke(IpcChannels.git.editableCommits, repoPath, from),
    editCommits: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.editCommits, request),
    mergeAbort: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.mergeAbort, repoPath),
    mergeInProgress: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.mergeInProgress, repoPath),
    cherryPick: (repoPath: string, sha: string) => ipcRenderer.invoke(IpcChannels.git.cherryPick, repoPath, sha),
    revert: (repoPath: string, sha: string) => ipcRenderer.invoke(IpcChannels.git.revert, repoPath, sha),
    sequencerOp: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.sequencerOp, repoPath),
    sequencerStep: (repoPath: string, step: string) =>
      ipcRenderer.invoke(IpcChannels.git.sequencerStep, repoPath, step),
    commitsAfter: (repoPath: string, sha: string) => ipcRenderer.invoke(IpcChannels.git.commitsAfter, repoPath, sha),
    reset: (repoPath: string, sha: string, mode: string) =>
      ipcRenderer.invoke(IpcChannels.git.reset, repoPath, sha, mode),
    createTag: (repoPath: string, name: string, sha: string, message?: string) =>
      ipcRenderer.invoke(IpcChannels.git.createTag, repoPath, name, sha, message),
    deleteTag: (repoPath: string, name: string) => ipcRenderer.invoke(IpcChannels.git.deleteTag, repoPath, name),
    pushTag: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.pushTag, request),
    stash: (repoPath: string, message?: string, options?: unknown) =>
      ipcRenderer.invoke(IpcChannels.git.stash, repoPath, message, options),
    stashList: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.stashList, repoPath),
    stashFiles: (repoPath: string, ref: string, sha: string) =>
      ipcRenderer.invoke(IpcChannels.git.stashFiles, repoPath, ref, sha),
    stashFileDiff: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.stashFileDiff, request),
    stashApply: (repoPath: string, ref: string, sha: string) =>
      ipcRenderer.invoke(IpcChannels.git.stashApply, repoPath, ref, sha),
    stashPop: (repoPath: string, ref: string, sha: string) =>
      ipcRenderer.invoke(IpcChannels.git.stashPop, repoPath, ref, sha),
    stashDrop: (repoPath: string, ref: string, sha: string) =>
      ipcRenderer.invoke(IpcChannels.git.stashDrop, repoPath, ref, sha),
    discard: (repoPath: string, paths: string[]) => ipcRenderer.invoke(IpcChannels.git.discard, repoPath, paths),
    getIdentity: (repoPath: string) => ipcRenderer.invoke(IpcChannels.git.getIdentity, repoPath),
    setIdentity: (request: unknown) => ipcRenderer.invoke(IpcChannels.git.setIdentity, request)
  },
  merge: {
    listConflicts: (repoPath: string) => ipcRenderer.invoke(IpcChannels.merge.listConflicts, repoPath),
    getSides: (repoPath: string, path: string) => ipcRenderer.invoke(IpcChannels.merge.getSides, repoPath, path),
    saveResult: (repoPath: string, path: string, content: string) =>
      ipcRenderer.invoke(IpcChannels.merge.saveResult, repoPath, path, content),
    resolveSide: (repoPath: string, path: string, side: string) =>
      ipcRenderer.invoke(IpcChannels.merge.resolveSide, repoPath, path, side)
  },
  providers: {
    listAccounts: () => ipcRenderer.invoke(IpcChannels.providers.listAccounts),
    disconnect: (accountId: string) => ipcRenderer.invoke(IpcChannels.providers.disconnect, accountId),
    listRepos: (accountId: string) => ipcRenderer.invoke(IpcChannels.providers.listRepos, accountId),
    saveToken: (provider: string, token: string, username?: string, baseUrl?: string) =>
      ipcRenderer.invoke(IpcChannels.providers.saveToken, provider, token, username, baseUrl)
  },
  prefs: {
    get: () => ipcRenderer.invoke(IpcChannels.prefs.get),
    set: (prefs: unknown) => ipcRenderer.invoke(IpcChannels.prefs.set, prefs)
  },
  updater: {
    status: () => ipcRenderer.invoke(IpcChannels.updater.status),
    check: () => ipcRenderer.invoke(IpcChannels.updater.check),
    install: () => ipcRenderer.invoke(IpcChannels.updater.install),
    onStatus: (callback: (status: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, status: unknown): void => callback(status)
      ipcRenderer.on(IpcChannels.updater.onStatus, listener)
      return () => ipcRenderer.removeListener(IpcChannels.updater.onStatus, listener)
    }
  },
  app: {
    getInfo: () => ipcRenderer.invoke(IpcChannels.app.getInfo),
    reloadWindow: () => ipcRenderer.invoke(IpcChannels.app.reloadWindow),
    reportError: (report: unknown) => ipcRenderer.send(IpcChannels.app.reportError, report),
    reportMenuState: (state: unknown) => ipcRenderer.send(IpcChannels.app.reportMenuState, state),
    onDiagnosticsCopied: (callback: (failure: unknown) => void) => {
      const listener = (_: Electron.IpcRendererEvent, failure: unknown): void => callback(failure)
      ipcRenderer.on(IpcChannels.app.onDiagnosticsCopied, listener)
      return () => ipcRenderer.removeListener(IpcChannels.app.onDiagnosticsCopied, listener)
    }
  },
  shell: {
    openExternal: (url: string) => ipcRenderer.invoke(IpcChannels.shell.openExternal, url),
    showInFolder: (repoPath: string, path: string) =>
      ipcRenderer.invoke(IpcChannels.shell.showInFolder, repoPath, path),
    openWorktreeFolder: (repoPath: string, path: string) =>
      ipcRenderer.invoke(IpcChannels.shell.openWorktreeFolder, repoPath, path),
    openInEditor: (repoPath: string, path?: string) =>
      ipcRenderer.invoke(IpcChannels.shell.openInEditor, repoPath, path),
    openInTerminal: (repoPath: string, path?: string) =>
      ipcRenderer.invoke(IpcChannels.shell.openInTerminal, repoPath, path),
    listTools: () => ipcRenderer.invoke(IpcChannels.shell.listTools),
    pickProgram: (kind: string) => ipcRenderer.invoke(IpcChannels.shell.pickProgram, kind)
  }
}

contextBridge.exposeInMainWorld('gitManager', api)

const menuChannels = new Set<string>(Object.values(MenuChannels))

contextBridge.exposeInMainWorld('gitManagerMenu', {
  on: (event: string, cb: () => void) => {
    if (!menuChannels.has(event)) throw new Error(`Unknown menu channel: ${event}`)
    const handler = (): void => cb()
    ipcRenderer.on(event, handler)
    return () => ipcRenderer.removeListener(event, handler)
  }
})
