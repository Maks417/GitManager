export type ChangeDirection = 'next' | 'previous'

/** Links a diff's Previous / Next change buttons, in the bar above it, to the editor that shows the diff. */
export interface DiffNavigation {
  /** False when the diff has no change to go to: still loading, equal texts, an image. */
  available: () => boolean
  go(direction: ChangeDirection): void
  /** The editor on screen offers its changes until the returned function is called. */
  attach(go: (direction: ChangeDirection) => void): () => void
  subscribe: (listener: () => void) => () => void
}

export function createDiffNavigation(): DiffNavigation {
  let current: ((direction: ChangeDirection) => void) | null = null
  const listeners = new Set<() => void>()
  const set = (next: typeof current): void => {
    if (next === current) return
    current = next
    for (const listener of listeners) listener()
  }
  return {
    available: () => current !== null,
    go: (direction) => current?.(direction),
    attach(go) {
      set(go)
      return () => {
        // Another editor may have taken over already.
        if (current === go) set(null)
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    }
  }
}

/**
 * The lines of the new file to show for one of Monaco's changes. Removed lines have none (Monaco reports end line
 * 0 and the line before them), so the line after them stands in, or the last line at the end of the file.
 */
export function changeLines(
  change: { modifiedStartLineNumber: number; modifiedEndLineNumber: number },
  lineCount: number
): { start: number; end: number } {
  const clamp = (line: number): number => Math.min(Math.max(1, line), Math.max(1, lineCount))
  if (change.modifiedEndLineNumber === 0) {
    const line = clamp(change.modifiedStartLineNumber + 1)
    return { start: line, end: line }
  }
  return { start: clamp(change.modifiedStartLineNumber), end: clamp(change.modifiedEndLineNumber) }
}

/** Where the search for a change starts. */
export type ChangeOrigin =
  /** The cursor is still at the change gone to last. */
  | { index: number }
  /** The cursor's line; a change there is the current one, so "next" is the one after it. */
  | { cursorLine: number }
  /** Nothing picked yet: the first line in view, whose own change counts as the next. */
  | { topLine: number }

/** The change to go to, as an index into `starts` (first lines in file order), past the end going round; -1 without any. */
export function changeToGoTo(starts: readonly number[], direction: ChangeDirection, from: ChangeOrigin): number {
  const count = starts.length
  if (count === 0) return -1
  if ('index' in from) return (from.index + (direction === 'next' ? 1 : -1) + count) % count
  const line = 'cursorLine' in from ? from.cursorLine : from.topLine
  if (direction === 'previous') {
    const before = starts.findLastIndex((start) => start < line)
    return before < 0 ? count - 1 : before
  }
  const after = starts.findIndex((start) => ('topLine' in from ? start >= line : start > line))
  return after < 0 ? 0 : after
}
