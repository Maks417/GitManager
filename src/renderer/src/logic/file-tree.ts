import { splitPath } from './path-label'

interface TreeItem {
  /** 0 for the top of the repository. */
  depth: number
  /** Its place among the items of the same folder, from 1, and how many those are (for screen readers). */
  position: number
  siblings: number
}

/** A folder, or a chain of folders that hold nothing but the next one, shown as one row. */
export interface FileTreeFolder extends TreeItem {
  kind: 'folder'
  /** The innermost folder of the chain, `src/renderer/src`. */
  path: string
  /** Every folder of the chain: `src`, `src/renderer` and `src/renderer/src`. */
  chain: readonly string[]
  /** The path below the parent row. */
  label: string
  /** The files below it, at any depth: `tree.files.slice(start, end)`. */
  start: number
  end: number
  /** Index in `tree.items` of the first item that is not below it. */
  itemsEnd: number
}

export interface FileTreeFile<T> extends TreeItem {
  kind: 'file'
  key: string
  file: T
  /** The file's name; a folder entry (`new-dir/`) keeps its slash. */
  label: string
}

export type FileTreeItem<T> = FileTreeFolder | FileTreeFile<T>

export interface FileTree<T> {
  /** The files from top to bottom, as they show with every folder open, and their keys. */
  files: readonly T[]
  keys: readonly string[]
  /** Folders and files with every folder open. */
  items: readonly FileTreeItem<T>[]
  /** Depth of the deepest item. */
  maxDepth: number
}

interface FolderNode<T> {
  folders: Map<string, FolderNode<T>>
  files: { name: string; file: T }[]
}

const collator = new Intl.Collator(undefined, { numeric: true })

/** By name as file managers sort (`a2` before `a10`, case aside); names that count as equal keep one fixed order. */
function compareNames(a: string, b: string): number {
  return collator.compare(a, b) || (a < b ? -1 : a > b ? 1 : 0)
}

const newNode = <T>(): FolderNode<T> => ({ folders: new Map(), files: [] })

/**
 * Files in their folders. Each folder lists its folders before its files, both by name, as Explorer, most Linux
 * file managers and code editors do, and as the sidebar's branch folders do. Paths that differ only in case are
 * different folders, as they are to Git.
 */
export function buildFileTree<T extends { path: string }>(
  files: readonly T[],
  keyOf: (file: T) => string = (file) => file.path,
  /** `files` are some of the files of another tree, in its order: sorting is most of the work, so a filter saves it. */
  inTreeOrder = false
): FileTree<T> {
  const root = newNode<T>()
  // Files of one folder usually follow each other.
  let lastFolder = ''
  let lastNode = root
  for (const file of files) {
    const { name, folder } = splitPath(file.path)
    if (folder !== lastFolder) {
      lastFolder = folder
      lastNode = root
      if (folder) {
        for (const part of folder.split('/')) {
          let child = lastNode.folders.get(part)
          if (!child) {
            child = newNode()
            lastNode.folders.set(part, child)
          }
          lastNode = child
        }
      }
    }
    lastNode.files.push({ name, file })
  }

  const ordered: T[] = []
  const keys: string[] = []
  const items: FileTreeItem<T>[] = []
  let maxDepth = 0
  const walk = (node: FolderNode<T>, prefix: string, depth: number): void => {
    const siblings = node.folders.size + node.files.length
    if (siblings > 0) maxDepth = Math.max(maxDepth, depth)
    let position = 0
    const folders = [...node.folders]
    if (!inTreeOrder) {
      folders.sort((a, b) => compareNames(a[0], b[0]))
      node.files.sort((a, b) => compareNames(a.name, b.name))
    }
    for (const [name, child] of folders) {
      const chain = [prefix + name]
      let inner = child
      let label = name
      while (inner.files.length === 0 && inner.folders.size === 1) {
        const [next] = inner.folders
        label += `/${next![0]}`
        chain.push(prefix + label)
        inner = next![1]
      }
      const folder: FileTreeFolder = {
        kind: 'folder',
        path: prefix + label,
        chain,
        label,
        depth,
        position: ++position,
        siblings,
        start: ordered.length,
        end: 0,
        itemsEnd: 0
      }
      items.push(folder)
      walk(inner, `${folder.path}/`, depth + 1)
      folder.end = ordered.length
      folder.itemsEnd = items.length
    }
    for (const { name, file } of node.files) {
      const key = keyOf(file)
      items.push({ kind: 'file', key, file, label: name, depth, position: ++position, siblings })
      ordered.push(file)
      keys.push(key)
    }
  }
  walk(root, '', 0)
  return { files: ordered, keys, items, maxDepth }
}

