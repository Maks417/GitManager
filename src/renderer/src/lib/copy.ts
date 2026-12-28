import type { RepoCommandSetting } from '@shared/ipc'
import type { ConfirmRequest } from '../logic/confirm-queue'
import { describeRepoSettings } from '../logic/repo-settings'

/** Ends the question before an operation that saves the commit it moves away from (`saveCommitRecovery`). */
export const RECOVERY_NOTE = 'You can bring the previous state back from Repository → Recovery.'

export const CONFIRM_ABORT_REBASE: ConfirmRequest = {
  title: 'Abort rebase',
  message: 'Abort the in-progress rebase? The branch returns to where it was before the rebase started.',
  confirmLabel: 'Abort rebase',
  danger: true
}

export const CONFIRM_ABORT_MERGE: ConfirmRequest = {
  title: 'Abort merge',
  message:
    'Abort the merge? Conflict resolutions made so far are discarded and the branch returns to where it was before the merge.',
  confirmLabel: 'Abort merge',
  danger: true
}

export const NESTED_REPO_EXPLANATION =
  'This folder is a Git repository of its own. Staging it would record a commit id without the files or where to get them, so it cannot be staged here. Add it with “git submodule add”, or list it in .gitignore.'

/** `nested` are the paths that are whole repositories, `inTheWay` what replaced a folder or file to restore. */
export const confirmDiscard = (
  paths: readonly string[],
  nested: readonly string[] = [],
  inTheWay: readonly string[] = []
): ConfirmRequest => ({
  title: 'Discard changes',
  message: `Discard changes in ${paths.length === 1 ? paths[0] : `${paths.length} files`}?\n\nModified files go back to their staged or committed version. A tracked-file backup is saved in Repository → Recovery. Untracked files are moved to the Trash.${inTheWay.length > 0 ? `\n\n${inTheWay.join(', ')}: this is in the way of what comes back. It goes to the Trash with everything in it, ignored files too.` : ''}${nested.length > 0 ? `\n\n${nested.join(', ')}: this is a whole Git repository. It goes to the Trash with its history and any commits that were not pushed.` : ''}`,
  confirmLabel: 'Discard',
  danger: true
})

export const confirmDiscardPart = (what: 'hunk' | 'lines', path: string): ConfirmRequest => ({
  title: what === 'hunk' ? 'Discard hunk' : 'Discard lines',
  message: `Discard the ${what === 'hunk' ? 'selected hunk' : 'selected changed lines'} in ${path}?

Those lines go back to their staged or committed version. A tracked-file backup is saved in Repository → Recovery.`,
  confirmLabel: 'Discard',
  danger: true
})

export const confirmAbortSequencer = (kind: 'cherry-pick' | 'revert'): ConfirmRequest => ({
  title: `Abort ${kind}`,
  message: `Abort the ${kind}? Conflict resolutions made so far are discarded and the branch returns to where it was before.`,
  confirmLabel: `Abort ${kind}`,
  danger: true
})

export const confirmCheckoutCommit = (shortSha: string): ConfirmRequest => ({
  title: 'Check out commit',
  message: `Check out ${shortSha}?\n\nHEAD will be detached: new commits belong to no branch until you create one. Uncommitted changes are carried over when Git can do so safely.`,
  confirmLabel: 'Check out'
})

export const confirmCherryPick = (shortSha: string, subject: string, branch: string): ConfirmRequest => ({
  title: 'Cherry-pick',
  message: `Apply ${shortSha} “${subject}” on top of ${branch} as a new commit?`,
  confirmLabel: 'Cherry-pick'
})

export const confirmRevert = (shortSha: string, subject: string, branch: string): ConfirmRequest => ({
  title: 'Revert',
  message: `Add a commit to ${branch} that undoes ${shortSha} “${subject}”?`,
  confirmLabel: 'Revert'
})

export const confirmDeleteTag = (name: string, onRemote: boolean): ConfirmRequest => ({
  title: onRemote ? 'Delete tag on remote' : 'Delete tag',
  message: onRemote
    ? `Delete the tag ${name} on the remote? Others who fetched it keep their copy.`
    : `Delete the tag ${name} in this repository? A copy pushed to a remote stays there. The commit it is on is saved in Repository → Recovery, but not the message of an annotated tag.`,
  confirmLabel: 'Delete tag',
  danger: true
})

