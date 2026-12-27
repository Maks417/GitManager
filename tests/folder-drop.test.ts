import { describe, expect, it, vi } from 'vitest'
import type { PickedRepository, Repository } from '../src/shared/ipc'
import { addDroppedItems, isFileDrag, summarizeDrop, type DropActions } from '../src/renderer/src/logic/folder-drop'

const repo = (path: string): Repository => ({ id: path, name: path.slice(1), path, currentBranch: 'main', remotes: [] })
const added = (path: string): PickedRepository => ({ outcome: 'added', repo: repo(path) })
const asks = (path: string): PickedRepository => ({
  outcome: 'confirm',
  path,
  settings: [{ key: 'core.fsmonitor', value: 'run-me', submodule: null }]
})

const actions = (outcomes: Record<string, PickedRepository>, answer = true): DropActions<string> => ({
  add: vi.fn(async (item) => {
    if (!outcomes[item]) throw new Error(`Not a git repository: ${item}`)
    return outcomes[item]
  }),
  ask: vi.fn(async () => answer),
  addConfirmed: vi.fn(async (path) => repo(path)),
  errorMessage: (err) => (err as Error).message
})

describe('isFileDrag', () => {
  it('is true for files from outside only', () => {
    expect(isFileDrag(['Files'])).toBe(true)
    expect(isFileDrag(['text/plain', 'text/html'])).toBe(false)
    expect(isFileDrag([])).toBe(false)
    expect(isFileDrag(undefined)).toBe(false)
  })
})

describe('addDroppedItems', () => {
  it('goes on after an item that fails', async () => {
    const results = await addDroppedItems(['/x', '/a'], actions({ '/a': added('/a') }))
    expect(results).toEqual([
      { outcome: 'failed', message: 'Not a git repository: /x' },
      { outcome: 'added', repo: repo('/a') }
    ])
  })

  it('adds a repository that runs programs only after a yes', async () => {
    const yes = actions({ '/a': asks('/a') })
    expect(await addDroppedItems(['/a'], yes)).toEqual([{ outcome: 'added', repo: repo('/a') }])
    expect(yes.addConfirmed).toHaveBeenCalledWith('/a')

    const no = actions({ '/a': asks('/a'), '/a/src': asks('/a'), '/b': added('/b') }, false)
    const results = await addDroppedItems(['/a', '/a/src', '/b'], no)
    expect(results.map((r) => r.outcome)).toEqual(['declined', 'declined', 'added'])
    expect(no.ask).toHaveBeenCalledOnce()
    expect(no.addConfirmed).not.toHaveBeenCalled()
  })
})

describe('summarizeDrop', () => {
  const ok = (path: string) => ({ outcome: 'added' as const, repo: repo(path) })
  const failed = (message: string) => ({ outcome: 'failed' as const, message })

  it('opens the first one added and counts the new ones', () => {
    expect(summarizeDrop([failed('No'), ok('/a'), ok('/b'), ok('/b')], new Set())).toEqual({
      open: repo('/a'),
      error: 'Could not add 1 of 4 dropped items:\nNo',
      notice: 'Added 2 repositories'
    })
  })

  it('opens one that was on the list already without calling it added', () => {
    expect(summarizeDrop([ok('/a')], new Set(['/a']))).toEqual({ open: repo('/a'), error: null, notice: null })
    expect(summarizeDrop([ok('/a'), ok('/b')], new Set(['/a'])).notice).toBeNull()
  })

  it('shows a single failure as it is, and nothing after a no', () => {
    expect(summarizeDrop([failed('Not a folder: /x')], new Set()).error).toBe('Not a folder: /x')
    expect(summarizeDrop([{ outcome: 'declined' }], new Set())).toEqual({ open: null, error: null, notice: null })
  })
})
