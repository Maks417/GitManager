import { describe, expect, it } from 'vitest'
import { nextCheckAt, RECHECK_JITTER_MS, RECHECK_MS, shouldCheckNow } from '../src/main/update-schedule'

const idle = { checking: false, downloading: false, downloaded: false, installing: false }
const now = 1_700_000_000_000

describe('nextCheckAt', () => {
  it('is about six hours away, give or take the jitter', () => {
    expect(nextCheckAt(now, 0)).toBe(now + RECHECK_MS - RECHECK_JITTER_MS)
    expect(nextCheckAt(now, 0.5)).toBe(now + RECHECK_MS)
    expect(nextCheckAt(now, 0.999)).toBeLessThan(now + RECHECK_MS + RECHECK_JITTER_MS)
  })
})

describe('shouldCheckNow', () => {
  it('waits until the check is due, and catches up after sleep', () => {
    expect(shouldCheckNow(now, now + 1, idle)).toBe(false)
    expect(shouldCheckNow(now, now, idle)).toBe(true)
    expect(shouldCheckNow(now + 10 * RECHECK_MS, now, idle)).toBe(true)
  })

  it.each(['checking', 'downloading', 'downloaded', 'installing'] as const)('does not check while %s', (key) => {
    expect(shouldCheckNow(now, now, { ...idle, [key]: true })).toBe(false)
  })

  it('checks when the clock was set back', () => {
    expect(shouldCheckNow(now - 100 * RECHECK_MS, now, idle)).toBe(true)
  })
})
