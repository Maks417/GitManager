import { EventEmitter } from 'events'
import { mkdirSync, writeFileSync, type FSWatcher } from 'fs'
import { join, resolve } from 'path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { getWatchFingerprint } from '../src/git-worker/operations'
import {
  getRepoWatchState,
  isWatchLimitError,
  startRepoWatch,
  stopRepoWatch,
  subscribeRepoWatch,
  subscribeRepoWatchState,
  watchLimitReason,
  type RepoWatchEvent,
  type RepoWatchState,
  type WatchFunction
} from '../src/main/repo-watcher'
import { git, initRepo, trackTempDirs } from './helpers/git-fixture'

const tempDir = trackTempDirs()
const sleep = (ms: number): Promise<void> => new Promise((r) => setTimeout(r, ms))
const REPO = resolve('/repos/limited')

const inotifyLimit = (): Error =>
  Object.assign(new Error('ENOSPC: System limit for number of file watchers reached, watch'), { code: 'ENOSPC' })
const tooManyFiles = (): Error => Object.assign(new Error('EMFILE: too many open files, watch'), { code: 'EMFILE' })

/** Stands in for an fs.FSWatcher that can report an error later. */
class FakeWatcher extends EventEmitter {
  closed = false
  close(): void {
    this.closed = true
  }
}

const refusing = (err: Error): WatchFunction => () => {
  throw err
}

function record(): { kinds: RepoWatchEvent['kind'][]; states: (RepoWatchState | null)[]; off: () => void } {
  const kinds: RepoWatchEvent['kind'][] = []
  const states: (RepoWatchState | null)[] = []
  const offEvents = subscribeRepoWatch((e) => kinds.push(e.kind))
  const offStates = subscribeRepoWatchState((s) => states.push(s))
  return {
    kinds,
    states,
    off: () => {
      offEvents()
      offStates()
    }
  }
}

afterEach(() => {
  stopRepoWatch()
})

describe('isWatchLimitError', () => {
  it('recognizes the inotify limit and too many open files, and nothing else', () => {
    expect(isWatchLimitError(inotifyLimit())).toBe(true)
    expect(isWatchLimitError(tooManyFiles())).toBe(true)
    expect(isWatchLimitError(new Error('ENOSPC: no space left on device'))).toBe(true)
    expect(isWatchLimitError(Object.assign(new Error('ENOENT: no such file'), { code: 'ENOENT' }))).toBe(false)
  })
})

describe('watchLimitReason', () => {
  it('tells Linux users which limit to raise, and others what else to try', () => {
    expect(watchLimitReason(inotifyLimit(), 'linux')).toMatch(/fs\.inotify\.max_user_watches=524288/)
    const elsewhere = watchLimitReason(tooManyFiles(), 'darwin')
    expect(elsewhere).toMatch(/every 5 seconds/)
    expect(elsewhere).not.toMatch(/inotify/)
  })
})

describe('startRepoWatch when the system refuses watches', () => {
  it('polls instead, and reports a changed fingerprint as git-meta', async () => {
    const seen = record()
    let fingerprint = 'one'
    try {
      startRepoWatch(REPO, {
        watchFn: refusing(inotifyLimit()),
        pollFingerprint: async () => fingerprint,
        pollIntervalMs: 40
      })
      expect(getRepoWatchState()).toMatchObject({ repoPath: REPO, mode: 'polling', reason: expect.any(String) })
      await sleep(150)
      expect(seen.kinds).toEqual([])
      fingerprint = 'two'
      await vi.waitFor(() => expect(seen.kinds).toEqual(['git-meta']), { timeout: 2000, interval: 20 })
    } finally {
      seen.off()
    }
  })

  it('moves a running watch to polling when it reaches the limit later', () => {
    const watcher = new FakeWatcher()
    startRepoWatch(REPO, {
      watchFn: () => watcher as unknown as FSWatcher,
      pollFingerprint: async () => 'same',
      pollIntervalMs: 40
    })
    expect(getRepoWatchState()?.mode).toBe('live')
    watcher.emit('error', tooManyFiles())
    expect(watcher.closed).toBe(true)
    expect(getRepoWatchState()?.mode).toBe('polling')
  })

  it('checks nothing while polling is paused', async () => {
    const fingerprint = vi.fn(async () => 'x')
    startRepoWatch(REPO, {
      watchFn: refusing(inotifyLimit()),
      pollFingerprint: fingerprint,
      shouldPoll: () => false,
      pollIntervalMs: 20
    })
    await sleep(120)
    expect(fingerprint).not.toHaveBeenCalled()
  })

  it('just stops when it has no way to poll', () => {
    startRepoWatch(REPO, { watchFn: refusing(inotifyLimit()) })
    expect(getRepoWatchState()).toBeNull()
  })

  it('announces a live watch, and clears the state when stopped', () => {
    const seen = record()
    try {
      startRepoWatch(REPO, { watchFn: () => new FakeWatcher() as unknown as FSWatcher })
      expect(seen.states.at(-1)).toEqual({ repoPath: REPO, mode: 'live', reason: null })
      stopRepoWatch()
      expect(seen.states.at(-1)).toBeNull()
    } finally {
      seen.off()
    }
  })
})

