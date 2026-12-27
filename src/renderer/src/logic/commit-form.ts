/**
 * What the commit form holds. The user's own text and the message Amend fills in are kept apart, so unticking
 * Amend always finds the draft as it was. `head` is the HEAD commit's id, or null while there is none.
 */
export interface CommitFormState {
  /** The user's own message, saved per repository. */
  draft: string
  amend: boolean
  /** Amend was ticked over an empty box, which therefore shows HEAD's message instead of the draft. */
  usesHead: boolean
  /** That message with the user's edits, and the HEAD it belongs to; null until it has loaded. */
  filled: { head: string; text: string } | null
}

export function draftState(draft: string): CommitFormState {
  return { draft, amend: false, usesHead: false, filled: null }
}

/** The filled-in message, unless HEAD has moved since: another commit's message must not be amended in. */
function currentFill(state: CommitFormState, head: string | null): { head: string; text: string } | null {
  return state.usesHead && state.filled && state.filled.head === head ? state.filled : null
}

/** What the message box shows. Empty while HEAD's message loads. */
export function shownMessage(state: CommitFormState, head: string | null): string {
  return state.usesHead ? (currentFill(state, head)?.text ?? '') : state.draft
}

/** The HEAD whose message still has to be loaded into the box, or null when nothing is missing. */
export function headToLoad(state: CommitFormState, head: string | null): string | null {
  return state.usesHead && !currentFill(state, head) ? head : null
}

export function setAmend(state: CommitFormState, amend: boolean): CommitFormState {
  if (!amend) return draftState(state.draft)
  return { draft: state.draft, amend, usesHead: !state.draft.trim(), filled: null }
}

export function headLoaded(state: CommitFormState, head: string, text: string): CommitFormState {
  return state.usesHead ? { ...state, filled: { head, text } } : state
}

/** Typing changes the filled-in message where one is shown. Anything else typed is the user's own text. */
export function editMessage(state: CommitFormState, head: string | null, text: string): CommitFormState {
  const fill = currentFill(state, head)
  if (fill) return { ...state, filled: { ...fill, text } }
  return { draft: text, amend: state.amend, usesHead: false, filled: null }
}

/** Subject and body as one message, the way Git stores it. */
export function fullMessage(commit: { subject: string; body: string }): string {
  const body = commit.body.trimEnd()
  return body ? `${commit.subject}\n\n${body}` : commit.subject
}

type KeyPress = Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'altKey' | 'shiftKey' | 'repeat' | 'isComposing'>

/** Ctrl+Enter, or Cmd+Enter on macOS. Holding the keys down commits once. */
export function isCommitShortcut(e: KeyPress, mac: boolean): boolean {
  if (e.key !== 'Enter' || e.altKey || e.shiftKey || e.repeat || e.isComposing) return false
  return mac ? e.metaKey && !e.ctrlKey : e.ctrlKey && !e.metaKey
}
