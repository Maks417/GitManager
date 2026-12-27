/** Modals opened from the toolbar, sidebar, panes and menu. Repository removal is session state. */
export type DialogName =
  | 'accounts'
  | 'preferences'
  | 'createRepo'
  | 'clone'
  | 'updates'
  | 'shortcuts'
  | 'about'
  | 'identity'
  | 'remotes'
  | 'compare'
  | 'recovery'
  | 'createBranch'
  | 'mergePick'
  | 'rebasePick'
  | 'mergeEditor'

export interface BranchDialogTarget {
  kind: 'tracking' | 'publish'
  repoPath: string
  branchName: string
}

/** What a new worktree starts from: picked in the dialog, or a branch or commit it was opened for. */
export type WorktreeSource =
  | { kind: 'new' }
  | { kind: 'branch'; name: string }
  | { kind: 'remote'; name: string }
  | { kind: 'commit'; sha: string; label: string }

export interface WorktreeDialogTarget {
  repoPath: string
  source: WorktreeSource
}

export type DialogState = Record<DialogName, boolean> & {
  branchDialog: BranchDialogTarget | null
  worktreeDialog: WorktreeDialogTarget | null
}

/** Dialogs that show or change the active repository, and render nothing without one. */
const NEEDS_REPO: Record<DialogName, boolean> = {
  accounts: false,
  preferences: false,
  createRepo: false,
  clone: false,
  updates: false,
  shortcuts: false,
  about: false,
  identity: true,
  remotes: true,
  compare: true,
  recovery: true,
  createBranch: true,
  mergePick: true,
  rebasePick: true,
  mergeEditor: true
}

const REPO_DIALOGS = (Object.keys(NEEDS_REPO) as DialogName[]).filter((name) => NEEDS_REPO[name])

/** Closes the dialogs that need a repository; the same state when none is open. */
export function withoutRepoDialogs(state: DialogState): DialogState {
  if (!state.branchDialog && !state.worktreeDialog && !REPO_DIALOGS.some((name) => state[name])) return state
  const next: DialogState = { ...state, branchDialog: null, worktreeDialog: null }
  for (const name of REPO_DIALOGS) next[name] = false
  return next
}
