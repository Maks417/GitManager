import type {
  BranchInfo,
  Commit,
  DiffResult,
  HistoryPage,
  Repository,
  RepoSessionSnapshot,
  StatusEntry
} from '@shared/ipc'

/** A valid commit id made from a small number. */
export const sha = (n: number): string => n.toString(16).padStart(40, '0')

export function repository(name: string, fields: Partial<Repository> = {}): Repository {
  return { id: name, name, path: `/repos/${name}`, currentBranch: 'main', remotes: [], worktreeOf: null, ...fields }
}

export function commit(n: number, fields: Partial<Commit> = {}): Commit {
  return {
    sha: sha(n),
    shortSha: sha(n).slice(-7),
    subject: `Commit ${n}`,
    body: '',
    authorName: 'Test User',
    authorEmail: 'test@example.com',
    authoredAt: '2026-01-01T00:00:00Z',
    parents: n > 1 ? [sha(n - 1)] : [],
    refs: [],
    ...fields
  }
}

/** Commits `from` down to `to`, newest first, each the parent of the one before. */
export function commits(from: number, to: number): Commit[] {
  return Array.from({ length: from - to + 1 }, (_, i) => commit(from - i))
}

export function historyPage(list: Commit[], fields: Partial<HistoryPage> = {}): HistoryPage {
  return { commits: list, nextCursor: null, headSha: list[0]?.sha ?? null, ...fields }
}

export function branch(name: string, fields: Partial<BranchInfo> = {}): BranchInfo {
  return { name, current: false, upstream: null, ahead: 0, behind: 0, sha: sha(1), worktreePath: null, ...fields }
}

type Kind = 'modified' | 'staged' | 'both' | 'untracked' | 'conflicted'

export function changed(path: string, kind: Kind = 'modified'): StatusEntry {
  const staged = kind === 'staged' || kind === 'both'
  return {
    path,
    indexStatus: kind === 'untracked' ? '?' : staged ? 'M' : kind === 'conflicted' ? 'U' : ' ',
    workTreeStatus: kind === 'untracked' ? '?' : kind === 'staged' ? ' ' : kind === 'conflicted' ? 'U' : 'M',
    staged,
    unstaged: kind === 'modified' || kind === 'both' || kind === 'conflicted',
    untracked: kind === 'untracked',
    conflicted: kind === 'conflicted'
  }
}

/** What a meta refresh answers. */
export function snapshot(fields: Partial<RepoSessionSnapshot> = {}): RepoSessionSnapshot {
  return {
    status: [],
    branches: [branch('main', { current: true })],
    remoteBranches: [],
    identity: { name: 'Test User', email: 'test@example.com', nameSource: 'local', emailSource: 'local' },
    rebaseInProgress: false,
    mergeInProgress: false,
    sequencerOp: null,
    historyFingerprint: 'refs-1',
    ...fields
  }
}

export function diffOf(path: string): DiffResult {
  return { path, oldText: 'old\n', newText: 'new\n', binary: false }
}
