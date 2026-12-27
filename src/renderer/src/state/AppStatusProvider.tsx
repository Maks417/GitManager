import { createContext, useCallback, useMemo, useState } from 'react'
import type React from 'react'
import type { ProviderAccount, UpdateStatus } from '@shared/ipc'
import { dismissNotice, NO_NOTICES, setNotice, type Notice } from '../logic/notices'
import { useRequiredContext } from './context'

export interface AppStatus {
  /** A repository-wide Git action is running; most Git controls are disabled meanwhile. */
  busy: boolean
  /** Message for the app-level error banner. */
  error: string | null
  /** Warnings that stay until the user closes them; clearing the error leaves them alone. */
  notices: readonly Notice[]
  accounts: ProviderAccount[]
  updateStatus: UpdateStatus | null
}

export interface AppStatusActions {
  /** Marks one action as started (true) or finished (false); `busy` holds while any of them runs. */
  setBusy: (busy: boolean) => void
  setError: React.Dispatch<React.SetStateAction<string | null>>
  /** Shows or replaces a notice, or takes it back with null. One the user closed stays closed. */
  setNotice: (id: string, message: string | null) => void
  dismissNotice: (id: string) => void
  setAccounts: React.Dispatch<React.SetStateAction<ProviderAccount[]>>
  setUpdateStatus: React.Dispatch<React.SetStateAction<UpdateStatus | null>>
}

const AppStatusContext = createContext<AppStatus | null>(null)
const AppStatusActionsContext = createContext<AppStatusActions | null>(null)

/** App-wide state that no single repository owns. */
export function AppStatusProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  // A count, not a flag: when actions overlap (a refresh during a fetch), the first to finish must not
  // re-enable controls while the other is still running.
  const [busyCount, setBusyCount] = useState(0)
  const [error, setError] = useState<string | null>(null)
  const [noticeState, setNoticeState] = useState(NO_NOTICES)
  const [accounts, setAccounts] = useState<ProviderAccount[]>([])
  const [updateStatus, setUpdateStatus] = useState<UpdateStatus | null>(null)
  const busy = busyCount > 0

  const setBusy = useCallback((started: boolean): void => {
    setBusyCount((count) => Math.max(0, count + (started ? 1 : -1)))
  }, [])

  const noticeActions = useMemo<Pick<AppStatusActions, 'setNotice' | 'dismissNotice'>>(
    () => ({
      setNotice: (id, message) => setNoticeState((prev) => setNotice(prev, id, message)),
      dismissNotice: (id) => setNoticeState((prev) => dismissNotice(prev, id))
    }),
    []
  )

  const notices = noticeState.shown
  const state = useMemo<AppStatus>(
    () => ({ busy, error, notices, accounts, updateStatus }),
    [busy, error, notices, accounts, updateStatus]
  )
  const actions = useMemo<AppStatusActions>(
    () => ({ setBusy, setError, setAccounts, setUpdateStatus, ...noticeActions }),
    [setBusy, noticeActions]
  )

  return (
    <AppStatusActionsContext.Provider value={actions}>
      <AppStatusContext.Provider value={state}>{children}</AppStatusContext.Provider>
    </AppStatusActionsContext.Provider>
  )
}

export const useAppStatus = (): AppStatus => useRequiredContext(AppStatusContext, 'useAppStatus')

export const useAppStatusActions = (): AppStatusActions =>
  useRequiredContext(AppStatusActionsContext, 'useAppStatusActions')
