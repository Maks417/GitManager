import { describe, expect, it } from 'vitest'
import { withoutRepoDialogs, type DialogState } from '../src/renderer/src/logic/repo-dialogs'

const closed: DialogState = {
  accounts: false,
  preferences: false,
  createRepo: false,
  clone: false,
  updates: false,
  shortcuts: false,
  about: false,
  identity: false,
  remotes: false,
  compare: false,
  recovery: false,
  createBranch: false,
  mergePick: false,
  rebasePick: false,
  mergeEditor: false,
  branchDialog: null,
  worktreeDialog: null
}

describe('withoutRepoDialogs', () => {
  it.each(['identity', 'remotes', 'compare', 'recovery', 'createBranch', 'mergePick', 'rebasePick', 'mergeEditor'] as const)(
    'closes %s and leaves dialogs that need no repository',
    (name) => {
      expect(withoutRepoDialogs({ ...closed, clone: true, [name]: true })).toEqual({ ...closed, clone: true })
    }
  )

  it('closes the branch and worktree dialogs', () => {
    expect(
      withoutRepoDialogs({
        ...closed,
        branchDialog: { kind: 'tracking', repoPath: '/repo', branchName: 'main' },
        worktreeDialog: { repoPath: '/repo', source: { kind: 'new' } }
      })
    ).toEqual(closed)
  })

  it.each(['accounts', 'preferences', 'createRepo', 'clone', 'updates', 'shortcuts', 'about'] as const)('keeps the same state with %s open', (name) => {
    const state = { ...closed, [name]: true }
    expect(withoutRepoDialogs(state)).toBe(state)
  })
})
