/** A path as the file lists show it: the name first, then the folder it is in. */
export interface PathLabel {
  /** `app.ts`; a folder entry (`new-dir/`) keeps its slash. */
  name: string
  /** The folder without a trailing slash; empty at the top of the repository. */
  folder: string
}

export function splitPath(path: string): PathLabel {
  // A trailing slash belongs to the name of a folder entry.
  const end = path.endsWith('/') ? path.length - 2 : path.length - 1
  const slash = path.lastIndexOf('/', end)
  return slash < 0 ? { name: path, folder: '' } : { name: path.slice(slash + 1), folder: path.slice(0, slash) }
}

/**
 * The dimmed text after a file's name: its folder and, for a renamed or copied file, where it came from.
 * A file renamed inside its folder names only the old file.
 */
export function pathDetail(path: string, oldPath?: string): string {
  return [splitPath(path).folder, renameDetail(path, oldPath)].filter(Boolean).join(' ')
}

/** The same without the folder, for a row that is already below it. */
export function renameDetail(path: string, oldPath?: string): string {
  if (!oldPath) return ''
  const old = splitPath(oldPath)
  return `← ${old.folder === splitPath(path).folder ? old.name : oldPath}`
}

/** The full path for a tooltip; a rename or copy shows the old and the new one. */
export function pathTitle(path: string, oldPath?: string): string {
  return oldPath ? `${oldPath} → ${path}` : path
}
