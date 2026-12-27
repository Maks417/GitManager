import { useMemo } from 'react'
import { toErrorMessage } from '../lib/errors'
import { appErrorSource } from '../logic/error-queue'
import { useAppStatusActions } from '../state/AppStatusProvider'

export interface ExternalToolActions {
  /** Opens a repository, or with `path` a file in it, in the editor chosen in the preferences. */
  openInEditor: (repoPath: string, path?: string) => void
  /** Opens a repository, or with `path` a folder in it, in the terminal. */
  openInTerminal: (repoPath: string, path?: string) => void
  /** Shows a repository file in Explorer / Finder / the file manager. */
  showInFolder: (repoPath: string, path: string) => void
  /** Shows a repository's folder in Explorer / Finder / the file manager. */
  openFolder: (repoPath: string) => void
  /** Opens a web page in the browser. */
  openLink: (url: string) => void
}

/** Open a repository, file or web page in another program; a failure goes to the error banner. */
export function useExternalTools(): ExternalToolActions {
  const { setError } = useAppStatusActions()
  return useMemo(() => {
    const run = (source: string, action: Promise<void>): void => {
      action.then(
        () => setError(null, source),
        (err: unknown) => setError(toErrorMessage(err), source)
      )
    }
    return {
      openInEditor: (repoPath, path) => run(appErrorSource('open-in-editor'), window.gitManager.shell.openInEditor(repoPath, path)),
      openInTerminal: (repoPath, path) => run(appErrorSource('open-in-terminal'), window.gitManager.shell.openInTerminal(repoPath, path)),
      openFolder: (repoPath) => run(appErrorSource('open-folder'), window.gitManager.shell.openWorktreeFolder(repoPath, repoPath)),
      showInFolder: (repoPath, path) => run(appErrorSource('show-in-folder'), window.gitManager.shell.showInFolder(repoPath, path)),
      openLink: (url) => run(appErrorSource('open-link'), window.gitManager.shell.openExternal(url))
    }
  }, [setError])
}
