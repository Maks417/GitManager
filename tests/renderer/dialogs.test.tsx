import { act, cleanup, fireEvent, render, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { FileHistoryEntry, ProviderAccount } from '@shared/ipc'
import { Banner, ErrorText } from '@renderer/src/components/ui'
import { FileHistoryModal } from '@renderer/src/features/file-history/FileHistoryModal'
import { AppDialogs } from '@renderer/src/shell/AppDialogs'
import { ErrorQueue } from '@renderer/src/shell/ErrorQueue'
import { useSuccess } from '@renderer/src/state/AppStatusProvider'
import { useLayoutPrefsState } from '@renderer/src/state/LayoutProvider'
import { branch, commit, diffOf, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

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

describe('Merge… and Rebase… of the Repository menu', () => {
  const open = async (dialog: 'mergePick' | 'rebasePick', local: string[]): Promise<RenderedApp> => {
    const app = await renderApp({
      overrides: {
        repo: {
          refresh: async () =>
            snapshot({
              branches: [branch('main', { current: true }), ...local.map((name) => branch(name))],
              remoteBranches: [{ name: 'origin/tea', remote: 'origin', shortName: 'tea', sha: sha(5) }]
            })
        }
      }
    }, <AppDialogs />)
    await app.run(({ dialogs }) => dialogs.openDialog(dialog))
    return app
  }
  const pick = async (value: string): Promise<void> => {
    act(() => void fireEvent.change(screen.getByRole('combobox', { name: 'Branch' }), { target: { value } }))
    await settle()
  }
  const LAST_FETCH = 'This uses origin/tea as of the last fetch. Newer commits on the remote are not included.'

  it('offer remote branches, and say how fresh they are', async () => {
    const app = await open('mergePick', ['coffee'])
    expect(screen.getAllByRole('option').map((option) => option.textContent)).toEqual(['coffee', 'origin/tea'])
    expect(screen.queryByText(LAST_FETCH)).toBeNull()
    await pick('origin/tea')
    expect(screen.getByText(LAST_FETCH)).toBeTruthy()
    await click(button('Merge'))
    expect(app.api.git.merge.mock.calls).toEqual([['/repos/alpha', 'origin/tea']])
    expect(screen.queryByRole('dialog')).toBeNull()
  })

  it('name the remote branch in full where a local one has its name', async () => {
    const app = await open('rebasePick', ['origin/tea'])
    expect(screen.getByRole('dialog').textContent).toContain('Repository → Recovery')
    await pick('refs/remotes/origin/tea')
    await click(button('Rebase'))
    expect(app.api.git.rebase.mock.calls).toEqual([['/repos/alpha', 'refs/remotes/origin/tea']])
  })

  it('work with remote branches only', async () => {
    const app = await open('mergePick', [])
    expect(screen.getByText(LAST_FETCH)).toBeTruthy()
    await click(button('Merge'))
    expect(app.api.git.merge).toHaveBeenCalledTimes(1)
  })
})

describe('errors are read out once', () => {
  it('in a dialog', () => {
    render(<Banner>disk full</Banner>)
    expect(screen.getAllByRole('alert').map((el) => el.textContent)).toEqual(['disk full'])
  })

  it('in a dialog that explains Git errors, and in the error queue', async () => {
    render(<Banner><ErrorText message="disk full" /></Banner>)
    expect(screen.getAllByRole('alert').map((el) => el.textContent)).toEqual(['disk full'])
    cleanup()
    const app = await renderApp({}, <ErrorQueue />)
    await app.run(({ app: status }) => status.setError('index.lock exists', 'test'))
    expect(screen.getAllByRole('alert')).toHaveLength(1)
  })

  it('but notes are not alerts', () => {
    render(<Banner tone="info">Cloned</Banner>)
    expect(screen.queryByRole('alert')).toBeNull()
  })
})
