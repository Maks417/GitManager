/** Reorder, squash, fix up, reword and drop the newest commits of the current branch: an interactive rebase. */
import type { EditableCommits, EditCommitsRequest, EditCommitsResult } from '@shared/ipc'
import { buildEditPlan, editProblem, MAX_EDIT_COMMITS } from '@shared/edit-commits'
import { isMergeInProgress, isRebaseInProgress } from './branches'
import { getSequencerOp } from './commits'
import { assertSha } from './guards'
import { listConflictFiles } from './merge'
import { startPlannedRebase } from './rebase-plan'
import { saveCommitRecovery } from './recovery'
import { currentBranchName, gitOk, resolveHeadSha, runGit } from './shared'

async function assertNoOperation(repoPath: string): Promise<void> {
  const [rebase, merge, sequencer] = await Promise.all([
    isRebaseInProgress(repoPath),
    isMergeInProgress(repoPath),
    getSequencerOp(repoPath)
  ])
  const current = rebase ? 'rebase' : merge ? 'merge' : sequencer
  if (current) throw new Error(`A ${current} is in progress. Finish or abort it first.`)
}

/** Changes of tracked files that Git would refuse to rebase over; none when it stashes them itself. */
async function blockedByChanges(repoPath: string): Promise<boolean> {
  const autoStash = await runGit({ cwd: repoPath, args: ['config', '--type=bool', '--get', 'rebase.autoStash'] })
  if (autoStash.stdout.trim() === 'true') return false
  const status = await gitOk(repoPath, ['status', '--porcelain', '--untracked-files=no', '--ignore-submodules=all'])
  return status.trim() !== ''
}

interface Range extends EditableCommits {
  /** What the commits are rebased on; null when the first one is the root commit. */
  base: string | null
}

async function readRange(repoPath: string, from: string): Promise<Range> {
  assertSha(from)
  const branch = await currentBranchName(repoPath)
  if (!branch) throw new Error('Check out a branch first (HEAD is detached).')
  const headSha = await resolveHeadSha(repoPath)
  if (!headSha) throw new Error('This branch has no commits yet.')
  await assertNoOperation(repoPath)

  const inside = await runGit({ cwd: repoPath, args: ['merge-base', '--is-ancestor', from, headSha] })
  if (inside.code !== 0) throw new Error(`This commit is not on ${branch}.`)
  const parents = (await gitOk(repoPath, ['rev-list', '--parents', '-n', '1', from])).trim().split(/\s+/).slice(1)
  const base = parents[0] ?? null
  const range = [headSha, ...(base ? [`^${base}`] : [])]
  const merges = (await gitOk(repoPath, ['rev-list', '--merges', '-n', '1', ...range, '--'])).trim()
  if (merges || parents.length > 1) {
    throw new Error('There is a merge commit among these commits. Only commits after the last merge can be edited.')
  }
  const count = Number((await gitOk(repoPath, ['rev-list', '--count', ...range, '--'])).trim())
  if (!(count <= MAX_EDIT_COMMITS)) {
    throw new Error(`These are ${count} commits. At most ${MAX_EDIT_COMMITS} can be edited at once; pick a newer commit.`)
  }

  const local = new Set((await gitOk(repoPath, ['rev-list', ...range, '--not', '--remotes', '--'])).split(/\s+/))
  const out = await gitOk(repoPath, [
    'log', '-z', '--topo-order', '--reverse', '--no-notes', '--format=%H%x00%h%x00%an%x00%aI%x00%B', ...range, '--'
  ])
  const fields = out.split('\0')
  const commits: EditableCommits['commits'] = []
  for (let i = 0; i + 4 < fields.length; i += 5) {
    const [sha, shortSha, authorName, authoredAt, message] = fields.slice(i, i + 5) as [string, string, string, string, string]
    commits.push({ sha, shortSha, authorName, authoredAt, message: message.trimEnd(), onRemote: !local.has(sha) })
  }
  return { branch, headSha, commits, blockedByChanges: await blockedByChanges(repoPath), base }
}

/** The commits from `from` up to HEAD, oldest first. Throws, in words for the user, when they cannot be edited. */
export async function getEditableCommits(repoPath: string, from: string): Promise<EditableCommits> {
  const { branch, headSha, commits, blockedByChanges } = await readRange(repoPath, from)
  return { branch, headSha, commits, blockedByChanges }
}

const RANGE_CHANGED = 'The branch changed since this list was loaded. Close it and open it again.'

/**
 * Rebuild the commits from `from` up to HEAD as `steps` say. Refused when they are no longer the ones the user saw. On
 * conflicts the rebase stays in progress; Continue, Skip and Abort are those of any rebase.
 */
export async function editCommits(
  repoPath: string,
  { from, headSha, steps }: Omit<EditCommitsRequest, 'repoPath'>
): Promise<EditCommitsResult> {
  for (const step of steps) assertSha(step.sha)
  const problem = editProblem(steps)
  if (problem) throw new Error(problem)
  const range = await readRange(repoPath, from)
  const wanted = new Set(steps.map((step) => step.sha))
  if (
    range.headSha !== headSha ||
    wanted.size !== steps.length ||
    steps.length !== range.commits.length ||
    !range.commits.every((commit) => wanted.has(commit.sha))
  ) {
    throw new Error(RANGE_CHANGED)
  }
  if (range.blockedByChanges) throw new Error('Commit or stash your changes first: Git does not rebase over them.')

  await saveCommitRecovery(repoPath, `Before editing ${steps.length} commit${steps.length === 1 ? '' : 's'}`)
  const result = await startPlannedRebase(repoPath, range.base, buildEditPlan(steps))
  if (result.code === 0) return { conflicts: [], editedHead: (await resolveHeadSha(repoPath)) ?? undefined }
  const conflicts = (await listConflictFiles(repoPath)).map((file) => file.path)
  if (conflicts.length > 0) return { conflicts }
  const message = result.stderr.trim() || result.stdout.trim() || `git rebase failed (${result.code})`
  // A hook refused a commit, say: the rebase waits, and Changes offers to continue or abort it.
  if (await isRebaseInProgress(repoPath)) return { conflicts: [], stopped: message }
  throw new Error(message)
}
