const unixLines = (text: string): string => text.replace(/\r\n?/g, '\n')

/**
 * What to say above a diff while whitespace changes are ignored, so that a file never looks unchanged, or loses
 * its hunk actions, without a reason. Null when there is nothing to explain.
 */
export function ignoredWhitespaceNote(diff: {
  original: string
  modified: string
  /** Changes the editor shows; null until it has compared the texts. */
  shownChanges: number | null
  /** The diff could be staged, unstaged or discarded by hunk: its hunks still hold the hidden changes. */
  hasHunkActions: boolean
}): string | null {
  const notes: string[] = []
  if (diff.shownChanges === 0 && diff.original !== diff.modified) {
    // Showing whitespace would not help here: the editor compares lines without their endings.
    const endingsOnly = unixLines(diff.original) === unixLines(diff.modified)
    notes.push(endingsOnly ? 'Only line endings changed.' : 'Only whitespace changes, which are hidden.')
  }
  if (diff.hasHunkActions) notes.push('Hunk and line actions are off while whitespace is ignored.')
  return notes.length > 0 ? notes.join(' ') : null
}
