import { useMemo } from 'react'
import type { BranchInfo } from '@shared/ipc'
import { requestPageOf, type RequestPage } from '../logic/request-page'
import { useAppStatus } from '../state/AppStatusProvider'
import { useSession } from '../state/RepoSessionProvider'

/** The host's page for a new pull request from a local branch of the open repository, or null. */
export function useRequestPage(branch: BranchInfo | null): RequestPage | null {
  const { accounts } = useAppStatus()
  const { activeRepo, remoteBranches } = useSession()
  const remotes = activeRepo?.remotes
  return useMemo(
    () => (remotes ? requestPageOf(branch, { remotes, remoteBranches, accounts }) : null),
    [branch, remotes, remoteBranches, accounts]
  )
}
