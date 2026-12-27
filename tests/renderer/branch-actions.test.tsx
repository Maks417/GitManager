import { act, fireEvent, screen } from '@testing-library/react'
import { describe, expect, it } from 'vitest'
import type { RemoteOpResult, RepoSessionSnapshot } from '@shared/ipc'
import { SuccessLine } from '@renderer/src/shell/SuccessLine'
import { RepoSidebar } from '@renderer/src/shell/RepoSidebar'
import { useSession } from '@renderer/src/state/RepoSessionProvider'
import { deferred } from './helpers/fake-api'
import { branch, repository, sha, snapshot } from './helpers/fixtures'
import { renderApp, settle, type RenderedApp } from './helpers/render-app'

const alpha = repository('alpha', { remotes: [{ name: 'origin', url: 'git@github.com:owner/alpha.git' }] })
const beta = repository('beta')
const onOrigin = (shortName: string, n: number, isDefault?: true) => ({
  name: `origin/${shortName}`,
  remote: 'origin',
  shortName,
  sha: sha(n),
  ...(isDefault ? { isDefault } : {})
})
const topic = branch('topic', { current: true, upstream: 'origin/topic', sha: sha(2) })
const session = (fields: Partial<RepoSessionSnapshot> = {}): RepoSessionSnapshot =>
  snapshot({
    branches: [branch('main', { upstream: 'origin/main' }), topic, branch('spike', { sha: sha(3) })],
    remoteBranches: [onOrigin('main', 1, true), onOrigin('topic', 2), onOrigin('next', 5)],
    ...fields
  })

function Window(): React.JSX.Element | null {
  return useSession().activeRepo ? <><RepoSidebar /><SuccessLine /></> : null
}

/** `answers.now` is what every later refresh finds. */
async function open(fields: Partial<RepoSessionSnapshot> = {}): Promise<{ app: RenderedApp; answers: { now: RepoSessionSnapshot } }> {
  const answers = { now: session(fields) }
  const app = await renderApp(
    {
      repos: [alpha, beta],
      prefs: { remoteBranchesExpanded: true },
      overrides: {
        repo: {
          refresh: async ({ baseRepository }) => ({ ...answers.now, repository: baseRepository }),
          branches: async () => answers.now.branches ?? []
        }
      }
    },
    <Window />
  )
  return { app, answers }
}

const act1 = async (action: () => unknown): Promise<void> => {
  act(() => void action())
  await settle()
}
const row = (name: string): HTMLElement => {
  const found = document.querySelector<HTMLElement>(`[data-branch="${name}"]`)
  if (!found) throw new Error(`No row for ${name}`)
  return found
}
const items = async (name: string): Promise<Record<string, HTMLButtonElement>> => {
  await act1(() => fireEvent.contextMenu(row(name)))
  return Object.fromEntries(screen.getAllByRole<HTMLButtonElement>('menuitem').map((item) => [item.textContent, item]))
}
const button = (name: string): HTMLElement => screen.getByRole('button', { name })

