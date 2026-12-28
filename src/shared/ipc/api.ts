import type {
  CompareRequest, CompareDiffRequest, Comparison,
  RemoteConfig, SaveRemoteRequest, SetUpstreamRequest, RecoveryPage, RecoveryPageRequest,
  AppInfo,
  BlameResult,
  FileHistoryPage,
  ApplyPartialRequest,
  AppPreferences,
  BackgroundFetchState,
  BranchInfo,
  CloneRequest,
  CloneResult,
  CommitDetail,
  ConflictFile,
  ConflictSide,
  CreateRepoRequest,
  CreateRepoResult,
  CredentialAnswer,
  CredentialPrompt,
  DiffRequest,
  DiffResult,
  EditableCommits,
  EditCommitsRequest,
  EditCommitsResult,
  ExternalTool,
  ExternalTools,
  GitIdentity,
  GitProbeResult,
  GitProgress,
  HistoryPage,
  HistoryQuery,
  MenuState,
  MergeSides,
  NewRepoTarget,
  NewRepoTargetRequest,
  PickedRepository,
  ProviderAccount,
  RebaseStepResult,
  RemoteBranchInfo,
  RemoteOpRequest,
  RemoteOpResult,
  RemoteRepo,
  RendererErrorReport,
  RepoRefreshRequest,
  RepoRemovalInfo,
  ResetMode,
  SequencerOp,
  SequencerStep,
  TagPushRequest,
  RepoRemoveOptions,
  RepoRemoveResult,
  Repository,
  RepoSessionSnapshot,
  RepoWatchEvent,
  RepoWatchState,
  SetGitIdentityRequest,
  StashEntry,
  StashFileDiffRequest,
  StashFiles,
  StashOptions,
  StatusEntry,
  TagInfo,
  ToolKind,
  UpdateStatus,
  WorkingTreeDiffRequest,
  WorktreeInfo,
  WorkTreeFile,
  WorktreeItem,
  AddWorktreeRequest
} from './schemas'
import type { ProviderId } from '../providers'

