import { createContext, useMemo } from 'react'
import type React from 'react'
import { useExternalTools } from '../hooks/useExternalTools'
import { useAppStatus, useAppStatusActions } from './AppStatusProvider'
import { useChoose, useConfirm } from './ConfirmProvider'
import { useRequiredContext } from './context'
import { useDialogActions } from './DialogsProvider'
import { useHistoryActions } from './HistoryProvider'
import type { GitActions, RemoteOpState } from './git-action-types'
import { useSession, useSessionActions } from './RepoSessionProvider'
import { useSelectionActions } from './SelectionProvider'
import { useBranchActions } from './useBranchActions'
import { useMergeActions } from './useMergeActions'
import { useRemoteActions } from './useRemoteActions'
import { useRepoListActions } from './useRepoListActions'

export type { ConflictingOp, GitActions, RemoteOpState } from './git-action-types'

const GitActionsContext = createContext<GitActions | null>(null)
/** Kept apart from the actions: it changes with every progress update. */
const RemoteOpContext = createContext<{ remoteOp: RemoteOpState | null } | null>(null)

/**
 * Repository and Git actions shared by the toolbar, sidebar, panes, dialogs and menu. Each acts on the
 * repository that is active when it starts and refreshes whichever repository is active when it ends.
 */
export function GitActionsProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { busy, accounts } = useAppStatus()
  const { setBusy, setError, notify } = useAppStatusActions()
  const { gitMissing, currentBranch, branches, remoteBranches, repos } = useSession()
  const {
    setActiveRepo,
    getActiveRepo,
    setRepoPendingRemove,
    setRepoRemoveError,
    refreshRepos,
    afterGitMutation
  } = useSessionActions()
  const { setSelection, setViewMode } = useSelectionActions()
  const { openDialog, closeDialog, openBranchDialog } = useDialogActions()
  const confirm = useConfirm()
  const choose = useChoose()
  const { renameBranchInSearch, revealCommit } = useHistoryActions()
  const { openLink } = useExternalTools()

  const {
    requireGit,
    selectRepo,
    addRepo,
    addDroppedFolders,
    addNestedRepo,
    openClone,
    openNewRepo,
    requestRemoveRepo,
    openWorktree
  } = useRepoListActions({
    gitMissing,
    repos,
    setError,
    notify,
    setActiveRepo,
    getActiveRepo,
    setRepoPendingRemove,
    setRepoRemoveError,
    refreshRepos,
    setSelection,
    setViewMode,
    openDialog,
    confirm
  })
  const { runMergeOrRebase, editCommits, sequencerStep, rebaseStep, abortOperation } = useMergeActions({
    setBusy,
    setError,
    notify,
    setViewMode,
    revealCommit,
    getActiveRepo,
    afterGitMutation,
    openDialog,
    closeDialog
  })
  const { remoteOp, runRemote, cancelRemote, pushCurrentBranch, resolveRemoteOutcome, runSync, pushTag } =
    useRemoteActions({
      currentBranch,
      remoteBranches,
      accounts,
      openLink,
      setBusy,
      setError,
      notify,
      getActiveRepo,
      afterGitMutation,
      openBranchDialog,
      choose,
      runMergeOrRebase
    })
  const { checkoutBranch, checkoutRemote, addWorktree, deleteBranch, createBranch, renameBranch, createTag, resetTo, deleteTag } =
    useBranchActions({
      busy,
      branches,
      setBusy,
      setError,
      getActiveRepo,
      afterGitMutation,
      refreshRepos,
      renameBranchInSearch,
      confirm,
      openWorktree
    })

  const actions = useMemo<GitActions>(
    () => ({
      requireGit,
      addRepo,
      addDroppedFolders,
      addNestedRepo,
      openClone,
      openNewRepo,
      selectRepo,
      requestRemoveRepo,
      runSync,
      pushCurrentBranch,
      resolveRemoteOutcome,
      runMergeOrRebase,
      checkoutBranch,
      checkoutRemote,
      deleteBranch,
      openWorktree,
      addWorktree,
      cancelRemote,
      runRemote,
      createBranch,
      renameBranch,
      createTag,
      resetTo,
      deleteTag,
      pushTag,
      sequencerStep,
      editCommits,
      rebaseContinue: () => rebaseStep('rebaseContinue'),
      rebaseSkip: () => rebaseStep('rebaseSkip'),
      rebaseAbort: () => abortOperation('rebaseAbort'),
      mergeAbort: () => abortOperation('mergeAbort')
    }),
    [
      requireGit,
      addRepo,
      addDroppedFolders,
      addNestedRepo,
      openClone,
      openNewRepo,
      selectRepo,
      requestRemoveRepo,
      runSync,
      pushCurrentBranch,
      resolveRemoteOutcome,
      runMergeOrRebase,
      checkoutBranch,
      checkoutRemote,
      deleteBranch,
      openWorktree,
      addWorktree,
      cancelRemote,
      runRemote,
      createBranch,
      renameBranch,
      createTag,
      resetTo,
      deleteTag,
      pushTag,
      sequencerStep,
      editCommits,
      rebaseStep,
      abortOperation
    ]
  )

  const remoteOpValue = useMemo(() => ({ remoteOp }), [remoteOp])

  return (
    <GitActionsContext.Provider value={actions}>
      <RemoteOpContext.Provider value={remoteOpValue}>{children}</RemoteOpContext.Provider>
    </GitActionsContext.Provider>
  )
}

export const useGitActions = (): GitActions => useRequiredContext(GitActionsContext, 'useGitActions')

/** The running fetch, pull or push, or null. */
export const useRemoteOp = (): RemoteOpState | null => useRequiredContext(RemoteOpContext, 'useRemoteOp').remoteOp
