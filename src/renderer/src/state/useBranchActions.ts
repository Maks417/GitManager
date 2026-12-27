import { useCallback } from 'react'
import type { AddWorktreeRequest, BranchInfo, ResetMode } from '@shared/ipc'
import { worktreeConflictPath } from '@shared/git-messages'
import { useLatestRef } from '../hooks/useLatestRef'
import { branchHeldByWorktree, confirmForceDeleteBranch, confirmOpenWorktree, gitActionRunning } from '../lib/copy'
import { toErrorMessage } from '../lib/errors'
import { sameRepoPath } from '../lib/paths'
import { runWithBusy } from '../lib/useAsyncAction'
import { errorSource } from '../logic/error-queue'
import type { Confirm } from './ConfirmProvider'
import type { GitActionDeps, GitActions } from './git-action-types'
import type { HistoryActions } from './HistoryProvider'
import type { SessionActions } from './RepoSessionProvider'

type BranchDeps = Omit<GitActionDeps, 'notify' | 'openDialog'> &
  Pick<GitActions, 'openWorktree'> &
  Pick<SessionActions, 'refreshRepos'> &
  Pick<HistoryActions, 'renameBranchInSearch'> & {
    busy: boolean
    branches: readonly BranchInfo[]
    confirm: Confirm
  }

type BranchActions = Pick<
  GitActions,
  | 'checkoutBranch'
  | 'checkoutRemote'
  | 'addWorktree'
  | 'deleteBranch'
  | 'createBranch'
  | 'renameBranch'
  | 'createTag'
  | 'resetTo'
  | 'deleteTag'
>

/** Branches, tags and worktrees of the open repository, without a remote. */
export function useBranchActions({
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
}: BranchDeps): BranchActions {
  // Guards read the latest value without re-creating every action whenever `busy` toggles.
  const busyRef = useLatestRef(busy)
  const branchesRef = useLatestRef(branches)

  /** Checks out with `run`; a branch another worktree holds offers that worktree instead of an error. */
  const checkoutOrOfferWorktree = useCallback(
    async (branch: string, run: (repoPath: string) => Promise<void>): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      // The app can become busy while the confirmation that leads here is open.
      if (busyRef.current) {
        setError(gitActionRunning(`Could not check out ${branch}`))
        return
      }
      let heldAt: string | null = null
      await runWithBusy(
        async () => {
          try {
            await run(repo.path)
          } catch (err) {
            heldAt = worktreeConflictPath(toErrorMessage(err))
            if (!heldAt) throw err
            return
          }
          await afterGitMutation({ history: 'full' })
        },
        { setBusy, setError, source: errorSource('checkout', repo.path, branch), succeeded: () => heldAt === null }
      )
      const path: string | null = heldAt
      if (path && (await confirm(confirmOpenWorktree(branch, path)))) await openWorktree(path)
    },
    [getActiveRepo, busyRef, afterGitMutation, setBusy, setError, confirm, openWorktree]
  )

  const checkoutBranch = useCallback(
    (name: string): Promise<void> =>
      checkoutOrOfferWorktree(name, (repoPath) => window.gitManager.git.checkout(repoPath, name)),
    [checkoutOrOfferWorktree]
  )

  const checkoutRemote = useCallback(
    (remoteRef: string): Promise<void> =>
      checkoutOrOfferWorktree(remoteRef.slice(remoteRef.indexOf('/') + 1), (repoPath) =>
        window.gitManager.git.checkoutRemoteBranch(repoPath, remoteRef)
      ),
    [checkoutOrOfferWorktree]
  )

  const addWorktree = useCallback(
    async (request: Omit<AddWorktreeRequest, 'repoPath'>): Promise<string> => {
      const repo = getActiveRepo()
      if (!repo) throw new Error('No repository is open.')
      const path = await window.gitManager.git.worktreeAdd({ ...request, repoPath: repo.path })
      await afterGitMutation({ history: 'full' })
      return path
    },
    [getActiveRepo, afterGitMutation]
  )

  const deleteBranch = useCallback(
    async (name: string): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      await runWithBusy(
        async () => {
          try {
            await window.gitManager.git.deleteBranch(repo.path, name, false)
          } catch (err) {
            // Forcing cannot delete a branch another worktree has checked out.
            const heldAt = worktreeConflictPath(toErrorMessage(err))
            if (heldAt) throw new Error(branchHeldByWorktree(name, heldAt))
            // Git refuses to delete a branch whose commits are not merged; offer to force it.
            if (!(await confirm(confirmForceDeleteBranch(name, toErrorMessage(err))))) throw err
            await window.gitManager.git.deleteBranch(repo.path, name, true)
          }
          await afterGitMutation({ history: 'full' })
        },
        { setBusy, setError, source: errorSource('delete-branch', repo.path, name) }
      )
    },
    [getActiveRepo, afterGitMutation, confirm, setBusy, setError]
  )

  const createBranch = useCallback(
    async (name: string, checkout: boolean, startPoint?: string): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      await window.gitManager.git.createBranch(repo.path, name, checkout, startPoint)
      await afterGitMutation({ history: 'full' })
    },
    [getActiveRepo, afterGitMutation]
  )

  const renameBranch = useCallback(
    async (name: string, newName: string): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      const inWorktree = branchesRef.current.some((branch) => branch.name === name && branch.worktreePath)
      await window.gitManager.git.renameBranch(repo.path, name, newName)
      if (sameRepoPath(getActiveRepo()?.path, repo.path)) renameBranchInSearch(name, newName)
      await afterGitMutation({ history: 'full' })
      // The repository list names the branch of every worktree on it.
      if (inWorktree) await refreshRepos({ activateFirst: false })
    },
    [getActiveRepo, branchesRef, renameBranchInSearch, afterGitMutation, refreshRepos]
  )

  const createTag = useCallback(
    async (name: string, sha: string, message?: string): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      await window.gitManager.git.createTag(repo.path, name, sha, message)
      await afterGitMutation({ history: 'full' })
    },
    [getActiveRepo, afterGitMutation]
  )

  const resetTo = useCallback(
    async (sha: string, mode: ResetMode): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      try {
        await window.gitManager.git.reset(repo.path, sha, mode)
      } finally {
        await afterGitMutation({ history: 'full' }).catch(() => undefined)
      }
    },
    [getActiveRepo, afterGitMutation]
  )

  const deleteTag = useCallback(
    async (name: string): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      await runWithBusy(
        async () => {
          await window.gitManager.git.deleteTag(repo.path, name)
          await afterGitMutation({ history: 'full' })
        },
        { setBusy, setError, source: errorSource('delete-tag', repo.path, name) }
      )
    },
    [getActiveRepo, afterGitMutation, setBusy, setError]
  )

  return { checkoutBranch, checkoutRemote, addWorktree, deleteBranch, createBranch, renameBranch, createTag, resetTo, deleteTag }
}
