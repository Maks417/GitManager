import { describe, expect, it } from 'vitest'
import { ignoredWhitespaceNote } from '../src/renderer/src/logic/diff-notes'

const diff = { original: 'a\n', modified: '  a\n', shownChanges: 0 as number | null, hasHunkActions: false }

describe('note while whitespace is ignored', () => {
  it('explains a file whose changes are all hidden', () => {
    expect(ignoredWhitespaceNote(diff)).toBe('Only whitespace changes, which are hidden.')
    expect(ignoredWhitespaceNote({ ...diff, modified: 'a\r\n' })).toBe('Only line endings changed.')
  })

  it('says nothing while the texts are compared, are equal, or have changes that show', () => {
    expect(ignoredWhitespaceNote({ ...diff, shownChanges: null })).toBeNull()
    expect(ignoredWhitespaceNote({ ...diff, modified: diff.original })).toBeNull()
    expect(ignoredWhitespaceNote({ ...diff, shownChanges: 2 })).toBeNull()
  })

  it('says why a work-tree diff has no hunk actions', () => {
    const off = 'Hunk and line actions are off while whitespace is ignored.'
    expect(ignoredWhitespaceNote({ ...diff, shownChanges: 2, hasHunkActions: true })).toBe(off)
    expect(ignoredWhitespaceNote({ ...diff, hasHunkActions: true })).toBe(
      `Only whitespace changes, which are hidden. ${off}`
    )
  })
})
