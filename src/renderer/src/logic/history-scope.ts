import { splitBranchTokens } from '@shared/branch-search'
import { describeBranches } from './branch-suggest'

/** What limits the history list to some branches, and how the header names it. */
export interface BranchScope {
  /** `search`: a `branch:` word of the applied search. `current`: the "Current branch" filter. */
  kind: 'search' | 'current'
  label: string
  /** Every branch by name, one per line. */
  title: string
}

export function historyBranchScope(opts: {
  /** The search the list shows, not unsubmitted text. */
  appliedSearch: string
  /** Branches that search selected; empty when none matched. */
  branchFilter: readonly string[] | null
  historyFilter: 'all' | 'current'
  /** Null on a detached HEAD, where the "Current branch" filter does not limit anything. */
  currentBranch: string | null
}): BranchScope | null {
  const patterns = splitBranchTokens(opts.appliedSearch).branchPatterns
  if (patterns.length > 0) {
    const names = opts.branchFilter?.length ? opts.branchFilter : patterns
    return { kind: 'search', label: describeBranches(names), title: names.join('\n') }
  }
  if (opts.historyFilter === 'current' && opts.currentBranch) {
    return { kind: 'current', label: opts.currentBranch, title: opts.currentBranch }
  }
  return null
}

/** The search without its `branch:` words: what stays when the branch limit is removed. */
export function searchWithoutBranches(search: string): string {
  return splitBranchTokens(search).rest
}

/** "200+ commits", or with a search "12 matches for “fix login”"; `branch:` words are named by the scope. */
export function historyCountText(count: number, hasMore: boolean, appliedSearch: string): string {
  const total = `${count}${hasMore ? '+' : ''}`
  const text = searchWithoutBranches(appliedSearch)
  if (text) return `${total} ${count === 1 && !hasMore ? 'match' : 'matches'} for “${text}”`
  return `${total} ${count === 1 && !hasMore ? 'commit' : 'commits'}`
}
