/**
 * Main-process client for git ops. Runs them in an Electron utilityProcess and falls back to
 * in-process operations if the worker cannot start.
 */
import { app, utilityProcess, type UtilityProcess } from 'electron'
import { join } from 'path'
import { existsSync } from 'fs'
import type { RemoteOpResult, RemoteProgress } from '@shared/ipc'
import type { CredentialQuestion, CredentialReply } from '@shared/credentials'
import { describeThrown, forwardLog, log, type LogEntry } from '@shared/log'
import { setAskpassFolder, type OperationCredentials } from './credentials/sign-in'
import { logFailedRequest } from './git-log'
import type * as ops from './operations'
import type { RemoteOpContext } from './ops/branches'
import type { StopLongGitResult } from './ops/stop-long'
import { getGitMethod, type CancellableGitMethod, type GitMethodName } from './method-registry'
import {
  cancelAllGit as cancelAllGitLocal,
  cancelGitExceptWrites as cancelGitExceptWritesLocal,
  cancelGitIn as cancelGitInLocal,
  GitCancelledError,
  probeGit
} from './git-runner'
import type { QuitControl } from './quit-control'
import { assertMayStart, GIT_METHOD_META, writesRepository } from './repo-scheduler'
import { createYield } from './yielding'
import { closeWrites, reopenWrites, runningWrites, writesClosed } from './write-tracker'

type Pending = {
  method: string
  resolve: (value: unknown) => void
  reject: (err: Error) => void
  onProgress?: (progress: RemoteProgress) => void
  credentials?: OperationCredentials
  /** Sign-in questions of this request that are open, by the worker's id; aborted once it is over. */
  asks?: Map<number, AbortController>
}

let child: UtilityProcess | null = null
let childReady = false
/** Settles true once the worker says it is ready, false if it exits first. */
let readyWait: Promise<boolean> = Promise.resolve(false)
let settleReady: (ready: boolean) => void = () => undefined
let useInline = false
/** Set while the app quits: the worker is then stopped with it, which is not a crash. */
let quitting = false
/** Why the last worker went away, for the log line of the next start. */
let lastExit: 'idle' | 'exited' | 'crashed' | null = null

/** Run Git in this process from now on. */
function switchToInline(reason: string, err?: unknown): void {
  if (!useInline) {
    log('error', 'Git now runs in the main process', { reason, ...(err === undefined ? {} : describeThrown(err)) })
  }
  useInline = true
}

let nextId = 1
const pending = new Map<number, Pending>()

/**
 * The worker is stopped after this long without a Git call (about 25 MB), and forked again by the next one.
 * Watch events and window focus bring Git calls, so it only stops while the app is left alone.
 */
const WORKER_IDLE_MS = 5 * 60_000
let idleTimer: ReturnType<typeof setTimeout> | null = null

function noteWorkerUse(): void {
  if (idleTimer) clearTimeout(idleTimer)
  idleTimer = setTimeout(() => {
    idleTimer = null
    if (!child || pending.size > 0) return
    log('info', 'Git worker stopped after being idle', { pid: child.pid })
    lastExit = 'idle'
    const idle = child
    child = null
    childReady = false
    idle.kill()
  }, WORKER_IDLE_MS)
  idleTimer.unref?.()
}

/** The operation is over, or its worker gone: nobody needs the answers any more. */
function withdrawAsks(wait: Pending): void {
  for (const open of wait.asks?.values() ?? []) open.abort()
  wait.asks?.clear()
}

/** Has a sign-in question of the worker answered. The reply goes back only to the worker that asked. */
async function answerAsk(proc: UtilityProcess, wait: Pending, askId: number, question: CredentialQuestion): Promise<void> {
  const over = new AbortController()
  wait.asks ??= new Map()
  wait.asks.set(askId, over)
  const reply = await (wait.credentials?.ask(question, over.signal) ?? Promise.resolve<CredentialReply>({ from: 'nobody' })).catch(
    (err: unknown): CredentialReply => {
      log('error', 'A sign-in question could not be shown', describeThrown(err))
      return { from: 'nobody' }
    }
  )
  if (wait.asks.delete(askId) && child === proc) proc.postMessage({ type: 'answer', askId, reply })
}

let askpassFolder: string | null = null

/** Where the scripts that Git and SSH ask through are kept. Call before the worker starts. */
export function setGitAskpassFolder(dir: string): void {
  askpassFolder = dir
  // For Git run in this process, without a worker.
  setAskpassFolder(dir)
}

