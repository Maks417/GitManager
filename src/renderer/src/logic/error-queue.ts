/**
 * The errors of the app-level banner.
 *
 * When an error goes away:
 * - The user closes it.
 * - The action it came from succeeds later. Callers name the action with a `source` (see `errorSource`), and
 *   report its success with that source. Another action, or its success, leaves the error alone.
 * - An error without a source cannot be matched with a retry, and one about loading something to show (see
 *   `viewErrorSource`) may never get one. The start of a later action, `setError(null)`, takes these away, but
 *   only once they have been on screen for READ_MS.
 * - The user opens another repository: errors on screen for READ_MS go, newer ones stay and say where they are from.
 *
 * So a new error or an unrelated action never replaces an error before it could be read.
 */
export interface ErrorItem {
  id: number
  message: string
  /** Times the same message arrived. */
  count: number
  /** What has to succeed for the error to be over; NO_SOURCE when the caller did not say. */
  sources: readonly string[]
  /** When it last arrived (ms). */
  at: number
  /** Since when it is among the errors shown; null while folded into "and N more". */
  shownAt: number | null
  /** The repository it came from, once another one is open. */
  repoName?: string
}

export interface ErrorQueue {
  /** Newest first. */
  items: readonly ErrorItem[]
  nextId: number
}

export type ErrorQueueAction =
  | { type: 'report'; message: string; source?: string; now: number }
  | { type: 'resolved'; source: string; now: number }
  | { type: 'actionStarted'; now: number }
  | { type: 'repositoryLeft'; name: string; now: number }
  | { type: 'dismiss'; id: number; now: number }
  | { type: 'dismissAll' }

export const NO_ERRORS: ErrorQueue = { items: [], nextId: 1 }

/** Errors shown in full; older ones are folded and come up as the newer ones go. */
export const SHOWN_ERRORS = 3
/** Folded errors beyond this many are dropped, oldest first. */
export const KEPT_ERRORS = 20
/** On screen this long, an error counts as read. */
export const READ_MS = 8000

const NO_SOURCE = ''
const APP_SOURCE = 'app:'
const VIEW_SOURCE = 'view:'

/** Names an action, so that its next success clears its error. Actions of a repository carry its path. */
export function errorSource(action: string, repoPath: string, detail = ''): string {
  return [action, repoPath, detail].join('\0')
}

/** Loading a commit, a diff or more history to show: by the next action the user may be looking at something else. */
export function viewErrorSource(what: string, repoPath: string, detail = ''): string {
  return errorSource(VIEW_SOURCE + what, repoPath, detail)
}

/** An action of the app as a whole: its error stays when another repository is opened. */
export function appErrorSource(action: string): string {
  return APP_SOURCE + action
}

const isRead = (item: ErrorItem, now: number): boolean => item.shownAt !== null && now - item.shownAt >= READ_MS

function withItems(queue: ErrorQueue, items: readonly ErrorItem[], now: number, nextId = queue.nextId): ErrorQueue {
  return {
    nextId,
    items: items.slice(0, KEPT_ERRORS).map((item, index) => {
      const shownAt = index < SHOWN_ERRORS ? (item.shownAt ?? now) : null
      return shownAt === item.shownAt ? item : { ...item, shownAt }
    })
  }
}

/** Takes the sources that are over off every error, and with its last source the error. */
function withoutSources(
  queue: ErrorQueue,
  now: number,
  isOver: (source: string, item: ErrorItem) => boolean
): ErrorQueue {
  if (!queue.items.some((item) => item.sources.some((source) => isOver(source, item)))) return queue
  const items = queue.items.flatMap((item) => {
    const sources = item.sources.filter((source) => !isOver(source, item))
    if (sources.length === item.sources.length) return [item]
    return sources.length > 0 ? [{ ...item, sources }] : []
  })
  return withItems(queue, items, now)
}

export function errorQueueReducer(queue: ErrorQueue, action: ErrorQueueAction): ErrorQueue {
  switch (action.type) {
    case 'report': {
      const { message, source = NO_SOURCE, now } = action
      const same = queue.items.find((item) => item.message === message && item.repoName === undefined)
      if (same) {
        const sources = same.sources.includes(source) ? same.sources : [...same.sources, source]
        const again = { ...same, sources, count: same.count + 1, at: now, shownAt: now }
        return withItems(queue, [again, ...queue.items.filter((item) => item !== same)], now)
      }
      const item: ErrorItem = { id: queue.nextId, message, count: 1, sources: [source], at: now, shownAt: now }
      return withItems(queue, [item, ...queue.items], now, queue.nextId + 1)
    }
    case 'resolved':
      return withoutSources(queue, action.now, (source) => source === action.source)
    case 'actionStarted':
      return withoutSources(
        queue,
        action.now,
        (source, item) => (source === NO_SOURCE || source.startsWith(VIEW_SOURCE)) && isRead(item, action.now)
      )
    case 'repositoryLeft': {
      const { name, now } = action
      const ofApp = (item: ErrorItem): boolean => item.sources.every((source) => source.startsWith(APP_SOURCE))
      if (queue.items.every(ofApp)) return queue
      const items = queue.items
        .filter((item) => ofApp(item) || !isRead(item, now))
        .map((item) => (ofApp(item) || item.repoName !== undefined ? item : { ...item, repoName: name }))
      return withItems(queue, items, now)
    }
    case 'dismiss':
      if (!queue.items.some((item) => item.id === action.id)) return queue
      return withItems(queue, queue.items.filter((item) => item.id !== action.id), action.now)
    case 'dismissAll':
      return queue.items.length > 0 ? { ...queue, items: [] } : queue
  }
}