export interface GitManagerApi {
  repo: {
    /** The saved list at once; each repository is inspected afterwards and arrives via `onListRefreshed`. */
    list: () => Promise<Repository[]>
    /** The saved repositories as just inspected (current branch, remotes), after `list`. */
    onListRefreshed: (callback: (repos: Repository[]) => void) => () => void
    /**
     * Add the folder `openDialog` or `addDropped` asked to confirm, or, with `worktreeOf`, a worktree of that saved repository.
     * Any other folder is refused.
     */
    add: (path: string, worktreeOf?: string) => Promise<Repository>
    /** Drop from the list; optionally move the folder to the Trash and prune a linked worktree's record. */
    remove: (id: string, options?: RepoRemoveOptions) => Promise<RepoRemoveResult>
    /**
     * Pick a folder and add its repository. One whose own settings run programs is not added yet: nothing has run
     * in it, and `add` adds it once the user agreed. Null when no folder was picked.
     */
    openDialog: () => Promise<PickedRepository | null>
    /**
     * Add the repository of a folder dropped on the window, with the same checks and outcome as `openDialog`.
     * Takes the dropped `File` itself, so that a page can only name what the user dropped.
     */
    addDropped: (item: File) => Promise<PickedRepository>
    /** Add a submodule, or another repository inside a saved one, as a repository of its own; checks and outcome as `openDialog`. */
    addNested: (repoPath: string, path: string) => Promise<PickedRepository>
    /** Create a repository folder, initialize it and add it to the list. */
    create: (request: CreateRepoRequest) => Promise<CreateRepoResult>
    /** Check where a new repository would go, without writing anything. */
    inspectNewRepo: (request: NewRepoTargetRequest) => Promise<NewRepoTarget>
    /** Progress arrives through `git.onProgress`; `git.cancelOperation(opId)` stops it and removes the folder. */
    clone: (request: CloneRequest) => Promise<CloneResult>
    get: (id: string) => Promise<Repository | null>
    /** One coalesced status/meta refresh for the live-watch hot path. */
    refresh: (request: RepoRefreshRequest) => Promise<RepoSessionSnapshot>
    status: (repoPath: string) => Promise<StatusEntry[]>
    branches: (repoPath: string) => Promise<BranchInfo[]>
    remoteBranches: (repoPath: string) => Promise<RemoteBranchInfo[]>
    /** Every tag with its commit, date and message; `RepoSessionSnapshot.tags` says when they changed. */
    tags: (repoPath: string) => Promise<TagInfo[]>
    pickDirectory: () => Promise<string | null>
    /** Watch the repository for changes; resolves how it is watched (null when live status is off). */
    watch: (repoPath: string) => Promise<RepoWatchState | null>
    unwatch: () => Promise<void>
    onChanged: (callback: (event: RepoWatchEvent) => void) => () => void
    /** A watch changed mode, e.g. to polling when the system refused more watches; null when stopped. */
    onWatchState: (callback: (state: RepoWatchState | null) => void) => () => void
    /** Uncommitted / stashed / unpushed work that deleting the folder would lose. */
    removalInfo: (id: string) => Promise<RepoRemovalInfo & { path: string }>
    /** Whether the folder exists and how it relates to other worktrees; quick, unlike removalInfo. */
    worktreeInfo: (id: string) => Promise<WorktreeInfo>
  }
  history: {
    compare: (request: CompareRequest) => Promise<Comparison>
    compareDiff: (request: CompareDiffRequest) => Promise<DiffResult>
    load: (query: HistoryQuery) => Promise<HistoryPage>
    commitDetail: (repoPath: string, sha: string) => Promise<CommitDetail>
    fileDiff: (request: DiffRequest) => Promise<DiffResult>
    workingTreeDiff: (request: WorkingTreeDiffRequest) => Promise<DiffResult>
    /** Commits that changed a file, newest first, across renames; `skip` pages through them. */
    fileHistory: (repoPath: string, path: string, skip?: number) => Promise<FileHistoryPage>
    /** At a commit, or in the work tree when `rev` is omitted. */
    blame: (repoPath: string, path: string, rev?: string) => Promise<BlameResult>
    /** What is at a path in the work tree now, whatever a commit says about it. */
    workTreeFile: (repoPath: string, path: string) => Promise<WorkTreeFile>
  }
  git: {
    remotes: (repoPath: string) => Promise<RemoteConfig[]>
    saveRemote: (request: SaveRemoteRequest) => Promise<void>
    removeRemote: (repoPath: string, name: string) => Promise<void>
    setUpstream: (request: SetUpstreamRequest) => Promise<void>
    recovery: (repoPath: string, page?: RecoveryPageRequest) => Promise<RecoveryPage>
    restoreRecovery: (repoPath: string, id: string) => Promise<void>
    deleteRecovery: (repoPath: string, id: string) => Promise<void>
    probe: () => Promise<GitProbeResult>
    stage: (repoPath: string, paths: string[]) => Promise<void>
    unstage: (repoPath: string, paths: string[]) => Promise<void>
    applyPartial: (request: ApplyPartialRequest) => Promise<void>
    commit: (repoPath: string, message: string, amend?: boolean) => Promise<string>
    /** Network operations report progress through `onProgress` and stop with `cancelOperation(opId)`. */
    fetch: (request: RemoteOpRequest) => Promise<RemoteOpResult>
    pull: (request: RemoteOpRequest) => Promise<RemoteOpResult>
    push: (request: RemoteOpRequest) => Promise<RemoteOpResult>
    cancelOperation: (opId: string) => Promise<void>
    /**
     * Stop the local Git commands of a repository that have run for a while (a commit waiting on a signing
     * prompt or a hook); removes the index lock a stopped one left. Fetch, pull and push use cancelOperation.
     */
    stopLong: (repoPath: string) => Promise<{ stopped: boolean; removedLock: boolean }>
    onProgress: (callback: (progress: GitProgress) => void) => () => void
    /**
     * Names the open repository, the one fetched in the background when the preference is on, or none. Resolves how
     * that stands; null while it is off.
     */
    backgroundFetch: (repoPath: string | null) => Promise<BackgroundFetchState | null>
    onBackgroundFetch: (callback: (state: BackgroundFetchState | null) => void) => () => void
    /** Git or SSH needs a sign-in for a running operation; answer each prompt with `answerCredential`. */
    onCredentialPrompt: (callback: (prompt: CredentialPrompt) => void) => () => void
    /** The prompt with this id needs no answer any more: its operation ended or was cancelled. */
    onCredentialDone: (callback: (id: string) => void) => () => void
    answerCredential: (answer: CredentialAnswer) => Promise<void>
    checkout: (repoPath: string, ref: string) => Promise<void>
    checkoutRemoteBranch: (repoPath: string, remoteRef: string) => Promise<void>
    /** At HEAD, or at `startPoint` when given. */
    createBranch: (repoPath: string, name: string, checkout?: boolean, startPoint?: string) => Promise<void>
    /** Only here: a branch on a remote keeps its name, and stays the upstream. */
    renameBranch: (repoPath: string, name: string, newName: string) => Promise<void>
    deleteBranch: (repoPath: string, name: string, force?: boolean) => Promise<void>
    worktreeList: (repoPath: string) => Promise<WorktreeItem[]>
    /** Resolves the new worktree's folder. */
    worktreeAdd: (request: AddWorktreeRequest) => Promise<string>
    worktreeRemove: (repoPath: string, path: string, force?: boolean) => Promise<void>
    worktreeLock: (repoPath: string, path: string, reason?: string) => Promise<void>
    worktreeUnlock: (repoPath: string, path: string) => Promise<void>
    /** Resolves how many records of missing worktrees were removed. */
    worktreePrune: (repoPath: string) => Promise<number>
    merge: (repoPath: string, ref: string) => Promise<{ conflicts: string[] }>
    rebase: (repoPath: string, upstream: string) => Promise<{ conflicts: string[] }>
    rebaseContinue: (repoPath: string) => Promise<RebaseStepResult>
    rebaseAbort: (repoPath: string) => Promise<void>
    rebaseInProgress: (repoPath: string) => Promise<boolean>
    rebaseSkip: (repoPath: string) => Promise<RebaseStepResult>
    /** The commits from `from` up to HEAD, oldest first; fails with the reason when they cannot be edited. */
    editableCommits: (repoPath: string, from: string) => Promise<EditableCommits>
    /** Reorder, squash, fix up, reword and drop commits (interactive rebase). */
    editCommits: (request: EditCommitsRequest) => Promise<EditCommitsResult>
    mergeAbort: (repoPath: string) => Promise<void>
    mergeInProgress: (repoPath: string) => Promise<boolean>
    cherryPick: (repoPath: string, sha: string) => Promise<{ conflicts: string[] }>
    revert: (repoPath: string, sha: string) => Promise<{ conflicts: string[] }>
    /** The cherry-pick or revert that stopped part way, or null. */
    sequencerOp: (repoPath: string) => Promise<SequencerOp | null>
    sequencerStep: (repoPath: string, step: SequencerStep) => Promise<{ conflicts: string[] }>
    /** Commits on the current branch after `sha`. */
    commitsAfter: (repoPath: string, sha: string) => Promise<number>
    reset: (repoPath: string, sha: string, mode: ResetMode) => Promise<void>
    createTag: (repoPath: string, name: string, sha: string, message?: string) => Promise<void>
    deleteTag: (repoPath: string, name: string) => Promise<void>
    pushTag: (request: TagPushRequest) => Promise<RemoteOpResult>
    stash: (repoPath: string, message?: string, options?: StashOptions) => Promise<void>
    stashList: (repoPath: string) => Promise<StashEntry[]>
    /** The files a stash holds, untracked ones last. Fails once `ref` names another stash than `sha`. */
    stashFiles: (repoPath: string, ref: string, sha: string) => Promise<StashFiles>
    stashFileDiff: (request: StashFileDiffRequest) => Promise<DiffResult>
    stashApply: (repoPath: string, ref: string, sha: string) => Promise<void>
    stashPop: (repoPath: string, ref: string, sha: string) => Promise<void>
    stashDrop: (repoPath: string, ref: string, sha: string) => Promise<void>
    discard: (repoPath: string, paths: string[]) => Promise<void>
    getIdentity: (repoPath: string) => Promise<GitIdentity>
    setIdentity: (request: SetGitIdentityRequest) => Promise<GitIdentity>
  }
  merge: {
    listConflicts: (repoPath: string) => Promise<ConflictFile[]>
    getSides: (repoPath: string, path: string) => Promise<MergeSides>
    saveResult: (repoPath: string, path: string, content: string) => Promise<void>
    /** Take one side as the whole file (or the deletion, when that side deleted it) and stage it. */
    resolveSide: (repoPath: string, path: string, side: ConflictSide) => Promise<void>
  }
  providers: {
    listAccounts: () => Promise<ProviderAccount[]>
    disconnect: (accountId: string) => Promise<void>
    listRepos: (accountId: string) => Promise<RemoteRepo[]>
    /** `baseUrl`: address of a self-managed GitLab instance; omit for GitLab.com and the other hosts. */
    saveToken: (
      provider: ProviderId,
      token: string,
      username?: string,
      baseUrl?: string
    ) => Promise<ProviderAccount>
  }
  prefs: {
    get: () => Promise<AppPreferences>
    set: (prefs: Partial<AppPreferences>) => Promise<AppPreferences>
  }
  updater: {
    status: () => Promise<UpdateStatus>
    check: () => Promise<UpdateStatus>
    install: () => Promise<void>
    onStatus: (callback: (status: UpdateStatus) => void) => () => void
  }
  app: {
    getInfo: () => Promise<AppInfo>
    /** Load the page again, e.g. after an error that left it unusable. */
    reloadWindow: () => Promise<void>
    /** Write an error to the log file. One way: nothing comes back, and too many are dropped. */
    reportError: (report: RendererErrorReport) => void
    /** Enables and disables the application menu's items to match. One way. */
    reportMenuState: (state: MenuState) => void
    /** Help → Copy Diagnostics is done: null when the text is on the clipboard, else why it is not. */
    onDiagnosticsCopied: (callback: (failure: string | null) => void) => () => void
  }
  shell: {
    openExternal: (url: string) => Promise<void>
    /** Show a repository file in Explorer / Finder / the file manager. */
    showInFolder: (repoPath: string, path: string) => Promise<void>
    /** Open a worktree of the repository in Explorer / Finder / the file manager. */
    openWorktreeFolder: (repoPath: string, path: string) => Promise<void>
    /** Open the repository, or with `path` a file in it, in the editor chosen in the preferences. */
    openInEditor: (repoPath: string, path?: string) => Promise<void>
    /** Open a terminal in the repository, or with `path` in a folder in it. */
    openInTerminal: (repoPath: string, path?: string) => Promise<void>
    /** Installed editors and terminals the app knows. */
    listTools: () => Promise<ExternalTools>
    /** Pick any other program in the system dialog; null when cancelled. */
    pickProgram: (kind: ToolKind) => Promise<ExternalTool | null>
  }
}

declare global {
  interface Window {
    gitManager: GitManagerApi
  }
}

export {}