function workerScriptPath(): string {
  // electron-vite emits sibling `git-utility.js` next to main `index.js`
  const candidate = join(__dirname, 'git-utility.js')
  if (existsSync(candidate)) return candidate
  // Dev fallback when running from source maps / different layout
  return join(app.getAppPath(), 'out', 'main', 'git-utility.js')
}

function attachChild(proc: UtilityProcess): void {
  const startedAt = Date.now()
  child = proc
  childReady = false
  readyWait = new Promise<boolean>((resolve) => {
    settleReady = resolve
  })
  proc.on('message', (msg: unknown) => {
    if (!msg || typeof msg !== 'object') return
    const m = msg as {
      type?: string
      id?: number
      ok?: boolean
      result?: unknown
      error?: string
      progress?: RemoteProgress
      entry?: LogEntry
      askId?: number
      question?: CredentialQuestion
    }
    if (m.type === 'log') {
      if (m.entry) forwardLog(m.entry)
      return
    }
    if (m.type === 'ready') {
      log('info', 'Git worker ready', { pid: proc.pid, ms: Date.now() - startedAt })
      childReady = true
      settleReady(true)
      return
    }
    if (typeof m.id !== 'number') return
    const wait = pending.get(m.id)
    if (!wait) return
    if (m.type === 'progress') {
      if (m.progress) wait.onProgress?.(m.progress)
      return
    }
    if (m.type === 'ask' && m.askId !== undefined && m.question) {
      void answerAsk(proc, wait, m.askId, m.question)
      return
    }
    if (m.type === 'ask-over' && m.askId !== undefined) {
      wait.asks?.get(m.askId)?.abort()
      wait.asks?.delete(m.askId)
      return
    }
    pending.delete(m.id)
    withdrawAsks(wait)
    noteWorkerUse()
    if (m.ok) wait.resolve(m.result)
    else wait.reject(new Error(m.error || 'Git worker error'))
  })
  proc.on('error', (type, location) => {
    log('error', 'Git worker hit a fatal error', { type, location })
  })
  proc.on('exit', (code) => {
    const expected = quitting || child !== proc
    const crashed = !expected && code !== 0
    if (!expected) lastExit = crashed ? 'crashed' : 'exited'
    log(crashed ? 'error' : 'info', crashed ? 'Git worker crashed' : 'Git worker exited', {
      code,
      ...(child === proc ? { pendingRequests: pending.size } : {})
    })
    // An idle worker stopped on purpose may exit after its replacement started.
    if (child !== proc) return
    child = null
    childReady = false
    settleReady(false)
    for (const [, wait] of pending) {
      withdrawAsks(wait)
      wait.reject(new Error('Git worker exited'))
    }
    pending.clear()
  })
}

function ensureWorker(): void {
  if (useInline || child) return
  try {
    const script = workerScriptPath()
    if (!existsSync(script)) {
      switchToInline('The worker script is missing')
      return
    }
    const proc = utilityProcess.fork(script, askpassFolder === null ? [] : [askpassFolder], {
      serviceName: 'git-manager-git',
      // Nothing reads the worker's output; with 'pipe' a full pipe buffer could block it.
      stdio: 'inherit'
    })
    log('info', lastExit === null ? 'Git worker started' : 'Git worker restarted', lastExit === null ? undefined : { after: lastExit })
    attachChild(proc)
  } catch (err) {
    switchToInline('The worker could not be started', err)
    child = null
  }
}

/**
 * Whether the worker is up. A cold start can take seconds (antivirus scanning it, a slow disk), and running
 * Git in this process instead stays for the whole session, with its parsing on the main thread; so only a
 * worker that exits, or says nothing for this long, is given up on.
 */
async function waitReady(timeoutMs = 30_000): Promise<boolean> {
  if (useInline) return false
  if (childReady) return true
  if (!child) return false
  let timer: ReturnType<typeof setTimeout> | undefined
  const timedOut = new Promise<boolean>((resolve) => {
    timer = setTimeout(() => resolve(false), timeoutMs)
  })
  try {
    return await Promise.race([readyWait, timedOut])
  } finally {
    clearTimeout(timer)
  }
}

/** Start the worker now, so the first Git call (listing the repositories) does not wait for it. */
export function startGitWorker(): void {
  ensureWorker()
}

type ControlMethod = 'cancelAllGit' | 'cancelGitIn' | 'stopLongGit' | QuitControl

/** Per slot, the id of the newest request sent with `invokeNewest`. */
const newestBySlot = new Map<string, number>()

