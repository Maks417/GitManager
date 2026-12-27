import type { RemoteOpKind, RemoteOpResult } from '@shared/ipc'

export interface RemoteDone {
  kind: RemoteOpKind
  result: Pick<RemoteOpResult, 'upToDate'>
  remotes: readonly string[]
  branch?: { name: string; upstream: string | null } | null
  /** Set when the push named its destination itself. */
  destination?: { remote: string; branch: string }
}

/** Splits `origin/main`; null for an upstream that is a branch of this repository. */
export function splitUpstream(upstream: string, remotes: readonly string[]): { remote: string; branch: string } | null {
  // The longest name wins: a remote may be called `origin/fork`.
  const remote = remotes.filter((name) => upstream.startsWith(`${name}/`)).sort((a, b) => b.length - a.length)[0]
  return remote === undefined ? null : { remote, branch: upstream.slice(remote.length + 1) }
}

/** Where a push of `branch` went: the destination it named itself, or the branch's upstream. */
export function pushedTo({ remotes, branch, destination }: Pick<RemoteDone, 'remotes' | 'branch' | 'destination'>): { remote: string; branch: string } | null {
  return destination ?? (branch?.upstream ? splitUpstream(branch.upstream, remotes) : null)
}

/** The success line of a finished fetch, pull or push. */
export function remoteDoneText({ kind, result, remotes, branch, destination }: RemoteDone): string {
  if (kind === 'fetch') {
    if (result.upToDate) return 'Fetched, nothing new'
    return remotes.length === 1 ? `Fetched from ${remotes[0]}` : 'Fetched from all remotes'
  }
  if (result.upToDate) return branch ? `${branch.name} is already up to date` : 'Already up to date'
  const verb = kind === 'pull' ? 'Pulled' : 'Pushed'
  if (!branch) return verb
  const other = pushedTo({ remotes, branch, destination })
  if (!other) return `${verb} ${branch.name}`
  const where = other.branch === branch.name ? other.remote : `${other.remote}/${other.branch}`
  return `${verb} ${branch.name} ${kind === 'pull' ? 'from' : 'to'} ${where}`
}
