import { assertSha, assertStashRef } from './guards'
import { saveStashRecovery } from './recovery'
import { gitOk, resolveHeadSha, runGit } from './shared'

const STALE_STASH_MESSAGE = 'The stash list has changed. It was refreshed — try again.'

export async function stashSave(repoPath: string, message?: string): Promise<void> {
  const head = await resolveHeadSha(repoPath)
  if (!head) {
    throw new Error('Cannot stash before the first commit. Commit your files first, then stash.')
  }
  const args = ['stash', 'push', '-u']
  if (message) args.push('-m', message)
  await gitOk(repoPath, args)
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
