import type React from 'react'
import { ErrorBoundary } from '../components/ui'
import { useDialogActions } from '../state/DialogsProvider'
import { useSessionActions } from '../state/RepoSessionProvider'
import { AppDialogs } from './AppDialogs'

/** The app's dialogs; one that fails is replaced by a message and can be closed, and the panes stay usable. */
export function DialogsLayer(): React.JSX.Element {
  const { closeAllDialogs } = useDialogActions()
  const { setRepoPendingRemove } = useSessionActions()
  return (
    <ErrorBoundary
      area="dialogs"
      variant="dialog"
      onClose={() => {
        closeAllDialogs()
        // The removal dialog is open while the session holds a repository to remove.
        setRepoPendingRemove(null)
      }}
    >
      <AppDialogs />
    </ErrorBoundary>
  )
}
