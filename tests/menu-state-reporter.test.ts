import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createMenuStateReporter, NOTHING_OPEN } from '../src/renderer/src/logic/menu-state-reporter'

const REPO = { hasRepo: true, modalOpen: false }
const DIALOG = { hasRepo: true, modalOpen: true }

describe('createMenuStateReporter', () => {
  beforeEach(() => void vi.useFakeTimers())
  afterEach(() => void vi.useRealTimers())

  it('sends the first state, even when nothing is open', () => {
    const send = vi.fn()
    createMenuStateReporter(send, 50).update(NOTHING_OPEN)
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(50)
    expect(send.mock.calls).toEqual([[NOTHING_OPEN]])
  })

  it('sends only where a burst of changes ends', () => {
    const send = vi.fn()
    const reporter = createMenuStateReporter(send, 50)
    reporter.update(REPO)
    vi.advanceTimersByTime(30)
    reporter.update(DIALOG)
    vi.advanceTimersByTime(30)
    expect(send).not.toHaveBeenCalled()
    vi.advanceTimersByTime(20)
    expect(send.mock.calls).toEqual([[DIALOG]])
  })

  it('sends a change of what the host calls a pull request', () => {
    const send = vi.fn()
    const reporter = createMenuStateReporter(send, 50)
    for (const requestNoun of [undefined, null, 'pull request', 'merge request', 'merge request'] as const) {
      reporter.update({ ...REPO, requestNoun })
      vi.advanceTimersByTime(50)
    }
    expect(send.mock.calls.map(([state]) => state.requestNoun)).toEqual([undefined, 'pull request', 'merge request'])
  })

  it('sends nothing when one dialog gives way to another', () => {
    const send = vi.fn()
    const reporter = createMenuStateReporter(send, 50)
    reporter.update(DIALOG)
    vi.advanceTimersByTime(50)
    reporter.update(REPO)
    reporter.update({ ...DIALOG })
    vi.advanceTimersByTime(50)
    expect(send).toHaveBeenCalledTimes(1)
  })
})
