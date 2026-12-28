import { normalize } from 'path'
import { GitCancelledError } from './git-runner'
import type { GitMethodName } from './method-registry'
import { isPathInside } from './path-utils'
import { assertWritesOpen, whileWriting } from './write-tracker'

export { GitCancelledError } from './git-runner'

/**
 * What a method does to the repository, which decides what may run beside it (`MAY_RUN_BESIDE`).
 *
 * - `read`: only reads. Up to READ_CONCURRENCY at once.
 * - `local`: changes the index, the work tree and the refs of this repository's own work (HEAD's branch, the
 *   stash, recovery backups): staging, discarding, committing, stashing. It neither reads nor writes
 *   remote-tracking refs or FETCH_HEAD.
 * - `mutate`: every other change: checkout, merge, rebase, branches, tags, remotes, worktrees, settings.
 * - `fetch`: `git fetch`. Writes new objects, `refs/remotes/*`, tags and FETCH_HEAD.
 * - `network`: pull, push and publish. They read or move the local branch as well.
 * - `maintenance`: background housekeeping (commit-graph). Starts only when the repository is idle and then
 *   holds nothing up, since it only adds files Git reads when they are complete.
 */
export type GitLane = 'read' | 'local' | 'mutate' | 'fetch' | 'network' | 'maintenance'

/**
 * `MAY_RUN_BESIDE[a][b]`: whether a job of lane `a` may start while one of lane `b` runs.
 *
 * `local` and `fetch` go together: they write different refs and files, both only ever add objects, and Git locks
 * each ref, `packed-refs` and the index itself. Automatic maintenance at the end of a fetch keeps recent
 * unreachable objects, so it cannot remove what a commit has just written. Nothing else runs beside a fetch: a
 * merge, rebase, branch deletion or push gives another result once `refs/remotes/*` has moved, and a checkout could
 * switch to a branch that a mirroring refspec is about to update.
 */
export const MAY_RUN_BESIDE: Record<GitLane, Record<GitLane, boolean>> = {
  read: { read: true, local: false, mutate: false, fetch: true, network: true, maintenance: true },
  local: { read: false, local: false, mutate: false, fetch: true, network: false, maintenance: true },
  mutate: { read: false, local: false, mutate: false, fetch: false, network: false, maintenance: true },
  fetch: { read: true, local: true, mutate: false, fetch: false, network: false, maintenance: true },
  network: { read: true, local: false, mutate: false, fetch: false, network: false, maintenance: true },
  maintenance: { read: false, local: false, mutate: false, fetch: false, network: false, maintenance: false }
}
const LANES = Object.keys(MAY_RUN_BESIDE) as GitLane[]

export type GitPriority = 0 | 1 | 2

export interface GitMethodMeta {
  lane: GitLane
  /** 0 = user mutations / network, 1 = interactive reads, 2 = background reads. */
  priority: GitPriority
  /** Index of the repository path argument, or -1 when the method is not per-repo. */
  repoArgIndex: number
}

const READ: GitMethodMeta = { lane: 'read', priority: 1, repoArgIndex: 0 }
const READ_BG: GitMethodMeta = { lane: 'read', priority: 2, repoArgIndex: 0 }
const MUTATE: GitMethodMeta = { lane: 'mutate', priority: 0, repoArgIndex: 0 }
const LOCAL: GitMethodMeta = { lane: 'local', priority: 0, repoArgIndex: 0 }
const FETCH: GitMethodMeta = { lane: 'fetch', priority: 0, repoArgIndex: 0 }
const NETWORK: GitMethodMeta = { lane: 'network', priority: 0, repoArgIndex: 0 }
const MAINTENANCE: GitMethodMeta = { lane: 'maintenance', priority: 2, repoArgIndex: 0 }
const GLOBAL_READ: GitMethodMeta = { lane: 'read', priority: 1, repoArgIndex: -1 }

