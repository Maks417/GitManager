import type { PickedRepository, RepoSettingsInspection, Repository } from '@shared/ipc'

/** Whether files or folders from outside the app are dragged, not text or something inside the window. */
export function isFileDrag(types: readonly string[] | undefined): boolean {
  return types?.includes('Files') ?? false
}

/** What became of one dropped item. */
export type DropResult =
  | { outcome: 'added'; repo: Repository }
  /** The user did not want to open a repository whose settings run programs. */
  | { outcome: 'declined' }
  | { outcome: 'failed'; message: string }

export interface DropActions<Item> {
  /** Adds the folder, unless its settings run programs. Throws when there is no repository to add. */
  add: (item: Item) => Promise<PickedRepository>
  /** Asks whether to open a repository whose settings run programs. */
  ask: (inspection: RepoSettingsInspection) => Promise<boolean>
  /** Adds the folder `ask` got a yes for. */
  addConfirmed: (path: string) => Promise<Repository>
  errorMessage: (err: unknown) => string
}

/** Adds the dropped items one after the other, as each may have a question; one that fails does not stop the rest. */
export async function addDroppedItems<Item>(items: readonly Item[], actions: DropActions<Item>): Promise<DropResult[]> {
  const results: DropResult[] = []
  // Two folders of the same repository ask once.
  const declined = new Set<string>()
  for (const item of items) {
    try {
      const picked = await actions.add(item)
      if (picked.outcome === 'added') {
        results.push(picked)
      } else if (declined.has(picked.path) || !(await actions.ask({ path: picked.path, settings: picked.settings }))) {
        declined.add(picked.path)
        results.push({ outcome: 'declined' })
      } else {
        results.push({ outcome: 'added', repo: await actions.addConfirmed(picked.path) })
      }
    } catch (err) {
      results.push({ outcome: 'failed', message: actions.errorMessage(err) })
    }
  }
  return results
}

export interface DropSummary {
  /** The repository to open: the first one added. */
  open: Repository | null
  /** One message for everything that could not be added. */
  error: string | null
  /** Said when several repositories were added, as only one of them opens. */
  notice: string | null
}

/** `knownIds` are the repositories that were on the list before the drop. */
export function summarizeDrop(results: readonly DropResult[], knownIds: ReadonlySet<string>): DropSummary {
  const repos = results.flatMap((result) => (result.outcome === 'added' ? [result.repo] : []))
  const failures = results.flatMap((result) => (result.outcome === 'failed' ? [result.message] : []))
  const added = new Set(repos.map((repo) => repo.id).filter((id) => !knownIds.has(id))).size
  return {
    open: repos[0] ?? null,
    error:
      failures.length === 0
        ? null
        : results.length === 1
          ? failures[0]!
          : [`Could not add ${failures.length} of ${results.length} dropped items:`, ...failures].join('\n'),
    notice: added > 1 ? `Added ${added} repositories` : null
  }
}
