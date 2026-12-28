import { vi, type Mock } from 'vitest'
import {
  AppPreferencesSchema,
  type AppPreferences,
  type BackgroundFetchState,
  type CredentialPrompt,
  type GitManagerApi,
  type GitProgress,
  type Repository,
  type RepoWatchEvent,
  type RepoWatchState,
  type UpdateStatus
} from '@shared/ipc'
import { commit, diffOf, historyPage, repository, snapshot } from './fixtures'

/** The preload API with every method a mock: `api.git.stage.mock.calls`, `api.history.load.mockImplementation(…)`. */
export type FakeApi = {
  [Group in keyof GitManagerApi]: {
    [Method in keyof GitManagerApi[Group]]: GitManagerApi[Group][Method] extends (...args: infer Args) => infer Result
      ? Mock<(...args: Args) => Result>
      : never
  }
}

type ApiOverrides = { [Group in keyof GitManagerApi]?: Partial<GitManagerApi[Group]> }

export interface FakeApiOptions {
  /** The saved repository list; the first one opens. */
  repos?: Repository[]
  prefs?: Partial<AppPreferences>
  /** Replaces single methods; the rest keep their defaults. */
  overrides?: ApiOverrides
}

/** Sends what the main process would. Call inside `act`, or use `emit` of the rendered app. */
export interface FakeEvents {
  changed: (event: RepoWatchEvent) => void
  watchState: (state: RepoWatchState | null) => void
  listRefreshed: (repos: Repository[]) => void
  progress: (progress: GitProgress) => void
  backgroundFetch: (state: BackgroundFetchState | null) => void
  credentialPrompt: (prompt: CredentialPrompt) => void
  credentialDone: (id: string) => void
  updateStatus: (status: UpdateStatus) => void
  diagnosticsCopied: (failure: string | null) => void
}

function eventSource<T extends unknown[]>(): {
  subscribe: (callback: (...args: T) => void) => () => void
  emit: (...args: T) => void
} {
  const listeners = new Set<(...args: T) => void>()
  return {
    subscribe: (callback) => {
      listeners.add(callback)
      return () => listeners.delete(callback)
    },
    emit: (...args) => [...listeners].forEach((listener) => listener(...args))
  }
}

const NO_UPDATE: UpdateStatus = {
  checking: false,
  available: false,
  downloaded: false,
  version: null,
  releaseNotes: null,
  error: null,
  progress: null,
  releaseUrl: null
}

/**
 * A stand-in for `window.gitManager`. `defaults` below is typed as the whole API without a cast, so a method that
 * is added, removed or changed in src/shared/ipc/api.ts fails the type check here.
 */
