import { describe, expect, it } from 'vitest'
import { dismissNotice, NO_NOTICES, setNotice } from '../src/renderer/src/logic/notices'

describe('sticky notices', () => {
  it('shows a notice, replaces its message and takes it back', () => {
    const shown = setNotice(NO_NOTICES, 'git', 'Git 2.20 is old')
    expect(shown.shown).toEqual([{ id: 'git', message: 'Git 2.20 is old' }])
    expect(setNotice(shown, 'git', 'Git 2.21 is old').shown).toEqual([{ id: 'git', message: 'Git 2.21 is old' }])
    expect(setNotice(shown, 'git', null).shown).toEqual([])
  })

  it('keeps the same state when nothing changes', () => {
    const shown = setNotice(NO_NOTICES, 'git', 'old')
    expect(setNotice(shown, 'git', 'old')).toBe(shown)
    expect(setNotice(NO_NOTICES, 'git', null)).toBe(NO_NOTICES)
  })

  it('does not show a closed notice again, and leaves the others', () => {
    const both = setNotice(setNotice(NO_NOTICES, 'git', 'old'), 'other', 'text')
    const closed = dismissNotice(both, 'git')
    expect(closed.shown).toEqual([{ id: 'other', message: 'text' }])
    expect(setNotice(closed, 'git', 'old')).toBe(closed)
    expect(dismissNotice(closed, 'git')).toBe(closed)
  })
})
