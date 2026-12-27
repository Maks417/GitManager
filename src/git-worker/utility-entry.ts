/**
 * Electron utilityProcess entry for git ops.
 * Receives `{ id, method, args }` and replies `{ id, ok, result | error }`. Network operations sent with
 * `cancellable` also stream `{ type: 'progress', id, progress }` and stop on `{ type: 'cancel', id }`.
 * Log entries go to main as `{ type: 'log', entry }`; main owns the log file.
 */
import { describeThrown, log, logThreshold, setLogSink } from '@shared/log'
import { logFailedRequest } from './git-log'
import { CANCELLABLE_GIT_METHODS, GIT_METHODS } from './method-registry'
import { cancelAllGit, cancelGitIn, GitCancelledError } from './git-runner'
import { holdReadersIn } from './object-reader'
import type { RemoteOpContext } from './ops/branches'
import { stopLongGit } from './ops/stop-long'
import { QUIT_CONTROLS } from './quit-control'
import { failCurrentRequest, guardRequest } from './request-guard'
import { gitRepoScheduler } from './scheduler-instance'

type RpcRequest = { id: number; method: string; args?: unknown[]; cancellable?: boolean }
type RpcCancel = { type: 'cancel'; id: number }

const CANCELLABLE_METHODS = new Set<string>(CANCELLABLE_GIT_METHODS)

const handlers: Record<string, (...args: never[]) => unknown> = {
  ...GIT_METHODS,
  cancelAllGit: () => {
    gitRepoScheduler.cancelAll()
    cancelAllGit()
  },
  cancelGitIn: (root: string) => {
    gitRepoScheduler.cancelIn(root)
    holdReadersIn(root)
    cancelGitIn(root)
  },
  stopLongGit,
  ...QUIT_CONTROLS
}

/** Control methods act on running work, so they must not wait in its queue. */
const CONTROL_METHODS = new Set(['cancelAllGit', 'cancelGitIn', 'stopLongGit', ...Object.keys(QUIT_CONTROLS)])

const running = new Map<number, AbortController>()

const port = process.parentPort
if (!port) {
  console.error('git-utility: no parentPort — not running as utilityProcess')
} else {
  setLogSink('worker', (entry) => port.postMessage({ type: 'log', entry }), logThreshold(process.env.GIT_MANAGER_LOG))
  // One request that throws, even from a later stream or timer callback, must not take the others down with it.
  process.on('uncaughtException', (err) => {
    log('error', 'Uncaught exception', { ...describeThrown(err) })
    failCurrentRequest(err)
  })
  process.on('unhandledRejection', (reason) => {
    log('error', 'Unhandled rejection', { ...describeThrown(reason) })
  })
  port.on('message', (event: { data: RpcRequest | RpcCancel }) => {
    const msg = event.data
    if ('type' in msg && msg.type === 'cancel') {
      gitRepoScheduler.cancelRequest(msg.id)
      running.get(msg.id)?.abort()
      return
    }
    const request = msg as RpcRequest
    void (async () => {
      try {
        const fn = handlers[request.method]
        if (!fn) throw new Error(`Unknown git method: ${request.method}`)
        if (CONTROL_METHODS.has(request.method)) {
          const result = await (fn as (...a: unknown[]) => unknown)(
            ...(request.args ?? [])
          )
          port.postMessage({ id: request.id, ok: true, result })
          return
        }
        const args = [...(request.args ?? [])]
        if (request.cancellable && CANCELLABLE_METHODS.has(request.method)) {
          const controller = new AbortController()
          running.set(request.id, controller)
          const context: RemoteOpContext = {
            signal: controller.signal,
            onProgress: (progress) => port.postMessage({ type: 'progress', id: request.id, progress })
          }
          args.push(context)
        }
        const result = await gitRepoScheduler.schedule(
          request.method,
          args,
          () => guardRequest(() => (fn as (...a: unknown[]) => unknown)(...args)),
          request.id
        )
        port.postMessage({ id: request.id, ok: true, result })
      } catch (err) {
        if (request.cancellable && err instanceof GitCancelledError) {
          port.postMessage({ id: request.id, ok: true, result: { outcome: 'cancelled' } })
          return
        }
        logFailedRequest(request.method, err)
        port.postMessage({
          id: request.id,
          ok: false,
          error: err instanceof Error ? err.message : String(err)
        })
      } finally {
        running.delete(request.id)
      }
    })()
  })
  // Network commands run in their own process group and would outlive this process; stop them with it.
  process.on('exit', () => {
    gitRepoScheduler.cancelAll()
    cancelAllGit()
  })
  port.postMessage({ type: 'ready' })
}