async function invoke(method: GitMethodName | ControlMethod, args: unknown[], slot?: string): Promise<unknown> {
  assertMayStart(method)
  ensureWorker()
  if (useInline || !child) {
    return invokeInline(method, args)
  }
  const ready = await waitReady()
  if (!ready || !child) {
    switchToInline('The worker did not become ready')
    return invokeInline(method, args)
  }

  const id = nextId++
  if (slot !== undefined) {
    // The request this one replaces is dropped if it has not started yet; its caller ignores the result.
    const previous = newestBySlot.get(slot)
    if (previous !== undefined && pending.has(previous)) child.postMessage({ type: 'cancel', id: previous })
    newestBySlot.set(slot, id)
  }
  return new Promise((resolve, reject) => {
    pending.set(id, { method, resolve, reject })
    try {
      child!.postMessage({ id, method, args })
    } catch (err) {
      pending.delete(id)
      switchToInline('The worker could not be reached', err)
      void invokeInline(method, args).then(resolve, reject)
    }
  })
}

async function invokeInline(method: string, args: unknown[]): Promise<unknown> {
  if (method === 'cancelAllGit') {
    const { gitRepoScheduler } = await import('./scheduler-instance')
    gitRepoScheduler.cancelAll()
    cancelAllGitLocal()
    return
  }
  if (method === 'cancelGitIn') {
    const { gitRepoScheduler } = await import('./scheduler-instance')
    gitRepoScheduler.cancelIn(String(args[0]))
    const { holdReadersIn } = await import('./object-reader')
    holdReadersIn(String(args[0]))
    cancelGitInLocal(String(args[0]))
    return
  }
  if (method === 'stopLongGit') {
    const { stopLongGit: stop } = await import('./ops/stop-long')
    return stop(String(args[0]))
  }
  if (method === 'closeGitForQuit' || method === 'waitForGitWrites' || method === 'reopenGit') {
    const { QUIT_CONTROLS } = await import('./quit-control')
    return QUIT_CONTROLS[method]()
  }
  const fn = getGitMethod(method)
  if (!fn) throw new Error(`Unknown git method: ${method}`)
  const { gitRepoScheduler } = await import('./scheduler-instance')
  try {
    return await gitRepoScheduler.schedule(method, args, () =>
      (fn as (...a: unknown[]) => unknown)(...args)
    )
  } catch (err) {
    logFailedRequest(method, err)
    throw err
  }
}

/** Stop the long-running local Git commands of a repository; see ops/stop-long. */
export function stopLongGit(repoPath: string): Promise<StopLongGitResult> {
  return invoke('stopLongGit', [repoPath]) as Promise<StopLongGitResult>
}

export function cancelAllGit(): void {
  if (child && !useInline) {
    // Rejects when the worker exits first, which stops its Git processes as well.
    void invoke('cancelAllGit', []).catch(() => undefined)
  }
  cancelAllGitLocal()
}

/**
 * Whether an operation that changes a repository may be running. Answered at once, from the requests without a
 * reply yet, so it can be on the safe side: a queued one, or a pull that is still fetching, counts too.
 */
export function mayBeWriting(): boolean {
  if (runningWrites().length > 0) return true
  return [...pending.values()].some(({ method }) => method === 'pullRemote' || writesRepository(method))
}

/** Whether a change or transfer waits for its reply, or the app is closing: no time for work nobody asked for. */
export function isGitOccupied(): boolean {
  if (writesClosed() || runningWrites().length > 0) return true
  return [...pending.values()].some(({ method }) => {
    const lane = GIT_METHOD_META[method as GitMethodName]?.lane
    return lane !== undefined && lane !== 'read' && lane !== 'maintenance'
  })
}

/**
 * Prepare for quitting: stop everything that can be stopped and accept no more changes. Resolves with the
 * methods still writing; rejects when the worker exits meanwhile.
 */
export async function closeGitForQuit(): Promise<string[]> {
  quitting = true
  // This process first: from here on nothing new is sent to the worker.
  closeWrites()
  cancelGitExceptWritesLocal()
  if (useInline) return (await invokeInline('closeGitForQuit', [])) as string[]
  // Not started, or stopped after idling: nothing can be writing.
  if (!child) return []
  if (!childReady) {
    child.kill()
    return []
  }
  return (await invoke('closeGitForQuit', [])) as string[]
}

/** Resolves once nothing writes any more; rejects when the worker exits meanwhile. */
export async function waitForGitWrites(): Promise<void> {
  if (child || useInline) await invoke('waitForGitWrites', [])
}

