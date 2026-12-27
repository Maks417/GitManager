import { useCallback } from 'react'
import type { SequencerStep } from '@shared/ipc'
import { runWithBusy } from '../lib/useAsyncAction'
import { errorSource } from '../logic/error-queue'
import type { DialogActions } from './DialogsProvider'
import type { ConflictingOp, GitActionDeps, GitActions } from './git-action-types'

type MergeDeps = Omit<GitActionDeps, 'notify'> & Pick<DialogActions, 'closeDialog'>

type MergeActions = Pick<GitActions, 'runMergeOrRebase' | 'sequencerStep'> & {
  rebaseStep: (step: 'rebaseContinue' | 'rebaseSkip') => Promise<void>
  abortOperation: (op: 'rebaseAbort' | 'mergeAbort') => Promise<void>
}

/** Merge, rebase, cherry-pick and revert: starting one, and the steps while it is in progress. */
export function useMergeActions({
  setBusy,
  setError,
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
    },
    [getActiveRepo, afterGitMutation, openDialog, closeDialog]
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

  return { runMergeOrRebase, sequencerStep, rebaseStep, abortOperation }
}
