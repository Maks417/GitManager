import type { LfsChange, LfsSide, MergeSides, StatusEntry, SubmoduleChange, SubmoduleCommit } from '@shared/ipc'
import { formatBytes } from './format-bytes'

const plural = (count: number, one: string): string => `${count} ${one}${count === 1 ? '' : 's'}`

const contentParts = (content: { modifiedContent: boolean; untrackedContent: boolean }): string[] => [
  ...(content.modifiedContent ? ['modified content'] : []),
  ...(content.untrackedContent ? ['untracked content'] : [])
]

/** What happened to a submodule, as the heading of its summary. */
export function submoduleHeadline(change: SubmoduleChange): string {
  if (change.conflicted) return 'Both sides changed the submodule'
  if (change.old === null) return 'Submodule added'
  if (change.new === null) return 'Submodule removed'
  if (change.old.sha === change.new.sha) {
    const parts = contentParts(change)
    // Neither: the change is undone while its diff loads.
    return parts.length > 0 ? `Submodule has ${parts.join(' and ')}` : 'Submodule is unchanged'
  }
  if (!change.counts) return 'Submodule moved to another commit'
  const { added, removed } = change.counts
  if (removed === 0) return `Submodule has ${plural(added, 'new commit')}`
  if (added === 0) return `Submodule rewound by ${plural(removed, 'commit')}`
  return `Submodule moved to other commits: ${added} new, ${removed} left behind`
}

/** What else the summary has to say, one sentence each. `side` is null for a commit, a comparison or a stash. */
export function submoduleNotes(change: SubmoduleChange, side: 'staged' | 'unstaged' | null): string[] {
  const notes: string[] = []
  if (change.conflicted) notes.push('Take ours or theirs in the merge editor.')
  const moved = change.old?.sha !== change.new?.sha
  if (moved && !change.checkedOut && change.new) {
    notes.push('It is not checked out here, so only commit ids are shown.')
  } else if (moved && change.checkedOut && change.old && change.new && !change.counts) {
    notes.push('The submodule does not have both commits, so only their ids are shown.')
  }
  const content = contentParts(change)
  if (content.length > 0) {
    const what = change.modifiedContent && change.untrackedContent ? 'changed and new files' : change.modifiedContent ? 'changed files' : 'new files'
    notes.push(`There are ${what} inside the submodule. Commit or discard them there: they cannot be staged here.`)
  }
  if (side === 'unstaged' && moved && change.new && !change.conflicted) {
    notes.push('Staging records the commit that is checked out in the submodule.')
  }
  return notes
}

/** The tooltip of the badge on a row in Changes: what differs in the submodule's folder. */
export function submoduleRowLabel(submodule: NonNullable<StatusEntry['submodule']>): string {
  const parts = [...(submodule.newCommits ? ['another commit is checked out'] : []), ...contentParts(submodule)]
  return parts.length > 0 ? `Submodule: ${parts.join(', ')}` : 'Submodule'
}

export function lfsHeadline({ old, new: neu }: LfsChange): string {
  if (old && neu) {
    if (old.oid && old.oid === neu.oid) return 'LFS file with unchanged content'
    if (!old.oid && neu.oid) return `File moved to Git LFS: ${formatBytes(old.size)} → ${formatBytes(neu.size)}`
    return `LFS file changed: ${formatBytes(old.size)} → ${formatBytes(neu.size)}`
  }
  if (neu) return `LFS file added: ${formatBytes(neu.size)}`
  return old ? `LFS file removed: ${formatBytes(old.size)}` : 'LFS file'
}

/** One version of an LFS file: the start of its content's id and its size. */
export const lfsSideLabel = (side: LfsSide): string =>
  side.oid ? `${side.oid.slice(0, 10)} · ${formatBytes(side.size)}` : `the file itself · ${formatBytes(side.size)}`

/** What the merge editor says about a conflict that is settled by taking one side, with what each side holds. */
export function wholeSideNote({ submodule, lfs }: Pick<MergeSides, 'submodule' | 'lfs'>): string {
  const commit = (side: SubmoduleCommit | null): string =>
    side ? [side.sha.slice(0, 7), side.subject].filter(Boolean).join(' ') : 'no submodule'
  const file = (side: LfsSide | null): string => (side ? lfsSideLabel(side) : 'deleted')
  if (submodule) {
    return `Submodule — ours is at ${commit(submodule.ours)}, theirs at ${commit(submodule.theirs)}. Take ours or theirs. What is checked out in the submodule stays as it is.`
  }
  return `Git LFS file — ours: ${file(lfs?.ours ?? null)}, theirs: ${file(lfs?.theirs ?? null)}. Take ours or theirs.`
}
