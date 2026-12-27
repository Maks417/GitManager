import { describe, expect, it } from 'vitest'
import {
  appErrorSource,
  errorQueueReducer,
  errorSource,
  KEPT_ERRORS,
  NO_ERRORS,
  READ_MS,
  SHOWN_ERRORS,
  viewErrorSource,
  type ErrorQueue,
  type ErrorQueueAction
} from '../src/renderer/src/logic/error-queue'

const run = (queue: ErrorQueue, ...actions: ErrorQueueAction[]): ErrorQueue => actions.reduce(errorQueueReducer, queue)
const report = (message: string, source?: string, now = 0): ErrorQueueAction => ({ type: 'report', message, source, now })
const messages = (queue: ErrorQueue): string[] => queue.items.map((item) => item.message)

const PUSH = errorSource('push', '/a')
const FETCH = errorSource('fetch', '/a')

describe('error queue', () => {
  it('keeps earlier errors when another arrives, newest first', () => {
    expect(messages(run(NO_ERRORS, report('one'), report('two')))).toEqual(['two', 'one'])
  })

  it('counts a message that arrives again and moves it to the top', () => {
    const queue = run(NO_ERRORS, report('one', PUSH), report('two'), report('one', PUSH, 5))
    expect(queue.items).toHaveLength(2)
    expect(queue.items[0]).toMatchObject({ id: 1, message: 'one', count: 2, at: 5 })
  })

  it('drops an error once its own action succeeds, not when another does', () => {
    const queue = run(NO_ERRORS, report('push failed', PUSH), report('fetch failed', FETCH))
    expect(messages(run(queue, { type: 'resolved', source: PUSH, now: 1 }))).toEqual(['fetch failed'])
    expect(run(queue, { type: 'resolved', source: errorSource('push', '/b'), now: 1 })).toBe(queue)
  })

  it('keeps a message two actions share until both succeed', () => {
    const queue = run(NO_ERRORS, report('offline', PUSH), report('offline', FETCH))
    const one = run(queue, { type: 'resolved', source: PUSH, now: 1 })
    expect(messages(one)).toEqual(['offline'])
    expect(messages(run(one, { type: 'resolved', source: FETCH, now: 1 }))).toEqual([])
  })

  it('never drops an error with a source because an action starts', () => {
    const queue = run(NO_ERRORS, report('push failed', PUSH))
    expect(run(queue, { type: 'actionStarted', now: READ_MS * 10 })).toBe(queue)
  })

  it.each([undefined, viewErrorSource('file-diff', '/a', 'x')])(
    'drops an error no retry may end when an action starts, but only once it could be read (%s)',
    (source) => {
      const queue = run(NO_ERRORS, report('failed', source))
      expect(run(queue, { type: 'actionStarted', now: READ_MS - 1 })).toBe(queue)
      expect(messages(run(queue, { type: 'actionStarted', now: READ_MS }))).toEqual([])
    }
  )

  it('does not count time spent folded away as read', () => {
    const later = Array.from({ length: SHOWN_ERRORS }, (_, i) => report(`new ${i}`, PUSH, 1))
    const folded = run(NO_ERRORS, report('old'), ...later)
    expect(folded.items[SHOWN_ERRORS]).toMatchObject({ message: 'old', shownAt: null })
    expect(run(folded, { type: 'actionStarted', now: READ_MS * 2 })).toBe(folded)
    const now = READ_MS * 2
    const back = run(folded, { type: 'dismiss', id: folded.items[0]!.id, now })
    expect(back.items.at(-1)).toMatchObject({ message: 'old', shownAt: now })
  })

  it('keeps a limited number', () => {
    const queue = run(NO_ERRORS, ...Array.from({ length: KEPT_ERRORS + 5 }, (_, i) => report(`error ${i}`)))
    expect(queue.items).toHaveLength(KEPT_ERRORS)
    expect(queue.items[0]!.message).toBe(`error ${KEPT_ERRORS + 4}`)
  })

  it('dismisses one or all', () => {
    const queue = run(NO_ERRORS, report('one'), report('two'))
    expect(messages(run(queue, { type: 'dismiss', id: 1, now: 0 }))).toEqual(['two'])
    expect(run(queue, { type: 'dismiss', id: 99, now: 0 })).toBe(queue)
    expect(run(queue, { type: 'dismissAll' }).items).toEqual([])
    expect(run(NO_ERRORS, { type: 'dismissAll' })).toBe(NO_ERRORS)
  })

  it('names the repository of errors kept after another one is opened', () => {
    const left: ErrorQueueAction = { type: 'repositoryLeft', name: 'a', now: READ_MS }
    const queue = run(NO_ERRORS, report('add failed', appErrorSource('add-repo')), report('old', PUSH), report('new', FETCH, 1), left)
    expect(messages(queue)).toEqual(['new', 'add failed'])
    expect(queue.items[0]!.repoName).toBe('a')
    expect(queue.items[1]!.repoName).toBeUndefined()
    // The same message in the other repository is another error.
    expect(messages(run(queue, report('new', errorSource('fetch', '/b'))))).toEqual(['new', 'new', 'add failed'])
    expect(run(NO_ERRORS, left)).toBe(NO_ERRORS)
  })
})
