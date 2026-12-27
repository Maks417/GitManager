import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { FileHistoryEntry, ProviderAccount } from '@shared/ipc'
import { FileHistoryModal } from '@renderer/src/features/file-history/FileHistoryModal'
import { AppDialogs } from '@renderer/src/shell/AppDialogs'
import { useSuccess } from '@renderer/src/state/AppStatusProvider'
import { useLayoutPrefsState } from '@renderer/src/state/LayoutProvider'
import { commit, diffOf } from './helpers/fixtures'
import { renderApp, settle } from './helpers/render-app'

async function click(element: HTMLElement): Promise<void> {
  act(() => void fireEvent.click(element))
  await settle()
}
const button = (name: string): HTMLElement => screen.getByRole('button', { name })
const nothing = (): void => undefined

describe('the history of a file', () => {
  const entries: FileHistoryEntry[] = [3, 2].map((n) => ({ ...commit(n), path: 'a.txt', status: 'modified' as const }))
  const open = (overrides: Parameters<typeof renderApp>[0] = {}) =>
    renderApp(overrides, <FileHistoryModal repoPath="/repos/alpha" path="a.txt" onClose={nothing} onShowInHistory={nothing} onBlame={nothing} />)

  it('drops the error of a failed page once it loads', async () => {
    const app = await open({ overrides: { history: { fileHistory: async () => ({ entries, hasMore: true }) } } })
    app.api.history.fileHistory.mockRejectedValueOnce(new Error('disk read error'))
    await click(button('Load older commits'))
    expect(screen.getByText('disk read error')).toBeTruthy()
    app.api.history.fileHistory.mockResolvedValueOnce({ entries: [], hasMore: false })
    await click(button('Load older commits'))
    expect(screen.queryByText('disk read error')).toBeNull()
  })

  it('shows the error of a diff only with its commit', async () => {
    let failing = true
    await open({
      overrides: {
        history: {
          fileHistory: async () => ({ entries, hasMore: false }),
          fileDiff: async ({ path, sha }) => {
            if (failing && sha === entries[0]!.sha) throw new Error('bad object')
            return diffOf(path)
          }
        }
      }
    })
    expect(screen.getByText('bad object')).toBeTruthy()
    expect(screen.queryByText('Loading diff…')).toBeNull()
    await click(screen.getByRole('option', { name: /Commit 2/ }))
    expect(screen.queryByText('bad object')).toBeNull()
    failing = false
    await click(screen.getByRole('option', { name: /Commit 3/ }))
    expect(screen.queryByText('bad object')).toBeNull()
  })
})

describe('Host accounts', () => {
  const account = (id: string): ProviderAccount => ({
    id,
    provider: 'github',
    username: id,
    displayName: id,
    host: 'github.com',
    secureStorage: true
  })

  it('lists repositories of an account from the keyboard, and shows why Disconnect failed', async () => {
    const app = await renderApp({ overrides: { providers: { listAccounts: async () => [account('ann'), account('bo')] } } }, <AppDialogs />)
    await app.run(({ dialogs }) => dialogs.openDialog('accounts'))
    const rows = screen.getByRole('list', { name: 'Connected accounts' }).querySelectorAll('li')
    expect([...rows].map((row) => row.tabIndex)).toEqual([0, -1])
    act(() => rows[0]!.focus())
    act(() => void fireEvent.keyDown(rows[0]!, { key: 'ArrowDown' }))
    expect(document.activeElement).toBe(rows[1])
    act(() => void fireEvent.keyDown(rows[1]!, { key: 'Enter' }))
    await settle()
    expect(app.api.providers.listRepos.mock.calls).toEqual([['bo']])

    app.api.providers.disconnect.mockRejectedValueOnce(new Error('accounts.json is locked'))
    await click(screen.getAllByRole('button', { name: 'Disconnect' })[0]!)
    expect(screen.getByText('accounts.json is locked')).toBeTruthy()
    expect(app.api.providers.listRepos).toHaveBeenCalledTimes(1)
  })
})

describe('what the user started and could not be done goes to the error queue', () => {
  it('checking for updates', async () => {
    const app = await renderApp({}, <AppDialogs />)
    await app.run(({ dialogs }) => dialogs.openDialog('updates'))
    app.api.updater.check.mockRejectedValueOnce(new Error('no updater'))
    await click(button('Check now'))
    expect(app.now.app.errors).toMatchObject([{ message: 'no updater' }])
    await click(button('Check now'))
    expect(app.now.app.errors).toEqual([])
  })

  it('saving a view choice', async () => {
    function Dock(): React.JSX.Element {
      const { detailDock, toggleDock } = useLayoutPrefsState()
      return <button onClick={toggleDock}>{detailDock}</button>
    }
    const app = await renderApp({ prefs: { detailDock: 'bottom' } }, <Dock />)
    app.api.prefs.set.mockRejectedValueOnce(new Error('disk full'))
    await click(button('bottom'))
    expect(app.now.app.errors).toMatchObject([{ message: 'disk full' }])
    await click(button('bottom'))
    expect(app.now.app.errors).toEqual([])
    expect(button('right')).toBeTruthy()
  })

  it('copying the diagnostics', async () => {
    function Line(): React.JSX.Element {
      return <p>{useSuccess()?.text}</p>
    }
    const app = await renderApp({}, <Line />)
    await app.emit((events) => events.diagnosticsCopied('clipboard is locked'))
    expect(app.now.app.errors).toMatchObject([{ message: 'Could not copy the diagnostics: clipboard is locked' }])
    expect(screen.queryByText('Diagnostics copied')).toBeNull()
    await app.emit((events) => events.diagnosticsCopied(null))
    expect(app.now.app.errors).toEqual([])
    expect(screen.getByText('Diagnostics copied')).toBeTruthy()
  })
})

describe('opening a repository', () => {
  it('says why its status could not be read', async () => {
    const app = await renderApp({
      overrides: {
        repo: {
          refresh: async () => {
            throw new Error('index file corrupt')
          }
        }
      }
    })
    expect(app.now.app.errors).toMatchObject([{ message: 'index file corrupt' }])
  })
})
