import { cancelGitExceptWrites } from './git-runner'
import { gitRepoScheduler } from './scheduler-instance'
import { closeWrites, reopenWrites, runningWrites, writesFinished } from './write-tracker'

/**
 * Prepare for quitting: drop queued work, refuse new changes, and stop every Git command except those of an
 * operation that is writing. Returns the methods still writing.
 */
export function closeGitForQuit(): string[] {
  closeWrites()
  gitRepoScheduler.cancelAll()
  cancelGitExceptWrites()
  return runningWrites()
}

/** Like the closing above, these act on running work and must not wait in its queue. */
export const QUIT_CONTROLS = {
  closeGitForQuit,
  waitForGitWrites: writesFinished,
  reopenGit: reopenWrites
} as const

export type QuitControl = keyof typeof QUIT_CONTROLS
