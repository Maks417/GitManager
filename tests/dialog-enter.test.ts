import { describe, expect, it } from 'vitest'
import { enterInConfirmation, enterSubmitsForm, type DialogKey } from '../src/renderer/src/logic/dialog-enter'

const enter = (overrides: Partial<DialogKey> = {}): DialogKey => ({
  key: 'Enter',
  repeat: false,
  isComposing: false,
  ctrlKey: false,
  metaKey: false,
  altKey: false,
  shiftKey: false,
  ...overrides
})
const dialog = { tagName: 'DIV' }
const checkbox = { tagName: 'INPUT', type: 'checkbox' }
const button = { tagName: 'BUTTON', type: 'button' }

describe('enterInConfirmation', () => {
  it('confirms a safe confirmation from the dialog itself, a checkbox or a single-line field', () => {
    for (const target of [dialog, checkbox, { tagName: 'INPUT', type: 'text' }]) {
      expect(enterInConfirmation(enter(), target, false)).toBe('confirm')
    }
  })

  it('leaves Enter to buttons, links and multi-line fields', () => {
    for (const target of [button, { tagName: 'A' }, { tagName: 'TEXTAREA' }, { tagName: 'DIV', isContentEditable: true }]) {
      expect(enterInConfirmation(enter(), target, false)).toBe('leave')
    }
  })

  it('never confirms a destructive confirmation; its button handles Enter itself', () => {
    for (const target of [dialog, checkbox, button]) {
      expect(enterInConfirmation(enter(), target, true)).toBe('leave')
    }
  })

  it('blocks Enter still held down from opening the dialog, on buttons too', () => {
    expect(enterInConfirmation(enter({ repeat: true }), button, false)).toBe('block')
    expect(enterInConfirmation(enter({ repeat: true }), button, true)).toBe('block')
  })

  it('ignores other keys, modifiers and text being composed', () => {
    expect(enterInConfirmation(enter({ key: ' ' }), dialog, false)).toBe('leave')
    expect(enterInConfirmation(enter({ ctrlKey: true }), dialog, false)).toBe('leave')
    expect(enterInConfirmation(enter({ isComposing: true }), dialog, false)).toBe('leave')
  })
})

describe('enterSubmitsForm', () => {
  it('submits from single-line fields only', () => {
    expect(enterSubmitsForm(enter(), { tagName: 'INPUT', type: 'text' })).toBe(true)
    expect(enterSubmitsForm(enter(), { tagName: 'INPUT', type: 'email' })).toBe(true)
    for (const target of [dialog, checkbox, button, { tagName: 'TEXTAREA' }, { tagName: 'SELECT' }]) {
      expect(enterSubmitsForm(enter(), target)).toBe(false)
    }
  })

  it('leaves Enter to the suggestions of a field, to composed text and to a held key', () => {
    expect(enterSubmitsForm(enter(), { tagName: 'INPUT', type: 'text', list: {} })).toBe(false)
    expect(enterSubmitsForm(enter({ isComposing: true }), { tagName: 'INPUT', type: 'text' })).toBe(false)
    expect(enterSubmitsForm(enter({ repeat: true }), { tagName: 'INPUT', type: 'text' })).toBe(false)
  })
})
