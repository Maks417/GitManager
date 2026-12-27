import { createHash } from 'crypto'
import { collectTrackedNoise, NOISE_PATHSPECS, type TrackedNoise } from '@shared/watch-noise'
import { gitOk, runGit } from './shared'

/**
 * A hash of the repository's status, HEAD and refs, which changes whenever live updates would have reported
 * something. Compared on a timer when the operating system refuses more file watches.
 */
export async function getWatchFingerprint(repoPath: string): Promise<string> {
  const [status, refs] = await Promise.all([
    // Every new file, as the Changes list shows them: a file added inside a new folder changes the fingerprint too.
    // Capped like the Changes list's status, so a flood of new files cannot fill the worker's memory.
    runGit({
      cwd: repoPath,
      args: ['status', '--porcelain=v2', '--branch', '--untracked-files=all'],
      maxStdoutChars: 20_000_000
    }),
    runGit({ cwd: repoPath, args: ['for-each-ref', '--format=%(objectname) %(refname)'] })
  ])
  if (status.code !== 0) throw new Error(status.stderr.trim() || `git status failed (${status.code})`)
  // Saving a recovery backup changes nothing the app shows live.
  const shown = refs.stdout.split('\n').filter((line) => !line.includes(' refs/git-manager/')).join('\n')
  return createHash('sha1').update(status.stdout).update('\0').update(shown).digest('hex')
}

/** Tracked files the watcher would otherwise drop for their name (`node_modules/…`, `notes.bak`), from the index. */
export async function getTrackedNoise(repoPath: string): Promise<TrackedNoise> {
  const out = await gitOk(repoPath, ['ls-files', '-z', '--', ...NOISE_PATHSPECS])
  return collectTrackedNoise(out.split('\0').filter(Boolean))
}
