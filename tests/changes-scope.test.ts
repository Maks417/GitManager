import { describe, expect, it } from 'vitest'
import type { StatusEntry } from '../src/shared/ipc'
import {
  actionLabel,
  actionScope,
  blockedReason,
  bulkLabel,
  canApply,
  focusAfterAction,
  folderAction,
  rowAction,
  shownCount,
  untrackedInTheWay
} from '../src/renderer/src/logic/changes-scope'

const entry = (path: string, over: Partial<StatusEntry> = {}): StatusEntry => ({
  path,
  indexStatus: '.',
  workTreeStatus: 'M',
  staged: false,
  unstaged: true,
  untracked: false,
  conflicted: false,
  ...over
})
const staged = entry('staged.ts', { indexStatus: 'M', workTreeStatus: '.', staged: true, unstaged: false })
const both = entry('both.ts', { indexStatus: 'M', staged: true })
const changed = entry('changed.ts')
const untracked = entry('new.ts', { indexStatus: '?', workTreeStatus: '?', untracked: true })
const conflicted = entry('conflict.ts', { indexStatus: 'U', workTreeStatus: 'U', conflicted: true })
const ALL = [staged, both, changed, untracked, conflicted]
const NONE = new Set<string>()
const nowhere = { path: null, side: 'unstaged' } as const

describe('canApply', () => {
  it('knows which files each action suits', () => {
    const paths = (action: Parameters<typeof canApply>[0]): string[] =>
      ALL.filter((s) => canApply(action, s)).map((s) => s.path)
    expect(paths('stage')).toEqual(['both.ts', 'changed.ts', 'new.ts', 'conflict.ts'])
    expect(paths('unstage')).toEqual(['staged.ts', 'both.ts'])
    expect(paths('discard')).toEqual(['both.ts', 'changed.ts', 'new.ts'])
  })
})

describe('submodules and nested repositories', () => {
  const flags = { newCommits: false, modifiedContent: false, untrackedContent: false }
  const moved = entry('sub', { submodule: { ...flags, newCommits: true, modifiedContent: true } })
  const dirty = entry('sub', { submodule: { ...flags, untrackedContent: true } })
  const removed = entry('sub', { workTreeStatus: 'D', submodule: flags })
  const nested = entry('tools/', { indexStatus: '?', workTreeStatus: '?', untracked: true, nestedRepo: true })
  const replaced = entry('tools', { workTreeStatus: 'T', nestedRepo: true })

  it('are staged only when there is a commit to record, and submodules never discarded', () => {
    expect([moved, dirty, removed, nested, replaced].map((s) => canApply('stage', s))).toEqual([true, false, true, false, false])
    expect([moved, dirty, removed, nested, replaced].map((s) => canApply('discard', s))).toEqual([false, false, false, true, false])
    expect(rowAction(dirty, 'unstaged')).toBeNull()
    expect(rowAction({ ...dirty, staged: true }, 'staged')).toBe('unstage')
  })

  it('say why', () => {
    const scope = actionScope('stage', [dirty], NONE, { path: 'sub', side: 'unstaged' })
    expect(scope).toMatchObject({ source: 'none', paths: [] })
    expect(actionLabel('stage', scope).title).toMatch(/inside the submodule/)
    expect(blockedReason('discard', moved)).toMatch(/in the submodule itself/)
    expect(blockedReason('discard', replaced)).toMatch(/would delete the repository/)
    expect(blockedReason('stage', nested)).toMatch(/not a submodule/)
    expect(blockedReason('stage', changed)).toBeNull()
  })
})

describe('untrackedInTheWay', () => {
  const fresh = (path: string): StatusEntry => entry(path, { indexStatus: '?', workTreeStatus: '?', untracked: true })
  const status = [entry('a'), fresh('a/x'), fresh('a/y/z'), entry('dir/b'), entry('dir/c'), fresh('dir'), entry('list'), fresh('list/'), fresh('ab/x')]

  it('names the folder in the place of a file, and the file in the place of a folder', () => {
    expect(untrackedInTheWay(['a'], status)).toEqual(['a'])
    expect(untrackedInTheWay(['dir/b', 'dir/c'], status)).toEqual(['dir'])
    expect(untrackedInTheWay(['list'], status)).toEqual(['list'])
    expect(untrackedInTheWay(['a/x', 'ab/x'], status)).toEqual([])
  })
})

describe('rowAction', () => {
  it('stages or unstages by section and leaves conflicts alone', () => {
    expect(rowAction(both, 'staged')).toBe('unstage')
    expect(rowAction(both, 'unstaged')).toBe('stage')
    expect(rowAction(conflicted, 'unstaged')).toBeNull()
  })
})

