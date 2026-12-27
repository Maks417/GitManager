/** A keydown event as far as Enter in a dialog depends on it (structural, so tests can fake it). */
export interface DialogKey {
  key: string
  repeat: boolean
  isComposing: boolean
  ctrlKey: boolean
  metaKey: boolean
  altKey: boolean
  shiftKey: boolean
}

/** The element that has focus. */
export interface DialogKeyTarget {
  tagName: string
  /** The `type` of an input. */
  type?: string
  isContentEditable?: boolean
  /** The suggestions (`<datalist>`) of an input, if it has any. */
  list?: unknown
}

const OWN_ENTER = new Set(['BUTTON', 'A', 'TEXTAREA', 'SELECT', 'SUMMARY'])
const BUTTON_INPUTS = new Set(['button', 'submit', 'reset', 'image', 'file', 'color'])
const TEXT_INPUTS = new Set(['text', 'search', 'url', 'email', 'tel', 'password', 'number'])

const isPlainEnter = (e: DialogKey): boolean =>
  e.key === 'Enter' && !e.isComposing && !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey

/** Enter already means something on this element: press it, follow it, start a new line. */
function hasOwnEnter(target: DialogKeyTarget): boolean {
  const tag = target.tagName.toUpperCase()
  return OWN_ENTER.has(tag) || (tag === 'INPUT' && BUTTON_INPUTS.has(target.type ?? '')) || Boolean(target.isContentEditable)
}

/**
 * What Enter does in a confirmation:
 * - `confirm`: it confirms, wherever focus is;
 * - `leave`: the focused element handles it. A destructive confirmation always does this, so it is confirmed only
 *   from its own button;
 * - `block`: nothing. Enter still held down from opening the dialog must not answer it.
 */
export function enterInConfirmation(
  e: DialogKey,
  target: DialogKeyTarget,
  destructive: boolean
): 'confirm' | 'leave' | 'block' {
  if (e.key === 'Enter' && e.repeat) return 'block'
  if (!isPlainEnter(e) || destructive || hasOwnEnter(target)) return 'leave'
  return 'confirm'
}

/** True when Enter in this element submits a form dialog: a single-line field where Enter does not pick a suggestion. */
export function enterSubmitsForm(e: DialogKey, target: DialogKeyTarget): boolean {
  return (
    isPlainEnter(e) &&
    !e.repeat &&
    target.tagName.toUpperCase() === 'INPUT' &&
    TEXT_INPUTS.has(target.type ?? 'text') &&
    !target.list
  )
}
