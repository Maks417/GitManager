import { useMemo } from 'react'
import { toErrorMessage } from '../lib/errors'
import { appErrorSource } from '../logic/error-queue'
import { useAppStatusActions } from '../state/AppStatusProvider'

export interface ExternalToolActions {
  /** Opens a repository, or with `path` a file in it, in the editor chosen in the preferences. */
  openInEditor: (repoPath: string, path?: string) => void
  openInTerminal: (repoPath: string) => void
  /** Shows a repository's folder in Explorer / Finder / the file manager. */
  openFolder: (repoPath: string) => void
}

/** Open a repository or file in another program; a failure goes to the error banner. */
export function useExternalTools(): ExternalToolActions {
  const { setError } = useAppStatusActions()
  return useMemo(() => {
    const run = (source: string, action: Promise<void>): void => {
      action.then(
        () => setError(null, source),
        (err: unknown) => setError(toErrorMessage(err), source)
      )
    }
    const { shell } = window.gitManager
    return {
      openInEditor: (repoPath, path) => run(appErrorSource('open-in-editor'), shell.openInEditor(repoPath, path)),
      openInTerminal: (repoPath) => run(appErrorSource('open-in-terminal'), shell.openInTerminal(repoPath)),
      openFolder: (repoPath) => run(appErrorSource('open-folder'), shell.openWorktreeFolder(repoPath, repoPath))
    }
  }, [setError])
}
