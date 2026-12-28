import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { SIGN_IN_NEEDED } from '../src/shared/credentials'
import type { BackgroundFetchState, RemoteOpResult } from '../src/shared/ipc'
import { createYield } from '../src/git-worker/yielding'
import {
  AWAY_AFTER_MS,
  dueAt,
  FIRST_DELAY_MS,
  MAX_BACKOFF_MS,
  NEVER_FETCHED,
  nextTickIn,
  pauseAfter,
  shouldFetchNow,
  TICK_MS
} from '../src/main/background-fetch-schedule'
import { createBackgroundFetch, type BackgroundFetchDeps } from '../src/main/background-fetch'
import { backgroundFetchPausedNotice, backgroundFetchText } from '../src/renderer/src/logic/background-fetch-text'

vi.mock('electron', () => ({
  app: { getPath: () => '', isPackaged: true },
  safeStorage: {}, BrowserWindow: {}, net: {}, powerMonitor: {}, utilityProcess: {}
}))

const MINUTE = 60_000
const timing = { intervalMs: 15 * MINUTE, firstDelayMs: FIRST_DELAY_MS }

describe('schedule', () => {
  it('fetches shortly after a repository is opened, then after every interval', () => {
    expect(dueAt(NEVER_FETCHED, 1000, timing)).toBe(1000 + FIRST_DELAY_MS)
    expect(dueAt({ ...NEVER_FETCHED, lastAttemptAt: 5000 }, 1000, timing)).toBe(5000 + 15 * MINUTE)
    // Opened again long after its last fetch.
    expect(dueAt({ ...NEVER_FETCHED, lastAttemptAt: 0 }, 60 * MINUTE, timing)).toBe(60 * MINUTE + FIRST_DELAY_MS)
    expect(dueAt({ ...NEVER_FETCHED, paused: true }, 1000, timing)).toBeNull()
  })

  it('waits longer after each failure, up to two hours', () => {
    expect([0, 1, 2, 3, 4, 50].map((n) => pauseAfter(15 * MINUTE, n) / MINUTE)).toEqual([15, 15, 30, 60, 120, 120])
    expect(pauseAfter(5 * MINUTE, 99)).toBe(MAX_BACKOFF_MS)
  })

  it('skips while Git is busy, offline, or nobody is there', () => {
    const here = { occupied: false, online: true, hiddenMs: 0, idleMs: 0 }
    expect(shouldFetchNow(10, 10, here)).toBe(true)
    expect(shouldFetchNow(9, 10, here)).toBe(false)
    expect(shouldFetchNow(10, null, here)).toBe(false)
    expect(shouldFetchNow(10, 10, { ...here, occupied: true })).toBe(false)
    expect(shouldFetchNow(10, 10, { ...here, online: false })).toBe(false)
    expect(shouldFetchNow(10, 10, { ...here, hiddenMs: AWAY_AFTER_MS - 1 })).toBe(true)
    expect(shouldFetchNow(10, 10, { ...here, hiddenMs: AWAY_AFTER_MS })).toBe(false)
    expect(shouldFetchNow(10, 10, { ...here, idleMs: AWAY_AFTER_MS })).toBe(false)
    expect([nextTickIn(0, 100), nextTickIn(0, 1e9), nextTickIn(5, 5), nextTickIn(0, null)]).toEqual([100, TICK_MS, 5000, TICK_MS])
  })
})

type Sender = Parameters<ReturnType<typeof createBackgroundFetch>['setRepository']>[0]

/** The scheduler on a fake clock, with `fetch` answered by the test. */
function setUp(options: Partial<BackgroundFetchDeps> = {}) {
  const states: (BackgroundFetchState | null)[] = []
  const makeSender = (): Sender & { gone: boolean } => {
    const sender = { gone: false, isDestroyed: () => sender.gone, send: (_: string, state: BackgroundFetchState | null) => states.push(state) }
    return sender as unknown as Sender & { gone: boolean }
  }
  const world = { occupied: false, online: true, hidden: false, idleMs: 0, midOperation: false, remotes: true, known: true }
  const fetch = vi.fn<BackgroundFetchDeps['fetch']>(async () => ({ outcome: 'done', upToDate: true }))
  const cancel = vi.fn()
  const service = createBackgroundFetch({
    keyOf: (path) => (world.known ? path.replace(/-worktree$/, '') : null),
    occupied: () => world.occupied,
    online: () => world.online,
    hidden: () => world.hidden,
    idleMs: () => world.idleMs,
    hasRemotes: async () => world.remotes,
    midOperation: async () => world.midOperation,
    fetch, cancel,
    ...options
  })
  return { service, sender: makeSender(), makeSender, world, fetch, cancel, states }
}
const on = { backgroundFetch: true, backgroundFetchMinutes: 15 } as const
const off = { ...on, backgroundFetch: false }
const pass = (ms: number): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

