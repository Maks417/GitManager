import { describe, expect, it } from 'vitest'
import { hintAttributes } from '../src/renderer/src/logic/hint-attributes'

describe('hintAttributes', () => {
  it('turns the browser tooltip off where the app shows its own', () => {
    expect(hintAttributes('Fetch remotes', false, 'Fetch')).toEqual({
      title: '',
      'data-hint': 'Fetch remotes',
      'aria-description': 'Fetch remotes'
    })
  })

  it('leaves a disabled control to the browser tooltip', () => {
    expect(hintAttributes('Install Git first', true).title).toBe('Install Git first')
  })

  it('does not repeat the name as a description', () => {
    expect(hintAttributes('Close', false, 'Close')['aria-description']).toBeUndefined()
  })

  it('adds nothing without a hint', () => {
    expect(hintAttributes(undefined)).toEqual({})
  })
})
