import { BrowserWindow, app, dialog, type MessageBoxOptions } from 'electron'
import { cancelAllGit, closeGitForQuit, mayBeWriting, reopenGit, waitForGitWrites } from '../git-worker/client'
import { createQuitGuard } from './quit-guard'

/** What the Git methods that take long are called in "Git is still finishing …". */
const OPERATIONS: Record<string, string> = {
  pullRemote: 'a pull',
  checkoutRef: 'a checkout',
  checkoutRemoteBranch: 'a checkout',
  createBranch: 'creating a branch',
  mergeRef: 'a merge',
  mergeAbort: 'aborting a merge',
  rebaseOnto: 'a rebase',
  rebaseContinue: 'a rebase',
  rebaseSkip: 'a rebase',
  editCommits: 'a rebase',
  rebaseAbort: 'aborting a rebase',
  commit: 'a commit',
  cherryPickCommit: 'a cherry-pick',
  revertCommit: 'a revert',
  resetToCommit: 'a reset',
  restoreWorktree: 'discarding changes',
  restoreRecovery: 'restoring a recovery point',
  stagePaths: 'staging files',
  unstagePaths: 'unstaging files',
  stashSave: 'a stash',
  stashApply: 'applying a stash',
  stashPop: 'applying a stash',
  addWorktree: 'creating a worktree',
  removeWorktree: 'removing a worktree'
}

async function askToWait(method: string | null, signal: AbortSignal): Promise<boolean> {
  const options: MessageBoxOptions = {
    type: 'info',
    title: 'Git Manager',
    message: `Git is still finishing ${(method && OPERATIONS[method]) ?? 'an operation'}`,
    detail:
      'Git Manager closes as soon as it is done. Stopping now can leave the repository half-updated.',
    buttons: ['Wait', 'Quit now'],
    defaultId: 0,
    cancelId: 0,
    noLink: true,
    signal
  }
  // The window may be closed already. Without one, macOS cannot close the box by itself: the app then quits
  // once the box is answered.
  const win = BrowserWindow.getAllWindows()[0]
  const { response } = await (win ? dialog.showMessageBox(win, options) : dialog.showMessageBox(options))
  return response === 1
}

export const quitGuard = createQuitGuard({
  git: {
    mayBeWriting,
    close: closeGitForQuit,
    waitForWrites: waitForGitWrites,
    cancelAll: cancelAllGit,
    reopen: reopenGit
  },
  ask: askToWait,
  quit: () => app.quit()
})
