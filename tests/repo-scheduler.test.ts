import { describe, expect, it, vi } from 'vitest'
import {
  createRepoScheduler,
  extractRepoPath,
  GIT_METHOD_META,
  GitCancelledError,
  MAY_RUN_BESIDE,
  writesRepository,
  type GitLane
} from '../src/git-worker/repo-scheduler'
import { GitCancelledError as RunnerGitCancelledError } from '../src/git-worker/git-runner'

function deferred<T>(): {
  promise: Promise<T>
  resolve: (value: T) => void
  reject: (err: unknown) => void
} {
  let resolve!: (value: T) => void
  let reject!: (err: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

async function flush(): Promise<void> {
  await Promise.resolve()
  await Promise.resolve()
}

describe('createRepoScheduler', () => {
  it('extracts repository paths for clone and enclosing-worktree operations', () => {
    expect(extractRepoPath('cloneRepository', ['https://example.test/repo.git', 'C:/target'])).toBe(
      'C:/target'
    )
    expect(extractRepoPath('getEnclosingWorkTree', ['C:/repo/subdir'])).toBe('C:/repo/subdir')
    expect(GIT_METHOD_META.getEnclosingWorkTree.repoArgIndex).toBe(0)
  })

  it('uses the git runner cancellation type for queued work', () => {
    expect(GitCancelledError).toBe(RunnerGitCancelledError)
  })

  it('limits concurrent reads per repository', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 2 })
    let active = 0
    let maxActive = 0
    const gates = [deferred<void>(), deferred<void>(), deferred<void>()]

    const jobs = gates.map((gate, index) =>
      scheduler.schedule('getStatus', ['C:/repo'], async () => {
        active++
        maxActive = Math.max(maxActive, active)
        await gate.promise
        active--
        return index
      })
    )

    await flush()
    expect(maxActive).toBe(2)
    gates[0]!.resolve()
    gates[1]!.resolve()
    gates[2]!.resolve()
    await Promise.all(jobs)
    expect(maxActive).toBe(2)
  })

  it('runs mutations exclusively and ahead of background reads', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 2 })
    const order: string[] = []
    const mutateGate = deferred<void>()

    const mutate = scheduler.schedule('checkoutRef', ['C:/repo', 'main'], async () => {
      order.push('mutate-start')
      await mutateGate.promise
      order.push('mutate-end')
    })
    const background = scheduler.schedule('getStatus', ['C:/repo'], async () => {
      order.push('status')
    })
    const network = scheduler.schedule('fetchRemote', ['C:/repo'], async () => {
      order.push('fetch')
    })

    await flush()
    expect(order).toEqual(['mutate-start'])
    mutateGate.resolve()
    await Promise.all([mutate, background, network])
    expect(order[0]).toBe('mutate-start')
    expect(order).toContain('fetch')
    expect(order).toContain('status')
    expect(order.indexOf('fetch')).toBeLessThan(order.indexOf('status'))
  })

  it('keeps FIFO order within one priority', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 1 })
    const gate = deferred<void>()
    const order: number[] = []
    const first = scheduler.schedule('getStatus', ['C:/repo'], async () => {
      await gate.promise
    })
    const second = scheduler.schedule('getStatus', ['C:/repo'], async () => {
      order.push(2)
    })
    const third = scheduler.schedule('getStatus', ['C:/repo'], async () => {
      order.push(3)
    })
    await flush()
    gate.resolve()
    await Promise.all([first, second, third])
    expect(order).toEqual([2, 3])
  })

  it('shares a key across linked worktrees via commonDir', async () => {
    const scheduler = createRepoScheduler({
      readConcurrency: 1,
      resolveCommonDir: async () => 'C:/main/.git'
    })
    let active = 0
    let maxActive = 0
    const a = deferred<void>()
    const b = deferred<void>()

    const first = scheduler.schedule('commit', ['C:/wt-a'], async () => {
      active++
      maxActive = Math.max(maxActive, active)
      await a.promise
      active--
    })
    const second = scheduler.schedule('commit', ['C:/wt-b'], async () => {
      active++
      maxActive = Math.max(maxActive, active)
      await b.promise
      active--
    })

    await flush()
    expect(maxActive).toBe(1)
    a.resolve()
    b.resolve()
    await Promise.all([first, second])
    expect(maxActive).toBe(1)
  })

  it('cancels a queued request by id', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 1 })
    const gate = deferred<void>()
    const first = scheduler.schedule(
      'getStatus',
      ['C:/repo'],
      async () => {
        await gate.promise
      },
      1
    )
    const second = scheduler.schedule('getStatus', ['C:/repo'], async () => 'done', 2)
    await flush()
    expect(scheduler.cancelRequest(2)).toBe(true)
    gate.resolve()
    await first
    await expect(second).rejects.toBeInstanceOf(GitCancelledError)
  })

  it('drains queued work for cancelIn', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 1 })
    const gate = deferred<void>()
    const first = scheduler.schedule('getStatus', ['C:/repo'], async () => {
      await gate.promise
    })
    const second = scheduler.schedule('getStatus', ['C:/repo'], async () => 'done')
    await flush()
    scheduler.cancelIn('C:/repo')
    gate.resolve()
    await first
    await expect(second).rejects.toBeInstanceOf(GitCancelledError)
  })
  it('runs reads beside a pull, but no mutation', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 2 })
    const order: string[] = []
    const pullGate = deferred<void>()
    const pull = scheduler.schedule('pullRemote', ['C:/repo'], async () => {
      order.push('pull-start')
      await pullGate.promise
      order.push('pull-end')
    })
    const commit = scheduler.schedule('commit', ['C:/repo', 'msg'], async () => {
      order.push('commit')
    })
    const push = scheduler.schedule('pushRemote', ['C:/repo'], async () => {
      order.push('push')
    })
    const diff = scheduler.schedule('getCommitDetail', ['C:/repo', 'abc'], async () => {
      order.push('detail')
    })

    await flush()
    await diff
    // The read ran during the pull; the commit and the second network operation wait for it.
    expect(order).toEqual(['pull-start', 'detail'])
    pullGate.resolve()
    await Promise.all([pull, commit, push])
    expect(order).toEqual(['pull-start', 'detail', 'pull-end', 'commit', 'push'])
  })

  it('starts maintenance only when the repository is idle, and lets mutations run beside it', async () => {
    const scheduler = createRepoScheduler({ readConcurrency: 2 })
    const order: string[] = []
    const readGate = deferred<void>()
    const graphGate = deferred<void>()
    const read = scheduler.schedule('loadHistory', ['C:/repo'], async () => {
      order.push('history')
      await readGate.promise
    })
    const graph = scheduler.schedule('ensureCommitGraph', ['C:/repo'], async () => {
      order.push('graph-start')
      await graphGate.promise
      order.push('graph-end')
    })
    await flush()
    expect(order).toEqual(['history'])
    readGate.resolve()
    await read
    await flush()
    expect(order).toEqual(['history', 'graph-start'])

    const commit = scheduler.schedule('commit', ['C:/repo', 'msg'], async () => {
      order.push('commit')
    })
    await commit
    expect(order).toEqual(['history', 'graph-start', 'commit'])
    graphGate.resolve()
    await graph
  })
})