/** Exhaustive lane/priority metadata for every git-worker RPC method. */
export const GIT_METHOD_META: Record<GitMethodName, GitMethodMeta> = {
  getRemotes: READ,
  saveRemote: MUTATE,
  removeRemote: MUTATE,
  setUpstream: MUTATE,
  compareRefs: READ,
  getComparisonDiff: READ,
  getRecoveryEntries: READ,
  restoreRecovery: MUTATE,
  deleteRecovery: MUTATE,
  publishBranch: NETWORK,
  inspectRepository: READ,
  inspectRepoSettings: READ,
  refreshRepoSession: READ_BG,
  createRepository: { lane: 'mutate', priority: 0, repoArgIndex: -1 },
  getDefaultBranchName: GLOBAL_READ,
  getEnclosingWorkTree: READ,
  cloneRepository: { lane: 'mutate', priority: 0, repoArgIndex: -1 },
  getGitDirs: READ,
  loadHistory: READ,
  getCommitDetail: READ,
  getFileDiff: READ,
  getWatchFingerprint: READ_BG,
  getTrackedNoise: READ_BG,
  ensureCommitGraph: MAINTENANCE,
  getWorktreeInfo: READ,
  pruneWorktree: MUTATE,
  listWorktreeItems: READ,
  addWorktree: MUTATE,
  removeWorktree: MUTATE,
  lockWorktree: MUTATE,
  unlockWorktree: MUTATE,
  pruneMissingWorktrees: MUTATE,
  getWorkingTreeDiff: READ,
  getFileHistory: READ,
  getBlame: READ,
  getWorkTreeFile: READ,
  getStatus: READ_BG,
  filterIgnoredPaths: READ_BG,
  filterIgnoredFolders: READ_BG,
  getBranches: READ_BG,
  getRemoteBranches: READ_BG,
  getTags: READ_BG,
  stagePaths: LOCAL,
  unstagePaths: LOCAL,
  applyPartial: LOCAL,
  planDiscard: LOCAL,
  restoreWorktree: LOCAL,
  commit: LOCAL,
  fetchRemote: FETCH,
  pullRemote: NETWORK,
  pushRemote: NETWORK,
  forcePushRemote: NETWORK,
  checkoutRef: MUTATE,
  checkoutRemoteBranch: MUTATE,
  createBranch: MUTATE,
  renameBranch: MUTATE,
  mergeRef: MUTATE,
  rebaseOnto: MUTATE,
  rebaseContinue: MUTATE,
  rebaseAbort: MUTATE,
  rebaseSkip: MUTATE,
  getEditableCommits: READ,
  editCommits: MUTATE,
  isRebaseInProgress: READ_BG,
  isMergeInProgress: READ_BG,
  mergeAbort: MUTATE,
  deleteBranch: MUTATE,
  cherryPickCommit: MUTATE,
  revertCommit: MUTATE,
  getSequencerOp: READ_BG,
  sequencerStep: MUTATE,
  countCommitsAfter: READ,
  resetToCommit: MUTATE,
  createTag: MUTATE,
  deleteTag: MUTATE,
  pushTag: NETWORK,
  stashSave: LOCAL,
  listStashes: READ,
  getStashFiles: READ,
  getStashFileDiff: READ,
  stashApply: LOCAL,
  stashPop: LOCAL,
  stashDrop: LOCAL,
  listConflictFiles: READ,
  getMergeSides: READ,
  saveMergeResult: MUTATE,
  resolveConflictSide: MUTATE,
  getGitIdentity: READ_BG,
  setGitIdentity: MUTATE,
  inspectRepoForRemoval: READ
}

/** Changes a repository for as long as it runs. A clone does not count: cancelling it removes its folder. */
export function writesRepository(method: string): boolean {
  const lane = GIT_METHOD_META[method as GitMethodName]?.lane
  return (lane === 'mutate' || lane === 'local') && method !== 'cloneRepository'
}

/** While the app is quitting only reads may still be asked for. */
export function assertMayStart(method: string): void {
  const lane = GIT_METHOD_META[method as GitMethodName]?.lane
  if (lane && lane !== 'read') assertWritesOpen()
}

