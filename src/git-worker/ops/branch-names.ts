/** Folders of a branch name, outermost first: `a/b/c` → `a`, `a/b`. */
function folders(name: string): string[] {
  const parts = name.split('/')
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join('/'))
}

/**
 * Why `name` cannot stand next to the branches `others`, or null. With `ignoreCase` (`core.ignorecase`, as on
 * Windows and macOS) names that differ only in case are the same file, and a folder spelled in another case is the
 * folder that is there: Git would save `Fix/a` as `fix/a` without a word.
 */
export function branchNameConflict(name: string, others: readonly string[], ignoreCase: boolean): string | null {
  const fold = (text: string): string => (ignoreCase ? text.toLowerCase() : text)
  const wanted = fold(name)
  const spelling = new Map(folders(name).map((folder) => [fold(folder), folder]))
  if (others.includes(name)) return `A branch named "${name}" already exists.`
  for (const other of others) {
    if (fold(other) === wanted) {
      return `The branch "${other}" already exists. On this computer, Git cannot keep two branches whose names differ only in upper and lower case.`
    }
    if (spelling.has(fold(other))) return `"${other}" is a branch, so it cannot also be a folder with "${name}" in it.`
    for (const folder of folders(other)) {
      if (fold(folder) === wanted) return `"${folder}" is already a folder of branches, such as "${other}".`
      const mine = spelling.get(fold(folder))
      if (mine !== undefined && mine !== folder) {
        return `The branch folder "${folder}" already exists. Write it the same way: on this computer, "${mine}" would be the same folder.`
      }
    }
  }
  return null
}
