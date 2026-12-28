import { createContext, useCallback, useMemo, useRef } from 'react'
import type React from 'react'
import type { Repository, StatusEntry } from '@shared/ipc'
import { useRepoSession, type HistoryFns } from '../hooks/useRepoSession'
import type { StatusChange } from '../hooks/selection'
import { useAppStatusActions } from './AppStatusProvider'
import { useRequiredContext } from './context'
import { useDialogActions } from './DialogsProvider'
import { useLayoutActions, useLayoutPrefsState } from './LayoutProvider'
import { useSelectionActions } from './SelectionProvider'

type SessionBundle = ReturnType<typeof useRepoSession>

export type SessionState = Pick<
  SessionBundle,
  | 'repos'
  | 'startupStatus'
  | 'activeRepo'
  | 'branches'
  | 'remoteBranches'
  | 'tagSummary'
  | 'identity'
  | 'rebaseInProgress'
  | 'sequencerOp'
  | 'mergeInProgress'
  | 'gitMissing'
  | 'currentBranch'
  | 'localBranchNames'
  | 'watchNotice'
  | 'repoPendingRemove'
  | 'repoRemoveBusy'
  | 'repoRemoveError'
  | 'repoRemoveWarning'
>

/** Kept apart from the session: status changes on every file edit while live watch is on. */
export interface StatusState {
  status: StatusEntry[]
  /** False until the repository just opened has answered. */
  statusLoaded: boolean
  conflictCount: number
}

export type SessionActions = Pick<
  SessionBundle,
  | 'setActiveRepo'
  | 'getActiveRepo'
  | 'setRemoteBranches'
  | 'setIdentity'
  | 'setRepoPendingRemove'
  | 'setRepoRemoveError'
  | 'setRepoRemoveWarning'
  | 'refreshRepos'
  | 'retryStartup'
  | 'checkGit'
  | 'refreshRepoMeta'
  | 'afterGitMutation'
  | 'removeRepoFromList'
> & {
  /** Lets session refreshes reload history, which is provided further down the tree. */
  historyFnsRef: React.RefObject<HistoryFns | null>
}

const SessionContext = createContext<SessionState | null>(null)
const StatusContext = createContext<StatusState | null>(null)
/** Apart from the status, so a refresh that found the same status renders only what reloads diffs. */
const StatusChangeContext = createContext<StatusChange | null>(null)
const SessionActionsContext = createContext<SessionActions | null>(null)

/** Repository list, the active repository, its branches and status, and live-watch refreshes. */
export function RepoSessionProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { setError, setNotice, setAccounts, setUpdateStatus } = useAppStatusActions()
  const { prefs } = useLayoutPrefsState()
  const { hydrateFromPrefs } = useLayoutActions()
  const { openDialog } = useDialogActions()
  const { setSelection, setViewMode } = useSelectionActions()
  const historyFnsRef = useRef<HistoryFns | null>(null)
  const onConflictsDetected = useCallback(() => openDialog('mergeEditor'), [openDialog])

  const {
    repos,
    startupStatus,
    retryStartup,
    checkGit,
    activeRepo,
    branches,
    remoteBranches,
    tagSummary,
    identity,
    rebaseInProgress,
    mergeInProgress,
    sequencerOp,
    gitMissing,
    currentBranch,
    localBranchNames,
    watchNotice,
    repoPendingRemove,
    repoRemoveBusy,
    repoRemoveError,
    repoRemoveWarning,
    status,
    statusLoaded,
    statusChange,
    setActiveRepo,
    getActiveRepo,
    setRemoteBranches,
    setIdentity,
    setRepoPendingRemove,
    setRepoRemoveError,
    setRepoRemoveWarning,
    refreshRepos,
    refreshRepoMeta,
    afterGitMutation,
    removeRepoFromList
  } = useRepoSession({
    setError,
    setNotice,
    hydrateFromPrefs,
    setAccounts,
    setUpdateStatus,
    historyFnsRef,
    setSelection,
    setViewMode,
    liveStatusWatch: prefs?.liveStatusWatch,
    onConflictsDetected
  })

  const state = useMemo<SessionState>(
    () => ({
      repos,
      startupStatus,
      activeRepo,
      branches,
      remoteBranches,
      tagSummary,
      identity,
      rebaseInProgress,
      mergeInProgress,
      sequencerOp,
      gitMissing,
      currentBranch,
      localBranchNames,
      watchNotice,
      repoPendingRemove,
      repoRemoveBusy,
      repoRemoveError,
      repoRemoveWarning
    }),
    [
      repos,
      startupStatus,
      activeRepo,
      branches,
      remoteBranches,
      tagSummary,
      identity,
      rebaseInProgress,
      mergeInProgress,
      sequencerOp,
      gitMissing,
      currentBranch,
      localBranchNames,
      watchNotice,
      repoPendingRemove,
      repoRemoveBusy,
      repoRemoveError,
      repoRemoveWarning
    ]
  )

  const statusState = useMemo<StatusState>(
    () => ({ status, statusLoaded, conflictCount: status.filter((s) => s.conflicted).length }),
    [status, statusLoaded]
  )

  const actions = useMemo<SessionActions>(
    () => ({
      setActiveRepo,
      getActiveRepo,
      setRemoteBranches,
      setIdentity,
      setRepoPendingRemove,
      setRepoRemoveError,
      setRepoRemoveWarning,
      refreshRepos,
      retryStartup,
      checkGit,
      refreshRepoMeta,
      afterGitMutation,
      removeRepoFromList,
      historyFnsRef
    }),
    [
      setActiveRepo,
      getActiveRepo,
      setRemoteBranches,
      setIdentity,
      setRepoPendingRemove,
      setRepoRemoveError,
      setRepoRemoveWarning,
      refreshRepos,
      retryStartup,
      checkGit,
      refreshRepoMeta,
      afterGitMutation,
      removeRepoFromList
    ]
  )

  return (
    <SessionActionsContext.Provider value={actions}>
      <SessionContext.Provider value={state}>
        <StatusContext.Provider value={statusState}>
          <StatusChangeContext.Provider value={statusChange}>{children}</StatusChangeContext.Provider>
        </StatusContext.Provider>
      </SessionContext.Provider>
    </SessionActionsContext.Provider>
  )
}

export const useSession = (): SessionState => useRequiredContext(SessionContext, 'useSession')

export const useStatus = (): StatusState => useRequiredContext(StatusContext, 'useStatus')

/** Changes with every status refresh, including one that found the same status. */
export const useStatusChange = (): StatusChange => useRequiredContext(StatusChangeContext, 'useStatusChange')

export const useSessionActions = (): SessionActions =>
  useRequiredContext(SessionActionsContext, 'useSessionActions')

/** The active repository, for the workspace and dialogs that are only mounted while one is open. */
export function useActiveRepo(): Repository {
  const { activeRepo } = useSession()
  if (!activeRepo) throw new Error('useActiveRepo needs an active repository')
  return activeRepo
}
