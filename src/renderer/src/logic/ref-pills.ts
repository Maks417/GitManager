import type { CommitRef } from '@shared/ipc'

/** What a pill on a commit row stands for; `current` is the branch checked out, `head` a detached HEAD. */
export type RefPillKind = 'current' | 'head' | 'local' | 'remote' | 'tag'

export interface RefPillItem {
  kind: RefPillKind
  /** Text of the pill, which may be cut; `description` always has the full name. */
  name: string
  /** Remote whose branch of the same name is at this commit too, shown inside the same pill. */
  remote: string | null
  description: string
}

export interface RefPills {
  shown: RefPillItem[]
  /** The refs behind the "+N" pill. */
  hidden: RefPillItem[]
}

export const MAX_REF_PILLS = 3

const CURRENT_PREFIX = 'HEAD → '
const ORDER: RefPillKind[] = ['current', 'head', 'local', 'remote', 'tag']

function describe(kind: RefPillKind, name: string, remote: string | null): string {
  const also = remote ? `, also on ${remote}` : ''
  switch (kind) {
    case 'current':
      return `Current branch (HEAD): ${name}${also}`
    case 'head':
      return 'HEAD, not on a branch'
    case 'local':
      return `Local branch: ${name}${also}`
    case 'remote':
      return `Remote branch: ${name}`
    case 'tag':
      return `Tag: ${name}`
  }
}

/**
 * The pills of a commit row: the current branch or HEAD, then local branches, remote branches and tags,
 * at most `max` of them. A local branch and its namesake on a remote (`main` and `origin/main`) share one
 * pill; with several remotes `origin` is the one that joins and the others keep their own pill.
 */
export function refPills(refs: readonly CommitRef[], isHead: boolean, max = MAX_REF_PILLS): RefPills {
  const found: Array<{ kind: RefPillKind; name: string }> = []
  for (const ref of refs) {
    if (ref.type === 'head') {
      found.push(
        ref.name.startsWith(CURRENT_PREFIX)
          ? { kind: 'current', name: ref.name.slice(CURRENT_PREFIX.length) }
          : { kind: 'head', name: 'HEAD' }
      )
    } else if (ref.type === 'remote' && /^[^/]+\/HEAD$/.test(ref.name)) {
      // A remote's default-branch pointer, not a branch of its own.
    } else {
      found.push({ kind: ref.type, name: ref.name })
    }
  }
  if (isHead && !found.some((r) => r.kind === 'current' || r.kind === 'head')) {
    found.push({ kind: 'head', name: 'HEAD' })
  }

  const remoteNames = found.filter((r) => r.kind === 'remote').map((r) => r.name)
  const joined = new Set<string>()
  const items = found
    .filter((r) => r.kind !== 'remote')
    .map(({ kind, name }): RefPillItem => {
      let remote: string | null = null
      if (kind === 'current' || kind === 'local') {
        const namesakes = remoteNames.filter((r) => r.slice(r.indexOf('/') + 1) === name)
        const match = namesakes.find((r) => r.startsWith('origin/')) ?? namesakes[0]
        if (match) {
          joined.add(match)
          remote = match.slice(0, match.indexOf('/'))
        }
      }
      return { kind, name, remote, description: describe(kind, name, remote) }
    })
  for (const name of remoteNames) {
    if (!joined.has(name)) items.push({ kind: 'remote', name, remote: null, description: describe('remote', name, null) })
  }

  // The sort is stable: refs of one kind stay in Git's order.
  items.sort((a, b) => ORDER.indexOf(a.kind) - ORDER.indexOf(b.kind))
  return { shown: items.slice(0, max), hidden: items.slice(max) }
}
