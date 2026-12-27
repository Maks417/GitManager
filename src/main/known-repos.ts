import { normalize } from 'path'
import type { Repository } from '@shared/ipc'

/** A path as the saved list compares it: case and separators do not matter, nor does one at the end. */
function pathKey(path: string): string {
  return normalize(path).replace(/\\/g, '/').replace(/(?<=.)\/+$/, '').toLowerCase()
}

export interface KnownRepositories {
  /** The saved repository at `path`, or null when the user never opened one there. */
  find: (path: string) => Repository | null
  /** Read the list again on the next question; called whenever it is saved. */
  invalidate: () => void
}

/**
 * The saved repositories by path. Every IPC call that names a repository asks here, so the list is kept in memory
 * instead of being read and parsed each time.
 */
export function createKnownRepositories(load: () => Repository[]): KnownRepositories {
  let byPath: Map<string, Repository> | null = null
  return {
    find(path) {
      const known = byPath ?? new Map(load().map((repo) => [pathKey(repo.path), repo]))
      // An empty list is not kept: its file may only have been locked for a moment.
      if (known.size > 0) byPath = known
      return known.get(pathKey(path)) ?? null
    },
    invalidate() {
      byPath = null
    }
  }
}
