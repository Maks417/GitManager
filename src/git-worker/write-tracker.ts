import { AsyncLocalStorage } from 'async_hooks'
import { GitCancelledError } from './git-cancelled'

/**
 * Operations that are changing a work tree, index or refs right now. Quitting waits for them: Git stopped
 * half-way through a checkout or merge leaves a half-updated work tree and a stale index.lock behind.
 */
const running = new Map<number, string>()
let nextId = 1
let closed = false
let idleWaiters: (() => void)[] = []

/** Set in everything an operation does, so the Git commands it starts can be told from the others. */
const insideWrite = new AsyncLocalStorage<true>()

/** Run `run` as a write of the Git method `method`. Refused once the app is quitting. */
export async function whileWriting<T>(method: string, run: () => Promise<T> | T): Promise<T> {
  assertWritesOpen()
  const id = nextId++
  running.set(id, method)
  try {
    return await insideWrite.run(true, async () => run())
  } finally {
    running.delete(id)
    if (running.size === 0) {
      const waiters = idleWaiters
      idleWaiters = []
      for (const resolve of waiters) resolve()
    }
  }
}

/** Whether the calling code belongs to an operation run by `whileWriting`. */
export function isInsideWrite(): boolean {
  return insideWrite.getStore() === true
}

/** Method names of the running writes, oldest first. */
export function runningWrites(): string[] {
  return [...running.values()]
}

/** Resolves once nothing is writing. */
export function writesFinished(): Promise<void> {
  if (running.size === 0) return Promise.resolve()
  return new Promise((resolve) => idleWaiters.push(resolve))
}

/** The app is quitting: running writes go on, new ones are refused. */
export function closeWrites(): void {
  closed = true
}

/** The app stays open after all (an update that could not be installed). */
export function reopenWrites(): void {
  closed = false
}

export function writesClosed(): boolean {
  return closed
}

export function assertWritesOpen(): void {
  if (closed) throw new GitCancelledError('Git Manager is closing.')
}
