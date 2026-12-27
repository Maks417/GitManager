import { randomUUID } from 'crypto'
import { existsSync } from 'fs'
import { copyFile, mkdtemp, rm } from 'fs/promises'
import { tmpdir } from 'os'
import { join } from 'path'
import type { RecoveryEntry, RecoveryPage, RecoveryPageRequest } from '@shared/ipc'
import { RECOVERY_KEEP_COUNT, RECOVERY_KEEP_DAYS, RECOVERY_PAGE_SIZE } from '@shared/recovery-limits'
import { assertSha } from './guards'
import { getGitDirs, gitOk, resolveHeadSha, runGit } from './shared'
import { chunkPaths } from './status'

const PREFIX = 'refs/git-manager/recovery/'
const SAVED_REF = /^refs\/git-manager\/recovery\/(\d{13})-(commit|worktree|stash)-[0-9a-f-]{36}$/

/** A pass over the saved backups runs on the first save in a repository, then once per this many saves. */
export const RECOVERY_PRUNE_EVERY = 20

/** Saves since the last pass, by repository. */
const savesSincePrune = new Map<string, number>()

/** Snapshots are commits of the app's own, also where the user has not set a name and email yet. */
const IDENTITY = ['-c', 'user.name=Git Manager', '-c', 'user.email=recovery@git-manager.local']

/**
 * The backups to delete: older than RECOVERY_KEEP_DAYS, or beyond the newest RECOVERY_KEEP_COUNT. Both follow
 * from the time each ref's name starts with. Refs the app did not name itself are never chosen.
 */
export function expiredRecoveryRefs(refs: string[], now: number): string[] {
  const oldest = now - RECOVERY_KEEP_DAYS * 24 * 60 * 60 * 1000
  const saved = refs.filter((ref) => SAVED_REF.test(ref)).sort().reverse()
  return saved.filter((ref, index) => index >= RECOVERY_KEEP_COUNT || Number(SAVED_REF.exec(ref)?.[1]) < oldest)
}

/** Deletes the backups past the limits; their objects go with Git's next garbage collection. */
export async function pruneRecovery(repoPath: string, now = Date.now()): Promise<void> {
  const refs = (await gitOk(repoPath, ['for-each-ref', '--format=%(refname)', PREFIX])).split(/\r?\n/)
  const expired = expiredRecoveryRefs(refs, now)
  if (expired.length === 0) return
  const result = await runGit({
    cwd: repoPath,
    args: ['update-ref', '--stdin'],
    input: expired.map((ref) => `delete ${ref}\n`).join('')
  })
  if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not remove old recovery backups.')
}

async function saveRef(repoPath: string, sha: string, kind: RecoveryEntry['kind'], label: string): Promise<void> {
  const ref = `${PREFIX}${Date.now()}-${kind}-${randomUUID()}`
  await gitOk(repoPath, ['update-ref', '--create-reflog', '-m', label.replace(/[\r\n]/g, ' '), ref, assertSha(sha)])
  const saves = savesSincePrune.get(repoPath)
  if (saves !== undefined && saves + 1 < RECOVERY_PRUNE_EVERY) {
    savesSincePrune.set(repoPath, saves + 1)
    return
  }
  savesSincePrune.set(repoPath, 0)
  // The new backup is in place, so leftover old ones are no reason to refuse the operation it is for.
  await pruneRecovery(repoPath).catch(() => undefined)
}

/** Keep the old commit reachable even after its branch/reflog disappears. */
export async function saveCommitRecovery(repoPath: string, label: string, sha?: string): Promise<void> {
  const commit = sha ?? await resolveHeadSha(repoPath)
  if (commit) await saveRef(repoPath, commit, 'commit', label)
}

/** Keep a stash that is about to be dropped, untracked files included (they are its third parent). */
export async function saveStashRecovery(repoPath: string, sha: string): Promise<void> {
  const out = await gitOk(repoPath, [
    'log', '-1', '--date=format:%Y-%m-%d %H:%M', '--format=%cd%x00%s', assertSha(sha), '--'
  ])
  const [date, message = ''] = out.trim().split('\0')
  await saveRef(repoPath, sha, 'stash', `Dropped stash: ${message || '(stash)'} (stashed ${date})`)
}

