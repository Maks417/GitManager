import { useLayoutEffect } from 'react'
import type React from 'react'
import { act, render } from '@testing-library/react'
import { vi } from 'vitest'
import { AppProviders } from '@renderer/src/state/AppProviders'
import { useAppStatus, useAppStatusActions } from '@renderer/src/state/AppStatusProvider'
import { useDialogActions, useDialogState } from '@renderer/src/state/DialogsProvider'
import { useGitActions } from '@renderer/src/state/GitActionsProvider'
import { useHistoryActions, useHistoryState } from '@renderer/src/state/HistoryProvider'
import { useSession, useSessionActions, useStatus, useStatusChange } from '@renderer/src/state/RepoSessionProvider'
import { useSelection, useSelectionActions } from '@renderer/src/state/SelectionProvider'
import { useWorkingTreeActions } from '@renderer/src/state/WorkingTreeProvider'
import { createFakeApi, type FakeApi, type FakeApiOptions, type FakeEvents } from './fake-api'

/** Every hook under test, as a component below the app's own providers sees it. */
function useEverything() {
  return {
    app: { ...useAppStatus(), ...useAppStatusActions() },
    session: { ...useSession(), ...useSessionActions() },
    status: useStatus().status,
    statusChange: useStatusChange(),
    history: { ...useHistoryState(), ...useHistoryActions() },
    selection: { ...useSelection(), ...useSelectionActions() },
    tree: useWorkingTreeActions(),
    git: useGitActions(),
    dialogs: { ...useDialogState(), ...useDialogActions() }
  }
}

type Hooks = ReturnType<typeof useEverything>

function Probe({ publish }: { publish: (hooks: Hooks) => void }): null {
  const hooks = useEverything()
  useLayoutEffect(() => publish(hooks))
  return null
}

/** Lets pending answers and effects run, and `ms` pass on the fake clock. */
export async function settle(ms = 0): Promise<void> {
  // An answer renders, the render starts a zero-delay timer, that one asks again: a few rounds reach the end.
  for (const step of [ms, 0, 0, 0]) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(step)
    })
  }
}

export interface RenderedApp {
  api: FakeApi
  /** What the hooks return after the latest render. */
  readonly now: Hooks
  /** Calls into the hooks (or clicks), then lets everything it started settle. */
  run: (action: (hooks: Hooks) => unknown) => Promise<void>
  /** Sends events of the main process, then settles. */
  emit: (send: (events: FakeEvents) => void) => Promise<void>
}

/** Starts the app's providers over a fake preload API, and waits until the first repository is loaded. */
export async function renderApp(options: FakeApiOptions = {}, children?: React.ReactNode): Promise<RenderedApp> {
  const { api, events } = createFakeApi(options)
  window.gitManager = api
  let latest: Hooks | null = null
  render(
    <AppProviders>
      <Probe
        publish={(hooks) => {
          latest = hooks
        }}
      />
      {children}
    </AppProviders>
  )
  await settle()
  const now = (): Hooks => {
    if (!latest) throw new Error('The app has not rendered')
    return latest
  }
  return {
    api,
    get now() {
      return now()
    },
    run: async (action) => {
      // Not awaited: an action may wait for an answer the test has yet to give.
      act(() => void action(now()))
      await settle()
    },
    emit: async (send) => {
      act(() => send(events))
      await settle()
    }
  }
}