describe('what may run side by side', () => {
  /** One method of each lane, and the lanes a job of it may start beside. */
  const lanes: Record<GitLane, { method: string; beside: GitLane[] }> = {
    read: { method: 'getFileDiff', beside: ['read', 'fetch', 'network', 'maintenance'] },
    local: { method: 'commit', beside: ['fetch', 'maintenance'] },
    mutate: { method: 'mergeRef', beside: ['maintenance'] },
    fetch: { method: 'fetchRemote', beside: ['read', 'local', 'maintenance'] },
    network: { method: 'pushRemote', beside: ['read', 'maintenance'] },
    maintenance: { method: 'ensureCommitGraph', beside: [] }
  }
  const names = Object.keys(lanes) as GitLane[]
  const pairs = names.flatMap((running) => names.map((next) => [next, running] as const))

  it.each(pairs)('%s while %s runs', async (next, running) => {
    const allowed = lanes[next].beside.includes(running)
    expect(MAY_RUN_BESIDE[next][running]).toBe(allowed)
    expect(GIT_METHOD_META[lanes[next].method as keyof typeof GIT_METHOD_META].lane).toBe(next)

    const scheduler = createRepoScheduler()
    const gate = deferred<void>()
    let started = false
    const first = scheduler.schedule(lanes[running].method, ['C:/repo'], () => gate.promise)
    const second = scheduler.schedule(lanes[next].method, ['C:/repo'], () => {
      started = true
    })
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(started).toBe(allowed)
    gate.resolve()
    await Promise.all([first, second])
    expect(started).toBe(true)
  })

  it('lets only staging, discarding, committing and stashing run beside a fetch', () => {
    const local = Object.entries(GIT_METHOD_META).filter(([, meta]) => meta.lane === 'local').map(([method]) => method)
    expect(local.sort()).toEqual([
      'applyPartial', 'commit', 'planDiscard', 'restoreWorktree', 'stagePaths',
      'stashApply', 'stashDrop', 'stashPop', 'stashSave', 'unstagePaths'
    ])
    expect(Object.entries(GIT_METHOD_META).filter(([, meta]) => meta.lane === 'fetch').map(([method]) => method)).toEqual(['fetchRemote'])
    // Quitting still waits for them, and not for the fetch.
    expect(local.every(writesRepository)).toBe(true)
    expect(writesRepository('fetchRemote')).toBe(false)
  })

  it('keeps a commit behind a checkout that waits for the fetch', async () => {
    const scheduler = createRepoScheduler()
    const gate = deferred<void>()
    const order: string[] = []
    const note = (name: string) => (): void => void order.push(name)
    const jobs = [
      scheduler.schedule('fetchRemote', ['C:/repo'], () => gate.promise.then(note('fetch'))),
      scheduler.schedule('stagePaths', ['C:/repo'], note('stage')),
      scheduler.schedule('checkoutRef', ['C:/repo'], note('checkout')),
      scheduler.schedule('commit', ['C:/repo'], note('commit'))
    ]
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(order).toEqual(['stage'])
    gate.resolve()
    await Promise.all(jobs)
    expect(order).toEqual(['stage', 'fetch', 'checkout', 'commit'])
  })
})

