import { describe, expect, it } from 'vitest'
import { historyBranchScope, historyCountText, searchWithoutBranches } from '../src/renderer/src/logic/history-scope'

const base = { appliedSearch: '', branchFilter: null, historyFilter: 'all' as const, currentBranch: 'main' }

describe('historyBranchScope', () => {
  it('is null for the history of all branches', () => {
    expect(historyBranchScope(base)).toBeNull()
    expect(historyBranchScope({ ...base, appliedSearch: 'fix login' })).toBeNull()
  })

  it('names the branches a search selected', () => {
    expect(
      historyBranchScope({ ...base, appliedSearch: 'branch:dev fix', branchFilter: ['dev', 'origin/dev'] })
    ).toEqual({ kind: 'search', label: 'dev, origin/dev', title: 'dev\norigin/dev' })
  })

  it('names the pattern when no branch matched, so it can still be removed', () => {
    expect(historyBranchScope({ ...base, appliedSearch: 'branch:nope', branchFilter: [] })?.label).toBe('nope')
  })

  it('names the current branch for that filter, which a branch search replaces', () => {
    const current = { ...base, historyFilter: 'current' as const }
    expect(historyBranchScope(current)).toEqual({ kind: 'current', label: 'main', title: 'main' })
    expect(historyBranchScope({ ...current, appliedSearch: 'branch:dev', branchFilter: ['dev'] })?.kind).toBe('search')
  })

  it('is null on a detached HEAD, where the current-branch filter shows everything', () => {
    expect(historyBranchScope({ ...base, historyFilter: 'current', currentBranch: null })).toBeNull()
  })
})

describe('searchWithoutBranches', () => {
  it('keeps the rest of the search', () => {
    expect(searchWithoutBranches('branch:dev fix login')).toBe('fix login')
    expect(searchWithoutBranches('branch:dev')).toBe('')
  })
})

describe('historyCountText', () => {
  it('counts commits', () => {
    expect(historyCountText(1, false, '')).toBe('1 commit')
    expect(historyCountText(200, true, 'branch:dev')).toBe('200+ commits')
  })

  it('counts matches of a search', () => {
    expect(historyCountText(12, false, 'fix login')).toBe('12 matches for “fix login”')
    expect(historyCountText(1, false, 'branch:dev author:Ada')).toBe('1 match for “author:Ada”')
    expect(historyCountText(0, false, 'nope')).toBe('0 matches for “nope”')
  })
})
