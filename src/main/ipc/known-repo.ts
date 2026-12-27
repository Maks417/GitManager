import type { Repository } from '@shared/ipc'
import { knownRepositories } from '../storage'
import { NonEmptyStringSchema } from './parse'

/**
 * The saved repository a request names. Every handler that works in a repository goes through here: the renderer
 * can only name repositories the user opened, never any other folder. A linked worktree is on the list too once it
 * is opened. Handlers that take a folder which is not a repository of the app yet check it themselves.
 */
export function parseRepository(raw: unknown): Repository {
  const repo = knownRepositories.find(NonEmptyStringSchema.parse(raw))
  if (!repo) throw new Error('This repository is not in the list. Add it first.')
  return repo
}

/** The folder of the saved repository a request names, as it was saved. */
export function parseRepoPath(raw: unknown): string {
  return parseRepository(raw).path
}

/** A request object whose `repoPath` names a saved repository. */
export function withKnownRepo<T extends { repoPath: string }>(request: T): T {
  return { ...request, repoPath: parseRepoPath(request.repoPath) }
}