type PrivateGit = (args: string[], input?: string) => Promise<string>

/**
 * Runs Git against an index file of its own, so that building a snapshot never touches the real index or its
 * lock. The file lies in the system's temp folder: one in the git directory would wake the repository watcher.
 */
async function withPrivateIndex<T>(repoPath: string, build: (run: PrivateGit, index: string) => Promise<T>): Promise<T> {
  const dir = await mkdtemp(join(tmpdir(), 'git-manager-recovery-'))
  const index = join(dir, 'index')
  try {
    return await build(async (args, input) => {
      const result = await runGit({ cwd: repoPath, args: [...IDENTITY, ...args], env: { GIT_INDEX_FILE: index }, input })
      if (result.code !== 0) throw new Error(result.stderr.trim() || 'Could not save the recovery snapshot.')
      return result.stdout.trim()
    }, index)
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 3 }).catch(() => undefined)
  }
}

interface StagedChange {
  status: string
  mode: string
  sha: string
  path: string
}

/** Staged changes of these paths against HEAD, without rename detection. */
async function stagedChanges(repoPath: string, head: string, paths: string[]): Promise<StagedChange[]> {
  const changes: StagedChange[] = []
  for (const chunk of chunkPaths(paths)) {
    const out = await gitOk(repoPath, [
      '--literal-pathspecs', 'diff-index', '--cached', '--no-renames', '-z', head, '--', ...chunk
    ])
    // `:<old mode> <new mode> <old sha> <new sha> <status>`, then the path as a record of its own.
    const records = out.split('\0')
    for (let i = 0; i + 1 < records.length; i += 2) {
      const [, mode = '', , sha = '', status = ''] = records[i]!.split(' ')
      changes.push({ status, mode, sha, path: records[i + 1]! })
    }
  }
  return changes
}

/** Files under these paths whose work-tree content may differ from HEAD: the question `git stash create` asks. */
async function changedFiles(repoPath: string, head: string, paths: string[]): Promise<string[]> {
  const files: string[] = []
  for (const chunk of chunkPaths(paths)) {
    const out = await gitOk(repoPath, [
      '--literal-pathspecs', 'diff-index', '--name-only', '--no-renames', '-z', head, '--', ...chunk
    ])
    files.push(...out.split('\0').filter(Boolean))
  }
  return files
}

/** Where staged renames onto these files came from, so that restoring one does not leave the old file behind. */
async function renameSources(repoPath: string, head: string, added: Set<string>): Promise<string[]> {
  const out = await gitOk(repoPath, ['diff-index', '--cached', '-M', '--diff-filter=R', '-z', head])
  const records = out.split('\0')
  const sources: string[] = []
  for (let i = 0; i + 2 < records.length; i += 3) if (added.has(records[i + 2]!)) sources.push(records[i + 1]!)
  return sources
}

/**
 * A snapshot of just these paths, in the shape of `git stash create`: a commit of the work tree whose parents are
 * HEAD and a commit of the index. Both start from HEAD's files, so nothing else in the repository is read, hashed
 * or kept. Returns false when a path has unresolved conflicts, which such a snapshot cannot hold.
 */
