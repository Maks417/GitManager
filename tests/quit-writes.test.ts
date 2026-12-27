import { existsSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { GitCancelledError, runGit } from '../src/git-worker/git-runner'
import { checkoutRef, pullRemote } from '../src/git-worker/ops/branches'
import { closeGitForQuit } from '../src/git-worker/quit-control'
import { createRepoScheduler } from '../src/git-worker/repo-scheduler'
import { gitRepoScheduler } from '../src/git-worker/scheduler-instance'
import { reopenWrites, runningWrites, writesFinished } from '../src/git-worker/write-tracker'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()

/** A Git command that runs longer than the test waits for it, unless it is stopped. */
function slowGit(dir: string, started: string): Promise<unknown> {
  return runGit({ cwd: dir, args: ['-c', `alias.wait=!echo x > ${started} && cd / && sleep 15`, 'wait'] })
}

afterEach(() => {
  reopenWrites()
})

describe('writes while quitting', () => {
  it('reports a running mutation and says when it ends', async () => {
    const scheduler = createRepoScheduler()
    let end = (): void => undefined
    const commit = scheduler.schedule('commit', ['C:/repo', 'msg'], () => new Promise<void>((resolve) => (end = resolve)))
    await vi.waitFor(() => expect(runningWrites()).toEqual(['commit']))

    let idle = false
    const finished = writesFinished().then(() => (idle = true))
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(idle).toBe(false)
    end()
    await Promise.all([commit, finished])
    expect(runningWrites()).toEqual([])
  })

  it('does not count reads, transfers or clones', async () => {
    const scheduler = createRepoScheduler()
    const seen = async (): Promise<string[]> => runningWrites()
    expect(await scheduler.schedule('getStatus', ['C:/repo'], seen)).toEqual([])
    expect(await scheduler.schedule('fetchRemote', ['C:/repo'], seen)).toEqual([])
    expect(await scheduler.schedule('cloneRepository', ['url', 'C:/repo'], seen)).toEqual([])
  })

  it('stops everything but a checkout, which finishes with its hook', async () => {
    const dir = await initRepo(tempDir('gm-quit-'))
    const other = await initRepo(tempDir('gm-quit-other-'))
    await git(dir, 'branch', 'next')
    writeFileSync(
      join(dir, '.git', 'hooks', 'post-checkout'),
      '#!/bin/sh\necho x > "$(git rev-parse --git-dir)/hook-started"\nsleep 5\necho x > "$(git rev-parse --git-dir)/hook-done"\n',
      { mode: 0o755 }
    )

    const checkout = gitRepoScheduler.schedule('checkoutRef', [dir, 'next'], () => checkoutRef(dir, 'next'))
    await vi.waitFor(() => expect(existsSync(join(dir, '.git', 'hook-started'))).toBe(true), { timeout: 20_000 })
    const stopped = [
      gitRepoScheduler.schedule('getStatus', [other], () => slowGit(other, 'read-started')),
      gitRepoScheduler.schedule('fetchRemote', [other], () => slowGit(other, 'fetch-started')),
      // Waits behind the checkout.
      gitRepoScheduler.schedule('commit', [dir, 'msg'], () => undefined)
    ].map((job) => expect(job).rejects.toBeInstanceOf(GitCancelledError))
    await vi.waitFor(
      () => expect(['read-started', 'fetch-started'].every((name) => existsSync(join(other, name)))).toBe(true),
      { timeout: 20_000 }
    )

    expect(closeGitForQuit()).toEqual(['checkoutRef'])
    await expect(gitRepoScheduler.schedule('commit', [other, 'msg'], () => undefined)).rejects.toThrow(
      'Git Manager is closing.'
    )
    await writesFinished()
    await checkout
    expect(existsSync(join(dir, '.git', 'hook-done'))).toBe(true)
    expect((await git(dir, 'symbolic-ref', '--short', 'HEAD')).trim()).toBe('next')
    await Promise.all(stopped)
  }, 40_000)

  it('counts a pull only while it updates the files, and starts no update once quitting', async () => {
    const dir = await initRepo(tempDir('gm-quit-pull-'))
    const branch = (await git(dir, 'symbolic-ref', '--short', 'HEAD')).trim()
    // An upstream in the same repository: the pull goes straight to its merge step.
    await git(dir, 'checkout', '-b', 'topic')
    await git(dir, 'branch', '--set-upstream-to', branch)
    await git(dir, 'branch', '-f', branch, (await git(dir, 'commit-tree', '-p', 'HEAD', '-m', 'ahead', 'HEAD^{tree}')).trim())
    writeFileSync(join(dir, '.git', 'hooks', 'post-merge'), '#!/bin/sh\nsleep 1\n', { mode: 0o755 })

    const pull = pullRemote(dir)
    await vi.waitFor(() => expect(runningWrites()).toEqual(['pullRemote']), { timeout: 20_000 })
    expect(closeGitForQuit()).toEqual(['pullRemote'])
    expect(await pull).toEqual({ outcome: 'done' })
    expect(runningWrites()).toEqual([])

    await expect(pullRemote(dir)).rejects.toBeInstanceOf(GitCancelledError)
  }, 30_000)
})
