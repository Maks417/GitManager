import type { DiffResult, StashFile, StashFileDiffRequest, StashFiles, StashOptions } from '@shared/ipc'
import { assertSha, assertStashRef } from './guards'
import { getTreeFileDiff, limitFileList, parseNameStatusZ } from './history'
import { saveStashRecovery } from './recovery'
import { gitOk, resolveHeadSha, runGit } from './shared'

const STALE_STASH_MESSAGE = 'The stash list has changed. It was refreshed — try again.'

/** Files listed for one stash: its dialog renders every row. */
const MAX_STASH_FILES = 5000

export async function stashSave(repoPath: string, message?: string, options: StashOptions = {}): Promise<void> {
  const head = await resolveHeadSha(repoPath)
  if (!head) {
    throw new Error('Cannot stash before the first commit. Commit your files first, then stash.')
  }
  const { includeUntracked = true, keepStaged = false } = options
  // Said outright, so that `stash.*` and `status.*` settings do not decide.
  const args = ['stash', 'push', includeUntracked ? '--include-untracked' : '--no-include-untracked']
  if (keepStaged) args.push('--keep-index')
  const subject = message?.replace(/\s*[\r\n]+\s*/g, ' ').trim()
  if (subject) args.push('-m', subject)
  const out = await gitOk(repoPath, args)
  // Git reports success here (its messages are in English: the runner sets LC_ALL=C).
  if (out.includes('No local changes to save')) {
    throw new Error(
      includeUntracked ? 'Nothing was stashed: there are no changes to save.' : 'Nothing was stashed: only untracked files changed. Include them to stash them.'
    )
  }
}

export async function listStashes(repoPath: string): Promise<
  Array<{ index: number; sha: string; message: string; reflogSelector: string }>
> {
  const result = await runGit({
    cwd: repoPath,
    args: ['stash', 'list', '--format=%gd%x00%H%x00%s']
  })
  if (result.code !== 0) {
    throw new Error(result.stderr || result.stdout || `git stash list failed (${result.code})`)
  }
  const entries: Array<{ index: number; sha: string; message: string; reflogSelector: string }> = []
  for (const line of result.stdout.split('\n')) {
    if (!line.trim()) continue
    const [sel, sha, message = ''] = line.split('\0')
    const m = sel?.match(/stash@\{(\d+)\}/)
    if (!m || !sel || !sha) continue
    entries.push({
      index: Number(m[1]),
      sha,
      message: message.trim() || '(stash)',
      reflogSelector: sel.trim()
    })
  }
  return entries
}

/**
 * `stash@{n}` is only a position: a stash pushed or dropped elsewhere since the list was shown moves the
 * others. Returns the ref only while it still names the stash the user picked.
 */
async function currentStashRef(repoPath: string, ref: string, sha: string): Promise<string> {
  assertStashRef(ref)
  assertSha(sha)
  const result = await runGit({ cwd: repoPath, args: ['rev-parse', '--verify', '--quiet', ref] })
  if (result.code !== 0 || result.stdout.trim() !== sha) throw new Error(STALE_STASH_MESSAGE)
  return ref
}

/** The commits a stash is made of: the HEAD it was made on, and its untracked files when it has any. */
async function stashParents(repoPath: string, sha: string): Promise<{ base: string; untracked: string | null }> {
  const out = await gitOk(repoPath, ['rev-list', '--parents', '-n', '1', sha])
  const [, base, index, untracked = null] = out.trim().split(/\s+/)
  if (!base || !index) throw new Error('This entry is not a stash Git Manager can read.')
  return { base, untracked }
}

/**
 * What `git stash show --include-untracked` lists: the work tree the stash holds against the commit it was made
 * on, then the untracked files. Read by commit id, so a stash pushed meanwhile cannot mix in.
 */
export async function getStashFiles(repoPath: string, ref: string, sha: string): Promise<StashFiles> {
  await currentStashRef(repoPath, ref, sha)
  const { base, untracked } = await stashParents(repoPath, sha)
  const tracked = await gitOk(repoPath, [
    'diff-tree', '-r', '-M', '-z', '--name-status', '--no-ext-diff', '--no-textconv', base, sha, '--'
  ])
  const files: StashFile[] = parseNameStatusZ(tracked)
  if (untracked) {
    const names = await gitOk(repoPath, ['ls-tree', '-r', '-z', '--name-only', '--full-tree', untracked])
    for (const path of names.split('\0')) if (path) files.push({ path, status: 'added', untracked: true })
  }
  return limitFileList(files, MAX_STASH_FILES)
}

export async function getStashFileDiff(repoPath: string, request: StashFileDiffRequest): Promise<DiffResult> {
  await currentStashRef(repoPath, request.ref, request.sha)
  const { base, untracked } = await stashParents(repoPath, request.sha)
  if (!request.untracked) return getTreeFileDiff(repoPath, base, request.sha, request.path, request.oldPath)
  if (!untracked) throw new Error('This stash has no untracked files.')
  return getTreeFileDiff(repoPath, null, untracked, request.path)
}

export async function stashApply(repoPath: string, ref: string, sha: string): Promise<void> {
  await gitOk(repoPath, ['stash', 'apply', await currentStashRef(repoPath, ref, sha)])
}

/** No recovery backup: Git drops the entry only once its changes are in the work tree. */
export async function stashPop(repoPath: string, ref: string, sha: string): Promise<void> {
  await gitOk(repoPath, ['stash', 'pop', await currentStashRef(repoPath, ref, sha)])
}

export async function stashDrop(repoPath: string, ref: string, sha: string): Promise<void> {
  const current = await currentStashRef(repoPath, ref, sha)
  await saveStashRecovery(repoPath, sha)
  await gitOk(repoPath, ['stash', 'drop', current])
}
