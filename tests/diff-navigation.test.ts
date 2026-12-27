import { describe, expect, it, vi } from 'vitest'
import { changeLines, changeToGoTo, createDiffNavigation } from '../src/renderer/src/logic/diff-navigation'

describe('changeLines', () => {
  it('covers added and changed lines', () => {
    expect(changeLines({ modifiedStartLineNumber: 3, modifiedEndLineNumber: 5 }, 10)).toEqual({ start: 3, end: 5 })
  })

  it('shows removed lines at the line after them, or the last line at the end of the file', () => {
    expect(changeLines({ modifiedStartLineNumber: 0, modifiedEndLineNumber: 0 }, 10)).toEqual({ start: 1, end: 1 })
    expect(changeLines({ modifiedStartLineNumber: 4, modifiedEndLineNumber: 0 }, 10)).toEqual({ start: 5, end: 5 })
    expect(changeLines({ modifiedStartLineNumber: 10, modifiedEndLineNumber: 0 }, 10)).toEqual({ start: 10, end: 10 })
  })
})

describe('changeToGoTo', () => {
  const starts = [1, 20, 50]

  it('has nowhere to go without changes', () => {
    expect(changeToGoTo([], 'next', { topLine: 1 })).toBe(-1)
    expect(changeToGoTo([], 'previous', { index: 0 })).toBe(-1)
  })

  it('starts with the first change in view, one on the first line included', () => {
    expect(changeToGoTo(starts, 'next', { topLine: 1 })).toBe(0)
    expect(changeToGoTo(starts, 'next', { topLine: 15 })).toBe(1)
    expect(changeToGoTo(starts, 'previous', { topLine: 15 })).toBe(0)
  })

  it('goes on from the cursor, past the change it is on', () => {
    expect(changeToGoTo(starts, 'next', { cursorLine: 20 })).toBe(2)
    expect(changeToGoTo(starts, 'previous', { cursorLine: 20 })).toBe(0)
    expect(changeToGoTo(starts, 'previous', { cursorLine: 22 })).toBe(1)
  })

  it('goes round at both ends', () => {
    expect(changeToGoTo(starts, 'next', { cursorLine: 50 })).toBe(0)
    expect(changeToGoTo(starts, 'previous', { cursorLine: 1 })).toBe(2)
    expect(changeToGoTo(starts, 'next', { index: 2 })).toBe(0)
    expect(changeToGoTo(starts, 'previous', { index: 0 })).toBe(2)
  })

  it('steps through changes that share a line, such as the end of the file', () => {
    expect(changeToGoTo([5, 9, 9], 'next', { index: 1 })).toBe(2)
    expect(changeToGoTo([5, 9, 9], 'previous', { index: 2 })).toBe(1)
  })
})

describe('createDiffNavigation', () => {
  it('is available while an editor offers its changes', () => {
    const navigation = createDiffNavigation()
    const listener = vi.fn()
    navigation.subscribe(listener)
    expect(navigation.available()).toBe(false)
    navigation.go('next')

    const go = vi.fn()
    const detach = navigation.attach(go)
    expect(navigation.available()).toBe(true)
    navigation.go('previous')
    expect(go).toHaveBeenCalledExactlyOnceWith('previous')

    detach()
    expect(navigation.available()).toBe(false)
    expect(listener).toHaveBeenCalledTimes(2)
  })

  it('keeps the new editor when the old one lets go after it', () => {
    const navigation = createDiffNavigation()
    const detachOld = navigation.attach(() => undefined)
    const go = vi.fn()
    navigation.attach(go)
    detachOld()
    navigation.go('next')
    expect(go).toHaveBeenCalledOnce()
  })
})
