import { existsSync, readFileSync, writeFileSync } from 'fs'
import { join } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { RemoteOpResult } from '@shared/ipc'
import { explainError } from '../src/renderer/src/logic/git-error-hints'
import { fetchRemote, mergeRef } from '../src/git-worker/ops/branches'
import { applyPartial, getDiffHunks } from '../src/git-worker/ops/patch'
import { listStashes, stashPop, stashSave } from '../src/git-worker/ops/stash'
import { commit, restoreWorktree, stagePaths, unstagePaths } from '../src/git-worker/ops/status'
import { closeGitForQuit } from '../src/git-worker/quit-control'
import { gitRepoScheduler } from '../src/git-worker/scheduler-instance'
import { reopenWrites, runningWrites, writesFinished } from '../src/git-worker/write-tracker'
import { gatedRemote, type GatedRemote } from './helpers/gated-remote'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const REACHED = { timeout: 15_000 }

afterEach(() => reopenWrites())

const run = <T>(method: string, dir: string, job: () => Promise<T>): Promise<T> => gitRepoScheduler.schedule(method, [dir], job)
const sha = async (dir: string, rev: string): Promise<string> => (await git(dir, 'rev-parse', rev)).trim()

/** A repository whose fetch has started and waits at the remote. */
async function duringFetch(): Promise<{ dir: string; remote: GatedRemote; fetch: Promise<RemoteOpResult>; done: () => boolean }> {
  const dir = await initRepo(tempDir('gm-beside-'))
  await git(dir, 'config', 'core.autocrlf', 'false')
  const remote = await gatedRemote(dir, tempDir)
  let ended = false
  const fetch = run('fetchRemote', dir, () => fetchRemote(dir)).finally(() => (ended = true))
  // A test that fails before it awaits the fetch must not add an unhandled rejection.
  fetch.catch(() => undefined)
  await vi.waitFor(() => expect(remote.waiting()).toBe(true), REACHED)
  return { dir, remote, fetch, done: () => ended }
}

describe('while a fetch runs', () => {
  it('stages, unstages, discards, stashes, commits and amends; then the fetch brings its commit', async () => {
    const { dir, remote, fetch, done } = await duringFetch()
    const old = await sha(dir, 'origin/main')
    const file = join(dir, 'README.md')
    const write = (text: string): void => writeFileSync(file, text)

    write('# repo\nmine\n')
    await run('stagePaths', dir, () => stagePaths(dir, ['README.md']))
    await run('unstagePaths', dir, () => unstagePaths(dir, ['README.md']))
    const hunks = await run('getWorkingTreeDiff', dir, () => getDiffHunks(dir, 'README.md', 'unstaged'))
    await run('applyPartial', dir, () =>
      applyPartial(dir, {
        repoPath: dir, path: 'README.md', side: 'unstaged', action: 'stage',
        fingerprint: hunks!.fingerprint, selection: { hunk: 0 }
      })
    )
    const first = await run('commit', dir, () => commit(dir, 'Mine'))
    write('# repo\nmine\nstashed\n')
    await run('stashSave', dir, () => stashSave(dir))
    const [stash] = await run('listStashes', dir, () => listStashes(dir))
    await run('stashPop', dir, () => stashPop(dir, stash!.reflogSelector, stash!.sha))
    await run('restoreWorktree', dir, () => restoreWorktree(dir, ['README.md']))
    expect(readFileSync(file, 'utf8')).toBe('# repo\nmine\n')
    const amended = await run('commit', dir, () => commit(dir, 'Mine, amended', true))

    expect(done()).toBe(false)
    expect(await sha(dir, 'origin/main')).toBe(old)
    remote.open()
    expect(await fetch).toEqual({ outcome: 'done' })
    expect(await sha(dir, 'origin/main')).toBe(remote.newSha)
    expect(await sha(dir, 'HEAD')).toBe(amended)
    expect(amended).not.toBe(first)
    expect(await git(dir, 'log', '--format=%s', 'HEAD')).toBe('Mine, amended\nInitial commit\n')
    expect(await git(dir, 'status', '--porcelain')).toBe('')
    await git(dir, 'fsck', '--strict')
  }, 60_000)

  it('holds back a merge of the branch that is being fetched, which then takes the new commit', async () => {
    const { dir, remote, fetch } = await duringFetch()
    let seen = ''
    const merge = run('mergeRef', dir, async () => {
      seen = await sha(dir, 'origin/main')
      return mergeRef(dir, 'origin/main')
    })
    // A job that may run beside the fetch, sent before: the queue has been looked at when it ends.
    await run('getStatus', dir, () => git(dir, 'status'))
    remote.open()
    await Promise.all([fetch, merge])
    expect(seen).toBe(remote.newSha)
    expect(await sha(dir, 'HEAD')).toBe(remote.newSha)
  }, 60_000)

  it('says plainly that another Git holds the index, without waiting for the fetch', async () => {
    const { dir, remote, fetch, done } = await duringFetch()
    writeFileSync(join(dir, 'new.txt'), 'new\n')
    writeFileSync(join(dir, '.git', 'index.lock'), '')
    const error = await run('stagePaths', dir, () => stagePaths(dir, ['new.txt'])).then(() => null, (err: Error) => err)
    expect(done()).toBe(false)
    expect(explainError(error!.message).text).toMatch(/^Another Git process is working in this repository\./)
    remote.open()
    await fetch
  }, 60_000)

  it('quitting stops the fetch at once and waits for the commit beside it', async () => {
    const { dir, fetch } = await duringFetch()
    writeFileSync(
      join(dir, '.git', 'hooks', 'pre-commit'),
      '#!/bin/sh\necho x > "$(git rev-parse --git-dir)/hook-started"\nsleep 2\n',
      { mode: 0o755 }
    )
    writeFileSync(join(dir, 'new.txt'), 'new\n')
    await run('stagePaths', dir, () => stagePaths(dir, ['new.txt']))
    const committed = run('commit', dir, () => commit(dir, 'Last words'))
    await vi.waitFor(() => expect(existsSync(join(dir, '.git', 'hook-started'))).toBe(true), REACHED)

    expect(closeGitForQuit()).toEqual(['commit'])
    expect(await fetch).toEqual({ outcome: 'cancelled' })
    await writesFinished()
    expect(runningWrites()).toEqual([])
    expect(await sha(dir, 'HEAD')).toBe(await committed)
    expect(await git(dir, 'log', '-1', '--format=%s')).toBe('Last words\n')
  }, 60_000)
})
