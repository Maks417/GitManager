/**
 * Fetches the open repository now and then, when the preference is on. One timer and one fetch for the whole app, so
 * two windows never do it twice. The fetch itself is the user's own Fetch (`runRemoteOperation`), without questions,
 * and gives way to whatever the user starts (`yields`).
 */
import { randomUUID } from 'crypto'
import { app, BrowserWindow, net, powerMonitor } from 'electron'
import { isSignInFailure } from '@shared/git-messages'
import { IpcChannels, type AppPreferences, type BackgroundFetchState, type RemoteOpResult } from '@shared/ipc'
import * as git from '../git-worker/client'
import {
  dueAt,
  FIRST_DELAY_MS,
  NEVER_FETCHED,
  nextTickIn,
  RETRY_MS,
  shouldFetchNow,
  TICK_MS,
  WAKE_DELAY_MS,
  type FetchRecord,
  type Timing
} from './background-fetch-schedule'
import { cancelRemoteOperation, isRemoteOperationRunning, onUserOperation, runRemoteOperation } from './remote-ops'
import { knownRepositories } from './storage'

type Sender = Electron.WebContents

export interface BackgroundFetchDeps {
  /** The repository's own key: worktrees share their remotes, so they share the schedule. Null once it is off the list. */
  keyOf: (repoPath: string) => string | null
  /** Whether a Git action or transfer of the user is running. */
  occupied: () => boolean
  online: () => boolean
  hidden: (sender: Sender) => boolean
  idleMs: () => number
  hasRemotes: (repoPath: string) => Promise<boolean>
  /** A merge, rebase, cherry-pick or revert that has not been finished. */
  midOperation: (repoPath: string) => Promise<boolean>
  fetch: (sender: Sender, repoPath: string, opId: string) => Promise<RemoteOpResult>
  cancel: (opId: string) => void
  /** Replaces the interval and the first delay; for the smoke suite only. */
  testIntervalMs?: number
}

interface Target {
  sender: Sender
  repoPath: string
  key: string
  openedAt: number
}

interface Run {
  opId: string
  target: Target
  /** The repository was left or the preference turned off: what still arrives does not count. */
  stopped: boolean
}

type Problem = BackgroundFetchState['problem']

interface Entry extends FetchRecord {
  problem: Problem
  updates: number
  /** Not before this time, whatever else says. */
  notBefore: number
}