/** The queue a repository path belongs to, shared by every job submitted for that path. */
interface Root {
  hint: string
  /** The bucket's key; null while Git is still being asked for the common directory. */
  key: string | null
  /** Jobs that have not ended yet. All of them use this entry, so they cannot end up in different buckets. */
  jobs: number
  /** Whether the answer holds for later jobs too: not after a failed lookup, or one before the repository exists. */
  keep: boolean
  /** The lookup takes too long to hold up jobs of other paths any longer. */
  stalled: boolean
}

interface QueuedJob {
  id: number
  order: number
  root: Root | null
  lane: GitLane
  priority: GitPriority
  /** `starting`: has its slot and waits for the object readers to close; can still be cancelled. */
  state: 'queued' | 'starting' | 'cancelled'
  /** Set for background work (see `ScheduleOptions`). */
  onYield?: () => void
  run: () => Promise<unknown>
  resolve: (value: unknown) => void
  reject: (err: unknown) => void
}

interface Bucket {
  running: Record<GitLane, number>
  queue: QueuedJob[]
  /** The running job that gives way to the user's. */
  yielding: QueuedJob | null
}

export interface ScheduleOptions {
  /**
   * Marks work nobody started by hand, such as a background fetch: it must not hold up the user. It runs only when
   * nothing but reads and maintenance is running or waiting in the repository, and is cancelled otherwise. Once a
   * job arrives that may not run beside it, this is called to stop it.
   */
  onYield?: () => void
}

const READ_CONCURRENCY = 2
const GLOBAL_KEY = '_global'
/** How long one path's lookup may hold up changes of other paths, which may belong to the same repository. */
const LOOKUP_WAIT_MS = 5000

export function normalizeRepoKey(repoPath: string): string {
  return normalize(repoPath).replace(/\\/g, '/').toLowerCase()
}

export function extractRepoPath(method: string, args: unknown[]): string | null {
  const meta = GIT_METHOD_META[method as GitMethodName]
  if (!meta || meta.repoArgIndex < 0) {
    if (method === 'cloneRepository') {
      return typeof args[1] === 'string' ? args[1] : null
    }
    if (method === 'createRepository') {
      const path = (args[0] as { path?: string } | undefined)?.path
      return typeof path === 'string' ? path : null
    }
    return null
  }
  const value = args[meta.repoArgIndex]
  if (typeof value === 'string') return value
  if (value && typeof value === 'object' && 'repoPath' in value) {
    const repoPath = (value as { repoPath?: unknown }).repoPath
    return typeof repoPath === 'string' ? repoPath : null
  }
  return null
}

export interface RepoSchedulerOptions {
  /** Resolve the shared git common directory for a work tree (mutations across linked worktrees). */
  resolveCommonDir?: (repoPath: string) => Promise<string>
  readConcurrency?: number
  lookupWaitMs?: number
  /**
   * Called with the repository's key when anything but a read starts and ends. The job waits for what `suspend`
   * returns, which must not reject.
   */
  objectReaders?: { suspend: (key: string) => Promise<void> | null; resume: (key: string) => void }
}

/**
 * Bounds concurrent git-worker RPCs per repository. Scheduling is above operation handlers so their
 * internal Promise.all Git calls cannot deadlock on this queue.
 */
