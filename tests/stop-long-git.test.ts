import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitCancelledError, runGit } from '../src/git-worker/git-runner'
import { fetchRemote } from '../src/git-worker/ops/branches'
import { limitFileList, loadHistory } from '../src/git-worker/ops/history'
import { stopLongGit } from '../src/git-worker/ops/stop-long'
import { gatedRemote } from './helpers/gated-remote'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()

/** Whether the process still exists (macOS and Linux). */
function isRunning(pid: number): boolean {
  try {
    process.kill(pid, 0)
    return true
  } catch {
    return false
  }
}

describe('stopLongGit', () => {
  afterEach(() => void vi.restoreAllMocks())

  it('leaves a command alone until it has run for five seconds', async () => {
    const dir = await initRepo(tempDir('gm-stop-age-'))
    const startedAt = Date.now()
    const clock = vi.spyOn(Date, 'now').mockReturnValue(startedAt)
    // Not awaited before the clock moves: whichever command it is, it is still running then.
    const outcome = runGit({ cwd: dir, args: ['status'] }).catch((err: unknown) => err)
    clock.mockReturnValue(startedAt + 4999)
    expect(await stopLongGit(dir)).toEqual({ stopped: false, removedLock: false })
    clock.mockReturnValue(startedAt + 5000)
    expect((await stopLongGit(dir)).stopped).toBe(true)
    expect(await outcome).toBeInstanceOf(GitCancelledError)
  })

  it('leaves a fetch alone, which has its own Cancel', async () => {
    const dir = await initRepo(tempDir('gm-stop-fetch-'))
    const remote = await gatedRemote(dir, tempDir)
    const fetch = fetchRemote(dir)
    await vi.waitFor(() => expect(remote.waiting()).toBe(true), { timeout: 25_000 })
    expect((await stopLongGit(dir, 0)).stopped).toBe(false)
    remote.open()
    expect(await fetch).toEqual({ outcome: 'done' })
  }, 60_000)

  it('stops a commit stuck in a hook and leaves no index lock', async () => {
    const dir = await initRepo(tempDir('gm-stop-'))
    const pidFile = join(dir, '.git', 'hook-sleep.pid')
    // Executable: Git skips a hook without the bit on Linux and macOS, and the commit would finish at once.
    writeFileSync(
      join(dir, '.git', 'hooks', 'pre-commit'),
      '#!/bin/sh\nsleep 60 &\necho $! > .git/hook-sleep.pid\nwait\n',
      { mode: 0o755 }
    )
    writeFileSync(join(dir, 'README.md'), '# changed\n')

    // `commit -a` locks the index before its hooks run.
    const commit = runGit({ cwd: dir, args: ['commit', '-a', '-m', 'stuck'] })
    const outcome = commit.then(
      () => 'finished',
      (err: unknown) => (err instanceof GitCancelledError ? 'cancelled' : String(err))
    )
    try {
      // The hook says when it is stuck, however long the machine takes to get there.
      const sleepPid = await vi.waitFor(
        () => {
          const text = readFileSync(pidFile, 'utf8')
          expect(text).toMatch(/^\d+\n$/)
          return Number(text)
        },
        { timeout: 25_000, interval: 25 }
      )
      expect(existsSync(join(dir, '.git', 'index.lock'))).toBe(true)

      const result = await stopLongGit(dir, 0)
      expect(result.stopped).toBe(true)
      expect(await outcome).toBe('cancelled')
      // Who removes the lock varies: Git itself on SIGTERM (Linux, macOS) or when its hook is killed first
      // (taskkill /T on Windows), else stopLongGit once Git has exited. None may be left either way.
      expect(existsSync(join(dir, '.git', 'index.lock'))).toBe(false)
      if (process.platform !== 'win32') {
        // The signal reaches the whole process group: the hook's `sleep` ends with Git instead of running on for
        // its minute. (Git for Windows' MSYS processes are outside taskkill's tree.)
        await vi.waitFor(() => expect(isRunning(sleepPid)).toBe(false), { timeout: 10_000 })
      }
      // The repository works again.
      await git(dir, 'status')
    } finally {
      await stopLongGit(dir, 0)
      await outcome
    }
  }, 60_000)
})

describe('limitFileList', () => {
  it('says how many files were left out, only when some were', () => {
    expect(limitFileList([1, 2], 3)).toEqual({ files: [1, 2] })
    expect(limitFileList([1, 2, 3, 4], 3)).toEqual({ files: [1, 2, 3], omittedFiles: 1 })
  })
})

describe('commit message encoding', () => {
  it('reads messages as UTF-8 even with a legacy i18n.logOutputEncoding', async () => {
    const dir = await initRepo(tempDir('gm-enc-'))
    await git(dir, 'commit', '--allow-empty', '-m', 'Привет, café')
    await git(dir, 'config', 'i18n.logOutputEncoding', 'ISO-8859-1')
    const page = await loadHistory({ repoPath: dir, limit: 5 })
    expect(page.commits[0]!.subject).toBe('Привет, café')
  }, 30000)
})
