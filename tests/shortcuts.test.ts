import { describe, expect, it } from 'vitest'
import { changeShortcut, isSaveShortcut, type ShortcutKey } from '../src/renderer/src/logic/shortcuts'

const key = (key: string, code: string, modifiers: Partial<ShortcutKey> = {}): ShortcutKey => ({
  key,
  code,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...modifiers
})

describe('isSaveShortcut', () => {
  it('is Ctrl+S on Windows and Linux, Cmd+S on macOS', () => {
    expect(isSaveShortcut(key('s', 'KeyS', { ctrlKey: true }), false)).toBe(true)
    expect(isSaveShortcut(key('s', 'KeyS', { metaKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key('s', 'KeyS', { metaKey: true }), true)).toBe(true)
    expect(isSaveShortcut(key('s', 'KeyS', { ctrlKey: true }), true)).toBe(false)
  })

  it('ignores a plain S and other modifiers', () => {
    expect(isSaveShortcut(key('s', 'KeyS'), false)).toBe(false)
    expect(isSaveShortcut(key('S', 'KeyS', { ctrlKey: true, shiftKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key('s', 'KeyS', { ctrlKey: true, altKey: true }), false)).toBe(false)
  })

  it('works with Caps Lock and on layouts without Latin letters, and follows the letter on other Latin ones', () => {
    expect(isSaveShortcut(key('S', 'KeyS', { ctrlKey: true }), false)).toBe(true)
    expect(isSaveShortcut(key('ы', 'KeyS', { ctrlKey: true }), false)).toBe(true)
    // Dvorak: the key in the S position types O, and S is elsewhere.
    expect(isSaveShortcut(key('o', 'KeyS', { ctrlKey: true }), false)).toBe(false)
    expect(isSaveShortcut(key('s', 'Semicolon', { ctrlKey: true }), false)).toBe(true)
  })
})

describe('changeShortcut', () => {
  it('is Alt with an up or down arrow and nothing else', () => {
    expect(changeShortcut(key('ArrowDown', 'ArrowDown', { altKey: true }))).toBe('next')
    expect(changeShortcut(key('ArrowUp', 'ArrowUp', { altKey: true }))).toBe('previous')
    expect(changeShortcut(key('ArrowDown', 'ArrowDown'))).toBeNull()
    expect(changeShortcut(key('ArrowDown', 'ArrowDown', { altKey: true, shiftKey: true }))).toBeNull()
    expect(changeShortcut(key('ArrowLeft', 'ArrowLeft', { altKey: true }))).toBeNull()
  })
})
