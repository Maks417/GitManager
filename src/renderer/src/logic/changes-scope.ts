import type { StatusEntry } from '@shared/ipc'

export type FileAction = 'stage' | 'unstage' | 'discard'
export type FileSide = 'staged' | 'unstaged'

/** The list a file is in when an action applies to it: Unstage works on Staged, the others on Changes. */
export const actionSide = (action: FileAction): FileSide => (action === 'unstage' ? 'staged' : 'unstaged')

export const isStaged = (entry: StatusEntry): boolean => entry.staged
export const isChanged = (entry: StatusEntry): boolean => entry.unstaged || entry.untracked

const NESTED_REPO_NOT_STAGED = 'A nested repository that is not a submodule cannot be staged'
const NESTED_REPO_NOT_DISCARDED = 'Discarding would delete the repository in this folder'
const SUBMODULE_CONTENT_NOT_STAGED = 'Commit the changes inside the submodule first'
const SUBMODULE_NOT_DISCARDED = 'Discard changes to a submodule in the submodule itself'

/**
 * Why Stage or Discard leaves a changed submodule or nested repository alone; null when nothing about it is special.
 * Its files belong to another repository, and Git can only record which commit is checked out there.
 */
export function blockedReason(action: FileAction, entry: StatusEntry): string | null {
  if (action === 'stage') {
    if (entry.nestedRepo) return NESTED_REPO_NOT_STAGED
    const { submodule } = entry
    const contentOnly = submodule && !submodule.newCommits && (submodule.modifiedContent || submodule.untrackedContent)
    return contentOnly && !entry.conflicted ? SUBMODULE_CONTENT_NOT_STAGED : null
  }
  if (action !== 'discard') return null
  if (entry.submodule) return SUBMODULE_NOT_DISCARDED
  // Bringing the file back would delete the repository that took its place.
  return entry.nestedRepo && !entry.untracked ? NESTED_REPO_NOT_DISCARDED : null
}

/** Conflicted files cannot be discarded: they are resolved in the merge editor. */
export function canApply(action: FileAction, entry: StatusEntry): boolean {
  if (action === 'unstage') return isStaged(entry)
  if (blockedReason(action, entry) !== null) return false
  return isChanged(entry) && !(action === 'discard' && entry.conflicted)
}

/**
 * Untracked folders and files that took the place of these files, or of a folder they are in. Discarding brings the
 * files back, so what is there now has to go. A folder that holds only ignored files is not in the status.
 */
export function untrackedInTheWay(paths: readonly string[], status: readonly StatusEntry[]): string[] {
  const parents = (path: string): string[] => {
    const parts = path.split('/')
    return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join('/'))
  }
  const untracked = new Set(status.filter((entry) => entry.untracked).map((entry) => entry.path))
  const wanted = new Set(paths.filter((path) => !untracked.has(path)))
  const found = new Set<string>()
  for (const path of untracked) for (const parent of parents(path)) if (wanted.has(parent)) found.add(parent)
  for (const path of wanted) for (const parent of parents(path)) if (untracked.has(parent)) found.add(parent)
  return [...found]
}

/**
 * What Enter and the button on a row do: unstage a staged file, stage another one. Null for a conflicted
 * file, since staging marks it as resolved; that takes the menu or the Stage button. Null too when it cannot be staged.
 */
export function rowAction(entry: StatusEntry, side: FileSide): FileAction | null {
  if (side === 'staged') return 'unstage'
  return entry.conflicted || !canApply('stage', entry) ? null : 'stage'
}

export interface ActionScope {
  /** `checked`: the checked files decide, also when the action suits none of them. `folder`: those below the active folder. */
  source: 'checked' | 'focused' | 'folder' | 'none'
  paths: string[]
  /** The active folder. */
  folder?: string
  /** Why there is nothing to act on, when the focused row is a submodule or nested repository the action leaves alone. */
  reason?: string
}

/**
 * The files Stage, Unstage or Discard acts on: the checked ones it applies to or, with none checked, the
 * focused row: a file or, in a tree, a folder with the files below it. `shown` is what the filter lets through; a
 * hidden file is never part of it.
 */
export function actionScope(
  action: FileAction,
  shown: readonly StatusEntry[],
  checked: ReadonlySet<string>,
  focused: { path: string | null; side: FileSide },
  folder: { path: string; side: FileSide; entries: readonly StatusEntry[] } | null = null
): ActionScope {
  const checkedShown = shown.filter((s) => checked.has(s.path))
  if (checkedShown.length > 0) {
    return { source: 'checked', paths: checkedShown.filter((s) => canApply(action, s)).map((s) => s.path) }
  }
  if (folder) {
    if (folder.side !== actionSide(action)) return { source: 'none', paths: [] }
    const { paths, reason } = folderScope(action, folder.entries)
    return paths.length > 0
      ? { source: 'folder', folder: folder.path, paths }
      : { source: 'none', paths, ...(reason && { reason }) }
  }
  const entry = focused.side === actionSide(action) ? shown.find((s) => s.path === focused.path) : undefined
  if (entry && canApply(action, entry)) return { source: 'focused', paths: [entry.path] }
  const reason = entry && blockedReason(action, entry)
  return { source: 'none', paths: [], ...(reason && { reason }) }
}

