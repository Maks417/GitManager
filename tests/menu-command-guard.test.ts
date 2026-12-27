import { describe, expect, it } from 'vitest'
import { MenuChannels, type MenuChannel } from '../src/shared/ipc'
import { canRunMenuCommand } from '../src/shared/menu-command-guard'

/** [runs without a repository, runs behind a dialog] */
const EXPECTED: Record<keyof typeof MenuChannels, [boolean, boolean]> = {
  newRepo: [true, false],
  addRepo: [true, false],
  cloneRepo: [true, false],
  accounts: [true, false],
  preferences: [true, false],
  updates: [true, false],
  shortcuts: [true, false],
  about: [true, false],
  toggleDock: [true, true],
  toggleDiffView: [true, true],
  toggleSyntaxHighlighting: [true, true],
  toggleSidebar: [true, true],
  identity: [false, false],
  remotes: [false, false],
  compare: [false, false],
  recovery: [false, false],
  openRepoInEditor: [false, false],
  openInTerminal: [false, false],
  createBranch: [false, false],
  merge: [false, false],
  rebase: [false, false],
  focusSearch: [false, false],
  fetch: [false, false],
  pull: [false, false],
  push: [false, false],
  createRequest: [false, false],
  viewHistory: [false, false],
  viewChanges: [false, false],
  findBranch: [false, false],
  newWorktree: [false, false]
}

describe('canRunMenuCommand', () => {
  const rows = Object.entries(MenuChannels) as [keyof typeof MenuChannels, MenuChannel][]

  it.each(rows)('%s', (name, channel) => {
    const [withoutRepo, behindModal] = EXPECTED[name]
    const requestNoun = 'pull request'
    expect(canRunMenuCommand(channel, { hasRepo: true, modalOpen: false, requestNoun })).toBe(true)
    expect(canRunMenuCommand(channel, { hasRepo: false, modalOpen: false, requestNoun })).toBe(withoutRepo)
    expect(canRunMenuCommand(channel, { hasRepo: true, modalOpen: true, requestNoun })).toBe(behindModal)
    expect(canRunMenuCommand(channel, { hasRepo: false, modalOpen: true, requestNoun })).toBe(withoutRepo && behindModal)
  })

  it('opens the page for a new pull request only where the current branch has one', () => {
    const open = { hasRepo: true, modalOpen: false }
    expect(canRunMenuCommand(MenuChannels.createRequest, open)).toBe(false)
    expect(canRunMenuCommand(MenuChannels.createRequest, { ...open, requestNoun: null })).toBe(false)
    expect(canRunMenuCommand(MenuChannels.createRequest, { ...open, requestNoun: 'merge request' })).toBe(true)
  })
})
