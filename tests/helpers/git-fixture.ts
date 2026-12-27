import { mkdtempSync, rmSync, writeFileSync } from 'fs'
import { tmpdir } from 'os'
import { join } from 'path'
import { afterEach } from 'vitest'
import { runGit } from '../../src/git-worker/git-runner'

/** Returns a factory for temp directories that are removed after each test. */
export function trackTempDirs(): (prefix: string) => string {
  const dirs: string[] = []
  afterEach(() => {
    while (dirs.length) {
      const d = dirs.pop()
      if (!d) continue
      // On Windows a Git process that has just ended can still hold the folder for a while (EBUSY). A folder
      // left in the temp directory is no reason to fail the test that made it.
      try {
        rmSync(d, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 })
      } catch {
        // Left for the system's cleanup.
      }
    }
  })
  return (prefix) => {
    const dir = mkdtempSync(join(tmpdir(), prefix))
    dirs.push(dir)
    return dir
  }
}

/** Run git and fail loudly — unlike `runGit`, which resolves on a non-zero exit. */
export async function git(cwd: string, ...args: string[]): Promise<string> {
  const result = await runGit({ cwd, args })
  if (result.code !== 0) throw new Error(`git ${args.join(' ')} failed (${result.code}): ${result.stderr}`)
  return result.stdout
}

export async function initRepo(dir: string, opts: { initialCommit?: boolean } = {}): Promise<string> {
  await git(dir, 'init', '-b', 'main')
  await git(dir, 'config', 'user.email', 'test@example.com')
  await git(dir, 'config', 'user.name', 'Test User')
  if (opts.initialCommit !== false) {
    writeFileSync(join(dir, 'README.md'), '# repo\n')
    await git(dir, 'add', 'README.md')
    await git(dir, 'commit', '-m', 'Initial commit')
  }
  return dir
}

/**
 * Create many commits at once with `git fast-import`: `count` commits on `ref`, one second apart from
 * `startEpoch`. The first commit's parent is `from` (a commit id), or none. Returns the last commit's id.
 */
export async function importCommits(
  dir: string,
  opts: { ref: string; count: number; startEpoch: number; from?: string; subject?: (index: number) => string }
): Promise<string> {
  const lines: string[] = []
  for (let i = 0; i < opts.count; i++) {
    const message = opts.subject?.(i) ?? `${opts.ref.replace(/^refs\/heads\//, '')} ${i + 1}`
    lines.push(
      `commit ${opts.ref}`,
      `mark :${i + 1}`,
      `committer Test User <test@example.com> ${opts.startEpoch + i} +0000`,
      `data ${Buffer.byteLength(message)}`,
      message
    )
    if (i > 0) lines.push(`from :${i}`)
    else if (opts.from) lines.push(`from ${opts.from}`)
    lines.push('')
  }
  const result = await runGit({ cwd: dir, args: ['fast-import', '--quiet'], input: `${lines.join('\n')}\n` })
  if (result.code !== 0) throw new Error(`git fast-import failed (${result.code}): ${result.stderr}`)
  return (await git(dir, 'rev-parse', opts.ref)).trim()
}

/**
 * Commit `base`, then change files on a `theirs` branch and on `main`, and merge `theirs`
 * into `main`. Pass `null` to delete a file on that side. Returns once the merge has stopped.
 */
export async function mergeWithConflicts(
  dir: string,
  files: {
    base: Record<string, string | Buffer>
    theirs: Record<string, string | Buffer | null>
    ours: Record<string, string | Buffer | null>
  }
): Promise<void> {
  const write = async (changes: Record<string, string | Buffer | null>): Promise<void> => {
    for (const [name, content] of Object.entries(changes)) {
      if (content === null) await git(dir, 'rm', '-q', '--', name)
      else writeFileSync(join(dir, name), content)
    }
    await git(dir, 'add', '-A')
  }
  await write(files.base)
  await git(dir, 'commit', '-m', 'base')
  await git(dir, 'checkout', '-b', 'theirs')
  await write(files.theirs)
  await git(dir, 'commit', '-m', 'theirs')
  await git(dir, 'checkout', 'main')
  await write(files.ours)
  await git(dir, 'commit', '-m', 'ours')
  const merge = await runGit({ cwd: dir, args: ['merge', 'theirs'] })
  if (merge.code === 0) throw new Error('expected the merge to stop with conflicts')
}