/** The files below a folder that an action applies to; without any, why, when they are left alone for a reason. */
function folderScope(action: FileAction, entries: readonly StatusEntry[]): { paths: string[]; reason: string | null } {
  const paths = entries.filter((s) => canApply(action, s)).map((s) => s.path)
  const reason = paths.length > 0 ? null : (entries.map((s) => blockedReason(action, s)).find(Boolean) ?? null)
  return { paths, reason }
}

const VERBS: Record<FileAction, string> = { stage: 'Stage', unstage: 'Unstage', discard: 'Discard' }

const countFiles = (count: number, adjective = ''): string =>
  `${count} ${adjective}file${count === 1 ? '' : 's'}`

export interface FolderAction {
  label: string
  paths: string[]
  /** Why there is nothing to act on. */
  reason: string | null
}

/** What the menu of a folder offers. The number tells that it is all files below it, or fewer when some are left alone. */
export function folderAction(action: FileAction, entries: readonly StatusEntry[]): FolderAction {
  const { paths, reason } = folderScope(action, entries)
  const files = countFiles(paths.length)
  if (action === 'discard') return { label: `Discard changes in ${files}`, paths, reason }
  // Staging a conflicted file marks it as resolved, as with the Stage button.
  const conflicts = action === 'stage' ? entries.filter((s) => s.conflicted).length : 0
  return { label: `${VERBS[action]} ${files}${conflicts > 0 ? ` (${conflicts} as resolved)` : ''}`, paths, reason }
}

export interface ActionLabel {
  text: string
  /** Short, for the hint under the button. */
  hint: string
  title: string
}

/** Button text and tooltips that say which files an action affects. */
export function actionLabel(action: FileAction, scope: ActionScope): ActionLabel {
  const verb = VERBS[action]
  if (scope.source === 'focused') {
    return { text: verb, hint: `${verb} the focused file`, title: `${verb} ${scope.paths[0]}` }
  }
  if (scope.source === 'folder') {
    const all = `${verb} ${countFiles(scope.paths.length)} in ${scope.folder}`
    return { text: `${verb} (${scope.paths.length})`, hint: all, title: all }
  }
  if (scope.paths.length === 0) {
    const what = scope.source === 'checked' ? 'checked' : 'checked or focused'
    const none = scope.reason ?? `No ${what} file to ${verb.toLowerCase()}`
    return { text: verb, hint: none, title: none }
  }
  const all = `${verb} ${countFiles(scope.paths.length, 'checked ')}`
  return { text: `${verb} (${scope.paths.length})`, hint: all, title: all }
}

/** The same for Stage all and Unstage all, which become "Stage shown (3)" while a filter hides files. */
export function bulkLabel(action: 'stage' | 'unstage', count: number, filtering: boolean): ActionLabel {
  const verb = VERBS[action]
  if (filtering) {
    const hint = `${verb} ${countFiles(count)} shown by the filter`
    return { text: `${verb} shown (${count})`, hint, title: hint }
  }
  const hint = action === 'stage' ? 'Stage every unstaged and untracked file' : 'Unstage every staged file'
  return { text: `${verb} all`, hint, title: hint }
}

/** "3 of 120" while a filter is active, else "120". */
export const shownCount = (shown: number, total: number, filtering: boolean): string =>
  filtering ? `${shown} of ${total}` : String(total)

/**
 * Where the focus goes when `acted` leave the list the focused file is in: the next file that stays, or
 * else the one before. Null when the focused file is not leaving or nothing else is left. Files `isOnShow` turns
 * down, in the closed folders of a tree, are only taken when there is no other.
 */
export function focusAfterAction(
  list: readonly StatusEntry[],
  focusedPath: string | null,
  acted: readonly string[],
  isOnShow: (path: string) => boolean = () => true
): string | null {
  const leaving = new Set(acted)
  if (focusedPath === null || !leaving.has(focusedPath)) return null
  const index = list.findIndex((s) => s.path === focusedPath)
  if (index < 0) return null
  const stays = (s: StatusEntry): boolean => !leaving.has(s.path)
  const after = list.slice(index + 1).filter(stays)
  const before = list.slice(0, index).filter(stays)
  const onShow = (s: StatusEntry): boolean => isOnShow(s.path)
  return (after.find(onShow) ?? before.findLast(onShow) ?? after[0] ?? before.at(-1))?.path ?? null
}
