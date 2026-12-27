import { AsyncLocalStorage } from 'async_hooks'

/** Rejects the request whose code is running, also from its later callbacks. */
const currentRequest = new AsyncLocalStorage<(err: unknown) => void>()

/**
 * Run a request so that an exception thrown later, by one of its stream or timer callbacks, can still fail it.
 * Such an exception reaches no promise: the caller, and the queue slot the request holds, would wait forever.
 */
export function guardRequest<T>(run: () => T | Promise<T>): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    currentRequest.run(reject, () => {
      void (async () => run())().then(resolve, reject)
    })
  })
}

/** Fail the request that an uncaught exception came from. False when it came from no request. */
export function failCurrentRequest(err: unknown): boolean {
  const fail = currentRequest.getStore()
  if (!fail) return false
  fail(err)
  return true
}