describe('the first lookup of a repository', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0))

  /** A scheduler whose lookups are answered by the test, one by one. */
  function withLookups(lookupWaitMs?: number) {
    const lookups: { path: string; answer: ReturnType<typeof deferred<string>> }[] = []
    const scheduler = createRepoScheduler({
      lookupWaitMs,
      resolveCommonDir: (path) => {
        const answer = deferred<string>()
        lookups.push({ path, answer })
        return answer.promise
      }
    })
    const order: string[] = []
    let running = 0
    let most = 0
    const mutate = (path: string, name: string, method = 'commit', id?: number): Promise<void> =>
      scheduler.schedule(method, [path], async () => {
        most = Math.max(most, ++running)
        order.push(name)
        await tick()
        running--
      }, id)
    const answer = (path: string, dir: string): void => lookups.filter((l) => l.path === path).forEach((l) => l.answer.resolve(dir))
    const fail = (path: string): void => lookups.filter((l) => l.path === path).forEach((l) => l.answer.reject(new Error('gone')))
    return { scheduler, lookups, order, mutate, answer, fail, most: () => most }
  }

  it('keeps the order of two changes sent before it is answered, whichever lookup answers first', async () => {
    const t = withLookups()
    const jobs = [t.mutate('C:/repo', 'first'), t.mutate('C:/repo', 'second')]
    // Answered from the last to the first, as two Git processes may.
    for (const lookup of [...t.lookups].reverse()) {
      lookup.answer.resolve('C:/repo/.git')
      await tick()
    }
    await Promise.all(jobs)
    expect(t.order).toEqual(['first', 'second'])
    expect(t.most()).toBe(1)
  })

  it('keeps the order when it fails, and one queue also when a later lookup would succeed', async () => {
    const t = withLookups()
    let third: Promise<void> | undefined
    const first = t.scheduler.schedule('commit', ['C:/repo'], async () => {
      t.order.push('first')
      // Sent while the first still runs, with a lookup that would now name another queue.
      third = t.mutate('C:/repo', 'third')
      t.answer('C:/repo', 'C:/repo/.git')
      await tick()
      t.order.push('first ends')
    })
    const second = t.mutate('C:/repo', 'second')
    for (const lookup of [...t.lookups].reverse()) lookup.answer.reject(new Error('gone'))
    await Promise.all([first, second])
    await third
    expect(t.order).toEqual(['first', 'first ends', 'second', 'third'])
    // The failure is not remembered once nothing uses it.
    const asked = t.lookups.length
    const later = t.mutate('C:/repo', 'fourth')
    expect(t.lookups.length).toBe(asked + 1)
    t.answer('C:/repo', 'C:/repo/.git')
    await later
  })

  it('keeps the order of two worktrees of one repository', async () => {
    const t = withLookups()
    const jobs = [t.mutate('C:/main', 'main'), t.mutate('C:/linked', 'linked')]
    t.answer('C:/linked', 'C:/main/.git')
    await tick()
    expect(t.order).toEqual([])
    t.answer('C:/main', 'C:/main/.git')
    await Promise.all(jobs)
    expect(t.order).toEqual(['main', 'linked'])
    expect(t.most()).toBe(1)
  })

  it('keeps that order also when one of the paths is known already', async () => {
    const t = withLookups()
    const known = t.mutate('C:/main', 'known')
    t.answer('C:/main', 'C:/main/.git')
    await known
    const jobs = [t.mutate('C:/linked', 'linked'), t.mutate('C:/main', 'main')]
    await tick()
    expect(t.order).toEqual(['known'])
    t.answer('C:/linked', 'C:/main/.git')
    await Promise.all(jobs)
    expect(t.order).toEqual(['known', 'linked', 'main'])
  })

  it('does not hold changes of other repositories back for a failed, cancelled, reading or stalled one', async () => {
    const t = withLookups(30)
    const failing = t.mutate('C:/gone', 'gone')
    const other = t.mutate('C:/repo', 'other')
    t.answer('C:/repo', 'C:/repo/.git')
    t.fail('C:/gone')
    await Promise.all([failing, other])
    expect(t.order).toEqual(['gone', 'other'])

    const cancelled = expect(t.mutate('C:/slow', 'slow', 'commit', 77)).rejects.toBeInstanceOf(GitCancelledError)
    const behind = t.mutate('C:/repo', 'behind')
    t.scheduler.cancelRequest(77)
    await Promise.all([cancelled, behind])

    const read = t.mutate('C:/share', 'read', 'getStatus')
    await t.mutate('C:/repo', 'beside a read')
    const stalled = t.mutate('C:/share', 'stalled')
    await t.mutate('C:/repo', 'after the wait')
    expect(t.order).toEqual(['gone', 'other', 'behind', 'beside a read', 'after the wait'])
    t.answer('C:/share', 'C:/share/.git')
    await Promise.all([read, stalled])
  })

  it('looks a folder up again once a repository was created in it', async () => {
    const t = withLookups()
    const create = t.scheduler.schedule('createRepository', [{ path: 'C:/outer/new' }], () => undefined)
    t.answer('C:/outer/new', 'C:/outer/.git')
    await create
    const before = t.lookups.length
    const commit = t.mutate('C:/outer/new', 'commit')
    expect(t.lookups.length).toBe(before + 1)
    t.answer('C:/outer/new', 'C:/outer/new/.git')
    await commit
  })
})

