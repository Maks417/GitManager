import { createContext, useEffect, useMemo, useRef, useState } from 'react'
import type React from 'react'
import type { BackgroundFetchState } from '@shared/ipc'
import { sameRepoPath } from '../lib/paths'
import { backgroundFetchPausedNotice } from '../logic/background-fetch-text'
import { useAppStatusActions } from './AppStatusProvider'
import { useRequiredContext } from './context'
import { useSession, useSessionActions } from './RepoSessionProvider'

const BackgroundFetchContext = createContext<{ state: BackgroundFetchState | null } | null>(null)

/**
 * Tells the main process which repository is open, for the fetch in the background, and follows it. That fetch is
 * not a Git action of the window: nothing is busy or disabled meanwhile, and a failure never reaches the error queue.
 */
export function BackgroundFetchProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const { activeRepo } = useSession()
  const { afterGitMutation } = useSessionActions()
  const { setNotice } = useAppStatusActions()
  const [latest, setLatest] = useState<BackgroundFetchState | null>(null)
  const latestRef = useRef<BackgroundFetchState | null>(null)
  const repoPath = activeRepo?.path ?? null
  const repoName = activeRepo?.name ?? ''

  useEffect(() => {
    const git = window.gitManager?.git
    if (!git) return
    let left = false
    const apply = (next: BackgroundFetchState | null): void => {
      latestRef.current = next
      setLatest(next)
    }
    const off = git.onBackgroundFetch((next) => {
      const before = latestRef.current
      apply(next)
      if (!next || !sameRepoPath(next.repoPath, repoPath)) return
      // The file watcher may be off, and the counts and remote branches are what this is for. Quietly: the next
      // refresh catches up with one that failed.
      const known = before && sameRepoPath(before.repoPath, next.repoPath) ? before.updates : 0
      if (next.updates > known) afterGitMutation({ history: 'tip' }).catch(() => undefined)
    })
    git.backgroundFetch(repoPath).then(
      (state) => {
        if (!left) apply(state)
      },
      // The repository just went off the list.
      () => undefined
    )
    return () => {
      left = true
      off()
    }
  }, [repoPath, afterGitMutation])

  const state = latest && sameRepoPath(latest.repoPath, repoPath) ? latest : null

  const notice = state && backgroundFetchPausedNotice(state, repoName)
  useEffect(() => {
    if (!repoPath || !notice) return
    // One per repository, so that closing it for one still leaves another to explain itself.
    const id = `background-fetch:${repoPath}`
    setNotice(id, notice)
    return () => setNotice(id, null)
  }, [repoPath, notice, setNotice])

  const value = useMemo(() => ({ state }), [state])
  return <BackgroundFetchContext.Provider value={value}>{children}</BackgroundFetchContext.Provider>
}

/** The background fetch of the open repository; null while the preference is off. */
export const useBackgroundFetch = (): BackgroundFetchState | null =>
  useRequiredContext(BackgroundFetchContext, 'useBackgroundFetch').state