describe('the success line of a push', () => {
  it('offers the page for a new pull request until it is used', async () => {
    const { app } = await open()
    await app.run(({ git }) => git.runSync('push'))
    await settle(60_000)
    expect(screen.getByRole('status').textContent).toContain('Pushed topic to origin')
    await act1(() => fireEvent.click(button('Create pull request')))
    expect(app.api.shell.openExternal.mock.calls).toEqual([['https://github.com/owner/alpha/pull/new/topic']])
    expect(screen.getByRole('status').textContent).toBe('')

    // The next line shows, although the count of lines does not start again.
    await app.run(({ app }) => app.notify('Copied'))
    expect(screen.getByRole('status').textContent).toBe('Copied')
    await settle(4000)
    expect(screen.getByRole('status').textContent).toBe('')
  })

  it('can be dismissed, which gives focus back', async () => {
    const { app } = await open()
    await app.run(({ git }) => git.runSync('push'))
    act(() => row('topic').focus())
    act(() => button('Create pull request').focus())
    act(() => button('Dismiss').focus())
    await act1(() => fireEvent.click(button('Dismiss')))
    expect(screen.getByRole('status').textContent).toBe('')
    expect(document.activeElement).toBe(row('topic'))
    expect(app.api.shell.openExternal).not.toHaveBeenCalled()
  })

  it('goes when something else is started or another repository is opened', async () => {
    const { app } = await open()
    await app.run(({ git }) => git.runSync('push'))
    expect(button('Create pull request')).toBeTruthy()
    await app.run(({ git }) => git.checkoutBranch('spike'))
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()

    await app.run(({ git }) => git.runSync('push'))
    expect(button('Create pull request')).toBeTruthy()
    await app.run(({ git }) => git.selectRepo(beta))
    expect(screen.queryByRole('button', { name: 'Create pull request' })).toBeNull()
  })

  it('takes the destination a push named, and offers nothing for the default branch, a tag or an empty push', async () => {
    const { app } = await open()
    const offered = (): boolean => screen.queryByRole('button', { name: 'Create pull request' }) !== null
    await app.run(({ git }) => git.runRemote('push', { remote: 'origin', targetBranch: 'fix/a' }))
    await act1(() => fireEvent.click(button('Create pull request')))
    expect(app.api.shell.openExternal.mock.calls).toEqual([['https://github.com/owner/alpha/pull/new/fix/a']])

    await app.run(({ git }) => git.runRemote('push', { remote: 'origin', targetBranch: 'main' }))
    expect(offered()).toBe(false)
    await app.run(({ git }) => git.pushTag('v1', false))
    expect(offered()).toBe(false)
    await app.run(({ git }) => git.runSync('fetch'))
    expect(offered()).toBe(false)
    app.api.git.push.mockResolvedValueOnce({ outcome: 'done', upToDate: true })
    await app.run(({ git }) => git.runSync('push'))
    expect(offered()).toBe(false)
    expect(screen.getByRole('status').textContent).toBe('topic is already up to date')
  })

  it('knows the branches of the repository it pushed, also when another one is open by then', async () => {
    const { app, answers } = await open()
    const push = deferred<RemoteOpResult>()
    app.api.git.push.mockReturnValueOnce(push.promise)
    await app.run(({ git }) => git.runSync('push'))
    answers.now = snapshot()
    await app.run(({ git }) => git.selectRepo(beta))
    await act1(() => push.resolve({ outcome: 'done' }))
    expect(screen.getByRole('status').textContent).toContain('alpha: Pushed topic to origin')
    expect(button('Create pull request')).toBeTruthy()
  })
})

