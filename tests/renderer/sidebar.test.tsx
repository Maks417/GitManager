import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import { useSession } from '@renderer/src/state/RepoSessionProvider'
import { RepoSidebar } from '@renderer/src/shell/RepoSidebar'
import { deferred } from './helpers/fake-api'
import { branch, repository, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

const alpha = repository('alpha')

function Sidebar(): React.JSX.Element | null {
  return useSession().activeRepo ? <RepoSidebar /> : null
}

const openSidebar = (): Promise<RenderedApp> =>
  renderApp(
    {
      repos: [alpha],
      prefs: { remoteBranchesExpanded: true },
      overrides: {
        repo: {
          refresh: async () =>
            snapshot({
              branches: [branch('main', { current: true }), branch('topic'), branch('fix/typo')],
              remoteBranches: [{ name: 'origin/next', remote: 'origin', shortName: 'next', sha: '0'.repeat(40) }]
            })
        }
      }
    },
    <Sidebar />
  )

const row = (name: RegExp): HTMLElement => screen.getByRole('treeitem', { name })

describe('checking a branch out from its row', () => {
  it('works with a double-click', async () => {
    const app = await openSidebar()
    act(() => void fireEvent.doubleClick(row(/^topic/)))
    await settle()
    expect(app.api.git.checkout.mock.calls).toEqual([[alpha.path, 'topic']])
    expect(app.now.app.errors).toEqual([])
  })

  it('says that it has to wait while another action runs', async () => {
    const app = await openSidebar()
    app.api.git.fetch.mockReturnValueOnce(deferred<{ outcome: 'done' }>().promise)
    await app.run(({ git }) => git.runSync('fetch'))

    act(() => void fireEvent.doubleClick(row(/^topic/)))
    await settle()
    act(() => void fireEvent.keyDown(row(/next/), { key: 'Enter' }))
    await settle()
    expect(app.api.git.checkout).not.toHaveBeenCalled()
    expect(app.api.git.checkoutRemoteBranch).not.toHaveBeenCalled()
    expect(app.now.app.errors.map((error) => error.message)).toEqual([
      'Could not check out origin/next: another Git action is still running. Wait for it to finish, then try again.',
      'Could not check out topic: another Git action is still running. Wait for it to finish, then try again.'
    ])
  })
})

describe('the branch rows', () => {
  it('are a tree whose folders say whether they are open', async () => {
    await openSidebar()
    expect(screen.getByRole('tree', { name: 'Branches' })).toBeTruthy()
    const folder = row(/^fix/)
    expect(folder.getAttribute('aria-expanded')).toBe('false')
    act(() => void fireEvent.keyDown(folder, { key: 'ArrowRight' }))
    await settle()
    expect(row(/^fix/).getAttribute('aria-expanded')).toBe('true')
    expect(row(/^typo/).getAttribute('aria-level')).toBe('2')
    expect(row(/^typo/).hasAttribute('aria-expanded')).toBe(false)
  })
})
