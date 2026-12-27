import { useCallback, useMemo, useState } from 'react'
import type { StatusEntry } from '@shared/ipc'
import type { DiffSide } from '../../hooks/selection'
import {
  buildFileTree,
  fileRowIndex,
  folderRowIndex,
  NONE_CLOSED,
  setFolderOpen,
  visibleItems,
  type ClosedFolders,
  type FileTree,
  type FileTreeFolder,
  type FileTreeItem
} from '../../logic/file-tree'

/** One section (Staged or Changes) as a tree. */
export interface SectionTree {
  tree: FileTree<StatusEntry>
  /** What is on show: `tree.items` without what closed folders hide. */
  rows: readonly FileTreeItem<StatusEntry>[]
  closed: ClosedFolders
  /** The active row: a folder, or the focused file; -1 when neither is in this section. */
  activeIndex: number
}

export interface ChangesTree {
  staged: SectionTree
  unstaged: SectionTree
  /** A filter keeps every folder open. */
  fixed: boolean
  /** Makes a folder the active row, instead of the focused file; null goes back to the file. */
  setActiveFolder: (folder: { side: DiffSide; path: string } | null) => void
  toggleFolder: (side: DiffSide, folder: FileTreeFolder, open: boolean) => void
}

type Closed = Readonly<Record<DiffSide, ClosedFolders>>

const ALL_OPEN: Closed = { staged: NONE_CLOSED, unstaged: NONE_CLOSED }
/** Per repository, until the app closes: the pane goes away with every look at the history. */
const closedByRepo = new Map<string, Closed>()

/** The folder that is the active row of a tree, with the files below it. */
export function activeFolderOf(tree: ChangesTree | null): { side: DiffSide; folder: FileTreeFolder; entries: readonly StatusEntry[] } | null {
  if (!tree) return null
  for (const side of ['staged', 'unstaged'] as const) {
    const section = tree[side]
    const row = section.rows[section.activeIndex]
    if (row?.kind === 'folder') return { side, folder: row, entries: section.tree.files.slice(row.start, row.end) }
  }
  return null
}

function useSection(
  entries: readonly StatusEntry[],
  enabled: boolean,
  closed: ClosedFolders
): { tree: FileTree<StatusEntry>; rows: readonly FileTreeItem<StatusEntry>[] } | null {
  const tree = useMemo(() => (enabled ? buildFileTree(entries, undefined, true) : null), [enabled, entries])
  return useMemo(() => tree && { tree, rows: visibleItems(tree, closed) }, [tree, closed])
}

/**
 * Staged and Changes as trees, or null while the files show as a list. One row is active: a folder the user went to
 * or, without one, the focused file, or the closed folder that hides it. The entries come in the order of a tree.
 */
export function useChangesTree(
  repoPath: string,
  enabled: boolean,
  filtering: boolean,
  stagedEntries: readonly StatusEntry[],
  changesEntries: readonly StatusEntry[],
  focused: { path: string | null; side: DiffSide }
): ChangesTree | null {
  const [closed, setClosed] = useState(() => closedByRepo.get(repoPath) ?? ALL_OPEN)
  const [activeFolder, setActiveFolder] = useState<{ side: DiffSide; path: string } | null>(null)
  const stagedClosed = filtering ? NONE_CLOSED : closed.staged
  const changesClosed = filtering ? NONE_CLOSED : closed.unstaged
  const staged = useSection(stagedEntries, enabled, stagedClosed)
  const unstaged = useSection(changesEntries, enabled, changesClosed)

  const folderSection = activeFolder && (activeFolder.side === 'staged' ? staged : unstaged)
  const folderIndex = useMemo(
    () => (folderSection && activeFolder ? folderRowIndex(folderSection.rows, activeFolder.path) : -1),
    [folderSection, activeFolder]
  )
  // Its files are staged, a filter hides them or the files show as a list: were the folder to come back later, it
  // would take the focus back.
  if (activeFolder && folderIndex < 0) setActiveFolder(null)

  const focusedSection = focused.side === 'staged' ? staged : unstaged
  const fileIndex = useMemo(
    () => (focusedSection ? fileRowIndex(focusedSection.tree, focusedSection.rows, focused.path) : -1),
    [focusedSection, focused.path]
  )

  const toggleFolder = useCallback(
    (side: DiffSide, folder: FileTreeFolder, open: boolean): void => {
      setActiveFolder({ side, path: folder.path })
      if (filtering) return
      const next = { ...closed, [side]: setFolderOpen(closed[side], folder, open) }
      closedByRepo.set(repoPath, next)
      setClosed(next)
    },
    [closed, filtering, repoPath]
  )

  const activeSide = folderIndex >= 0 && activeFolder ? activeFolder.side : focused.side
  const activeIndex = folderIndex >= 0 ? folderIndex : fileIndex
  return useMemo(
    () =>
      staged && unstaged
        ? {
            staged: { ...staged, closed: stagedClosed, activeIndex: activeSide === 'staged' ? activeIndex : -1 },
            unstaged: { ...unstaged, closed: changesClosed, activeIndex: activeSide === 'unstaged' ? activeIndex : -1 },
            fixed: filtering,
            setActiveFolder,
            toggleFolder
          }
        : null,
    [staged, unstaged, stagedClosed, changesClosed, activeSide, activeIndex, filtering, toggleFolder]
  )
}
