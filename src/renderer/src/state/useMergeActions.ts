import { useCallback } from 'react'
import type { EditCommitsRequest, SequencerStep } from '@shared/ipc'
import { rebaseStopped } from '../lib/copy'
import { runWithBusy } from '../lib/useAsyncAction'
import { errorSource } from '../logic/error-queue'
import type { DialogActions } from './DialogsProvider'
import type { ConflictingOp, GitActionDeps, GitActions } from './git-action-types'
import type { HistoryActions } from './HistoryProvider'
import type { SelectionActions } from './SelectionProvider'

type MergeDeps = GitActionDeps &
  Pick<DialogActions, 'closeDialog'> &
  Pick<HistoryActions, 'revealCommit'> &
  Pick<SelectionActions, 'setViewMode'>

type MergeActions = Pick<GitActions, 'runMergeOrRebase' | 'editCommits' | 'sequencerStep'> & {
  rebaseStep: (step: 'rebaseContinue' | 'rebaseSkip') => Promise<void>
  abortOperation: (op: 'rebaseAbort' | 'mergeAbort') => Promise<void>
}

/** Merge, rebase, cherry-pick and revert: starting one, and the steps while it is in progress. */
export function useMergeActions({
  setBusy,
  setError,
  notify,
  setViewMode,
  revealCommit,
  getActiveRepo,
  afterGitMutation,
  openDialog,
  closeDialog
}: MergeDeps): MergeActions {
  const runMergeOrRebase = useCallback(
    async (op: ConflictingOp, ref: string): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      await runWithBusy(
        async () => {
          try {
            const result = await window.gitManager.git[op](repo.path, ref)
            await afterGitMutation({ history: 'full' })
            if (result.conflicts.length > 0) openDialog('mergeEditor')
          } catch (err) {
            await afterGitMutation({ history: 'full' }).catch(() => undefined)
            throw err
          }
        },
        { setBusy, setError, source: errorSource(op, repo.path, ref) }
      )
    },
    [getActiveRepo, afterGitMutation, openDialog, setBusy, setError]
  )

  /** Edited commits have new ids: show the newest one, which nothing selected before. */
  const showEdited = useCallback(
    async (headSha: string): Promise<void> => {
      await revealCommit(headSha)
      notify('Commits edited')
    },
    [revealCommit, notify]
  )

  const editCommits = useCallback(
    async (request: Omit<EditCommitsRequest, 'repoPath'>): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      const source = errorSource('edit-commits', repo.path)
      setBusy(true)
      try {
        const result = await window.gitManager.git
          .editCommits({ ...request, repoPath: repo.path })
          .finally(() => afterGitMutation({ history: 'full' }).catch(() => undefined))
        setError(null, source)
        if (result.conflicts.length > 0) openDialog('mergeEditor')
        else if (result.stopped) {
          setViewMode('changes')
          setError(rebaseStopped(result.stopped), source)
        } else if (result.editedHead) await showEdited(result.editedHead)
      } finally {
        setBusy(false)
      }
    },
    [getActiveRepo, afterGitMutation, openDialog, setBusy, setError, setViewMode, showEdited]
  )

  const sequencerStep = useCallback(
    async (step: SequencerStep): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      try {
        const result = await window.gitManager.git.sequencerStep(repo.path, step)
        // Continuing may stop on the next commit's conflicts; past them the merge editor is not needed.
        if (result.conflicts.length > 0) openDialog('mergeEditor')
        else closeDialog('mergeEditor')
      } finally {
        await afterGitMutation({ history: 'full' }).catch(() => undefined)
      }
    },
    [getActiveRepo, afterGitMutation, openDialog, closeDialog]
  )

  const rebaseStep = useCallback(
    async (step: 'rebaseContinue' | 'rebaseSkip'): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      const result = await window.gitManager.git[step](repo.path)
      await afterGitMutation({ history: 'full' })
      // The next commit may stop on conflicts again; once past them the merge editor is not needed.
      if (result.conflicts.length > 0) openDialog('mergeEditor')
      else closeDialog('mergeEditor')
      if (result.editedHead) {
        setError(null, errorSource('edit-commits', repo.path))
        await showEdited(result.editedHead)
      }
    },
    [getActiveRepo, afterGitMutation, openDialog, closeDialog, setError, showEdited]
  )

  const abortOperation = useCallback(
    async (op: 'rebaseAbort' | 'mergeAbort'): Promise<void> => {
      const repo = getActiveRepo()
      if (!repo) return
      await window.gitManager.git[op](repo.path)
      await afterGitMutation({ history: 'full' })
    },
    [getActiveRepo, afterGitMutation]
  )

  return { runMergeOrRebase, editCommits, sequencerStep, rebaseStep, abortOperation }
}