describe('closing the object readers before a job', () => {
  it('waits for them, and a job cancelled meanwhile never runs', async () => {
    let closed = (): void => undefined
    const events: string[] = []
    const scheduler = createRepoScheduler({
      objectReaders: {
        suspend: () => {
          events.push('suspend')
          return new Promise((resolve) => (closed = resolve))
        },
        resume: () => events.push('resume')
      }
    })
    const cancels = [
      () => scheduler.cancelIn('/repo'),
      () => scheduler.cancelAll(),
      () => expect(scheduler.cancelRequest(7)).toBe(true)
    ]
    for (const cancel of cancels) {
      const cancelled = expect(
        scheduler.schedule('fetchRemote', ['/repo'], () => events.push('ran'), 7)
      ).rejects.toBeInstanceOf(GitCancelledError)
      cancel()
      await cancelled
      closed()
      await new Promise((resolve) => setImmediate(resolve))
    }
    expect(events).toEqual(['suspend', 'resume', 'suspend', 'resume', 'suspend', 'resume'])

    const next = scheduler.schedule('checkoutRef', ['/repo'], () => events.push('checkout'))
    await new Promise((resolve) => setImmediate(resolve))
    expect(events).not.toContain('checkout')
    closed()
    await next
    expect(events.slice(-3)).toEqual(['suspend', 'checkout', 'resume'])
  })
})