export function createFakeApi({ repos = [repository('alpha')], prefs = {}, overrides = {} }: FakeApiOptions = {}): {
  api: FakeApi
  events: FakeEvents
} {
  const changed = eventSource<[RepoWatchEvent]>()
  const watchState = eventSource<[RepoWatchState | null]>()
  const listRefreshed = eventSource<[Repository[]]>()
  const progress = eventSource<[GitProgress]>()
  const backgroundFetch = eventSource<[BackgroundFetchState | null]>()
  const credentialPrompt = eventSource<[CredentialPrompt]>()
  const credentialDone = eventSource<[string]>()
  const updateStatus = eventSource<[UpdateStatus]>()
  const diagnosticsCopied = eventSource<[string | null]>()

  let savedRepos = repos
  let savedPrefs = AppPreferencesSchema.parse(prefs)
  const done = async (): Promise<void> => undefined
  const noConflicts = async (): Promise<{ conflicts: string[] }> => ({ conflicts: [] })
  const synced = async (): Promise<{ outcome: 'done' }> => ({ outcome: 'done' })
  /** For methods without a useful default: a test that reaches one has to say what it answers. */
  const notFaked = (name: string) => async (): Promise<never> => {
    throw new Error(`fake API: ${name} needs an override`)
  }

  const defaults: GitManagerApi = {
    repo: {
      list: async () => savedRepos,
      onListRefreshed: listRefreshed.subscribe,
      add: notFaked('repo.add'),
      remove: async (id) => {
        savedRepos = savedRepos.filter((repo) => repo.id !== id)
        return { warning: null }
      },
      openDialog: async () => null,
      addDropped: notFaked('repo.addDropped'),
      addNested: notFaked('repo.addNested'),
      create: notFaked('repo.create'),
      inspectNewRepo: notFaked('repo.inspectNewRepo'),
      clone: notFaked('repo.clone'),
      get: async (id) => savedRepos.find((repo) => repo.id === id) ?? null,
      refresh: async ({ scope, baseRepository }) =>
        scope === 'status' ? { status: [] } : snapshot({ repository: baseRepository }),
      status: async () => [],
      branches: async () => snapshot().branches ?? [],
      remoteBranches: async () => [],
      tags: async () => [],
      pickDirectory: async () => null,
      watch: async (repoPath) => ({ repoPath, mode: 'live', reason: null }),
      unwatch: done,
      onChanged: changed.subscribe,
      onWatchState: watchState.subscribe,
      removalInfo: async (id) => ({ uncommitted: 0, stashes: 0, unpushed: 0, path: id }),
      worktreeInfo: async () => ({ exists: true, linkedTo: null, otherWorktrees: 0 })
    },
    history: {
      compare: notFaked('history.compare'),
      compareDiff: async ({ path }) => diffOf(path),
      load: async () => historyPage([commit(1)]),
      commitDetail: async (_repoPath, sha) => ({
        commit: commit(1, { sha }),
        files: [{ path: 'README.md', status: 'modified' }]
      }),
      fileDiff: async ({ path }) => diffOf(path),
      workingTreeDiff: async ({ path }) => diffOf(path),
      fileHistory: async () => ({ entries: [], hasMore: false }),
      blame: notFaked('history.blame'),
      workTreeFile: async () => ({ exists: true, blameable: true })
    },
    git: {
      remotes: async () => [],
      saveRemote: done,
      removeRemote: done,
      setUpstream: done,
      recovery: async () => ({ saved: [], recent: [], nextCursor: null }),
      restoreRecovery: done,
      deleteRecovery: done,
      probe: async () => ({ available: true, version: '2.50.0', message: null }),
      stage: done,
      unstage: done,
      applyPartial: done,
      commit: async () => commit(2).sha,
      fetch: synced,
      pull: synced,
      push: synced,
      cancelOperation: done,
      stopLong: async () => ({ stopped: false, removedLock: false }),
      onProgress: progress.subscribe,
      backgroundFetch: async () => null,
      onBackgroundFetch: backgroundFetch.subscribe,
      onCredentialPrompt: credentialPrompt.subscribe,
      onCredentialDone: credentialDone.subscribe,
      answerCredential: done,
      checkout: done,
      checkoutRemoteBranch: done,
      createBranch: done,
      renameBranch: done,
      deleteBranch: done,
      worktreeList: async () => [],
      worktreeAdd: async ({ path }) => path,
      worktreeRemove: done,
      worktreeLock: done,
      worktreeUnlock: done,
      worktreePrune: async () => 0,
      merge: noConflicts,
      rebase: noConflicts,
      rebaseContinue: noConflicts,
      rebaseAbort: done,
      rebaseInProgress: async () => false,
      rebaseSkip: noConflicts,
      editableCommits: notFaked('git.editableCommits'),
      editCommits: noConflicts,
      mergeAbort: done,
      mergeInProgress: async () => false,
      cherryPick: noConflicts,
      revert: noConflicts,
      sequencerOp: async () => null,
      sequencerStep: noConflicts,
      commitsAfter: async () => 0,
      reset: done,
      createTag: done,
      deleteTag: done,
      pushTag: synced,
      stash: done,
      stashList: async () => [],
      stashFiles: async () => ({ files: [] }),
      stashFileDiff: async ({ path }) => diffOf(path),
      stashApply: done,
      stashPop: done,
      stashDrop: done,
      discard: done,
      getIdentity: notFaked('git.getIdentity'),
      setIdentity: notFaked('git.setIdentity')
    },
    merge: {
      listConflicts: async () => [],
      getSides: notFaked('merge.getSides'),
      saveResult: done,
      resolveSide: done
    },
    providers: {
      listAccounts: async () => [],
      disconnect: done,
      listRepos: async () => [],
      saveToken: notFaked('providers.saveToken')
    },
    prefs: {
      get: async () => savedPrefs,
      set: async (partial) => (savedPrefs = { ...savedPrefs, ...partial })
    },
    updater: {
      status: async () => NO_UPDATE,
      check: async () => NO_UPDATE,
      install: done,
      onStatus: updateStatus.subscribe
    },
    app: {
      getInfo: async () => ({
        name: 'Git Manager',
        version: '0.0.0',
        architecture: 'x64',
        homepage: 'https://example.com'
      }),
      reloadWindow: done,
      reportError: () => undefined,
      reportMenuState: () => undefined,
      onDiagnosticsCopied: diagnosticsCopied.subscribe
    },
    shell: {
      openExternal: done,
      showInFolder: done,
      openWorktreeFolder: done,
      openInEditor: done,
      openInTerminal: done,
      listTools: async () => ({ editors: [], terminals: [] }),
      pickProgram: async () => null
    }
  }

  const mocked = Object.fromEntries(
    Object.entries(defaults).map(([group, methods]) => {
      const replaced: Record<string, unknown> = overrides[group as keyof GitManagerApi] ?? {}
      return [
        group,
        Object.fromEntries(
          Object.entries(methods).map(([name, method]) => [
            name,
            vi.fn((replaced[name] ?? method) as (...args: unknown[]) => unknown)
          ])
        )
      ]
    })
  )

  return {
    api: mocked as unknown as FakeApi,
    events: {
      changed: changed.emit,
      watchState: watchState.emit,
      listRefreshed: listRefreshed.emit,
      progress: progress.emit,
      backgroundFetch: backgroundFetch.emit,
      credentialPrompt: credentialPrompt.emit,
      credentialDone: credentialDone.emit,
      updateStatus: updateStatus.emit,
      diagnosticsCopied: diagnosticsCopied.emit
    }
  }
}

/** A promise settled by the test, to decide the order in which answers arrive. */
export function deferred<T>(): { promise: Promise<T>; resolve: (value: T) => void; reject: (error: Error) => void } {
  let resolve!: (value: T) => void
  let reject!: (error: Error) => void
  const promise = new Promise<T>((yes, no) => {
    resolve = yes
    reject = no
  })
  return { promise, resolve, reject }
}
