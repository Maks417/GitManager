import { createContext, useMemo, useState } from 'react'
import type React from 'react'
import {
  withoutRepoDialogs,
  type BranchDialogTarget,
  type DialogName,
  type DialogState,
  type WorktreeDialogTarget
} from '../logic/repo-dialogs'
import { useRequiredContext } from './context'

export interface DialogActions {
  openDialog: (name: DialogName) => void
  closeDialog: (name: DialogName) => void
  openBranchDialog: (target: BranchDialogTarget) => void
  closeBranchDialog: () => void
  openWorktreeDialog: (target: WorktreeDialogTarget) => void
  closeWorktreeDialog: () => void
  /** Closes every dialog that needs a repository, for when none is active. */
  closeRepoDialogs: () => void
  closeAllDialogs: () => void
}

const ALL_CLOSED: DialogState = {
  accounts: false,
  preferences: false,
  createRepo: false,
  clone: false,
  updates: false,
  shortcuts: false,
  about: false,
  identity: false,
  remotes: false,
  compare: false,
  recovery: false,
  createBranch: false,
  mergePick: false,
  rebasePick: false,
  mergeEditor: false,
  branchDialog: null,
  worktreeDialog: null
}

const DialogStateContext = createContext<DialogState | null>(null)
const DialogActionsContext = createContext<DialogActions | null>(null)

export function DialogsProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const [open, setOpen] = useState<DialogState>(ALL_CLOSED)

  const actions = useMemo<DialogActions>(
    () => ({
      openDialog: (name) => setOpen((prev) => (prev[name] ? prev : { ...prev, [name]: true })),
      closeDialog: (name) => setOpen((prev) => (prev[name] ? { ...prev, [name]: false } : prev)),
      openBranchDialog: (target) => setOpen((prev) => ({ ...prev, branchDialog: target })),
      closeBranchDialog: () => setOpen((prev) => prev.branchDialog ? { ...prev, branchDialog: null } : prev),
      openWorktreeDialog: (target) => setOpen((prev) => ({ ...prev, worktreeDialog: target })),
      closeWorktreeDialog: () => setOpen((prev) => (prev.worktreeDialog ? { ...prev, worktreeDialog: null } : prev)),
      closeRepoDialogs: () => setOpen(withoutRepoDialogs),
      closeAllDialogs: () => setOpen(ALL_CLOSED)
    }),
    []
  )

  return (
    <DialogActionsContext.Provider value={actions}>
      <DialogStateContext.Provider value={open}>{children}</DialogStateContext.Provider>
    </DialogActionsContext.Provider>
  )
}

export const useDialogState = (): DialogState => useRequiredContext(DialogStateContext, 'useDialogState')

export const useDialogActions = (): DialogActions =>
  useRequiredContext(DialogActionsContext, 'useDialogActions')
