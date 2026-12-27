/** When the app looks for updates again while it stays open. Times are wall-clock milliseconds. */
const HOUR_MS = 60 * 60 * 1000

export const RECHECK_MS = 6 * HOUR_MS
/** Each interval is up to this much shorter or longer, so that installed apps do not all ask at the same time. */
export const RECHECK_JITTER_MS = HOUR_MS / 2
/**
 * How often the app compares the clock with the time of the next check. One timer for the whole interval would
 * stand still while the computer sleeps, and a laptop closed every evening would rarely get to a check.
 */
export const TICK_MS = 10 * 60 * 1000

export interface UpdaterActivity {
  /** A check is running. */
  checking: boolean
  /** An update is being downloaded. */
  downloading: boolean
  /** An update is ready; it installs when the app quits, and the next start looks for a newer one. */
  downloaded: boolean
  /** The app is about to quit and install. */
  installing: boolean
}

/** The time of the check after one at `now`; `random` is from 0 up to 1, as from `Math.random()`. */
export function nextCheckAt(now: number, random: number): number {
  return now + RECHECK_MS + (random * 2 - 1) * RECHECK_JITTER_MS
}

/** Whether to check at this tick. A check that is due but not possible now stays due for the next tick. */
export function shouldCheckNow(now: number, dueAt: number, activity: UpdaterActivity): boolean {
  if (activity.checking || activity.downloading || activity.downloaded || activity.installing) return false
  // Further away than any interval: the clock was set back, and waiting for it could take years.
  return now >= dueAt || dueAt - now > RECHECK_MS + RECHECK_JITTER_MS
}