describe('the menu of a branch', () => {
  it('opens the page for a new pull request, except from the default branch or one that is not pushed', async () => {
    const { app } = await open()
    expect(await items('main')).not.toHaveProperty('Create pull request…')
    expect(await items('spike')).not.toHaveProperty('Create pull request…')
    const menu = await items('topic')
    await act1(() => fireEvent.click(menu['Create pull request…']!))
    expect(app.api.shell.openExternal.mock.calls).toEqual([['https://github.com/owner/alpha/pull/new/topic']])
  })

  const MERGE = 'Merge into current branch'
  const REBASE = 'Rebase current branch onto this'

  it('merges and rebases with local and remote branches by one rule', async () => {
    await open()
    // The tip the current branch is on: there is nothing to do.
    for (const [name, disabled] of [['spike', false], ['topic', true], ['origin/next', false], ['origin/topic', true]] as const) {
      const menu = await items(name)
      expect([name, menu[MERGE]?.disabled, menu[REBASE]?.disabled]).toEqual([name, disabled, disabled])
    }
  })

  it.each([{ rebaseInProgress: true }, { mergeInProgress: true }, { sequencerOp: 'revert' as const }])('waits for %j', async (state) => {
    await open(state)
    for (const name of ['spike', 'origin/next']) {
      const menu = await items(name)
      expect([menu[MERGE]?.disabled, menu[REBASE]?.disabled]).toEqual([true, true])
    }
  })

  it('names the remote branch in the question, and opens the merge editor on conflicts', async () => {
    const { app } = await open()
    app.api.git.merge.mockResolvedValueOnce({ conflicts: ['a.txt'] })
    const menu = await items('origin/next')
    await act1(() => fireEvent.click(menu[MERGE]!))
    expect(screen.getByRole('dialog').textContent).toContain('Merge origin/next into the current branch?')
    expect(screen.getByRole('dialog').textContent).toContain('as of the last fetch')
    await act1(() => fireEvent.click(button('Merge')))
    expect(app.api.git.merge.mock.calls).toEqual([[alpha.path, 'origin/next']])
    expect(app.api.git.fetch).not.toHaveBeenCalled()
    expect(app.now.dialogs.mergeEditor).toBe(true)
  })

  it('means the remote branch even when a local one has the same name', async () => {
    const { app } = await open({
      branches: [topic, branch('origin/next', { sha: sha(9) })],
      remoteBranches: [onOrigin('next', 5)]
    })
    const remoteRow = document.querySelector('[aria-label="Remote branches"] [data-branch="origin/next"]')!
    await act1(() => fireEvent.contextMenu(remoteRow))
    await act1(() => fireEvent.click(screen.getByRole('menuitem', { name: REBASE })))
    expect(screen.getByRole('dialog').textContent).toContain('Repository → Recovery')
    await act1(() => fireEvent.click(button('Rebase')))
    expect(app.api.git.rebase.mock.calls).toEqual([[alpha.path, 'refs/remotes/origin/next']])
  })
})

describe('renaming a branch', () => {
  const field = (): HTMLInputElement => screen.getByRole<HTMLInputElement>('textbox', { name: 'Name' })

  it('starts with F2, follows the name in the search and shows the row in its folder', async () => {
    const { app, answers } = await open()
    await app.run(({ history }) => history.showBranchHistory('topic'))
    await act1(() => {
      row('topic').focus()
      fireEvent.keyDown(row('topic'), { key: 'F2' })
    })
    expect(field().value).toBe('topic')
    expect([field().selectionStart, field().selectionEnd]).toEqual([0, 5])
    expect(screen.getByRole('dialog').textContent).toContain('The branch on origin keeps its name, topic. This branch will still track it.')
    expect((button('Rename') as HTMLButtonElement).disabled).toBe(true)

    answers.now = session({ branches: [branch('main'), { ...topic, name: 'fix/topic' }] })
    await act1(() => fireEvent.change(field(), { target: { value: ' fix/topic ' } }))
    await act1(() => fireEvent.keyDown(field(), { key: 'Enter' }))
    expect(app.api.git.renameBranch.mock.calls).toEqual([[alpha.path, 'topic', 'fix/topic']])
    expect(screen.queryByRole('dialog')).toBeNull()
    expect(app.now.history.search).toBe('branch:fix/topic')
    expect(app.now.history.appliedSearch).toBe('branch:fix/topic')
    expect(app.api.history.load.mock.lastCall?.[0].search).toBe('branch:fix/topic')
    expect(document.activeElement).toBe(row('fix/topic'))
  })

  it('keeps the dialog open with the reason when Git refuses', async () => {
    const { app } = await open()
    app.api.git.renameBranch.mockRejectedValueOnce(new Error('A branch named "main" already exists.'))
    const menu = await items('spike')
    await act1(() => fireEvent.click(menu['Rename…']!))
    expect(screen.getByRole('dialog').textContent).not.toContain('keeps its name')
    await act1(() => fireEvent.change(field(), { target: { value: 'main' } }))
    await act1(() => fireEvent.click(button('Rename')))
    expect(screen.getByRole('alert').textContent).toBe('A branch named "main" already exists.')
    expect(app.now.app.errors).toEqual([])
    expect(field().value).toBe('main')
  })
})
