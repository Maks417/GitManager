import { net } from 'electron'

/** One GET request. A redirect is returned as the 3xx response it is, with its `Location`, never followed. */
export type HostFetch = (
  url: string,
  init: { headers: Record<string, string>; signal: AbortSignal }
) => Promise<Response>

/** Statuses whose `Response` may not have a body. */
const NO_BODY = [204, 205, 304]

/**
 * Requests through Chromium's network stack, so the system's proxy, PAC file and certificates apply as they do in
 * a browser. It uses `net.request` and not `net.fetch`: with `redirect: 'manual'`, `net.fetch` rejects with
 * "Redirect was cancelled" and never says where the redirect leads. Cookies are neither sent nor stored, which is
 * the default of `net.request`, and `no-store` keeps private listings out of the disk cache.
 */
export const electronFetch: HostFetch = async (url, { headers, signal }) => {
  signal.throwIfAborted()
  const request = net.request({ url, redirect: 'manual', cache: 'no-store' })
  let onAbort = (): void => undefined
  try {
    return await new Promise<Response>((resolve, reject) => {
      onAbort = () => {
        reject(signal.reason)
        request.abort()
      }
      signal.addEventListener('abort', onAbort)
      for (const [name, value] of Object.entries(headers)) request.setHeader(name, value)
      request.on('redirect', (status, _method, location) => {
        resolve(new Response(null, { status, headers: { location } }))
        request.abort()
      })
      request.on('error', reject)
      request.on('response', (message) => {
        const chunks: Buffer[] = []
        message.on('data', (chunk) => chunks.push(chunk))
        message.on('error', reject)
        message.on('aborted', () => reject(new Error('The connection was closed before the response was complete.')))
        message.on('end', () => {
          // Thrown here, an error would escape the promise and reach the main process as uncaught.
          try {
            const responseHeaders = new Headers()
            for (const [name, value] of Object.entries(message.headers)) {
              for (const item of [value].flat()) responseHeaders.append(name, item)
            }
            const body = NO_BODY.includes(message.statusCode) ? null : Buffer.concat(chunks)
            resolve(new Response(body, { status: message.statusCode, headers: responseHeaders }))
          } catch (error) {
            reject(error)
          }
        })
      })
      request.end()
    })
  } finally {
    // Not on the request's `close` event: that comes once the request is sent, before any answer.
    signal.removeEventListener('abort', onAbort)
  }
}