/** Whether `a` comes before `b` in a tree. */
function treeOrder(a: string, b: string): number {
  const as = splitPath(a)
  const bs = splitPath(b)
  if (as.folder === bs.folder) return compareNames(as.name, bs.name)
  const af = as.folder ? as.folder.split('/') : []
  const bf = bs.folder ? bs.folder.split('/') : []
  const shared = Math.min(af.length, bf.length)
  for (let i = 0; i < shared; i++) {
    const order = compareNames(af[i]!, bf[i]!)
    if (order !== 0) return order
  }
  // One is in a folder beside the other: folders come first.
  return bf.length - af.length
}

/** The file at the top of the list: the first one or, as a tree, the first one there. */
export function firstListedFile<T extends { path: string }>(files: readonly T[], asTree: boolean): T | undefined {
  if (!asTree) return files[0]
  let first = files[0]
  for (const file of files) if (first && treeOrder(file.path, first.path) < 0) first = file
  return first
}

/** The folders closed by hand, by path. The others are open. */
export type ClosedFolders = ReadonlySet<string>
export const NONE_CLOSED: ClosedFolders = new Set()

/** A chain is closed when any of its folders is, so it stays closed when its files change and it gets longer. */
export const isFolderOpen = (folder: FileTreeFolder, closed: ClosedFolders): boolean =>
  closed.size === 0 || !folder.chain.some((path) => closed.has(path))

export function setFolderOpen(closed: ClosedFolders, folder: FileTreeFolder, open: boolean): ClosedFolders {
  const next = new Set(closed)
  for (const path of folder.chain) next.delete(path)
  if (!open) next.add(folder.path)
  return next
}

/** The items on show: all but those below a closed folder. */
export function visibleItems<T>(tree: FileTree<T>, closed: ClosedFolders): readonly FileTreeItem<T>[] {
  if (closed.size === 0) return tree.items
  const rows: FileTreeItem<T>[] = []
  for (let i = 0; i < tree.items.length; ) {
    const item = tree.items[i]!
    rows.push(item)
    i = item.kind === 'folder' && !isFolderOpen(item, closed) ? item.itemsEnd : i + 1
  }
  return rows
}

/** Where the folder with this path is among `rows`, also as part of a chain; -1 when it is not on show. */
export function folderRowIndex<T>(rows: readonly FileTreeItem<T>[], path: string): number {
  return rows.findIndex((row) => row.kind === 'folder' && row.chain.includes(path))
}

/** Where a file is among `rows` or, when a closed folder hides it, where that folder is; -1 when it is not in the tree. */
export function fileRowIndex<T>(tree: FileTree<T>, rows: readonly FileTreeItem<T>[], key: string | null): number {
  if (key === null) return -1
  const index = rows.findIndex((row) => row.kind === 'file' && row.key === key)
  if (index >= 0) return index
  const at = tree.keys.indexOf(key)
  if (at < 0) return -1
  // Every folder above it is on show down to the closed one, which is the last that holds it.
  return rows.findLastIndex((row) => row.kind === 'folder' && row.start <= at && at < row.end)
}

export type TreeStep = { kind: 'move'; index: number } | { kind: 'toggle'; folder: FileTreeFolder; open: boolean }

/**
 * What → and ← do on a row: → opens a closed folder and goes into an open one, ← closes an open folder and goes
 * from anything else to its parent. With `fixed` folders (a filter keeps them open) both only move.
 */
export function treeStep<T>(
  key: string,
  rows: readonly FileTreeItem<T>[],
  index: number,
  closed: ClosedFolders,
  fixed = false
): TreeStep | null {
  const row = rows[index]
  if (!row) return null
  if (key === 'ArrowRight') {
    if (row.kind !== 'folder') return null
    if (!isFolderOpen(row, closed)) return { kind: 'toggle', folder: row, open: true }
    return { kind: 'move', index: index + 1 }
  }
  if (key !== 'ArrowLeft') return null
  if (row.kind === 'folder' && !fixed && isFolderOpen(row, closed)) return { kind: 'toggle', folder: row, open: false }
  for (let i = index - 1; i >= 0; i--) {
    if (rows[i]!.depth < row.depth) return { kind: 'move', index: i }
  }
  return null
}

export type CheckState = 'none' | 'some' | 'all'

/** Tells how many files below a folder are checked, after one pass over the files. */
export function folderCheckState<T>(tree: FileTree<T>, checked: ReadonlySet<string>): (folder: FileTreeFolder) => CheckState {
  // checkedBefore[i]: how many of the first i files are checked.
  const checkedBefore = new Uint32Array(tree.keys.length + 1)
  tree.keys.forEach((key, i) => {
    checkedBefore[i + 1] = checkedBefore[i]! + (checked.has(key) ? 1 : 0)
  })
  return ({ start, end }) => {
    const count = checkedBefore[end]! - checkedBefore[start]!
    return count === 0 ? 'none' : count === end - start ? 'all' : 'some'
  }
}
