/** Lets `max` calls through per `windowMs`. `skipped` tells how many were held back since the last one allowed. */
export function createRateLimiter(max: number, windowMs: number): (now?: number) => { allowed: boolean; skipped: number } {
  let windowStart = -Infinity
  let used = 0
  let held = 0
  return (now = Date.now()) => {
    if (now - windowStart >= windowMs) {
      windowStart = now
      used = 0
    }
    if (used >= max) {
      held++
      return { allowed: false, skipped: 0 }
    }
    used++
    const skipped = held
    held = 0
    return { allowed: true, skipped }
  }
}
