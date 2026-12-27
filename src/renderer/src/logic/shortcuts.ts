/** The parts of a keydown event the shortcuts look at (structural, so tests can fake it). */
export interface ShortcutKey {
  key: string
  code: string
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** Ctrl+S, or Cmd+S on macOS. */
export function isSaveShortcut(e: ShortcutKey, mac: boolean): boolean {
  if (e.altKey || e.shiftKey || (mac ? !e.metaKey || e.ctrlKey : !e.ctrlKey || e.metaKey)) return false
  // Layouts without Latin letters report their own letter; there the key's place on the keyboard counts.
  return /^[a-z]$/i.test(e.key) ? e.key.toLowerCase() === 's' : e.code === 'KeyS'
}

/** Alt+↓ goes to the next change of a diff and Alt+↑ to the previous one; null for any other key. */
export function changeShortcut(e: ShortcutKey): 'next' | 'previous' | null {
  if (!e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return null
  return e.key === 'ArrowDown' ? 'next' : e.key === 'ArrowUp' ? 'previous' : null
}
