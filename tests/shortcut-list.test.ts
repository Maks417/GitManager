import { readFileSync } from 'fs'
import { join } from 'path'
import { describe, expect, it } from 'vitest'
import {
  formatKeys,
  keyCaps,
  menuAccelerator,
  shortcutSections,
  shortcutText,
  SHORTCUT_GROUPS,
  SHORTCUTS,
  spokenKeys,
  type Shortcut
} from '../src/shared/shortcuts'
import { MenuChannels } from '../src/shared/ipc'
import { expectedReadmeTables, readmeTables } from './helpers/readme-shortcuts'

const all: readonly Shortcut[] = SHORTCUTS

describe('SHORTCUTS', () => {
  it('has unique ids and no empty group', () => {
    expect(new Set(all.map((s) => s.id)).size).toBe(all.length)
    expect(new Set(all.map((s) => s.group))).toEqual(new Set(SHORTCUT_GROUPS))
  })

  it('gives no two shortcuts the same Ctrl/Cmd key', () => {
    const global = all.flatMap((s) => s.keys.filter((k) => k.startsWith('CmdOrCtrl+')))
    expect(new Set(global).size).toBe(global.length)
  })

  it('matches the README; after a change here, paste the expected tables there', () => {
    const readme = readFileSync(join(__dirname, '..', 'README.md'), 'utf8')
    expect(readmeTables(readme)).toEqual(expectedReadmeTables())
  })
})

describe('menuAccelerator', () => {
  it('is the key of the menu command, if it has one', () => {
    expect(menuAccelerator(MenuChannels.fetch)).toBe('CmdOrCtrl+Shift+F')
    expect(menuAccelerator(MenuChannels.push)).toBeUndefined()
  })
})

describe('key texts', () => {
  it.each([
    ['CmdOrCtrl+Shift+F', 'Ctrl+Shift+F', '⇧⌘F'],
    ['CmdOrCtrl+/', 'Ctrl+/', '⌘/'],
    ['CmdOrCtrl+Plus', 'Ctrl++', '⌘+'],
    ['Alt+Down', 'Alt+↓', '⌥↓'],
    ['Ctrl+Cmd+F', 'Ctrl+Cmd+F', '⌃⌘F'],
    ['Shift+F6', 'Shift+F6', '⇧F6'],
    ['PageUp', 'Page Up', 'Page Up'],
    ['Backspace', 'Backspace', '⌫']
  ])('%s', (keys, other, mac) => {
    expect(formatKeys(keys, false)).toBe(other)
    expect(formatKeys(keys, true)).toBe(mac)
  })

  it('gives one cap per key', () => {
    expect(keyCaps('CmdOrCtrl+Shift+B', false)).toEqual(['Ctrl', 'Shift', 'B'])
    expect(keyCaps('CmdOrCtrl+Shift+B', true)).toEqual(['⇧', '⌘', 'B'])
    expect(keyCaps('CmdOrCtrl+Plus', false)).toEqual(['Ctrl', '+'])
  })

  it('names the symbols for screen readers', () => {
    expect(spokenKeys('Alt+Down', false)).toBe('Alt+Down arrow')
    expect(spokenKeys('CmdOrCtrl+Shift+B', true)).toBe('Shift+Command+B')
  })

  it('joins the keys of a shortcut', () => {
    expect(shortcutText('merge-save', false)).toBe('Ctrl+S')
    expect(shortcutText('merge-save', true)).toBe('⌘S')
    expect(shortcutText('merge-conflict', false)).toBe('F7 / Shift+F7')
  })
})

describe('shortcutSections', () => {
  const ids = (query: string, mac = false): string[] =>
    shortcutSections(query, mac).flatMap((section) => section.shortcuts.map((s) => s.id))

  it('lists everything in group order without a query', () => {
    expect(shortcutSections(' ', false).map((s) => s.group)).toEqual([...SHORTCUT_GROUPS])
    expect(ids('')).toHaveLength(all.length)
  })

  it('finds words in any order, in the description or the group', () => {
    expect(ids('conflict merge')).toEqual(['merge-conflict'])
    expect(ids('no such thing')).toEqual([])
  })

  it('finds keys as shown and as spelled out', () => {
    expect(ids('ctrl+shift+l')).toEqual(['pull'])
    expect(ids('⇧⌘L', true)).toEqual(['pull'])
    expect(ids('shift+cmd+l', true)).toEqual(['pull'])
    expect(ids('command slash', true)).toEqual(['show-shortcuts'])
    expect(ids('ctrl+shift+l', true)).toEqual([])
  })
})
