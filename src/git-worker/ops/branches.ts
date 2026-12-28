import type { BranchInfo, RebaseStepResult, RemoteBranchInfo, RemoteOpResult, RemoteProgress, TagSummary } from '@shared/ipc'
import { createHash } from 'crypto'
import { existsSync } from 'fs'
import { isAbsolute, join, normalize } from 'path'
import { runWithSignIn, type OperationCredentials } from '../credentials/sign-in'
import { GitCancelledError, type GitRunResult } from '../git-runner'
import { throttleProgress } from '../progress'
import { whileWriting } from '../write-tracker'
import { listConflictFiles } from './merge'
import { branchNameConflict } from './branch-names'
import { assertRevision } from './guards'
import { currentBranchName, gitOk, resolveHeadSha, runGit } from './shared'
import { assertRemoteName } from './remotes'
import { isPlannedRebase, stepPlannedRebase } from './rebase-plan'
import { saveCommitRecovery } from './recovery'
import { samePath } from './worktrees'
import { chunkPaths } from './status'

/** Network operations fail after this long without any output from Git: a stalled network or a silent prompt. */
export const NETWORK_IDLE_TIMEOUT_MS = 5 * 60_000

export interface RemoteOpContext {
  /** Abort to cancel; the operation then resolves `{ outcome: 'cancelled' }`. */
  signal?: AbortSignal
  onProgress?: (progress: RemoteProgress) => void
  /** Overrides NETWORK_IDLE_TIMEOUT_MS (tests). */
  idleTimeoutMs?: number
  /** Who answers when Git or SSH asks for a sign-in; without it such a question fails the operation. */
  credentials?: OperationCredentials
}

/** The branches, remote branches, number of tags and a fingerprint of every ref, from one listing of the refs. */
export interface RefsSnapshot {
  branches: BranchInfo[]
  remoteBranches: RemoteBranchInfo[]
  tags: TagSummary
  /** Changes when any ref moves (tags, stashes and remote branches included; recovery backups not). */
  fingerprint: string
}

/** Ahead/behind of a branch against its upstream, by `<branch sha>..<upstream sha>`: only moving either changes it. */
const trackCache = new Map<string, { ahead: number; behind: number }>()
const TRACK_CACHE_MAX = 5000

