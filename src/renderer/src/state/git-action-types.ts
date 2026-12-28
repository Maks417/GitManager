import type { AddWorktreeRequest, EditCommitsRequest, RemoteOpKind, RemoteOpRequest, RemoteOpResult, Repository, ResetMode, SequencerStep } from '@shared/ipc'
import type { AppStatusActions } from './AppStatusProvider'
import type { DialogActions } from './DialogsProvider'
import type { SessionActions } from './RepoSessionProvider'

/** The fetch, pull or push that is running, as shown in the toolbar. */
export interface RemoteOpState {
  opId: string
  kind: RemoteOpKind
  repoName: string
  /** Git's current step; null until the first progress update. */
  phase: string | null
  percent: number | null
  /** False while a pull updates the work tree. */
  cancellable: boolean
  cancelling: boolean
}

export type RemoteOpOptions = Pick<RemoteOpRequest, 'force' | 'remote' | 'targetBranch' | 'setUpstream' | 'expectedBranch'>

export interface GitActions {
  /** False, with the Git-missing banner shown, when the Git command-line tools are not installed. */
  requireGit: () => boolean
  addRepo: () => Promise<void>
  /** Adds the folders dropped on the window and opens the first; what could not be added goes to the banner. */
  addDroppedFolders: (items: File[]) => Promise<void>
  /** Adds a submodule, or another repository inside `repoPath`, to the list and opens it. */
  addNestedRepo: (repoPath: string, path: string) => Promise<void>
  openClone: () => void
  openNewRepo: () => void
  selectRepo: (repo: Repository) => void
  requestRemoveRepo: (repo: Repository) => void
  /**
   * Fetch, pull or push, then refresh; errors go to the banner, a cancel shows none. A rejected push offers
   * a pull or a force push, and a diverged pull a merge or a rebase.
   */
  runSync: (kind: RemoteOpKind) => Promise<void>
  /**
   * Review a first publication; otherwise push immediately. Throws so callers can show local errors. With
   * `afterFetch`, a running fetch is waited for first: for the push of a commit made beside it.
   */
  pushCurrentBranch: (options?: { afterFetch?: boolean }) => Promise<RemoteOpResult | undefined>
  /** Offer the way forward after a rejected push or a diverged pull; does nothing for other outcomes. */
  resolveRemoteOutcome: (result: RemoteOpResult) => Promise<void>
  /** Merge, rebase, cherry-pick or revert, then refresh; conflicts open the merge editor. */
  runMergeOrRebase: (op: ConflictingOp, ref: string) => Promise<void>
  /** A branch another worktree has checked out offers to open that worktree instead. */
  checkoutBranch: (name: string) => Promise<void>
  checkoutRemote: (remoteRef: string) => Promise<void>
  deleteBranch: (name: string) => Promise<void>
  /** Adds the worktree at `path` to the repository list, if needed, and switches to it. */
  openWorktree: (path: string) => Promise<void>
  /** Throws, for the dialog to show. Resolves the new worktree's folder. */
  addWorktree: (request: Omit<AddWorktreeRequest, 'repoPath'>) => Promise<string>
  /** Stop the running fetch, pull or push, if it can still be stopped. */
  cancelRemote: () => void
  // These throw, so the dialog or pane that started them can show the error in place.
  /** Fetch, pull or push with toolbar progress; resolves `cancelled` when stopped. */
  runRemote: (kind: RemoteOpKind, options?: RemoteOpOptions) => Promise<RemoteOpResult>
  /** At HEAD, or at `startPoint` (a commit picked in History). */
  createBranch: (name: string, checkout: boolean, startPoint?: string) => Promise<void>
  /** Here only; what the branch tracks on a remote keeps its name. */
  renameBranch: (name: string, newName: string) => Promise<void>
  createTag: (name: string, sha: string, message?: string) => Promise<void>
  resetTo: (sha: string, mode: ResetMode) => Promise<void>
  /** Delete a tag here; errors go to the banner. */
  deleteTag: (name: string) => Promise<void>
  /** Push a tag, or delete it on the remote, with toolbar progress; errors go to the banner. */
  pushTag: (name: string, remove: boolean) => Promise<void>
  /** Continue, skip or abort the cherry-pick or revert in progress. */
  sequencerStep: (step: SequencerStep) => Promise<void>
  /**
   * Reorder, squash, fix up, reword and drop commits. Throws when nothing was started. Conflicts open the merge
   * editor; a rebase that stopped for another reason goes to the banner, with Changes shown.
   */
  editCommits: (request: Omit<EditCommitsRequest, 'repoPath'>) => Promise<void>
  rebaseContinue: () => Promise<void>
  rebaseSkip: () => Promise<void>
  rebaseAbort: () => Promise<void>
  mergeAbort: () => Promise<void>
}

/** Operations that can stop on conflicts. */
export type ConflictingOp = 'merge' | 'rebase' | 'cherryPick' | 'revert'

/** What every group of Git actions reports to and refreshes with. All of it keeps its identity between renders. */
export type GitActionDeps = Pick<AppStatusActions, 'setBusy' | 'setError' | 'notify'> &
  Pick<SessionActions, 'getActiveRepo' | 'afterGitMutation'> &
  Pick<DialogActions, 'openDialog'>