async function savePathsRecovery(repoPath: string, head: string, label: string, paths: string[]): Promise<boolean> {
  const [staged, changed, headTree] = await Promise.all([
    stagedChanges(repoPath, head, paths),
    changedFiles(repoPath, head, paths),
    gitOk(repoPath, ['rev-parse', '--verify', `${head}^{tree}`]).then((out) => out.trim())
  ])
  if (staged.some((change) => change.status === 'U')) return false
  if (staged.length === 0 && changed.length === 0) return true

  const added = new Set(staged.filter((change) => change.status === 'A').map((change) => change.path))
  const gone = [
    ...staged.filter((change) => change.status === 'D').map((change) => change.path),
    ...(added.size > 0 ? await renameSources(repoPath, head, added) : [])
  ]
  const entries = [
    ...gone.map((path) => `0 ${'0'.repeat(head.length)}\t${path}\0`),
    ...staged.filter((change) => change.status !== 'D').map((change) => `${change.mode} ${change.sha}\t${change.path}\0`)
  ]

  const snapshot = await withPrivateIndex(repoPath, async (run) => {
    await run(['read-tree', head])
    let indexTree = headTree
    if (entries.length > 0) {
      await run(['update-index', '-z', '--index-info'], entries.join(''))
      indexTree = await run(['write-tree'])
    }
    let tree = indexTree
    if (changed.length > 0) {
      await run(['update-index', '-z', '--add', '--remove', '--stdin'], changed.map((path) => `${path}\0`).join(''))
      tree = await run(['write-tree'])
    }
    // Only timestamps differed: there is nothing to bring back.
    if (indexTree === headTree && tree === headTree) return null
    const indexCommit = await run(['commit-tree', indexTree, '-p', head, '-m', label])
    return run(['commit-tree', tree, '-p', head, '-p', indexCommit, '-m', label])
  })
  if (snapshot) await saveRef(repoPath, snapshot, 'worktree', label)
  return true
}

/**
 * Stash-shaped snapshot without changing the index, work tree or user's stash list. With `paths`, it holds only
 * the tracked changes of those files and folders; without, every tracked change in the repository.
 */
export async function saveWorktreeRecovery(repoPath: string, label: string, paths?: string[]): Promise<void> {
  const head = await resolveHeadSha(repoPath)
  if (!head) {
    throw new Error('Create the first commit before discarding tracked edits so a recovery backup can be saved. To discard a new staged file, unstage it first and move it to the Trash from Changes.')
  }
  if (paths && await savePathsRecovery(repoPath, head, label, paths)) return
  const unmerged = await gitOk(repoPath, ['ls-files', '-u', '-z'])
  if (unmerged) {
    // stash create refuses an unmerged index. Use a private index to preserve file content and
    // every ordinary staged entry; unresolved stages are represented by HEAD in the saved index.
    const conflicted = [...new Set(unmerged.split('\0').filter(Boolean).map((record) => record.slice(record.indexOf('\t') + 1)))]
    const { gitDir } = await getGitDirs(repoPath)
    const snapshot = await withPrivateIndex(repoPath, async (run, index) => {
      await copyFile(join(gitDir, 'index'), index)
      for (const path of conflicted) await run(['--literal-pathspecs', 'reset', '-q', head, '--', path])
      const indexTree = await run(['write-tree'])
      const indexCommit = await run(['commit-tree', indexTree, '-p', head, '-m', label])
      await run(['add', '-u', '--', '.'])
      const tree = await run(['write-tree'])
      return run(['commit-tree', tree, '-p', head, '-p', indexCommit, '-m', label])
    })
    await saveRef(repoPath, snapshot, 'worktree', `${label} (unresolved index stages excluded)`)
    return
  }
  const sha = (await gitOk(repoPath, [...IDENTITY, 'stash', 'create', label])).trim()
  if (sha) await saveRef(repoPath, sha, 'worktree', label)
}

/**
 * The labels of these backups, by ref: the reflog message each was saved with, all read by one Git process. A ref
 * without a reflog is skipped by Git and simply has no label here.
 */
async function readLabels(repoPath: string, refs: string[]): Promise<Map<string, string>> {
  const labels = new Map<string, string>()
  if (refs.length === 0) return labels
  const log = await runGit({
    cwd: repoPath,
    args: ['log', '-g', '--stdin', '--no-show-signature', '--format=%gD%x00%gs'],
    input: refs.map((ref) => `${ref}\n`).join('')
  })
  // A backup without its label is still worth listing.
  if (log.code !== 0) return labels
  for (const line of log.stdout.split(/\r?\n/)) {
    const [selector = '', label = ''] = line.split('\0')
    const ref = selector.replace(/@\{[^}]*\}$/, '')
    if (label && !labels.has(ref)) labels.set(ref, label)
  }
  return labels
}

