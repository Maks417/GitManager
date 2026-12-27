import { createContext, useCallback, useEffect, useMemo, useReducer, useRef, useState } from 'react'
import type React from 'react'
import type { ProviderAccount, UpdateStatus } from '@shared/ipc'
import { diagnosticsNotCopied } from '../lib/copy'
import { appErrorSource, errorQueueReducer, NO_ERRORS, type ErrorItem } from '../logic/error-queue'
import { dismissNotice, NO_NOTICES, setNotice, type Notice } from '../logic/notices'
import { useRequiredContext } from './context'

export interface AppStatus {
  /** A repository-wide Git action is running; most Git controls are disabled meanwhile. */
  busy: boolean
  /** Errors for the app-level banner, newest first. See logic/error-queue for when one goes away. */
  errors: readonly ErrorItem[]
  /** Warnings that stay until the user closes them; clearing an error leaves them alone. */
  notices: readonly Notice[]
  accounts: ProviderAccount[]
  updateStatus: UpdateStatus | null
}

export interface AppStatusActions {
  /** Marks one action as started (true) or finished (false); `busy` holds while any of them runs. */
  setBusy: (busy: boolean) => void
  /**
   * With a message: adds an error. `source` names the action that failed.
   * With null and a source: that action succeeded, so its error goes.
   * With null alone: an action starts. Takes away only errors no retry would end, once they were on screen for a while.
   */
  setError: (message: string | null, source?: string) => void
  dismissError: (id: number) => void
  dismissAllErrors: () => void
  /** Another repository is opened: errors of the one left go, or say where they are from. */
  leaveRepository: (name: string) => void
  /**
   * Shows a short success line for a few seconds ("Pushed main to origin"). It takes no focus. With an action it
   * stays until that is used, the line is dismissed, or something else is started.
   */
  notify: (text: string, action?: SuccessAction) => void
  dismissSuccess: () => void
  /** Copies to the clipboard and says so with `done`, or shows an error. */
  copyText: (text: string, done?: string) => void
  /** Shows or replaces a notice, or takes it back with null. One the user closed stays closed. */
  setNotice: (id: string, message: string | null) => void
  dismissNotice: (id: string) => void
  setAccounts: React.Dispatch<React.SetStateAction<ProviderAccount[]>>
  setUpdateStatus: React.Dispatch<React.SetStateAction<UpdateStatus | null>>
}

const AppStatusContext = createContext<AppStatus | null>(null)
/** The success line; `id` tells two equal texts apart. */
export interface SuccessMessage {
  id: number
  text: string
  action?: SuccessAction
}

/** What can be done next, as a button in the success line. */
export interface SuccessAction {
  label: string
  run: () => void
}

const withoutAction = (success: SuccessMessage | null): SuccessMessage | null => (success?.action ? null : success)

/** Kept apart from the status: only the success line itself reads it. */
const SuccessContext = createContext<{ success: SuccessMessage | null } | null>(null)
const AppStatusActionsContext = createContext<AppStatusActions | null>(null)

/** App-wide state that no single repository owns. */
export function AppStatusProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  // A count, not a flag: when actions overlap (a refresh during a fetch), the first to finish must not
  // re-enable controls while the other is still running.
  const [busyCount, setBusyCount] = useState(0)
  const [errorQueue, dispatchError] = useReducer(errorQueueReducer, NO_ERRORS)
  const [success, setSuccess] = useState<SuccessMessage | null>(null)
  const successIdRef = useRef(0)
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

  const errorActions = useMemo<
    Pick<AppStatusActions, 'setError' | 'dismissError' | 'dismissAllErrors' | 'leaveRepository'>
  >(
    () => ({
      setError: (message, source) => {
        const now = Date.now()
        if (message !== null) dispatchError({ type: 'report', message, source, now })
        else if (source !== undefined) dispatchError({ type: 'resolved', source, now })
        else {
          dispatchError({ type: 'actionStarted', now })
          setSuccess(withoutAction)
        }
      },
      dismissError: (id) => dispatchError({ type: 'dismiss', id, now: Date.now() }),
      dismissAllErrors: () => dispatchError({ type: 'dismissAll' }),
      leaveRepository: (name) => {
        dispatchError({ type: 'repositoryLeft', name, now: Date.now() })
        setSuccess(withoutAction)
      }
    }),
    []
  )

  const notify = useCallback((text: string, action?: SuccessAction): void => {
    successIdRef.current += 1
    setSuccess({ id: successIdRef.current, text, action })
  }, [])
  const dismissSuccess = useCallback((): void => setSuccess(null), [])

  const { setError } = errorActions
  const copyText = useCallback(
    (text: string, done = 'Copied'): void => {
      const source = appErrorSource('copy')
      navigator.clipboard.writeText(text).then(
        () => {
          setError(null, source)
          notify(done)
        },
        () => setError('Could not copy to the clipboard. Try again.', source)
      )
    },
    [setError, notify]
  )

  // Help → Copy Diagnostics runs in the main process.
  useEffect(() => {
    const source = appErrorSource('copy-diagnostics')
    return window.gitManager?.app.onDiagnosticsCopied((failure) => {
      if (failure !== null) {
        setError(diagnosticsNotCopied(failure), source)
        return
      }
      setError(null, source)
      notify('Diagnostics copied')
    })
  }, [setError, notify])

  const errors = errorQueue.items
  const notices = noticeState.shown
  const state = useMemo<AppStatus>(
    () => ({ busy, errors, notices, accounts, updateStatus }),
    [busy, errors, notices, accounts, updateStatus]
  )
  const actions = useMemo<AppStatusActions>(
    () => ({ setBusy, notify, dismissSuccess, copyText, setAccounts, setUpdateStatus, ...errorActions, ...noticeActions }),
    [setBusy, notify, dismissSuccess, copyText, errorActions, noticeActions]
  )

  const successValue = useMemo(() => ({ success }), [success])

  return (
    <AppStatusActionsContext.Provider value={actions}>
      <AppStatusContext.Provider value={state}>
        <SuccessContext.Provider value={successValue}>{children}</SuccessContext.Provider>
      </AppStatusContext.Provider>
    </AppStatusActionsContext.Provider>
  )
}

export const useAppStatus = (): AppStatus => useRequiredContext(AppStatusContext, 'useAppStatus')

export const useSuccess = (): SuccessMessage | null => useRequiredContext(SuccessContext, 'useSuccess').success

export const useAppStatusActions = (): AppStatusActions =>
  useRequiredContext(AppStatusActionsContext, 'useAppStatusActions')
