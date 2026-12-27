import { draftState, type CommitFormState } from './commit-form'

const PREFIX = 'git-manager:commit-draft:'
const memory = new Map<string, string>()
const amended = new Map<string, CommitFormState>()

/** Writes synchronously so changing view cannot outrun a pending save. */
export function saveCommitDraft(repoPath: string, message: string): void {
  memory.set(repoPath, message)
  try {
    if (message) localStorage.setItem(PREFIX + repoPath, message)
    else localStorage.removeItem(PREFIX + repoPath)
  } catch {
    // Keep the draft for this session when disk storage is unavailable or full.
  }
}

export function loadCommitDraft(repoPath: string): string {
  if (memory.has(repoPath)) return memory.get(repoPath) ?? ''
  try {
    return localStorage.getItem(PREFIX + repoPath) ?? ''
  } catch {
    return ''
  }
}

/**
 * Saves the form's own draft, and keeps a message that Amend filled in, with its edits, until the app closes.
 * That one never becomes the saved draft: without Amend it would be committed a second time.
 */
export function saveCommitForm(repoPath: string, state: CommitFormState): void {
  saveCommitDraft(repoPath, state.draft)
  if (state.usesHead) amended.set(repoPath, state)
  else amended.delete(repoPath)
}

export function loadCommitForm(repoPath: string): CommitFormState {
  return amended.get(repoPath) ?? draftState(loadCommitDraft(repoPath))
}