describe('actionScope', () => {
  it('takes the checked files the action applies to, not the focused one', () => {
    const checked = new Set(['staged.ts', 'new.ts', 'conflict.ts'])
    const focused = { path: 'changed.ts', side: 'unstaged' } as const
    expect(actionScope('discard', ALL, checked, focused)).toEqual({ source: 'checked', paths: ['new.ts'] })
    expect(actionScope('unstage', ALL, checked, focused)).toEqual({ source: 'checked', paths: ['staged.ts'] })
  })

  it('does not fall back to the focused file when no checked file suits', () => {
    const focused = { path: 'changed.ts', side: 'unstaged' } as const
    expect(actionScope('stage', ALL, new Set(['staged.ts']), focused)).toEqual({ source: 'checked', paths: [] })
  })

  it('takes the focused row when nothing is checked, on its own side only', () => {
    expect(actionScope('stage', ALL, NONE, { path: 'both.ts', side: 'unstaged' }).paths).toEqual(['both.ts'])
    expect(actionScope('unstage', ALL, NONE, { path: 'both.ts', side: 'staged' }).paths).toEqual(['both.ts'])
    expect(actionScope('discard', ALL, NONE, { path: 'both.ts', side: 'staged' }).source).toBe('none')
    expect(actionScope('discard', ALL, NONE, { path: 'conflict.ts', side: 'unstaged' }).source).toBe('none')
    expect(actionScope('stage', ALL, NONE, nowhere).source).toBe('none')
  })

  it('never includes files the filter hides', () => {
    const shown = [changed]
    const checked = new Set(['changed.ts', 'new.ts'])
    expect(actionScope('stage', shown, checked, nowhere).paths).toEqual(['changed.ts'])
    expect(actionScope('stage', shown, new Set(['new.ts']), { path: 'new.ts', side: 'unstaged' })).toEqual({
      source: 'none',
      paths: []
    })
  })

  it('ignores checks of files that are no longer listed', () => {
    const focused = { path: 'changed.ts', side: 'unstaged' } as const
    expect(actionScope('stage', ALL, new Set(['gone.ts']), focused).source).toBe('focused')
  })
})

describe('labels', () => {
  it('say what a button affects', () => {
    expect(actionLabel('stage', { source: 'checked', paths: ['a', 'b'] })).toMatchObject({
      text: 'Stage (2)',
      title: 'Stage 2 checked files'
    })
    expect(actionLabel('discard', { source: 'focused', paths: ['src/a.ts'] })).toMatchObject({
      text: 'Discard',
      title: 'Discard src/a.ts'
    })
    expect(actionLabel('unstage', { source: 'none', paths: [] }).title).toBe('No checked or focused file to unstage')
    expect(actionLabel('unstage', { source: 'checked', paths: [] }).title).toBe('No checked file to unstage')
  })

  it('say when a bulk action covers only the shown files', () => {
    expect(bulkLabel('stage', 3, false).text).toBe('Stage all')
    expect(bulkLabel('stage', 3, true).text).toBe('Stage shown (3)')
    expect(bulkLabel('unstage', 1, true).title).toBe('Unstage 1 file shown by the filter')
    expect(shownCount(3, 120, true)).toBe('3 of 120')
    expect(shownCount(120, 120, false)).toBe('120')
  })
})

describe('focusAfterAction', () => {
  const list = [entry('a'), entry('b'), entry('c'), entry('d')]

  it('moves to the next file that stays, else to the one before', () => {
    expect(focusAfterAction(list, 'b', ['b'])).toBe('c')
    expect(focusAfterAction(list, 'b', ['b', 'c'])).toBe('d')
    expect(focusAfterAction(list, 'd', ['d', 'c'])).toBe('b')
  })

  it('stays put when the focused file does, or nothing is left', () => {
    expect(focusAfterAction(list, 'a', ['b'])).toBeNull()
    expect(focusAfterAction(list, 'a', ['a', 'b', 'c', 'd'])).toBeNull()
    expect(focusAfterAction(list, null, ['a'])).toBeNull()
  })
})

describe('folders of a tree', () => {
  const nested = entry('lib/', { untracked: true, unstaged: false, nestedRepo: true })
  const submodule = entry('sub', { submodule: { newCommits: false, modifiedContent: true, untrackedContent: false } })

  it('offer each action for the files it suits', () => {
    expect(folderAction('stage', [changed, untracked])).toEqual({
      label: 'Stage 2 files',
      paths: ['changed.ts', 'new.ts'],
      reason: null
    })
    expect(folderAction('stage', [changed, conflicted]).label).toBe('Stage 2 files (1 as resolved)')
    expect(folderAction('discard', [changed, conflicted, submodule])).toMatchObject({
      label: 'Discard changes in 1 file',
      paths: ['changed.ts']
    })
    expect(folderAction('unstage', [staged, both]).paths).toEqual(['staged.ts', 'both.ts'])
  })

  it('say why nothing in them can be staged or discarded', () => {
    expect(folderAction('stage', [nested])).toMatchObject({ paths: [], reason: blockedReason('stage', nested) })
    expect(folderAction('discard', [submodule])).toMatchObject({ paths: [], reason: blockedReason('discard', submodule) })
  })

  it('are what the buttons act on while one is active, unless files are checked', () => {
    const folder = { path: 'src', side: 'unstaged', entries: [changed, untracked] } as const
    const focus = { path: 'both.ts', side: 'unstaged' } as const
    const scope = actionScope('stage', ALL, NONE, focus, folder)
    expect(scope).toEqual({ source: 'folder', folder: 'src', paths: ['changed.ts', 'new.ts'] })
    expect(actionLabel('stage', scope)).toMatchObject({ text: 'Stage (2)', hint: 'Stage 2 files in src' })
    expect(actionScope('unstage', ALL, NONE, focus, folder)).toEqual({ source: 'none', paths: [] })
    expect(actionScope('stage', ALL, new Set(['both.ts']), focus, folder)).toEqual({ source: 'checked', paths: ['both.ts'] })
  })

  it('that are closed are passed over by the focus while another file is on show', () => {
    const list = [changed, untracked, both]
    const onShow = (path: string): boolean => path === 'both.ts'
    expect(focusAfterAction(list, 'changed.ts', ['changed.ts'], onShow)).toBe('both.ts')
    expect(focusAfterAction(list, 'changed.ts', ['changed.ts'], () => false)).toBe('new.ts')
  })
})