/** One page of saved backups, newest first. The first page also brings the recent HEAD history. */
export async function getRecoveryEntries(
  repoPath: string,
  { before, limit = RECOVERY_PAGE_SIZE }: RecoveryPageRequest = {}
): Promise<RecoveryPage> {
  const refs = (await gitOk(repoPath, [
    'for-each-ref', '--sort=-refname', '--format=%(refname)%00%(objectname)', PREFIX
  ])).split(/\r?\n/).flatMap((line) => {
    const [id = '', sha = ''] = line.split('\0')
    const match = SAVED_REF.exec(id)
    // The cursor is a name, not a position: backups added or removed meanwhile do not shift the next page.
    return match && (before === undefined || id < before) ? [{ id, sha, match }] : []
  })
  const page = refs.slice(0, limit)
  const labels = await readLabels(repoPath, page.map((ref) => ref.id))
  const saved = page.map(({ id, sha, match }): RecoveryEntry => ({
    id,
    sha,
    kind: match[2] as RecoveryEntry['kind'],
    label: labels.get(id) ?? 'Saved backup',
    createdAt: new Date(Number(match[1])).toISOString(),
    saved: true
  }))
  const nextCursor = refs.length > page.length ? page[page.length - 1]!.id : null
  if (before !== undefined) return { saved, recent: [], nextCursor }

  const log = await runGit({ cwd: repoPath, args: ['reflog', 'show', '-100', '--date=iso-strict', '--format=%H%x00%gD%x00%gs', 'HEAD'] })
  const recent: RecoveryEntry[] = log.code === 0 ? log.stdout.trim().split(/\r?\n/).filter(Boolean).map((line) => {
    const [sha = '', selector = '', label = ''] = line.split('\0')
    return { id: selector, sha, kind: 'commit', label, createdAt: /@\{(.+)\}$/.exec(selector)?.[1] ?? '', saved: false }
  }) : []
  return { saved, recent, nextCursor }
}

function assertSavedRef(id: string): RegExpExecArray {
  const match = SAVED_REF.exec(id)
  if (!match) throw new Error('This is not a Git Manager recovery backup.')
  return match
}

/** Refuse to replace current work: restoration requires a clean index and work tree. */
export async function restoreRecovery(repoPath: string, id: string): Promise<void> {
  const kind = assertSavedRef(id)[2]
  if (kind === 'commit') throw new Error('Recover this commit by creating a branch at it.')
  const { gitDir } = await getGitDirs(repoPath)
  if (['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD', 'rebase-merge', 'rebase-apply'].some((name) => existsSync(join(gitDir, name)))) {
    throw new Error('Finish or abort the operation in progress before restoring a backup.')
  }
  const isDirty = async (): Promise<boolean> =>
    // Changed files inside a submodule are not this repository's, and applying a backup does not touch them.
    Boolean((await gitOk(repoPath, ['status', '--porcelain=v2', '--untracked-files=all', '--ignore-submodules=dirty'])).trim())
  if (await isDirty()) throw new Error('Commit or stash your current changes, including untracked files, before restoring a backup.')
  const sha = assertSha((await gitOk(repoPath, ['rev-parse', '--verify', id])).trim())
  try {
    await gitOk(repoPath, ['stash', 'apply', '--index', sha])
  } catch (err) {
    // Git refuses the whole apply when the staged part does not fit the current branch. A stash often comes
    // from an older commit, so fall back to a plain apply, as Apply in the stash list does.
    if (kind !== 'stash' || (await isDirty())) throw err
    await gitOk(repoPath, ['stash', 'apply', sha])
  }
}

export async function deleteRecovery(repoPath: string, id: string): Promise<void> {
  assertSavedRef(id)
  await gitOk(repoPath, ['update-ref', '-d', id])
}