export function createRepoScheduler(options: RepoSchedulerOptions = {}): {
  schedule: <T>(
    method: string,
    args: unknown[],
    run: () => Promise<T> | T,
    requestId?: number,
    options?: ScheduleOptions
  ) => Promise<T>
  cancelRequest: (requestId: number) => boolean
  cancelIn: (root: string) => void
  cancelAll: () => void
} {
  const buckets = new Map<string, Bucket>()
  const roots = new Map<string, Root>()
  /** Jobs that have not joined their bucket yet, in the order they were submitted. */
  let arrivals: QueuedJob[] = []
  const byRequestId = new Map<number, QueuedJob>()
  const readLimit = options.readConcurrency ?? READ_CONCURRENCY
  let nextSyntheticId = -1
  let nextOrder = 0

  const keyOf = (job: QueuedJob): string | null => (job.root ? job.root.key : GLOBAL_KEY)

  const bucketFor = (key: string): Bucket => {
    let bucket = buckets.get(key)
    if (!bucket) {
      bucket = { running: { read: 0, local: 0, mutate: 0, fetch: 0, network: 0, maintenance: 0 }, queue: [], yielding: null }
      buckets.set(key, bucket)
    }
    return bucket
  }

  const leaveRoot = (root: Root | null): void => {
    if (!root) return
    root.jobs--
    if (root.jobs === 0 && root.key !== null && !root.keep && roots.get(root.hint) === root) roots.delete(root.hint)
  }

  const enterRoot = (method: string, repoPath: string): Root => {
    const hint = normalizeRepoKey(repoPath)
    const known = roots.get(hint)
    if (known) {
      known.jobs++
      return known
    }
    const lookup = options.resolveCommonDir
    const root: Root = { hint, key: lookup ? null : hint, jobs: 1, keep: true, stalled: false }
    roots.set(hint, root)
    if (!lookup) return root
    const timer = setTimeout(() => {
      root.stalled = true
      admit()
    }, options.lookupWaitMs ?? LOOKUP_WAIT_MS)
    timer.unref()
    const settle = (key: string, keep: boolean): void => {
      clearTimeout(timer)
      root.key = key
      root.keep = keep
      if (root.jobs === 0 && !keep && roots.get(hint) === root) roots.delete(hint)
      admit()
    }
    // A clone or a new repository is not there yet: what Git says now may be the repository around its folder.
    const exists = (GIT_METHOD_META[method as GitMethodName]?.repoArgIndex ?? 0) >= 0
    lookup(repoPath).then(
      (commonDir) => settle(normalizeRepoKey(commonDir), exists),
      // Expected for a folder that is missing or no repository: the operation itself then reports it.
      () => settle(hint, false)
    )
    return root
  }

  /**
   * Move the jobs whose repository is known by now to their buckets, in the order they were submitted. While an
   * earlier change still waits for its lookup, all that follows waits with it: two paths can be worktrees of one
   * repository, and only the lookup tells.
   */
  const admit = (): void => {
    let held = false
    const waiting: QueuedJob[] = []
    const joining: QueuedJob[] = []
    for (const job of arrivals) {
      if (keyOf(job) === null) {
        if (job.lane !== 'read' && !job.root?.stalled) held = true
        waiting.push(job)
      } else if (held) waiting.push(job)
      else joining.push(job)
    }
    arrivals = waiting
    for (const job of joining) {
      const key = keyOf(job)!
      bucketFor(key).queue.push(job)
      pump(key)
    }
  }

  const start = (key: string, bucket: Bucket, job: QueuedJob): void => {
    bucket.queue.splice(bucket.queue.indexOf(job), 1)
    bucket.running[job.lane]++
    job.state = 'starting'
    if (job.onYield) bucket.yielding = job
    const readers = job.lane === 'read' ? undefined : options.objectReaders
    // Before the caller hears of it, so that what it asks for next finds the queue without this job.
    const end = (): void => {
      readers?.resume(key)
      bucket.running[job.lane]--
      if (bucket.yielding === job) bucket.yielding = null
      leaveRoot(job.root)
      pump(key)
    }
    const begin = (): Promise<unknown> => {
      if (job.state === 'cancelled') throw new GitCancelledError()
      byRequestId.delete(job.id)
      return job.run()
    }
    void (readers?.suspend(key) ?? Promise.resolve()).then(begin).then(
      (value) => {
        end()
        job.resolve(value)
      },
      (err: unknown) => {
        end()
        job.reject(err)
      }
    )
  }

  /** The lanes with running jobs that `lane` may not run beside. */
  const blockers = (bucket: Bucket, lane: GitLane): GitLane[] =>
    LANES.filter((other) => bucket.running[other] > 0 && !MAY_RUN_BESIDE[lane][other])

  /** Whether nothing the user started is running or waiting. */
  const isQuiet = (bucket: Bucket): boolean =>
    LANES.every((lane) => lane === 'read' || lane === 'maintenance' || bucket.running[lane] === 0) &&
    bucket.queue.every((job) => job.lane === 'read' || job.lane === 'maintenance' || job.onYield)

  /** Stop the background job of this bucket: one of the user's waits for it. */
  const giveWay = (bucket: Bucket): void => {
    const job = bucket.yielding
    if (!job) return
    bucket.yielding = null
    // Still waiting for the object readers: it must not begin.
    if (byRequestId.has(job.id)) dropJob(job)
    job.onYield?.()
  }

  const pump = (key: string): void => {
    const bucket = bucketFor(key)
    bucket.queue.sort((a, b) => a.priority - b.priority || a.order - b.order)

    // A change or transfer that has to wait keeps the ones queued after it waiting too (FIFO).
    let exclusiveWaiting = false
    // A change waiting only for running reads: later reads wait, or a stream of them would starve it.
    let readsHeld = false
    for (const job of [...bucket.queue]) {
      const blocked = blockers(bucket, job.lane)
      if (job.lane === 'read') {
        if (blocked.length === 0 && !readsHeld && bucket.running.read < readLimit) start(key, bucket, job)
      } else if (job.lane === 'maintenance') {
        if (blocked.length === 0 && bucket.queue.every((queued) => queued.lane === 'maintenance')) start(key, bucket, job)
      } else if (job.onYield) {
        if (isQuiet(bucket)) start(key, bucket, job)
        else dropJob(job)
      } else if (!exclusiveWaiting) {
        if (blocked.length === 0) {
          start(key, bucket, job)
          continue
        }
        if (bucket.yielding && blocked.includes(bucket.yielding.lane)) giveWay(bucket)
        exclusiveWaiting = true
        readsHeld = blocked.every((lane) => lane === 'read')
      }
    }
  }

  const dropJob = (job: QueuedJob): void => {
    byRequestId.delete(job.id)
    if (job.state === 'starting') {
      // Its slot is given back by `start`.
      job.state = 'cancelled'
      job.reject(new GitCancelledError())
      return
    }
    const key = keyOf(job)
    const bucket = key === null ? undefined : buckets.get(key)
    if (bucket) bucket.queue = bucket.queue.filter((queued) => queued !== job)
    arrivals = arrivals.filter((waiting) => waiting !== job)
    leaveRoot(job.root)
    job.reject(new GitCancelledError())
  }

  /** After jobs were dropped: what waited behind them may go on. */
  const release = (): void => {
    admit()
    for (const [key, bucket] of buckets) if (bucket.queue.length > 0) pump(key)
  }

  return {
    schedule<T>(
      method: string,
      args: unknown[],
      run: () => Promise<T> | T,
      requestId = nextSyntheticId--,
      { onYield }: ScheduleOptions = {}
    ): Promise<T> {
      const meta = GIT_METHOD_META[method as GitMethodName] ?? READ
      const repoPath = extractRepoPath(method, args)

      return new Promise<T>((resolve, reject) => {
        assertMayStart(method)
        const job: QueuedJob = {
          id: requestId,
          order: nextOrder++,
          root: repoPath ? enterRoot(method, repoPath) : null,
          lane: meta.lane,
          priority: meta.priority,
          state: 'queued',
          onYield,
          run: async () => (writesRepository(method) ? whileWriting(method, run) : run()),
          resolve: (value) => resolve(value as T),
          reject
        }
        byRequestId.set(requestId, job)
        arrivals.push(job)
        admit()
      })
    },

    cancelRequest(requestId) {
      const job = byRequestId.get(requestId)
      if (!job) return false
      dropJob(job)
      release()
      return true
    },

    cancelIn(root) {
      const normalizedRoot = normalizeRepoKey(root)
      for (const job of [...byRequestId.values()]) {
        const hint = job.root?.hint
        if (!hint) continue
        if (isPathInside(normalizedRoot, hint) || isPathInside(hint, normalizedRoot)) dropJob(job)
      }
      // The folder is about to go; another repository may take its place.
      for (const known of [...roots.values()]) {
        if (!isPathInside(normalizedRoot, known.hint)) continue
        known.keep = false
        if (known.jobs === 0 && known.key !== null) roots.delete(known.hint)
      }
      release()
    },

    cancelAll() {
      for (const job of [...byRequestId.values()]) dropJob(job)
      release()
    }
  }
}