/** Accept changes again: the app stays open after all. */
export function reopenGit(): void {
  quitting = false
  reopenWrites()
  if (child && !useInline) void invoke('reopenGit', []).catch(() => undefined)
}

/** Cancel git processes working inside `root` (e.g. before deleting that repository). */
export function cancelGitIn(root: string): void {
  if (child && !useInline) {
    // As above: a worker that is gone has nothing left to cancel.
    void invoke('cancelGitIn', [root]).catch(() => undefined)
  } else if (useInline) {
    void invokeInline('cancelGitIn', [root])
  }
  cancelGitInLocal(root)
}

/**
 * Start an operation that reports progress and can be cancelled (fetch, pull, push, clone), in the git
 * worker when it is available and in this process otherwise. `cancel` may be called at any time, even
 * before it starts. `credentials` answers when Git or SSH needs a sign-in; leave it out and such an operation fails.
 * With `yields` the operation never holds up another one: it is cancelled when the repository is in use, and as soon
 * as something has to wait for it (`ScheduleOptions` in repo-scheduler).
 */
export function runCancellableOp<T>(
  method: CancellableGitMethod,
  args: unknown[],
  onProgress: (progress: RemoteProgress) => void,
  credentials?: OperationCredentials,
  { yields = false }: { yields?: boolean } = {}
): { promise: Promise<T>; cancel: () => void } {
  let cancelRequested = false
  let cancel = (): void => {
    cancelRequested = true
  }

  const runInline = (): Promise<T> => {
    const controller = new AbortController()
    const scheduleId = nextId++
    cancel = () => {
      cancelRequested = true
      controller.abort()
      void import('./scheduler-instance').then(({ gitRepoScheduler }) => {
        gitRepoScheduler.cancelRequest(scheduleId)
      })
    }
    const fn = getGitMethod(method) as unknown as (...a: unknown[]) => Promise<T>
    const background = yields ? createYield(controller) : null
    const context: RemoteOpContext = { signal: controller.signal, onProgress: background?.watch(onProgress) ?? onProgress, credentials }
    return import('./scheduler-instance').then(async ({ gitRepoScheduler }) => {
      if (cancelRequested) return { outcome: 'cancelled' } as T
      try {
        return await gitRepoScheduler.schedule(
          method,
          args,
          () => fn(...args, context),
          scheduleId,
          { onYield: background?.onYield }
        )
      } catch (err) {
        if (err instanceof GitCancelledError) return { outcome: 'cancelled' } as T
        logFailedRequest(method, err)
        throw err
      }
    })
  }

  const promise = (async (): Promise<T> => {
    if (writesClosed()) return { outcome: 'cancelled' } as T
    ensureWorker()
    if (useInline || !child) return runInline()
    const ready = await waitReady()
    if (!ready || !child) {
      switchToInline('The worker did not become ready')
      return runInline()
    }
    const worker = child
    const id = nextId++
    return new Promise<T>((resolve, reject) => {
      pending.set(id, { method, resolve: resolve as (value: unknown) => void, reject, onProgress, credentials })
      try {
        worker.postMessage({ id, method, args, cancellable: true, interactive: credentials?.interactive, yields })
      } catch (err) {
        pending.delete(id)
        switchToInline('The worker could not be reached', err)
        void runInline().then(resolve, reject)
        return
      }
      cancel = () => worker.postMessage({ type: 'cancel', id })
      if (cancelRequested) cancel()
    })
  })()

  return { promise, cancel: () => cancel() }
}

export type RemoteMethod = 'fetchRemote' | 'pullRemote' | 'pushRemote'

/** A fetch, pull or push of `repoPath`; see runCancellableOp. */
export function runRemoteOp(
  method: RemoteMethod,
  repoPath: string,
  onProgress: (progress: RemoteProgress) => void
): { promise: Promise<RemoteOpResult>; cancel: () => void } {
  return runCancellableOp<RemoteOpResult>(method, [repoPath], onProgress)
}

export { probeGit }

/**
 * Like the wrapped methods, but a newer call with the same `slot` drops this one while it still waits in the
 * worker's queue: the diff of a file the user already moved away from.
 */
export function invokeNewest<K extends GitMethodName>(
  slot: string,
  method: K,
  ...args: Parameters<(typeof ops)[K]>
): ReturnType<(typeof ops)[K]> {
  return invoke(method, args, slot) as ReturnType<(typeof ops)[K]>
}

function wrap<K extends GitMethodName>(method: K) {
  return (...args: Parameters<(typeof ops)[K]>) =>
    invoke(method, args) as ReturnType<(typeof ops)[K]>
}

