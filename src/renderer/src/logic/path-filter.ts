import { branchGlob } from '@shared/branch-search'
import { splitPath } from './path-label'

/**
 * What the Changes filter keeps, or null when nothing is filtered. A path matches when it contains every
 * word, in any order and case. Text with `*` or `?` is a glob instead, for the whole path or for the file
 * name alone (`*.ts`, `src/*`). A pasted Windows path works too.
 */
export function pathFilter(query: string): ((path: string) => boolean) | null {
  const text = query.trim().replace(/\\/g, '/')
  if (!text) return null
  if (/[*?]/.test(text)) {
    const glob = branchGlob(text)
    return (path) => glob.test(path) || glob.test(splitPath(path).name)
  }
  const words = text.toLowerCase().split(/\s+/)
  return (path) => {
    const lower = path.toLowerCase()
    return words.every((word) => lower.includes(word))
  }
}
