import { act, fireEvent, render, screen } from '@testing-library/react'
import { expect, it, vi } from 'vitest'
import { ErrorBoundary } from '@renderer/src/components/ui'
import { MergeEditorModal } from '@renderer/src/features/lazy-monaco-views'
import { createFakeApi } from './helpers/fake-api'
import { settle } from './helpers/render-app'

vi.mock('@renderer/src/features/monaco-views', () => {
  throw new Error('Failed to fetch dynamically imported module')
})

// Chromium answers another import of a failed module with the same failure, so trying again could never help.
it.each(['pane', 'dialog'] as const)('offers to reload the window when the editors do not load (%s)', async (variant) => {
  const { api } = createFakeApi()
  window.gitManager = api
  vi.spyOn(console, 'error').mockImplementation(() => undefined)
  render(
    <ErrorBoundary area="test" variant={variant}>
      <MergeEditorModal />
    </ErrorBoundary>
  )
  await settle()
  expect(screen.getByText('The editor could not be loaded. Reload the window to try again.')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Try again' })).toBeNull()
  // What went wrong still reaches the log.
  expect(api.app.reportError.mock.calls[0]?.[0].stack).toContain('Caused by: ')
  act(() => void fireEvent.click(screen.getByRole('button', { name: 'Reload window' })))
  expect(api.app.reloadWindow).toHaveBeenCalledTimes(1)
})