/** After a rejected push: confirm pulls, the alternative force-pushes. */
export const choosePullOrForcePush = (branch: string): ConfirmRequest => ({
  title: 'Push rejected',
  message: `The remote ${branch} has commits that yours doesn't.\n\nPull them in first, then push. Or, if you rewrote ${branch} on purpose (amend, rebase), force push: it uses --force-with-lease, so it stops instead of overwriting commits you haven't fetched.`,
  confirmLabel: 'Pull',
  alternative: { label: 'Force push', danger: true }
})

/** After a diverged pull: confirm merges, the alternative rebases. */
export const chooseMergeOrRebase = (branch: string, upstream: string): ConfirmRequest => ({
  title: 'Branches have diverged',
  message: `${branch} and ${upstream} each have commits the other doesn't.\n\nMerge ${upstream} into ${branch}, or rebase ${branch} onto it to keep the history linear. Push afterwards to publish the result. Before a rebase, a backup is saved. ${RECOVERY_NOTE}`,
  confirmLabel: 'Merge',
  alternative: { label: 'Rebase' }
})

/** For a question about a remote branch: merging or rebasing does not fetch it first. */
export const lastFetchedNote = (ref: string): string =>
  `This uses ${ref} as of the last fetch. Newer commits on the remote are not included.`

const asLastFetched = (ref: string, onRemote: boolean): string => (onRemote ? `\n\n${lastFetchedNote(ref)}` : '')

export const confirmMerge = (ref: string, onRemote = false): ConfirmRequest => ({
  title: 'Merge',
  message: `Merge ${ref} into the current branch?${asLastFetched(ref, onRemote)}`,
  confirmLabel: 'Merge'
})

export const confirmRebase = (ref: string, onRemote = false): ConfirmRequest => ({
  title: 'Rebase',
  message: `Rebase the current branch onto ${ref}? ${RECOVERY_NOTE}${asLastFetched(ref, onRemote)}`,
  confirmLabel: 'Rebase'
})

/** In the dialog that edits commits, when some of them are on a remote-tracking branch. */
export const editingPushedCommits = (pushed: number, total: number): string =>
  `${pushed === total ? (total === 1 ? 'This commit is' : 'These commits are') : `${pushed} of these ${total} commits ${pushed === 1 ? 'is' : 'are'}`} already on a remote, so others may have ${pushed === 1 ? 'it' : 'them'}. After changing pushed commits you will need to force push.`

export const confirmDiscardCommitEdits: ConfirmRequest = {
  title: 'Discard edited messages',
  message: 'Close without changing the commits? The messages you typed are lost.',
  confirmLabel: 'Discard',
  danger: true
}

export const rebaseStopped = (reason: string): string =>
  `The rebase stopped part way. Continue or abort it in Changes. Git said:\n\n${reason}`

export const confirmDeleteBranch = (name: string): ConfirmRequest => ({
  title: 'Delete branch',
  message: `Delete branch "${name}"? ${RECOVERY_NOTE}`,
  confirmLabel: 'Delete',
  danger: true
})

export const confirmOpenWorktree = (branch: string, path: string): ConfirmRequest => ({
  title: 'Branch is in another worktree',
  message: `"${branch}" is checked out in the worktree at ${path}. Git checks a branch out in one worktree at a time.\n\nOpen that worktree instead?`,
  confirmLabel: 'Open worktree'
})

/** Why a branch that another worktree has checked out cannot be deleted. */
export const branchHeldByWorktree = (branch: string, path: string): string =>
  `"${branch}" is checked out in the worktree at ${path}. Check out another branch there, or remove that worktree, then delete the branch.`

export const confirmRemoveWorktree = (path: string, branch: string | null): ConfirmRequest => ({
  title: 'Remove worktree',
  message: `Remove the worktree at ${path}? Its folder is deleted.${branch ? ` The branch "${branch}" stays.` : ''}`,
  confirmLabel: 'Remove',
  danger: true
})

