import type { ZodType, ZodTypeDef } from 'zod'
import { electronFetch, type HostFetch } from './host-fetch'

const TIMEOUT_MS = 20_000

/** Upper bound on listing pages (100 repositories each), so a huge account can't stall the dialog. */
export const MAX_PAGES = 10

/** Redirects followed for one request, all on the host it was made to. */
const MAX_REDIRECTS = 5

let hostFetch: HostFetch = electronFetch

/** Replaces the network, for tests: Electron's is only there in a running app. No argument restores it. */
export function setHostFetch(replacement: HostFetch = electronFetch): void {
  hostFetch = replacement
}

/** Where a redirect leads, or null when the response is not one. */
function redirectTarget(res: Response, url: string): string | null {
  const location = [301, 302, 303, 307, 308].includes(res.status) ? res.headers.get('location') : null
  if (!location) return null
  try {
    return new URL(location, url).href
  } catch {
    return null
  }
}

/**
 * Follows redirects only on the origin of `url`: the headers carry the account's token, which must not reach
 * another site.
 */
async function fetchOnOrigin(url: string, headers: Record<string, string>): Promise<Response> {
  const { host } = new URL(url)
  // One time limit for the whole chain.
  const signal = AbortSignal.timeout(TIMEOUT_MS)
  let current = url
  for (let redirects = 0; redirects <= MAX_REDIRECTS; redirects++) {
    const res = await hostFetch(current, { headers: { 'User-Agent': 'GitManager', ...headers }, signal })
    const target = redirectTarget(res, current)
    if (!target) return res
    if (!sameOrigin(target, url)) {
      throw new Error(`${host} redirected the request to another site; the token was not sent there.`)
    }
    current = target
  }
  throw new Error(`${host} redirected the request too many times.`)
}

/** Gets `url` and checks the answer against `schema`, which names the parts of it that the app uses. */
export async function fetchJson<T>(
  url: string,
  headers: Record<string, string>,
  errorPrefix: string,
  schema: ZodType<T, ZodTypeDef, unknown>
): Promise<{ data: T; headers: Headers }> {
  const res = await fetchOnOrigin(url, headers)
  if (!res.ok) throw new Error(`${errorPrefix} (${res.status})`)
  const { host } = new URL(url)
  const text = await res.text()
  let body: unknown
  try {
    body = JSON.parse(text)
  } catch {
    // Typically the HTML page of a sign-in or proxy in front of the host.
    throw new Error(`${errorPrefix}: ${host} did not answer with JSON.`)
  }
  const parsed = schema.safeParse(body)
  if (!parsed.success) {
    const field = parsed.error.issues[0]?.path.join('.')
    throw new Error(`${errorPrefix}: ${host} sent an unexpected response${field ? ` (check "${field}")` : ''}.`)
  }
  return { data: parsed.data, headers: res.headers }
}

/** URL of the next page from an RFC 8288 `Link` header (GitHub, GitLab). */
export function nextLink(link: string | null): string | null {
  if (!link) return null
  for (const part of link.split(',')) {
    const m = /<([^>]+)>\s*;\s*rel="?next"?/.exec(part)
    if (m) return m[1]!
  }
  return null
}

/** Whether `url` has the scheme, host and port of `base`. */
export function sameOrigin(url: string, base: string): boolean {
  try {
    return new URL(url).origin === new URL(base).origin
  } catch {
    return false
  }
}

/**
 * The next page, only while it stays on the origin of `base`: every request carries the account's token, so a
 * paging link to any other host is not followed.
 */
export function nextLinkOnOrigin(link: string | null, base: string): string | null {
  const next = nextLink(link)
  return next && sameOrigin(next, base) ? next : null
}