export const inspectRepository = wrap('inspectRepository')
export const getRemotes = wrap('getRemotes')
export const saveRemote = wrap('saveRemote')
export const removeRemote = wrap('removeRemote')
export const setUpstream = wrap('setUpstream')
export const compareRefs = wrap('compareRefs')
export const getComparisonDiff = wrap('getComparisonDiff')
export const getRecoveryEntries = wrap('getRecoveryEntries')
export const restoreRecovery = wrap('restoreRecovery')
export const deleteRecovery = wrap('deleteRecovery')
export const refreshRepoSession = wrap('refreshRepoSession')
export const createRepository = wrap('createRepository')
export const getDefaultBranchName = wrap('getDefaultBranchName')
export const getEnclosingWorkTree = wrap('getEnclosingWorkTree')
export const getGitDirs = wrap('getGitDirs')
export const loadHistory = wrap('loadHistory')
export const getCommitDetail = wrap('getCommitDetail')
export const getFileDiff = wrap('getFileDiff')
export const getWorkingTreeDiff = wrap('getWorkingTreeDiff')
export const getFileHistory = wrap('getFileHistory')
export const getBlame = wrap('getBlame')
export const getWorkTreeFile = wrap('getWorkTreeFile')
export const getStatus = wrap('getStatus')
export const getWatchFingerprint = wrap('getWatchFingerprint')
export const ensureCommitGraph = wrap('ensureCommitGraph')
export const filterIgnoredPaths = wrap('filterIgnoredPaths')
export const filterIgnoredFolders = wrap('filterIgnoredFolders')
export const getBranches = wrap('getBranches')
export const getRemoteBranches = wrap('getRemoteBranches')
export const getTags = wrap('getTags')
export const stagePaths = wrap('stagePaths')
export const unstagePaths = wrap('unstagePaths')
export const applyPartial = wrap('applyPartial')
export const cherryPickCommit = wrap('cherryPickCommit')
export const revertCommit = wrap('revertCommit')
export const getSequencerOp = wrap('getSequencerOp')
export const sequencerStep = wrap('sequencerStep')
export const countCommitsAfter = wrap('countCommitsAfter')
export const resetToCommit = wrap('resetToCommit')
export const createTag = wrap('createTag')
export const deleteTag = wrap('deleteTag')
export const planDiscard = wrap('planDiscard')
export const restoreWorktree = wrap('restoreWorktree')
export const commit = wrap('commit')
export const checkoutRef = wrap('checkoutRef')
export const checkoutRemoteBranch = wrap('checkoutRemoteBranch')
export const createBranch = wrap('createBranch')
export const renameBranch = wrap('renameBranch')
export const mergeRef = wrap('mergeRef')
export const rebaseOnto = wrap('rebaseOnto')
export const rebaseContinue = wrap('rebaseContinue')
export const rebaseAbort = wrap('rebaseAbort')
export const isRebaseInProgress = wrap('isRebaseInProgress')
export const rebaseSkip = wrap('rebaseSkip')
export const getEditableCommits = wrap('getEditableCommits')
export const editCommits = wrap('editCommits')
export const isMergeInProgress = wrap('isMergeInProgress')
export const mergeAbort = wrap('mergeAbort')
export const deleteBranch = wrap('deleteBranch')
export const stashSave = wrap('stashSave')
export const listStashes = wrap('listStashes')
export const getStashFiles = wrap('getStashFiles')
export const getStashFileDiff = wrap('getStashFileDiff')
export const stashApply = wrap('stashApply')
export const stashPop = wrap('stashPop')
export const stashDrop = wrap('stashDrop')
export const listConflictFiles = wrap('listConflictFiles')
export const getMergeSides = wrap('getMergeSides')
export const saveMergeResult = wrap('saveMergeResult')
export const resolveConflictSide = wrap('resolveConflictSide')
export const getGitIdentity = wrap('getGitIdentity')
export const setGitIdentity = wrap('setGitIdentity')
export const inspectRepoForRemoval = wrap('inspectRepoForRemoval')
export const getWorktreeInfo = wrap('getWorktreeInfo')
export const pruneWorktree = wrap('pruneWorktree')
export const listWorktreeItems = wrap('listWorktreeItems')
export const addWorktree = wrap('addWorktree')
export const removeWorktree = wrap('removeWorktree')
export const lockWorktree = wrap('lockWorktree')
export const unlockWorktree = wrap('unlockWorktree')
export const pruneMissingWorktrees = wrap('pruneMissingWorktrees')

export { friendlyCommitError } from './operations'
