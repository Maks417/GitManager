import { describe, expect, it } from 'vitest'
import { canMoveTo, operationBlocked, type RepoActivity } from '../src/renderer/src/logic/commit-actions'

const idle: RepoActivity = { busy: false, rebaseInProgress: false, mergeInProgress: false, sequencerOp: null }

describe('moving the current branch to a commit', () => {
  it('works for any commit but the one it is on', () => {
    expect(operationBlocked(idle)).toBe(false)
    expect(canMoveTo('a', 'b', idle)).toBe(true)
    expect(canMoveTo('a', null, idle)).toBe(true)
    expect(canMoveTo('a', 'a', idle)).toBe(false)
  })

  it.each<Partial<RepoActivity>>([
    { busy: true },
    { rebaseInProgress: true },
    { mergeInProgress: true },
    { sequencerOp: 'cherry-pick' },
    { sequencerOp: 'revert' }
  ])('waits while %j', (activity) => {
    expect(operationBlocked({ ...idle, ...activity })).toBe(true)
    expect(canMoveTo('a', 'b', { ...idle, ...activity })).toBe(false)
  })
})