describe('startRepoWatch when a watch fails for another reason', () => {
  const eperm = (): Error => Object.assign(new Error('EPERM: operation not permitted, watch'), { code: 'EPERM' })
  const enoent = (): Error => Object.assign(new Error('ENOENT: no such file or directory, watch'), { code: 'ENOENT' })

  /** Hands out fake watchers, or throws what `refuse` returns. */
  function fakeWatches(refuse: () => Error | null = () => null): { opened: FakeWatcher[]; watchFn: WatchFunction } {
    const opened: FakeWatcher[] = []
    return {
      opened,
      watchFn: () => {
        const err = refuse()
        if (err) throw err
        const watcher = new FakeWatcher()
        opened.push(watcher)
        return watcher as unknown as FSWatcher
      }
    }
  }

  it('watches again when the folder was replaced, and reports what it may have missed', () => {
    const seen = record()
    const { opened, watchFn } = fakeWatches()
    try {
      startRepoWatch(REPO, { watchFn, pollFingerprint: async () => 'same' })
      opened[0]!.emit('error', eperm())
      expect(opened.map((watcher) => watcher.closed)).toEqual([true, false])
      expect(getRepoWatchState()?.mode).toBe('live')
      expect(seen.kinds).toEqual(['git-meta'])

      // It fails again right away: polled from here on.
      opened[1]!.emit('error', eperm())
      expect(opened).toHaveLength(2)
      expect(getRepoWatchState()?.mode).toBe('polling')
      expect(getRepoWatchState()?.reason).toMatch(/can no longer be watched/)
      expect(getRepoWatchState()?.reason).not.toMatch(/inotify|more files/)
    } finally {
      seen.off()
    }
  })

  it('polls when the first watch or watching again fails', async () => {
    startRepoWatch(REPO, { watchFn: refusing(enoent()), pollFingerprint: async () => 'same' })
    expect(getRepoWatchState()?.mode).toBe('polling')
    stopRepoWatch()

    const seen = record()
    let refuse: Error | null = null
    const { opened, watchFn } = fakeWatches(() => refuse)
    try {
      startRepoWatch(REPO, { watchFn, pollFingerprint: async () => 'same' })
      refuse = enoent()
      opened[0]!.emit('error', eperm())
      expect(getRepoWatchState()?.mode).toBe('polling')
      await vi.waitFor(() => expect(seen.kinds).toEqual(['git-meta']))
    } finally {
      seen.off()
    }
  })

  it('says so when the folder is gone, and watches it again once it is back', async () => {
    const seen = record()
    let gone = false
    const { opened, watchFn } = fakeWatches(() => (gone ? enoent() : null))
    try {
      startRepoWatch(REPO, {
        watchFn,
        pollFingerprint: async () => {
          if (gone) throw new Error(`Repository folder not found: ${REPO}`)
          return 'same'
        },
        pollIntervalMs: 20
      })
      gone = true
      opened[0]!.emit('error', eperm())
      await vi.waitFor(() => expect(getRepoWatchState()?.mode).toBe('stopped'))
      expect(getRepoWatchState()?.reason).toMatch(/folder of this repository cannot be found/)
      expect(seen.kinds).toEqual([])
      gone = false
      await vi.waitFor(() => expect(getRepoWatchState()?.mode).toBe('live'))
      expect(seen.kinds).toEqual(['git-meta'])
      expect(opened).toHaveLength(2)
    } finally {
      seen.off()
    }
  })

  it('reports a repository Git keeps failing to read, but not a single failure', async () => {
    const seen = record()
    let calls = 0
    try {
      // This folder exists, unlike REPO.
      startRepoWatch(tempDir('gm-unreadable-'), {
        watchFn: refusing(inotifyLimit()),
        pollFingerprint: async () => {
          calls++
          throw new Error('git status failed (128)')
        },
        pollIntervalMs: 20
      })
      await vi.waitFor(() => expect(getRepoWatchState()?.mode).toBe('stopped'))
      expect(calls).toBeGreaterThanOrEqual(3)
      expect(getRepoWatchState()?.reason).toMatch(/Git cannot read this repository/)
      expect(seen.states.map((state) => state?.mode)).toEqual(['polling', 'stopped'])
    } finally {
      seen.off()
    }
  })
})

describe('getWatchFingerprint', () => {
  it('changes with edits, commits and new branches, and only then', async () => {
    const repo = await initRepo(tempDir('gm-fingerprint-'))
    const first = await getWatchFingerprint(repo)
    expect(await getWatchFingerprint(repo)).toBe(first)

    writeFileSync(join(repo, 'README.md'), '# repo\nedited\n')
    const edited = await getWatchFingerprint(repo)
    expect(edited).not.toBe(first)

    await git(repo, 'commit', '-q', '-am', 'edit')
    const committed = await getWatchFingerprint(repo)
    expect(committed).not.toBe(edited)

    await git(repo, 'branch', 'side')
    const branched = await getWatchFingerprint(repo)
    expect(branched).not.toBe(committed)

    // New files count one by one, like the Changes list: a second file in a new folder is a change too.
    mkdirSync(join(repo, 'shots'))
    writeFileSync(join(repo, 'shots', 'dark.png'), 'dark')
    const oneNewFile = await getWatchFingerprint(repo)
    expect(oneNewFile).not.toBe(branched)
    writeFileSync(join(repo, 'shots', 'light.png'), 'light')
    expect(await getWatchFingerprint(repo)).not.toBe(oneNewFile)
  }, 30000)
})
