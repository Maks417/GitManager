import { useCallback, useRef } from 'react'
import type { PickedRepository, Repository } from '@shared/ipc'
import { useLatestRef } from '../hooks/useLatestRef'
import { confirmRepoCommands, GIT_MISSING_MESSAGE } from '../lib/copy'
import { toErrorMessage } from '../lib/errors'
import { sameRepoPath } from '../lib/paths'
import { runWithBusy } from '../lib/useAsyncAction'
import { appErrorSource } from '../logic/error-queue'
import { addDroppedItems, summarizeDrop } from '../logic/folder-drop'
import type { Confirm } from './ConfirmProvider'
import type { GitActionDeps, GitActions } from './git-action-types'
import type { SessionActions } from './RepoSessionProvider'
import type { SelectionActions } from './SelectionProvider'

type RepoListDeps = Pick<GitActionDeps, 'setError' | 'notify' | 'getActiveRepo' | 'openDialog'> &
  Pick<SessionActions, 'setActiveRepo' | 'setRepoPendingRemove' | 'setRepoRemoveError' | 'refreshRepos'> &
  Pick<SelectionActions, 'setSelection' | 'setViewMode'> & {
    gitMissing: boolean
    repos: Repository[]
    confirm: Confirm
  }

type RepoListActions = Pick<
  GitActions,
  | 'requireGit'
  | 'selectRepo'
  | 'addRepo'
  | 'addDroppedFolders'
  | 'addNestedRepo'
  | 'openClone'
  | 'openNewRepo'
  | 'requestRemoveRepo'
  | 'openWorktree'
>

/** The repository list: adding, opening and removing its entries, worktrees included. */
export function useRepoListActions({
  gitMissing,
  repos,
  setError,
  notify,
  setActiveRepo,
  getActiveRepo,
  setRepoPendingRemove,
  setRepoRemoveError,
  refreshRepos,
  setSelection,
  setViewMode,
  openDialog,
  confirm
}: RepoListDeps): RepoListActions {
  const reposRef = useLatestRef(repos)

  const requireGit = useCallback((): boolean => {
    if (!gitMissing) return true
    setError(GIT_MISSING_MESSAGE, appErrorSource('startup'))
    return false
  }, [gitMissing, setError])

  const selectRepo = useCallback(
    (repo: Repository): void => {
      setViewMode('history')
      // Choosing the open repository again keeps its selected commit.
      if (sameRepoPath(getActiveRepo()?.path, repo.path)) return
      setActiveRepo(repo)
      setSelection(null)
    },
    [getActiveRepo, setActiveRepo, setSelection, setViewMode]
  )

  /** Adds what `pick` answers, after asking about settings that run programs, and opens it. */
  const addPicked = useCallback(
    async (pick: () => Promise<PickedRepository | null>): Promise<void> => {
      if (!requireGit()) return
      await runWithBusy(
        async () => {
          const picked = await pick()
          if (!picked) return
          if (picked.outcome === 'confirm' && !(await confirm(confirmRepoCommands(picked.path, picked.settings)))) return
          const repo = picked.outcome === 'added' ? picked.repo : await window.gitManager.repo.add(picked.path)
          await refreshRepos()
          selectRepo(repo)
        },
        { setError, source: appErrorSource('add-repo') }
      )
    },
    [requireGit, refreshRepos, selectRepo, setError, confirm]
  )

  const addRepo = useCallback((): Promise<void> => addPicked(() => window.gitManager.repo.openDialog()), [addPicked])
  const addNestedRepo = useCallback(
    (repoPath: string, path: string): Promise<void> => addPicked(() => window.gitManager.repo.addNested(repoPath, path)),
    [addPicked]
  )

  const dropsRef = useRef<Promise<void>>(Promise.resolve())
  const addDroppedFolders = useCallback(
    (items: File[]): Promise<void> => {
      if (!requireGit()) return Promise.resolve()
      const source = appErrorSource('add-repo')
      const addAll = async (): Promise<void> => {
        const before = new Set(reposRef.current.map((repo) => repo.id))
        const results = await addDroppedItems(items, {
          add: (item) => window.gitManager.repo.addDropped(item),
          ask: ({ path, settings }) => confirm(confirmRepoCommands(path, settings)),
          addConfirmed: (path) => window.gitManager.repo.add(path),
          errorMessage: toErrorMessage
        })
        const { open, error, notice } = summarizeDrop(results, before)
        if (open) {
          await refreshRepos({ activateFirst: false })
          selectRepo(open)
        }
        if (error) setError(error, source)
        else if (open) setError(null, source)
        if (notice) notify(notice)
      }
      // One drop after the other: main remembers a single folder that waits for a yes.
      dropsRef.current = dropsRef.current.then(() => runWithBusy(addAll, { setError, source, succeeded: () => false }))
      return dropsRef.current
    },
    [requireGit, refreshRepos, selectRepo, setError, notify, confirm, reposRef]
  )

  const openClone = useCallback((): void => {
    if (requireGit()) openDialog('clone')
  }, [requireGit, openDialog])

  const openNewRepo = useCallback((): void => {
    if (requireGit()) openDialog('createRepo')
  }, [requireGit, openDialog])

  const requestRemoveRepo = useCallback(
    (repo: Repository): void => {
      setRepoRemoveError(null)
      setRepoPendingRemove(repo)
    },
    [setRepoPendingRemove, setRepoRemoveError]
  )

  const openWorktree = useCallback(
    async (path: string): Promise<void> => {
      if (!requireGit()) return
      await runWithBusy(
        async () => {
          const from = getActiveRepo()
          if (!from) throw new Error('No repository is open.')
          const repo = await window.gitManager.repo.add(path, from.path)
          await refreshRepos()
          selectRepo(repo)
        },
        { setError, source: appErrorSource(`open-worktree ${path}`) }
      )
    },
    [requireGit, getActiveRepo, refreshRepos, selectRepo, setError]
  )

  return {
    requireGit,
    selectRepo,
    addRepo,
    addDroppedFolders,
    addNestedRepo,
    openClone,
    openNewRepo,
    requestRemoveRepo,
    openWorktree
  }
}