/** `%(upstream:short)`: `origin/main` for a remote branch, `dev` for a local one. */
function shortRefName(ref: string): string {
  return ref.replace(/^refs\/(heads|remotes)\//, '')
}

/** Ahead/behind of these branches, in one `for-each-ref` over just them. */
async function countAheadBehind(repoPath: string, refs: string[]): Promise<Map<string, { ahead: number; behind: number }>> {
  const counts = new Map<string, { ahead: number; behind: number }>()
  for (const chunk of chunkPaths(refs)) {
    const out = await gitOk(repoPath, ['for-each-ref', '--format=%(refname)%00%(upstream:track)', ...chunk])
    for (const line of out.split('\n')) {
      const [ref, track = ''] = line.split('\0')
      if (!ref) continue
      counts.set(ref, {
        ahead: Number(track.match(/ahead (\d+)/)?.[1] ?? 0),
        behind: Number(track.match(/behind (\d+)/)?.[1] ?? 0)
      })
    }
  }
  return counts
}

/** Cleared once a Git older than 2.23 rejects `%(worktreepath)`: refs are then listed without it. */
let worktreePathAtom = true

async function listRefs(repoPath: string): Promise<string> {
  const fields = '%(objectname)%00%(refname)%00%(HEAD)%00%(upstream)%00%(symref)'
  if (worktreePathAtom) {
    try {
      return await gitOk(repoPath, ['for-each-ref', `--format=${fields}%00%(worktreepath)`])
    } catch (err) {
      if (!/worktreepath/.test(err instanceof Error ? err.message : String(err))) throw err
      worktreePathAtom = false
    }
  }
  return gitOk(repoPath, ['for-each-ref', `--format=${fields}`])
}

/**
 * One listing of every ref. Ahead/behind (`%(upstream:track)`) walks history for each tracking branch, most of
 * a second with dozens of them, so it is only counted for a branch whose sha or upstream sha moved.
 */
export async function readRefs(repoPath: string): Promise<RefsSnapshot> {
  const out = await listRefs(repoPath)
  const shaOf = new Map<string, string>()
  const defaults = new Set<string>()
  const rows: { sha: string; ref: string; head: boolean; upstream: string; worktree: string }[] = []
  for (const line of out.split('\n')) {
    const [sha = '', ref = '', head = '', upstream = '', symref = '', worktree = ''] = line.split('\0')
    // Recovery backups are listed only in their dialog; saving one must not look like a change to history.
    if (!ref || ref.startsWith('refs/git-manager/')) continue
    shaOf.set(ref, sha)
    // `origin/HEAD` names the remote's default branch.
    if (symref && ref.startsWith('refs/remotes/') && ref.endsWith('/HEAD')) defaults.add(symref)
    rows.push({ sha, ref, head: head === '*', upstream, worktree })
  }

  const heads = rows.filter((row) => row.ref.startsWith('refs/heads/'))
  // A gone upstream (deleted on the remote and pruned) has no sha: nothing to count against.
  const pairKey = (row: (typeof rows)[number]): string | null => {
    const upstreamSha = row.upstream ? shaOf.get(row.upstream) : undefined
    return upstreamSha ? `${repoPath}\0${row.sha}..${upstreamSha}` : null
  }
  const uncounted = heads.filter((row) => {
    const key = pairKey(row)
    return key !== null && !trackCache.has(key)
  })
  if (uncounted.length > 0) {
    const counted = await countAheadBehind(repoPath, uncounted.map((row) => row.ref))
    if (trackCache.size + counted.size > TRACK_CACHE_MAX) trackCache.clear()
    for (const row of uncounted) {
      const count = counted.get(row.ref)
      const key = pairKey(row)
      if (count && key) trackCache.set(key, count)
    }
  }

  const branches = heads.map((row): BranchInfo => {
    const key = pairKey(row)
    const track = key ? trackCache.get(key) : undefined
    return {
      name: row.ref.slice('refs/heads/'.length),
      current: row.head,
      upstream: row.upstream ? shortRefName(row.upstream) : null,
      ahead: track?.ahead ?? 0,
      behind: track?.behind ?? 0,
      sha: row.sha || null,
      // The current branch is checked out here: only another worktree's checkout is worth a mark.
      worktreePath: row.worktree && !row.head && !samePath(row.worktree, repoPath) ? normalize(row.worktree) : null
    }
  })
  // Unborn branch: no refs/heads yet, but symbolic-ref still names the branch
  if (branches.length === 0) {
    const name = await currentBranchName(repoPath)
    if (name) {
      branches.push({ name, current: true, upstream: null, ahead: 0, behind: 0, sha: null, worktreePath: null })
    }
  }

  const remoteBranches: RemoteBranchInfo[] = []
  for (const row of rows) {
    if (!row.ref.startsWith('refs/remotes/') || row.ref.endsWith('/HEAD')) continue
    const name = row.ref.slice('refs/remotes/'.length)
    const slash = name.indexOf('/')
    if (slash <= 0) continue
    remoteBranches.push({
      name,
      remote: name.slice(0, slash),
      shortName: name.slice(slash + 1),
      sha: row.sha,
      ...(defaults.has(row.ref) ? { isDefault: true } : {})
    })
  }

  // Only counted: what a tag says takes reading its object (`getTags`), which waits until the list is open.
  const tagRows = rows.filter((row) => row.ref.startsWith('refs/tags/'))
  const tags: TagSummary = {
    count: tagRows.length,
    fingerprint: createHash('sha1').update(tagRows.map((row) => `${row.sha} ${row.ref}`).join('\n')).digest('hex')
  }

  const fingerprint = createHash('sha1')
    .update(rows.map((row) => `${row.sha} ${row.ref} ${row.worktree}`).join('\n'))
    .digest('hex')
  return { branches, remoteBranches, tags, fingerprint }
}

export async function getBranches(repoPath: string): Promise<BranchInfo[]> {
  return (await readRefs(repoPath)).branches
}

export async function getRemoteBranches(repoPath: string): Promise<RemoteBranchInfo[]> {
  return (await readRefs(repoPath)).remoteBranches
}

/** Runs a command that talks to a remote: stoppable, with an idle timeout and throttled progress. */
async function runNetwork(repoPath: string, args: string[], ctx: RemoteOpContext): Promise<GitRunResult> {
  const report = ctx.onProgress ? throttleProgress(ctx.onProgress) : undefined
  return runWithSignIn(repoPath, ctx.credentials, (extra) =>
    runGit({
      cwd: repoPath,
      args,
      signal: ctx.signal,
      idleTimeoutMs: ctx.idleTimeoutMs ?? NETWORK_IDLE_TIMEOUT_MS,
      transfer: true,
      onProgress: (line) => report?.({ phase: line.phase, percent: line.percent, cancellable: true }),
      ...extra
    })
  )
}

async function upstreamOf(repoPath: string): Promise<{ branch: string; hasUpstream: boolean }> {
  const branch = await currentBranchName(repoPath)
  if (!branch) throw new Error('Check out a branch first (HEAD is detached).')
  const upstream = await runGit({
    cwd: repoPath,
    args: ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']
  })
  return { branch, hasUpstream: upstream.code === 0 }
}

const done = (upToDate: boolean): RemoteOpResult => (upToDate ? { outcome: 'done', upToDate } : { outcome: 'done' })

/** A push that had nothing to send. */
const NOTHING_PUSHED_RE = /^Everything up-to-date/m

export async function fetchRemote(repoPath: string, ctx: RemoteOpContext = {}): Promise<RemoteOpResult> {
  try {
    const result = await runNetwork(repoPath, ['fetch', '--progress', '--prune', '--all'], ctx)
    if (result.code !== 0) throw new Error(result.stderr.trim() || `git fetch failed (${result.code})`)
    // Git lists each ref it updated or pruned as "<old>..<new>  main -> origin/main".
    return done(!/ -> /.test(result.stderr))
  } catch (err) {
    if (err instanceof GitCancelledError) return { outcome: 'cancelled' }
    throw err
  }
}

/**
 * Fetch the branch's remote (cancellable), then fast-forward to its upstream (not cancellable:
 * stopping a work-tree update half way leaves changed files and a stale index.lock behind).
 */
export async function pullRemote(repoPath: string, ctx: RemoteOpContext = {}): Promise<RemoteOpResult> {
  const { branch, hasUpstream } = await upstreamOf(repoPath)
  if (!hasUpstream) {
    throw new Error(`Branch "${branch}" has no upstream to pull from. Push it first to publish it.`)
  }
  const remote = (await runGit({ cwd: repoPath, args: ['config', '--get', `branch.${branch}.remote`] })).stdout.trim()

  try {
    // An upstream in this repository (remote ".") needs no fetch.
    if (remote && remote !== '.') {
      const fetched = await runNetwork(repoPath, ['fetch', '--progress', '--prune', assertRevision(remote, 'remote')], ctx)
      if (fetched.code !== 0) throw new Error(fetched.stderr.trim() || `git fetch failed (${fetched.code})`)
    }
  } catch (err) {
    if (err instanceof GitCancelledError) return { outcome: 'cancelled' }
    throw err
  }

  ctx.onProgress?.({ phase: 'Updating files', percent: null, cancellable: false })
  // Only this step makes quitting wait; the fetch above can be stopped.
  const merged = await whileWriting('pullRemote', () =>
    runGit({
      cwd: repoPath,
      args: ['merge', '--ff-only', '--progress', '@{upstream}'],
      onProgress: (line) => ctx.onProgress?.({ phase: line.phase, percent: line.percent, cancellable: false })
    })
  )
  if (merged.code !== 0) {
    if (/not possible to fast-forward/i.test(merged.stderr)) {
      // Both sides have commits: the caller asks whether to merge or rebase.
      const upstream = (await gitOk(repoPath, ['rev-parse', '--symbolic-full-name', '@{upstream}'])).trim()
      return { outcome: 'diverged', branch, upstream }
    }
    throw new Error(merged.stderr.trim() || merged.stdout.trim() || `git merge failed (${merged.code})`)
  }
  return done(/^Already up to date/m.test(merged.stdout))
}

/** Where a push goes that names no remote: `origin` if present, else the only remote. */
async function defaultPushRemote(repoPath: string, severalRemotes: (names: string) => string): Promise<string> {
  const remotes = (await gitOk(repoPath, ['remote']))
    .split('\n')
    .map((r) => r.trim())
    .filter(Boolean)
  if (remotes.includes('origin')) return 'origin'
  if (remotes.length === 1) return remotes[0]!
  throw new Error(
    remotes.length === 0
      ? 'This repository has no remote to push to.'
      : severalRemotes(remotes.join(', '))
  )
}

const branchNeedsRemote = (names: string): string =>
  `This branch has no upstream and there are several remotes (${names}). Set one from a terminal with git push -u <remote>.`

const tagNeedsRemote = (tag: string, remove: boolean) => (names: string): string =>
  `Tags are ${remove ? 'deleted on' : 'pushed to'} the remote called "origin", and this repository has several others instead (${names}). ` +
  `Choose one from a terminal with git push ${remove ? '--delete ' : ''}<remote> refs/tags/${tag}.`

/** A ref Git refused to update: a non-fast-forward push, or a force push whose lease no longer holds. */
const REJECTED_RE = /^\s*! \[rejected\]/m

/** Maps raw `git push` stderr into actionable UI copy. */
export function friendlyPushError(raw: string, force = false): string {
  if (force && REJECTED_RE.test(raw)) {
    return 'Force push stopped: the remote branch changed since your last fetch, so it would have overwritten commits you have not seen. Fetch, look at what is new, then decide again.'
  }
  return raw.trim() || 'Push failed'
}

/**
 * Push the current branch. A push the remote rejects because it has commits this branch lacks resolves
 * `rejected`, for the caller to offer a pull or a force push.
 */
export async function pushRemote(repoPath: string, ctx: RemoteOpContext = {}): Promise<RemoteOpResult> {
  return pushBranch(repoPath, false, ctx)
}

/**
 * Overwrite the remote branch with this one, but only if it is still where the last fetch saw it
 * (`--force-with-lease`) and that state was integrated here (`--force-if-includes`, Git 2.30+).
 */
export async function forcePushRemote(repoPath: string, ctx: RemoteOpContext = {}): Promise<RemoteOpResult> {
  return pushBranch(repoPath, true, ctx)
}

/** Push the checked-out branch to an explicit destination, optionally remembering its upstream. */
export async function publishBranch(
  repoPath: string, remote: string, targetBranch: string, setTracking = true,
  expectedBranch?: string, ctx: RemoteOpContext = {}
): Promise<RemoteOpResult> {
  assertRemoteName(remote)
  assertRevision(targetBranch, 'destination branch')
  const check = await runGit({ cwd: repoPath, args: ['check-ref-format', `refs/heads/${targetBranch}`] })
  if (check.code !== 0) throw new Error('Enter a valid destination branch name.')
  const branch = await currentBranchName(repoPath)
  if (!branch) throw new Error('Check out a branch before publishing (HEAD is detached).')
  if (expectedBranch !== undefined && branch !== assertRevision(expectedBranch, 'source branch')) {
    throw new Error('The current branch changed. Close this dialog and review the new branch before pushing.')
  }
  if (!await resolveHeadSha(repoPath)) throw new Error('Create a commit before publishing this branch.')
  let upToDate = false
  try {
    const result = await runNetwork(repoPath, ['push', '--progress', ...(setTracking ? ['--set-upstream'] : []), remote, `refs/heads/${branch}:refs/heads/${targetBranch}`], ctx)
    if (result.code !== 0) throw new Error(friendlyPushError(result.stderr || result.stdout))
    upToDate = NOTHING_PUSHED_RE.test(result.stderr)
  } catch (err) {
    if (err instanceof GitCancelledError) return { outcome: 'cancelled' }
    throw err
  }
  // The explicit refspec names the destination Git accepted. A retained upstream may still be ahead
  // or behind, so the ordinary push's upstream-based check would report the wrong result here.
  return done(upToDate)
}

async function pushBranch(repoPath: string, force: boolean, ctx: RemoteOpContext): Promise<RemoteOpResult> {
  const branch = await currentBranchName(repoPath)
  if (!branch) throw new Error('Check out a branch before pushing (HEAD is detached).')
  const upstream = await runGit({
    cwd: repoPath,
    args: ['rev-parse', '--abbrev-ref', '--symbolic-full-name', '@{upstream}']
  })
  // A branch created here has no upstream yet: publish it and remember where it went.
  const target =
    upstream.code === 0 ? [] : ['--set-upstream', await defaultPushRemote(repoPath, branchNeedsRemote), `HEAD:refs/heads/${branch}`]
  const forceArgs = force ? ['--force-with-lease', '--force-if-includes'] : []
  let upToDate = false
  try {
    let result = await runNetwork(repoPath, ['push', '--progress', ...forceArgs, ...target], ctx)
    if (force && result.code !== 0 && /unknown option.*force-if-includes/i.test(result.stderr)) {
      result = await runNetwork(repoPath, ['push', '--progress', '--force-with-lease', ...target], ctx)
    }
    if (result.code !== 0) {
      const raw = result.stderr || result.stdout
      if (!force && REJECTED_RE.test(raw)) return { outcome: 'rejected', branch }
      throw new Error(friendlyPushError(raw, force))
    }
    upToDate = NOTHING_PUSHED_RE.test(result.stderr)
  } catch (err) {
    if (err instanceof GitCancelledError) return { outcome: 'cancelled' }
    throw err
  }
  await assertPushLanded(repoPath, branch)
  return done(upToDate)
}

/**
 * `git push` also exits 0 when it sent nothing ("Everything up-to-date"), e.g. when push.default sends the
 * branch to a ref other than its upstream. Commits the upstream still lacks afterwards did not land.
 */
async function assertPushLanded(repoPath: string, branch: string): Promise<void> {
  const remote = (await runGit({ cwd: repoPath, args: ['config', '--get', `branch.${branch}.remote`] })).stdout.trim()
  // A push refspec sends commits elsewhere on purpose (refs/for/<branch> for code review, say).
  const pushSpecs = remote
    ? (await runGit({ cwd: repoPath, args: ['config', '--get-all', `remote.${remote}.push`] })).stdout.trim()
    : ''
  if (pushSpecs) return
  const ahead = await runGit({ cwd: repoPath, args: ['rev-list', '--count', '@{upstream}..HEAD'] })
  const count = Number(ahead.stdout.trim())
  if (ahead.code !== 0 || !Number.isFinite(count) || count === 0) return
  throw new Error(
    `The push finished, but ${count} commit${count === 1 ? '' : 's'} on "${branch}" did not reach its upstream. ` +
      `Check where this branch pushes (push.default and remote.${remote || '<name>'}.push), then push again.`
  )
}

export async function checkoutRef(repoPath: string, ref: string): Promise<void> {
  // Trailing `--` forces `ref` to be a revision. Without it, a name that is not a ref but matches
  // a path makes Git restore those files and silently discard uncommitted changes.
  await gitOk(repoPath, ['checkout', assertRevision(ref), '--'])
}

export async function checkoutRemoteBranch(repoPath: string, remoteRef: string): Promise<void> {
  assertRevision(remoteRef, 'remote branch')
  const slash = remoteRef.indexOf('/')
  if (slash <= 0) throw new Error(`Invalid remote branch ref: ${remoteRef}`)
  const shortName = remoteRef.slice(slash + 1)
  const locals = await getBranches(repoPath)
  if (locals.some((b) => b.name === shortName)) {
    await checkoutRef(repoPath, shortName)
    return
  }
  await gitOk(repoPath, ['checkout', '--track', remoteRef])
}

/** Whether names that differ only in case are the same file here, as Git found when it made the repository. */
async function ignoresCase(repoPath: string): Promise<boolean> {
  const config = await runGit({ cwd: repoPath, args: ['config', '--type=bool', '--get', 'core.ignorecase'] })
  return config.stdout.trim() === 'true'
}

/** A branch at HEAD, or at `startPoint` (a commit picked in History). */
export async function createBranch(
  repoPath: string,
  name: string,
  doCheckout = true,
  startPoint?: string
): Promise<void> {
  assertRevision(name, 'branch name')
  const at = startPoint ? [assertRevision(startPoint, 'start point')] : []
  const names = (await getBranches(repoPath)).map((branch) => branch.name)
  const conflict = branchNameConflict(name, names, await ignoresCase(repoPath))
  if (conflict) throw new Error(conflict)
  if (doCheckout) await gitOk(repoPath, ['checkout', '-b', name, ...at])
  else await gitOk(repoPath, ['branch', name, ...at])
}

/**
 * Rename a local branch, checked out here, in another worktree or nowhere: Git moves its reflog, its tracking
 * configuration and the HEAD of whichever worktree has it. Nothing changes on a remote.
 */
export async function renameBranch(repoPath: string, name: string, newName: string): Promise<void> {
  assertRevision(name, 'branch name')
  // Checked as a full ref name: Git would expand `@` and `@{-1}` to other branches.
  const valid =
    !/^-|\0/.test(newName) &&
    newName !== '@' &&
    newName !== 'HEAD' &&
    (await runGit({ cwd: repoPath, args: ['check-ref-format', `refs/heads/${newName}`] })).code === 0
  if (!valid) throw new Error(`"${newName}" is not a valid branch name.`)
  const names = (await getBranches(repoPath)).map((branch) => branch.name)
  if (!names.includes(name)) throw new Error(`There is no branch "${name}" any more.`)
  if (newName === name) return
  const ignoreCase = await ignoresCase(repoPath)
  const conflict = branchNameConflict(newName, names.filter((other) => other !== name), ignoreCase)
  if (conflict) throw new Error(conflict)
  // Where case is ignored, Git finds the new name taken: by this very branch, so forcing overwrites nothing.
  const onlyCase = ignoreCase && newName.toLowerCase() === name.toLowerCase()
  const result = await runGit({ cwd: repoPath, args: ['branch', onlyCase ? '-M' : '-m', name, newName] })
  if (result.code === 0) return
  const rebasedAt = /is being rebased at (.+)/.exec(result.stderr)?.[1]?.trim()
  if (rebasedAt) {
    const where = samePath(rebasedAt, repoPath) ? '' : ` in the worktree at ${normalize(rebasedAt)}`
    throw new Error(`"${name}" is being rebased${where}. Finish or abort the rebase, then rename the branch.`)
  }
  throw new Error(result.stderr.trim() || `git branch failed (${result.code})`)
}

/** Push one tag to the default push remote, or delete it there. */
export async function pushTag(
  repoPath: string,
  name: string,
  remove: boolean,
  ctx: RemoteOpContext = {}
): Promise<RemoteOpResult> {
  assertRevision(name, 'tag name')
  const remote = await defaultPushRemote(repoPath, tagNeedsRemote(name, remove))
  const refspec = remove ? `:refs/tags/${name}` : `refs/tags/${name}:refs/tags/${name}`
  try {
    const result = await runNetwork(repoPath, ['push', '--progress', remote, refspec], ctx)
    if (result.code !== 0) {
      const raw = result.stderr || result.stdout
      if (/\[rejected\]|already exists/.test(raw)) {
        throw new Error(`The remote already has a different tag "${name}". Delete it there first, or pick another name.`)
      }
      throw new Error(raw.trim() || `git push failed (${result.code})`)
    }
  } catch (err) {
    if (err instanceof GitCancelledError) return { outcome: 'cancelled' }
    throw err
  }
  return { outcome: 'done' }
}

export async function mergeRef(repoPath: string, ref: string): Promise<{ conflicts: string[] }> {
  const result = await runGit({ cwd: repoPath, args: ['merge', '--no-edit', assertRevision(ref)] })
  if (result.code === 0) return { conflicts: [] }
  const conflicts = await listConflictFiles(repoPath)
  if (conflicts.length === 0) {
    throw new Error(result.stderr || result.stdout || `git merge failed (${result.code})`)
  }
  return { conflicts: conflicts.map((c) => c.path) }
}

async function rebaseResult(
  repoPath: string,
  result: { code: number; stderr: string; stdout: string }
): Promise<{ conflicts: string[] }> {
  if (result.code === 0) return { conflicts: [] }
  const conflicts = await listConflictFiles(repoPath)
  if (conflicts.length === 0) {
    throw new Error(result.stderr || result.stdout || `git rebase failed (${result.code})`)
  }
  return { conflicts: conflicts.map((c) => c.path) }
}

export async function rebaseOnto(repoPath: string, upstream: string): Promise<{ conflicts: string[] }> {
  assertRevision(upstream)
  await saveCommitRecovery(repoPath, `Before rebase onto ${upstream}`)
  const result = await runGit({ cwd: repoPath, args: ['rebase', assertRevision(upstream)] })
  return rebaseResult(repoPath, result)
}

/**
 * Continue or skip. Git asks for the message of the commit it stopped on, and nobody could see an editor: `true` keeps
 * it as it is (GIT_EDITOR goes over core.editor, and may be inherited from the shell that started the app). The
 * messages of commits edited in the app come from its own plan.
 */
async function rebaseStep(repoPath: string, step: 'continue' | 'skip'): Promise<RebaseStepResult> {
  const planned = await isPlannedRebase(repoPath)
  const result = planned
    ? await stepPlannedRebase(repoPath, step)
    : await runGit({ cwd: repoPath, args: ['rebase', `--${step}`], env: { GIT_EDITOR: 'true' } })
  const { conflicts } = await rebaseResult(repoPath, result)
  if (!planned || conflicts.length > 0) return { conflicts }
  return { conflicts, editedHead: (await resolveHeadSha(repoPath)) ?? undefined }
}

export async function rebaseContinue(repoPath: string): Promise<RebaseStepResult> {
  return rebaseStep(repoPath, 'continue')
}

export async function rebaseAbort(repoPath: string): Promise<void> {
  await gitOk(repoPath, ['rebase', '--abort'])
}

/** Drop the commit the rebase stopped on (e.g. it became empty after resolving) and continue. */
export async function rebaseSkip(repoPath: string): Promise<RebaseStepResult> {
  return rebaseStep(repoPath, 'skip')
}

export async function isMergeInProgress(repoPath: string): Promise<boolean> {
  const result = await runGit({ cwd: repoPath, args: ['rev-parse', '-q', '--verify', 'MERGE_HEAD'] })
  return result.code === 0
}

export async function mergeAbort(repoPath: string): Promise<void> {
  await gitOk(repoPath, ['merge', '--abort'])
}

export async function isRebaseInProgress(repoPath: string): Promise<boolean> {
  const mergePath = (await gitOk(repoPath, ['rev-parse', '--git-path', 'rebase-merge'])).trim()
  const applyPath = (await gitOk(repoPath, ['rev-parse', '--git-path', 'rebase-apply'])).trim()
  const resolve = (p: string): string => (isAbsolute(p) ? p : join(repoPath, p))
  return existsSync(resolve(mergePath)) || existsSync(resolve(applyPath))
}

export async function deleteBranch(repoPath: string, name: string, force = false): Promise<void> {
  assertRevision(name, 'branch name')
  const branches = await getBranches(repoPath)
  const current = branches.find((b) => b.current)
  if (current?.name === name) throw new Error('Cannot delete the current branch')
  const deleted = branches.find((branch) => branch.name === name)
  if (deleted?.sha) {
    await saveCommitRecovery(repoPath, `Before deleting branch ${name}`, deleted.sha)
  }
  await gitOk(repoPath, ['branch', force ? '-D' : '-d', name])
}
