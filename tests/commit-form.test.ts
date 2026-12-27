import { describe, expect, it } from 'vitest'
import {
  draftState,
  editMessage,
  fullMessage,
  headLoaded,
  headToLoad,
  isCommitShortcut,
  setAmend,
  shownMessage
} from '../src/renderer/src/logic/commit-form'

const A = 'a'.repeat(40)
const B = 'b'.repeat(40)

describe('Amend and the commit message', () => {
  it('fills an empty box with the message of HEAD and gives the empty draft back', () => {
    const ticked = setAmend(draftState(''), true)
    expect(headToLoad(ticked, A)).toBe(A)
    expect(shownMessage(ticked, A)).toBe('')
    const filled = headLoaded(ticked, A, 'Last\n\nBody')
    expect(shownMessage(filled, A)).toBe('Last\n\nBody')
    expect(headToLoad(filled, A)).toBeNull()
    expect(setAmend(filled, false)).toEqual(draftState(''))
  })

  it('keeps text typed before ticking', () => {
    const ticked = setAmend(draftState('Mine'), true)
    expect(headToLoad(ticked, A)).toBeNull()
    expect(shownMessage(ticked, A)).toBe('Mine')
    const edited = editMessage(ticked, A, 'Mine too')
    expect(shownMessage(setAmend(edited, false), A)).toBe('Mine too')
  })

  it('does not fill a box the user empties while Amend is ticked', () => {
    const emptied = editMessage(setAmend(draftState('Mine'), true), A, '')
    expect(headToLoad(emptied, A)).toBeNull()
  })

  it('drops edits of the filled-in message on untick and fills again on the next tick', () => {
    const edited = editMessage(headLoaded(setAmend(draftState(''), true), A, 'Last'), A, 'Last, edited')
    expect(shownMessage(edited, A)).toBe('Last, edited')
    expect(edited.draft).toBe('')
    const unticked = setAmend(edited, false)
    expect(shownMessage(unticked, A)).toBe('')
    expect(headToLoad(setAmend(unticked, true), A)).toBe(A)
  })

  it('keeps an emptied filled-in message empty instead of loading it again', () => {
    const emptied = editMessage(headLoaded(setAmend(draftState(''), true), A, 'Last'), A, '')
    expect(shownMessage(emptied, A)).toBe('')
    expect(headToLoad(emptied, A)).toBeNull()
  })

  it('never shows the message of a commit that is no longer HEAD', () => {
    const filled = headLoaded(setAmend(draftState(''), true), A, 'Old')
    expect(shownMessage(filled, B)).toBe('')
    expect(headToLoad(filled, B)).toBe(B)
    expect(shownMessage(headLoaded(filled, B, 'New'), B)).toBe('New')
    // HEAD is unknown for a moment while a repository loads.
    expect(shownMessage(filled, null)).toBe('')
    expect(headToLoad(filled, null)).toBeNull()
  })

  it('keeps what was typed while the message was loading', () => {
    const typed = editMessage(setAmend(draftState(''), true), A, 'Typed')
    expect(headLoaded(typed, A, 'Last')).toBe(typed)
    expect(typed.amend).toBe(true)
    expect(shownMessage(setAmend(typed, false), A)).toBe('Typed')
  })
})

it('fullMessage joins subject and body', () => {
  expect(fullMessage({ subject: 'S', body: '' })).toBe('S')
  expect(fullMessage({ subject: 'S', body: 'One\n\nTwo\n' })).toBe('S\n\nOne\n\nTwo')
})

it('isCommitShortcut takes Ctrl+Enter, and Cmd+Enter on macOS', () => {
  const key = { key: 'Enter', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, isComposing: false }
  expect(isCommitShortcut({ ...key, ctrlKey: true }, false)).toBe(true)
  expect(isCommitShortcut({ ...key, metaKey: true }, false)).toBe(false)
  expect(isCommitShortcut({ ...key, metaKey: true }, true)).toBe(true)
  expect(isCommitShortcut({ ...key, ctrlKey: true }, true)).toBe(false)
  expect(isCommitShortcut(key, false)).toBe(false)
  expect(isCommitShortcut({ ...key, ctrlKey: true, repeat: true }, false)).toBe(false)
  expect(isCommitShortcut({ ...key, ctrlKey: true, isComposing: true }, false)).toBe(false)
  expect(isCommitShortcut({ ...key, ctrlKey: true, key: 'a' }, false)).toBe(false)
})
