import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createQuitGuard } from '../src/main/quit-guard'

function setup(writing: string[]) {
  let finish = (): void => undefined
  let crash = (): void => undefined
  let answer: (quitNow: boolean) => void = () => undefined
  const git = {
    mayBeWriting: vi.fn(() => writing.length > 0),
    close: vi.fn(async () => writing),
    waitForWrites: vi.fn(
      () =>
        new Promise<void>((resolve, reject) => {
          finish = resolve
          crash = () => reject(new Error('Git worker exited'))
        })
    ),
    cancelAll: vi.fn(),
    reopen: vi.fn()
  }
  const signals: AbortSignal[] = []
  const ask = vi.fn((_method: string | null, signal: AbortSignal) => {
    signals.push(signal)
    return new Promise<boolean>((resolve) => (answer = resolve))
  })
  const quit = vi.fn()
  const guard = createQuitGuard({ git, ask, quit })
  /** Whether the quit was held. */
  const requestQuit = (): boolean => {
    const preventDefault = vi.fn()
    guard.beforeQuit({ preventDefault })
    return preventDefault.mock.calls.length > 0
  }
  return {
    guard, git, ask, quit, signals, requestQuit,
    finish: () => finish(),
    crash: () => crash(),
    answer: (quitNow: boolean) => answer(quitNow)
  }
}

describe('createQuitGuard', () => {
  beforeEach(() => {
    vi.useFakeTimers()
  })
  afterEach(() => {
    vi.useRealTimers()
  })

  it('quits at once when nothing is writing', () => {
    const t = setup([])
    expect(t.requestQuit()).toBe(false)
    expect(t.git.cancelAll).toHaveBeenCalledOnce()
  })

  it('waits for a short write without asking, then lets the quit through', async () => {
    const t = setup(['checkoutRef'])
    expect(t.requestQuit()).toBe(true)
    await vi.advanceTimersByTimeAsync(500)
    expect(t.git.cancelAll).not.toHaveBeenCalled()
    expect(t.quit).not.toHaveBeenCalled()
    t.finish()
    await vi.advanceTimersByTimeAsync(5000)
    expect(t.ask).not.toHaveBeenCalled()
    expect(t.quit).toHaveBeenCalledOnce()
    expect(t.requestQuit()).toBe(false)
  })

  it('closes the question when the write ends', async () => {
    const t = setup(['commit'])
    t.requestQuit()
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.ask).toHaveBeenCalledWith('commit', expect.any(AbortSignal))
    t.finish()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.signals[0]!.aborted).toBe(true)
    expect(t.quit).toHaveBeenCalledOnce()
  })

  it('stops everything on "Quit now"', async () => {
    const t = setup(['commit'])
    t.requestQuit()
    await vi.advanceTimersByTimeAsync(1000)
    t.answer(true)
    await vi.advanceTimersByTimeAsync(0)
    expect(t.git.cancelAll).toHaveBeenCalledOnce()
    expect(t.quit).toHaveBeenCalledOnce()
  })

  it('never shows two questions, and asks again on a new quit after "Wait"', async () => {
    const t = setup(['commit'])
    t.requestQuit()
    expect(t.requestQuit()).toBe(true)
    await vi.advanceTimersByTimeAsync(1000)
    expect(t.requestQuit()).toBe(true)
    expect(t.ask).toHaveBeenCalledTimes(1)
    t.answer(false)
    await vi.advanceTimersByTimeAsync(60_000)
    expect(t.quit).not.toHaveBeenCalled()
    expect(t.ask).toHaveBeenCalledTimes(1)
    t.requestQuit()
    expect(t.ask).toHaveBeenCalledTimes(2)
    expect(t.git.close).toHaveBeenCalledOnce()
  })

  it('quits when the worker exits while waiting', async () => {
    const t = setup(['commit'])
    t.requestQuit()
    await vi.advanceTimersByTimeAsync(10)
    t.crash()
    await vi.advanceTimersByTimeAsync(0)
    expect(t.quit).toHaveBeenCalledOnce()
  })

  it('accepts changes again when a prepared quit is abandoned', async () => {
    const t = setup([])
    await t.guard.prepare()
    expect(t.guard.isQuitting()).toBe(true)
    t.guard.abandon()
    expect(t.git.reopen).toHaveBeenCalledOnce()
    expect(t.guard.isQuitting()).toBe(false)
  })
})
