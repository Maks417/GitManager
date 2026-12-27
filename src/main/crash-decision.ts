/** A window that dies again this soon after being reloaded would only do it once more. */
export const CRASH_LOOP_MS = 10_000

/** What to do when the window's process is gone: reload it once, or ask when that did not help. */
export function crashAction(reason: string, now: number, lastCrashAt: number | null): 'ignore' | 'reload' | 'ask' {
  if (reason === 'clean-exit') return 'ignore'
  return lastCrashAt !== null && now - lastCrashAt <= CRASH_LOOP_MS ? 'ask' : 'reload'
}