describe('background fetch', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('does nothing while it is off', async () => {
    const { service, sender, fetch } = setUp()
    service.setPreferences(off)
    expect(service.setRepository(sender, '/a')).toBeNull()
    await pass(3 * 60 * MINUTE)
    expect(fetch).not.toHaveBeenCalled()
    expect(vi.getTimerCount()).toBe(0)
  })

  it('fetches the open repository after half a minute, then every interval, and says when', async () => {
    const { service, sender, fetch, states } = setUp()
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(FIRST_DELAY_MS - 1)
    expect(fetch).not.toHaveBeenCalled()
    await pass(1)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(states.map((s) => s?.running)).toEqual([true, false])
    expect(states.at(-1)).toMatchObject({ repoPath: '/a', lastFetchedAt: Date.now(), problem: null, updates: 0 })
    // Saving any other preference changes nothing.
    service.setPreferences({ ...on })
    await pass(15 * MINUTE - 1)
    expect(fetch).toHaveBeenCalledTimes(1)
    fetch.mockResolvedValueOnce({ outcome: 'done' })
    await pass(1)
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(states.at(-1)?.updates).toBe(1)
    service.setPreferences({ ...on, backgroundFetchMinutes: 5 })
    await pass(5 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(3)
  })

  it.each(['occupied', 'midOperation', 'hidden', 'offline', 'idle'] as const)('puts it off while %s, then fetches once', async (reason) => {
    const { service, sender, world, fetch } = setUp()
    if (reason === 'offline') world.online = false
    else if (reason === 'idle') world.idleMs = AWAY_AFTER_MS
    else world[reason] = true
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    // A window only just hidden still gets its fetches.
    await pass(AWAY_AFTER_MS + MINUTE)
    fetch.mockClear()
    await pass(3 * 60 * MINUTE)
    expect(fetch).not.toHaveBeenCalled()
    Object.assign(world, { occupied: false, midOperation: false, hidden: false, online: true, idleMs: 0 })
    await pass(TICK_MS)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('fetches once after a long sleep, when the network had time to come back', async () => {
    const { service, sender, fetch } = setUp()
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(FIRST_DELAY_MS)
    fetch.mockClear()
    // The clock runs on while timers stand still.
    vi.setSystemTime(Date.now() + 10 * 60 * MINUTE)
    await pass(TICK_MS)
    expect(fetch).not.toHaveBeenCalled()
    await pass(TICK_MS)
    expect(fetch).toHaveBeenCalledTimes(1)
    await pass(14 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('never runs twice for two windows, or for a window that loads again', async () => {
    const { service, sender, makeSender, fetch } = setUp()
    let finish!: (result: RemoteOpResult) => void
    fetch.mockImplementation(() => new Promise((resolve) => (finish = resolve)))
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(FIRST_DELAY_MS)
    expect(service.setRepository(makeSender(), '/a')).toMatchObject({ running: true })
    await pass(60 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(1)
    finish({ outcome: 'done' })
    await pass(14 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(1)
    // The first window has nothing to say about the second one's repository.
    service.setRepository(sender, null)
    await pass(MINUTE)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it.each<[string, (s: ReturnType<typeof setUp>) => unknown]>([
    ['the preference is turned off', ({ service }) => service.setPreferences(off)],
    ['the repository is closed', ({ service, sender }) => service.setRepository(sender, null)],
    ['another one is opened', ({ service, sender }) => service.setRepository(sender, '/b')],
    ['it is removed', ({ service }) => service.holdBack('/a')]
  ])('stops the running fetch when %s, without a word', async (_, leave) => {
    const all = setUp()
    let fail!: (err: Error) => void
    all.fetch.mockImplementationOnce(() => new Promise((_resolve, reject) => (fail = reject)))
    all.service.setPreferences(on)
    all.service.setRepository(all.sender, '/a')
    await pass(FIRST_DELAY_MS)
    leave(all)
    expect(all.cancel).toHaveBeenCalledExactlyOnceWith(all.fetch.mock.calls[0]![2])
    fail(new Error('gone'))
    await pass(1)
    expect(all.states.at(-1)?.problem ?? null).toBeNull()
    expect(all.service.setRepository(all.sender, '/a')?.running ?? false).toBe(false)
  })

  it('leaves a repository that is off the list, and a window that is gone, alone', async () => {
    for (const lose of ['known', 'gone'] as const) {
      const { service, sender, world, fetch } = setUp()
      service.setPreferences(on)
      service.setRepository(sender, '/a')
      if (lose === 'known') world.known = false
      else sender.gone = true
      await pass(60 * MINUTE)
      expect(fetch).not.toHaveBeenCalled()
      expect(vi.getTimerCount()).toBe(0)
    }
  })

  it('tries again soon after it gave way to the user, and does not call that a failure', async () => {
    const { service, sender, fetch, states } = setUp()
    fetch.mockResolvedValueOnce({ outcome: 'cancelled' })
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(FIRST_DELAY_MS)
    expect(states.at(-1)).toMatchObject({ running: false, problem: null, lastFetchedAt: null })
    await pass(MINUTE)
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('backs off after failures and starts over with a success', async () => {
    const { service, sender, fetch, states } = setUp()
    fetch.mockRejectedValue(new Error('fatal: unable to look up example.invalid'))
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(FIRST_DELAY_MS)
    expect(states.at(-1)?.problem).toMatchObject({ kind: 'failed' })
    await pass(15 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(2)
    await pass(29 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(2)
    fetch.mockResolvedValue({ outcome: 'done' })
    await pass(MINUTE)
    expect(fetch).toHaveBeenCalledTimes(3)
    expect(states.at(-1)?.problem).toBeNull()
    await pass(15 * MINUTE)
    expect(fetch).toHaveBeenCalledTimes(4)
  })

  it.each([SIGN_IN_NEEDED, 'git@example.invalid: Permission denied (publickey).\nfatal: Could not read from remote repository.'])(
    'gives up after "%s" until an operation of the user has worked, also one in a worktree',
    async (message) => {
      const { service, sender, fetch, states } = setUp()
      fetch.mockRejectedValueOnce(new Error(message))
      service.setPreferences(on)
      service.setRepository(sender, '/a')
      await pass(FIRST_DELAY_MS)
      expect(states.at(-1)?.problem?.kind).toBe('sign-in')
      await pass(24 * 60 * MINUTE)
      service.setRepository(sender, '/a-worktree')
      await pass(60 * MINUTE)
      service.setRepository(sender, '/a')
      service.noteUserOperation({ repoPath: '/other', kind: 'fetch' })
      await pass(60 * MINUTE)
      expect(fetch).toHaveBeenCalledTimes(1)

      service.noteUserOperation({ repoPath: '/a-worktree', kind: 'push' })
      expect(states.at(-1)?.problem).toBeNull()
      await pass(TICK_MS)
      expect(fetch).toHaveBeenCalledTimes(2)
    }
  )

  it("counts the user's own fetch as one", async () => {
    const { service, sender, fetch, states } = setUp()
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(20_000)
    service.noteUserOperation({ repoPath: '/a', kind: 'pull' })
    expect(states.at(-1)?.lastFetchedAt).toBe(Date.now())
    await pass(14 * MINUTE)
    expect(fetch).not.toHaveBeenCalled()
    await pass(MINUTE)
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it('does not contact anything for a repository without remotes', async () => {
    const { service, sender, world, fetch } = setUp()
    world.remotes = false
    service.setPreferences(on)
    service.setRepository(sender, '/a')
    await pass(60 * MINUTE)
    expect(fetch).not.toHaveBeenCalled()
  })
})

describe('giving way', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())
  const step = (phase: string, percent: number | null) => ({ phase, percent, cancellable: true })

  it('stops at once while connecting or downloading', () => {
    for (const progress of [null, step('Counting objects', 100), step('Receiving objects', 99)]) {
      const controller = new AbortController()
      const background = createYield(controller)
      if (progress) background.watch(() => undefined)(progress)
      background.onYield()
      expect(controller.signal.aborted).toBe(true)
    }
  })

  it('lets a complete download write its refs, but not for long', async () => {
    const controller = new AbortController()
    const background = createYield(controller, 2000)
    const report = background.watch(() => undefined)
    report(step('Unpacking objects', 100))
    background.onYield()
    await pass(1999)
    expect(controller.signal.aborted).toBe(false)
    await pass(1)
    expect(controller.signal.aborted).toBe(true)
  })

  it('does not wait for a second remote', () => {
    const controller = new AbortController()
    const background = createYield(controller)
    const report = background.watch(() => undefined)
    report(step('Unpacking objects', 100))
    background.onYield()
    report(step('Counting objects', 1))
    expect(controller.signal.aborted).toBe(true)
  })
})

describe('what the window says', () => {
  const at = new Date(2026, 0, 5, 14, 5).getTime()
  const state: BackgroundFetchState = { repoPath: '/a', running: false, lastFetchedAt: at, problem: null, updates: 0 }
  const problem = (kind: 'sign-in' | 'failed', message = 'x') => ({ ...state, problem: { kind, message, at } })

  it('puts the state in one line', () => {
    expect(backgroundFetchText(null, at)).toBeNull()
    expect(backgroundFetchText({ ...state, lastFetchedAt: null }, at)).toBeNull()
    expect(backgroundFetchText({ ...state, running: true }, at)).toMatch(/^Fetching in the background/)
    expect(backgroundFetchText(state, at)).toMatch(/^Last fetched at \S*05/)
    expect(backgroundFetchText(state, at + 24 * 60 * MINUTE)).toMatch(/5.*05/)
    expect(backgroundFetchText(problem('failed'), at)).toMatch(/failed at .* will try again\. Last fetched/)
    expect(backgroundFetchText(problem('sign-in'), at)).toMatch(/paused until you fetch, pull or push/)
  })

  it('explains only a pause', () => {
    expect(backgroundFetchPausedNotice(problem('failed'), 'app')).toBeNull()
    expect(backgroundFetchPausedNotice(problem('sign-in', SIGN_IN_NEEDED), 'app')).toMatch(/paused for app\. The remote asks for a sign-in\./)
    expect(backgroundFetchPausedNotice(problem('sign-in', "fatal: Authentication failed for 'https://h.invalid/x'"), 'app')).toMatch(/could not sign in to h\.invalid/)
  })
})
