/** Barrel re-export — keep existing `from './operations'` imports working. */
export {
  inspectRepository,
  createRepository,
  cloneRepository,
  getDefaultBranchName,
  getEnclosingWorkTree,
  getGitDirs
} from './ops/repo'

export { inspectRepoSettings } from './ops/repo-settings'

export { refreshRepoSession } from './ops/session-snapshot'

export {
  loadHistory,
  getCommitDetail,
  getFileDiff,
  getWorkingTreeDiff
} from './ops/history'

export { applyPartial } from './ops/patch'

export { getFileHistory, getBlame, getWorkTreeFile } from './ops/file-history'

export {
  getStatus,
  filterIgnoredPaths,
  filterIgnoredFolders,
  stagePaths,
  unstagePaths,
  planDiscard,
  restoreWorktree,
  friendlyCommitError,
  commit
} from './ops/status'

export {
  getBranches,
  getRemoteBranches,
  fetchRemote,
  pullRemote,
  pushRemote,
  forcePushRemote,
  checkoutRef,
  checkoutRemoteBranch,
  createBranch,
  renameBranch,
  mergeRef,
  rebaseOnto,
  rebaseContinue,
  rebaseAbort,
  rebaseSkip,
  isRebaseInProgress,
  isMergeInProgress,
  mergeAbort,
  friendlyPushError,
  deleteBranch,
  pushTag
} from './ops/branches'

export { getEditableCommits, editCommits } from './ops/edit-commits'

export {
  cherryPickCommit,
  revertCommit,
  getSequencerOp,
  sequencerStep,
  countCommitsAfter,
  resetToCommit,
  createTag,
  deleteTag
} from './ops/commits'

export { getTags } from './ops/tags'

export {
  stashSave,
  listStashes,
  getStashFiles,
  getStashFileDiff,
  stashApply,
  stashPop,
  stashDrop
} from './ops/stash'

export {
  listConflictFiles,
  getMergeSides,
  saveMergeResult,
  resolveConflictSide
} from './ops/merge'

export { getGitIdentity, setGitIdentity } from './ops/identity'

export { inspectRepoForRemoval } from './ops/removal'

export { getTrackedNoise, getWatchFingerprint } from './ops/watch'

export { ensureCommitGraph } from './ops/maintenance'

export {
  addWorktree,
  getWorktreeInfo,
  listWorktreeItems,
  lockWorktree,
  pruneMissingWorktrees,
  pruneWorktree,
  removeWorktree,
  unlockWorktree
} from './ops/worktrees'

export { getRemotes, saveRemote, removeRemote, setUpstream } from './ops/remotes'
export { compareRefs, getComparisonDiff } from './ops/comparison'
export { getRecoveryEntries, restoreRecovery, deleteRecovery } from './ops/recovery'
export { publishBranch } from './ops/branches'
