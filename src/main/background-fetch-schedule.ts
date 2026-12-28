/** When the open repository is fetched in the background. Times are wall-clock milliseconds. */

const MINUTE_MS = 60_000

/** A repository just opened is fetched after this long, unless its last fetch is more recent than the interval. */
export const FIRST_DELAY_MS = 30_000
/** After a fetch that gave way to the user's action. */
export const RETRY_MS = MINUTE_MS
/** The longest pause after failures, unless the interval itself is longer. */
export const MAX_BACKOFF_MS = 2 * 60 * MINUTE_MS
/** With the window hidden or the computer unused for longer than this, nothing is fetched. */
export const AWAY_AFTER_MS = 30 * MINUTE_MS
/**
 * The clock is compared with the due time at least this often. One timer for the whole interval would stand still
 * while the computer sleeps; and however many intervals passed, one fetch is due afterwards.
 */
export const TICK_MS = 30_000
/** After waking up, the network gets this long to come back. */
export const WAKE_DELAY_MS = 15_000

/** What is known about a repository since the app started, or since the preference was turned on. */
export interface FetchRecord {
  /** The last fetch or pull that ended, whoever started it. */
  lastAttemptAt: number | null
  lastFetchedAt: number | null
  /** Background fetches that failed in a row. */
  failures: number
  /** No more until the user's own fetch, pull or push got in. */
  paused: boolean
}

export const NEVER_FETCHED: FetchRecord = { lastAttemptAt: null, lastFetchedAt: null, failures: 0, paused: false }

export interface Timing {
  intervalMs: number
  firstDelayMs: number
}

/** The interval, doubled with every failure after the first. */
export function pauseAfter(intervalMs: number, failures: number): number {
  const doubled = intervalMs * 2 ** Math.min(Math.max(0, failures - 1), 10)
  return Math.min(doubled, Math.max(intervalMs, MAX_BACKOFF_MS))
}

/** The time of the next fetch, or null while paused. `openedAt`: when the repository was opened, or the preference turned on. */
export function dueAt(record: FetchRecord, openedAt: number, { intervalMs, firstDelayMs }: Timing): number | null {
  if (record.paused) return null
  const first = openedAt + firstDelayMs
  if (record.lastAttemptAt === null) return first
  return Math.max(first, record.lastAttemptAt + pauseAfter(intervalMs, record.failures))
}

export interface Surroundings {
  /** A Git action or transfer of the user is running. */
  occupied: boolean
  online: boolean
  /** How long the window has been hidden; 0 while it shows. */
  hiddenMs: number
  /** How long nobody has used the computer. */
  idleMs: number
}

/** Whether to fetch at this tick. One that is due but not possible now stays due for the next tick. */
export function shouldFetchNow(now: number, due: number | null, around: Surroundings): boolean {
  if (due === null || now < due) return false
  return !around.occupied && around.online && Math.max(around.hiddenMs, around.idleMs) < AWAY_AFTER_MS
}

/** Time until the next look at the clock. One that is overdue waits for something else to end, so it is looked at soon. */
export function nextTickIn(now: number, due: number | null): number {
  if (due === null) return TICK_MS
  return now >= due ? 5000 : Math.min(TICK_MS, due - now)
}
