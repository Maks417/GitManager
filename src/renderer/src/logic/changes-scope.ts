import type { StatusEntry } from '@shared/ipc'

export type FileAction = 'stage' | 'unstage' | 'discard'
export type FileSide = 'staged' | 'unstaged'

/** The list a file is in when an action applies to it: Unstage works on Staged, the others on Changes. */
export const actionSide = (action: FileAction): FileSide => (action === 'unstage' ? 'staged' : 'unstaged')

export const isStaged = (entry: StatusEntry): boolean => entry.staged
export const isChanged = (entry: StatusEntry): boolean => entry.unstaged || entry.untracked

/** Conflicted files cannot be discarded: they are resolved in the merge editor. */
export function canApply(action: FileAction, entry: StatusEntry): boolean {
  if (action === 'unstage') return isStaged(entry)
  return isChanged(entry) && !(action === 'discard' && entry.conflicted)
}

/**
 * What Enter and the button on a row do: unstage a staged file, stage another one. Null for a conflicted
 * file, since staging marks it as resolved; that takes the menu or the Stage button.
 */
export function rowAction(entry: StatusEntry, side: FileSide): FileAction | null {
  if (side === 'staged') return 'unstage'
  return entry.conflicted ? null : 'stage'
}

export interface ActionScope {
  /** `checked`: the checked files decide, also when the action suits none of them. */
  source: 'checked' | 'focused' | 'none'
  paths: string[]
}

/**
 * The files Stage, Unstage or Discard acts on: the checked ones it applies to or, with none checked, the
 * focused row. `shown` is what the filter lets through; a hidden file is never part of it.
 */
export function actionScope(
  action: FileAction,
  shown: readonly StatusEntry[],
  checked: ReadonlySet<string>,
  focused: { path: string | null; side: FileSide }
): ActionScope {
  const checkedShown = shown.filter((s) => checked.has(s.path))
  if (checkedShown.length > 0) {
    return { source: 'checked', paths: checkedShown.filter((s) => canApply(action, s)).map((s) => s.path) }
  }
  const entry = focused.side === actionSide(action) ? shown.find((s) => s.path === focused.path) : undefined
  return entry && canApply(action, entry)
    ? { source: 'focused', paths: [entry.path] }
    : { source: 'none', paths: [] }
}

const VERBS: Record<FileAction, string> = { stage: 'Stage', unstage: 'Unstage', discard: 'Discard' }

const countFiles = (count: number, adjective = ''): string =>
  `${count} ${adjective}file${count === 1 ? '' : 's'}`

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
  if (scope.paths.length === 0) {
    const what = scope.source === 'checked' ? 'checked' : 'checked or focused'
    const none = `No ${what} file to ${verb.toLowerCase()}`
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
 * else the one before. Null when the focused file is not leaving or nothing else is left.
 */
export function focusAfterAction(
  list: readonly StatusEntry[],
  focusedPath: string | null,
  acted: readonly string[]
): string | null {
  const leaving = new Set(acted)
  if (focusedPath === null || !leaving.has(focusedPath)) return null
  const index = list.findIndex((s) => s.path === focusedPath)
  if (index < 0) return null
  const stays = (s: StatusEntry): boolean => !leaving.has(s.path)
  return (list.slice(index + 1).find(stays) ?? list.slice(0, index).findLast(stays))?.path ?? null
}