export const confirmForceRemoveWorktree = (path: string): ConfirmRequest => ({
  title: 'Worktree has changes',
  message: `The worktree at ${path} has uncommitted or untracked files.\n\nRemove it anyway? Those changes are deleted with the folder and cannot be recovered from the app.`,
  confirmLabel: 'Remove anyway',
  danger: true
})

export const confirmForceDeleteBranch = (name: string, reason: string): ConfirmRequest => ({
  title: 'Force delete branch',
  message: `${reason}\n\nForce delete branch "${name}"? Commits that exist only on this branch will no longer be on any branch. ${RECOVERY_NOTE}`,
  confirmLabel: 'Force delete',
  danger: true
})

export const confirmDropStash = (selector: string): ConfirmRequest => ({
  title: 'Drop stash',
  message: `Drop ${selector}? A backup, including its untracked files, is saved in Repository → Recovery.`,
  confirmLabel: 'Drop',
  danger: true
})

export const confirmResolveByDeleting = (path: string): ConfirmRequest => ({
  title: 'Resolve by deleting',
  message: `Resolve the conflict by deleting ${path}?`,
  confirmLabel: 'Delete file',
  danger: true
})

export const confirmLeaveMergeEdits = (path: string): ConfirmRequest => ({
  title: 'Unsaved resolution',
  message: `${path} has changes that are not saved. Leave them and open another file?`,
  confirmLabel: 'Leave changes',
  danger: true
})

export const confirmDiscardMergeEdits = (path: string): ConfirmRequest => ({
  title: 'Unsaved resolution',
  message: `${path} has changes that are not saved. Discard them?`,
  confirmLabel: 'Discard changes',
  danger: true
})

export const confirmResetMergeResult = (path: string): ConfirmRequest => ({
  title: 'Start over',
  message: `Put ${path} back the way Git merged it? Your resolutions in this file are undone (Ctrl+Z brings them back).`,
  confirmLabel: 'Start over'
})

export const confirmRepoCommands = (path: string, settings: RepoCommandSetting[]): ConfirmRequest => ({
  title: 'This repository runs programs from its own settings',
  message: `These settings came with the folder ${path}. They run programs, or load more settings, when the repository is shown or synced. Open it only if you trust where it came from.\n\n${describeRepoSettings(settings)}`,
  confirmLabel: 'Open anyway',
  danger: true
})

export const COMMIT_TOO_DEEP = 'That commit is more than 10,000 commits down the history, too far to jump to.'

export const branchTipTooDeep = (branch: string): string =>
  `The tip of ${branch} is more than 10,000 commits down the history, so only ${branch} is shown.`

export const branchNotOnCurrentBranch = (branch: string): string =>
  `The tip of ${branch} is not in the current branch's history, so only ${branch} is shown.`

export const tagTooDeep = (tag: string): string =>
  `${tag} is more than 10,000 commits down the history, so only its commit is shown.`

export const tagNotOnCurrentBranch = (tag: string): string =>
  `${tag} is not in the current branch's history, so only its commit is shown.`

/** Why a tag cannot be shown, checked out or branched from. */
export const TAG_WITHOUT_COMMIT = 'This tag does not lead to a commit.'

export const GIT_MISSING_MESSAGE =
  'Git was not found on this computer. Install Git from https://git-scm.com/downloads, then try again.'

/** Under "Check again", when another look did not find Git either. */
export const GIT_STILL_MISSING = 'Git is still not found. Finish installing it, then check again.'

/** `failed` says what did not happen, such as "Could not check out main". */
export const gitActionRunning = (failed: string): string =>
  `${failed}: another Git action is still running. Wait for it to finish, then try again.`

/** Why a menu item is off meanwhile. */
export const GIT_ACTION_RUNNING = 'Another Git action is still running.'

export const diagnosticsNotCopied = (reason: string): string => `Could not copy the diagnostics: ${reason}`

export const CLONE_URL_SESSION_KEY = 'gm.cloneUrl'

export const MONACO_FONT_FAMILY = 'IBM Plex Mono, Cascadia Code, Consolas, monospace'

/** The row ending a file list cut at its limit. */
export const omittedFilesNote = (count: number): string =>
  `${count.toLocaleString()} more file${count === 1 ? '' : 's'} not listed`