export function createBackgroundFetch(deps: BackgroundFetchDeps) {
  let intervalMs: number | null = null
  let target: Target | null = null
  let run: Run | null = null
  /** Whether Git is really fetching, not only looking whether it may. */
  let fetching = false
  let timer: ReturnType<typeof setTimeout> | null = null
  let lastTickAt: number | null = null
  let hiddenSince: number | null = null
  const entries = new Map<string, Entry>()

  const timing = (): Timing => {
    const test = deps.testIntervalMs
    return test === undefined
      ? { intervalMs: intervalMs ?? 0, firstDelayMs: FIRST_DELAY_MS }
      : { intervalMs: test, firstDelayMs: test }
  }

  const entryOf = (key: string): Entry => entries.get(key) ?? { ...NEVER_FETCHED, problem: null, updates: 0, notBefore: 0 }
  const change = (key: string, fields: Partial<Entry>): void => void entries.set(key, { ...entryOf(key), ...fields })

  const state = (): BackgroundFetchState | null => {
    if (intervalMs === null || !target) return null
    const { lastFetchedAt, problem, updates } = entryOf(target.key)
    return { repoPath: target.repoPath, running: fetching && run?.target === target && !run.stopped, lastFetchedAt, problem, updates }
  }
  const publish = (): void => {
    if (target && !target.sender.isDestroyed()) target.sender.send(IpcChannels.git.onBackgroundFetch, state())
  }

  const dueTime = (at: Target): number | null => {
    const entry = entryOf(at.key)
    const due = dueAt(entry, at.openedAt, timing())
    return due === null ? null : Math.max(due, entry.notBefore)
  }

  const plan = (): void => {
    if (timer) clearTimeout(timer)
    timer = null
    if (intervalMs === null || !target) {
      lastTickAt = null
      return
    }
    timer = setTimeout(tick, nextTickIn(Date.now(), dueTime(target)))
    timer.unref?.()
  }

  const stop = (): void => {
    if (!run || run.stopped) return
    run.stopped = true
    deps.cancel(run.opId)
  }

  const attempt = async (current: Run): Promise<void> => {
    const { sender, repoPath, key } = current.target
    if (!(await deps.hasRemotes(repoPath))) {
      change(key, { lastAttemptAt: Date.now() })
      return
    }
    if (await deps.midOperation(repoPath)) {
      change(key, { notBefore: Date.now() + TICK_MS })
      return
    }
    // Both took a moment.
    if (current.stopped || deps.occupied() || sender.isDestroyed()) return
    fetching = true
    publish()
    const result = await deps.fetch(sender, repoPath, current.opId)
    if (current.stopped) return
    if (result.outcome === 'cancelled') {
      change(key, { notBefore: Date.now() + RETRY_MS })
      return
    }
    const now = Date.now()
    const { updates } = entryOf(key)
    change(key, {
      lastAttemptAt: now, lastFetchedAt: now, failures: 0, problem: null,
      updates: result.upToDate ? updates : updates + 1
    })
  }

  const start = async (at: Target): Promise<void> => {
    const current: Run = { opId: randomUUID(), target: at, stopped: false }
    run = current
    try {
      await attempt(current)
    } catch (err) {
      if (current.stopped) return
      const now = Date.now()
      const message = err instanceof Error ? err.message : String(err)
      const signIn = isSignInFailure(message)
      const { failures, updates } = entryOf(at.key)
      change(at.key, {
        lastAttemptAt: now,
        failures: failures + 1,
        paused: signIn,
        problem: { kind: signIn ? 'sign-in' : 'failed', message, at: now },
        // With several remotes, those before the one that failed were fetched.
        updates: updates + 1
      })
    } finally {
      run = null
      fetching = false
      publish()
      plan()
    }
  }

  const tick = (): void => {
    timer = null
    const at = target
    if (!at || intervalMs === null) return
    if (at.sender.isDestroyed() || deps.keyOf(at.repoPath) === null) {
      stop()
      target = null
      return
    }
    const now = Date.now()
    // The clock moved on much further than the timer: the computer was asleep.
    if (lastTickAt !== null && now - lastTickAt > 2 * TICK_MS) change(at.key, { notBefore: now + WAKE_DELAY_MS })
    lastTickAt = now
    hiddenSince = deps.hidden(at.sender) ? (hiddenSince ?? now) : null
    const around = {
      occupied: run !== null || deps.occupied(),
      online: deps.online(),
      hiddenMs: hiddenSince === null ? 0 : now - hiddenSince,
      idleMs: deps.idleMs()
    }
    if (shouldFetchNow(now, dueTime(at), around)) void start(at)
    else plan()
  }

  return {
    /** Follows the preferences, also when they change; safe to repeat. */
    setPreferences({ backgroundFetch: on, backgroundFetchMinutes }: Pick<AppPreferences, 'backgroundFetch' | 'backgroundFetchMinutes'>): void {
      const next = on ? backgroundFetchMinutes * 60_000 : null
      if (next === intervalMs) return
      const switched = (next === null) !== (intervalMs === null)
      intervalMs = next
      if (next === null) {
        stop()
        // Turned on again it starts afresh, also where it had given up.
        entries.clear()
      } else if (switched && target) target = { ...target, openedAt: Date.now() }
      if (switched) publish()
      plan()
    },

    /** The repository that is open in a window, or none. */
    setRepository(sender: Sender, repoPath: string | null): BackgroundFetchState | null {
      const key = repoPath === null ? null : deps.keyOf(repoPath)
      if (repoPath === null || key === null) {
        // Another window may have opened its own meanwhile.
        if (target?.sender !== sender) return null
        stop()
        target = null
      } else if (target?.repoPath !== repoPath || target.sender !== sender) {
        // The same repository in a second window, or after a reload, goes on as it was.
        const same = target?.key === key
        if (!same) stop()
        const next = { sender, repoPath, key, openedAt: same ? target!.openedAt : Date.now() }
        if (same && run?.target === target) run.target = next
        target = next
      }
      plan()
      return state()
    },

    /**
     * The repository is about to go off the list, and maybe to the Trash: nothing may run in it. Once it is off, the
     * next tick finds that out; if removing it fails, fetching goes on later.
     */
    holdBack(repoPath: string): void {
      if (target?.repoPath !== repoPath) return
      stop()
      change(target.key, { notBefore: Date.now() + RETRY_MS })
      plan()
    },

    /** A fetch, pull or push the user started has worked. */
    noteUserOperation({ repoPath, kind }: { repoPath: string; kind: string }): void {
      const key = deps.keyOf(repoPath)
      if (intervalMs === null || key === null) return
      const now = Date.now()
      change(key, {
        paused: false, failures: 0, problem: null,
        ...(kind === 'fetch' || kind === 'pull' ? { lastAttemptAt: now, lastFetchedAt: now } : {})
      })
      if (target?.key === key) {
        publish()
        plan()
      }
    }
  }
}

/** Milliseconds between background fetches in the smoke suite. Never read in an installed app. */
function testInterval(): number | undefined {
  const value = Number(process.env.GIT_MANAGER_TEST_BACKGROUND_FETCH_MS)
  return !app.isPackaged && value > 0 ? value : undefined
}

export const backgroundFetch = createBackgroundFetch({
  keyOf: (repoPath) => {
    const repo = knownRepositories.find(repoPath)
    return repo && (repo.worktreeOf ?? repo.path)
  },
  occupied: () => isRemoteOperationRunning() || git.isGitOccupied(),
  online: () => net.isOnline(),
  hidden: (sender) => {
    const win = BrowserWindow.fromWebContents(sender)
    return !win || !win.isVisible() || win.isMinimized()
  },
  // Machines that run the smoke suite may have had no input for hours.
  idleMs: () => (testInterval() === undefined ? powerMonitor.getSystemIdleTime() * 1000 : 0),
  hasRemotes: async (repoPath) => (await git.getRemotes(repoPath)).length > 0,
  midOperation: async (repoPath) =>
    (await Promise.all([git.isMergeInProgress(repoPath), git.isRebaseInProgress(repoPath), git.getSequencerOp(repoPath)])).some(Boolean),
  fetch: (sender, repoPath, opId) => runRemoteOperation(sender, 'fetch', { repoPath, opId }, { interactive: false, yields: true }),
  cancel: cancelRemoteOperation,
  get testIntervalMs() {
    return testInterval()
  }
})

onUserOperation((operation) => backgroundFetch.noteUserOperation(operation))
