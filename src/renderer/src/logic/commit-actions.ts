import type { SequencerOp } from '@shared/ipc'

/** What the repository is in the middle of. */
export interface RepoActivity {
  busy: boolean
  rebaseInProgress: boolean
  mergeInProgress: boolean
  sequencerOp: SequencerOp | null
}

/** Another merge, rebase, cherry-pick or revert must finish before one starts. */
export function operationBlocked({ busy, rebaseInProgress, mergeInProgress, sequencerOp }: RepoActivity): boolean {
  return busy || rebaseInProgress || mergeInProgress || sequencerOp !== null
}

/** Why `operationBlocked` says so, as a tooltip. */
export function operationReason({ busy, rebaseInProgress, mergeInProgress, sequencerOp }: RepoActivity): string | undefined {
  const current = rebaseInProgress ? 'rebase' : mergeInProgress ? 'merge' : sequencerOp
  if (current) return `A ${current} is in progress. Finish or abort it first.`
  return busy ? 'Another Git action is still running.' : undefined
}

/** Whether the current branch can be merged with, rebased onto or reset to a commit: not to the one it is on. */
export function canMoveTo(sha: string, headSha: string | null, activity: RepoActivity): boolean {
  return !operationBlocked(activity) && sha !== headSha
}