describe('background work', () => {
  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve))
  /** Starts a fetch that ends when told to stop, as a real one does. */
  const background = (scheduler: ReturnType<typeof createRepoScheduler>, path = 'C:/repo') => {
    const stopped = deferred<string>()
    const onYield = vi.fn(() => stopped.resolve('stopped'))
    const job = scheduler.schedule('fetchRemote', [path], () => stopped.promise, undefined, { onYield })
    const outcome = job.catch((err: unknown) => (err instanceof GitCancelledError ? 'cancelled' : 'failed'))
    return { onYield, outcome, finish: () => stopped.resolve('done') }
  }
  const lanes = Object.fromEntries(
    Object.entries(GIT_METHOD_META).filter(([, meta]) => meta.repoArgIndex === 0).map(([method, meta]) => [meta.lane, method])
  ) as Record<GitLane, string>

  it.each(['mutate', 'network', 'fetch'] as const)('is stopped by a %s job of the user, which then runs', async (lane) => {
    const scheduler = createRepoScheduler()
    const fetch = background(scheduler)
    await tick()
    expect(await scheduler.schedule(lanes[lane], ['C:/repo'], () => 'ran')).toBe('ran')
    expect(fetch.onYield).toHaveBeenCalledTimes(1)
    expect(await fetch.outcome).toBe('stopped')
  })

  it.each(['read', 'local'] as const)('goes on beside a %s job', async (lane) => {
    const scheduler = createRepoScheduler()
    const fetch = background(scheduler)
    await tick()
    expect(await scheduler.schedule(lanes[lane], ['C:/repo'], () => 'ran')).toBe('ran')
    expect(fetch.onYield).not.toHaveBeenCalled()
    fetch.finish()
    expect(await fetch.outcome).toBe('done')
  })

  it.each(['mutate', 'network', 'fetch', 'local'] as const)('does not start while a %s job runs or waits', async (lane) => {
    const scheduler = createRepoScheduler()
    const gate = deferred<void>()
    const mine = scheduler.schedule(lanes[lane], ['C:/repo'], () => gate.promise)
    const fetch = background(scheduler)
    expect(await fetch.outcome).toBe('cancelled')
    gate.resolve()
    await mine
  })

  it('is not stopped by housekeeping, which waits', async () => {
    const scheduler = createRepoScheduler()
    const fetch = background(scheduler)
    await tick()
    const housekeeping = scheduler.schedule(lanes.maintenance, ['C:/repo'], () => 'ran')
    await tick()
    expect(fetch.onYield).not.toHaveBeenCalled()
    fetch.finish()
    expect(await housekeeping).toBe('ran')
  })

  it('gives way to a job in another worktree, and to one sent before it could begin', async () => {
    const scheduler = createRepoScheduler({ resolveCommonDir: async () => 'C:/main/.git' })
    const fetch = background(scheduler, 'C:/main')
    const checkout = scheduler.schedule('checkoutRef', ['C:/worktree'], () => 'ran')
    expect(await checkout).toBe('ran')
    expect(['cancelled', 'stopped']).toContain(await fetch.outcome)
  })
})
